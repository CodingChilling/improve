// La migración de Supabase (supabase/migraciones/001_inicial.sql), ejecutada en un PostgreSQL de verdad:
// se puede ejecutar dos veces, y las reglas (RLS) hacen lo que dicen. Cada persona solo ve y añade lo suyo,
// y los cambios no se pueden modificar ni borrar.
// Necesita PostgreSQL instalado (initdb, pg_ctl, psql); si no lo encuentra, la prueba se salta.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { RAIZ } from "./util.mjs";

function carpetaPostgres() {
  for (const base of ["/usr/lib/postgresql", "/usr/local/opt/postgresql/bin", "/opt/homebrew/bin", "/usr/bin"]) {
    if (!fs.existsSync(base)) continue;
    const candidatas = base.endsWith("postgresql") ? fs.readdirSync(base).sort((a, b) => b - a).map(v => path.join(base, v, "bin")) : [base];
    for (const c of candidatas) if (fs.existsSync(path.join(c, "initdb"))) return c;
  }
  return null;
}
const BIN = carpetaPostgres();

test("migración SQL: se ejecuta, se puede repetir y las reglas de acceso se cumplen", { skip: BIN ? false : "PostgreSQL no está instalado" }, () => {
  // PostgreSQL no arranca como administrador del sistema: en ese caso se usa el usuario «postgres»
  const root = process.getuid && process.getuid() === 0;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ascenso-pg-")), puerto = String(40000 + Math.floor(Math.random() * 20000));
  const correr = (prog, args, entrada) => { const r = spawnSync(root ? "runuser" : path.join(BIN, prog), root ? ["-u", "postgres", "--", path.join(BIN, prog), ...args] : args, { encoding: "utf8", input: entrada }); return r; };
  if (root) { fs.chmodSync(dir, 0o755); spawnSync("chown", ["postgres", dir]); }
  const datos = path.join(dir, "datos");
  try {
    let r = correr("initdb", ["-D", datos, "-A", "trust", "-U", "postgres", "--no-sync"]); assert.equal(r.status, 0, r.stderr);
    r = correr("pg_ctl", ["-D", datos, "-o", `-p ${puerto} -k ${dir} -c listen_addresses=''`, "-w", "-l", path.join(dir, "registro.log"), "start"]); assert.equal(r.status, 0, r.stderr + r.stdout);
    // Ejecuta SQL y devuelve {ok, salida, error}
    const sql = texto => { const x = correr("psql", ["-h", dir, "-p", puerto, "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-qAt", "-f", "-"], texto);
      return { ok: x.status === 0, salida: x.stdout.trim(), error: x.stderr.trim() }; };
    const bien = texto => { const x = sql(texto); assert.ok(x.ok, x.error + "\n" + texto); return x.salida; };
    const como = (uid, texto) => `set role authenticated; select set_config('request.jwt.claim.sub', '${uid}', false);\n` + texto;
    const falla = (texto, motivo) => { const x = sql(texto); assert.ok(!x.ok, "debería fallar: " + texto); assert.match(x.error, motivo); };

    bien(fs.readFileSync(path.join(RAIZ, "pruebas", "datos", "supabase-minimo.sql"), "utf8"));
    const migracion = fs.readFileSync(path.join(RAIZ, "supabase", "migraciones", "001_inicial.sql"), "utf8");
    bien(migracion);
    bien(migracion);                                               // se puede volver a ejecutar

    const [A, B] = bien("insert into auth.users (email) values ('a@x'), ('b@x') returning id;").split("\n");
    const sobre = "v1.aaaa.bbbb";

    // ---- perfiles: cada persona crea y cambia solo el suyo
    bien(como(A, `insert into perfiles (clave_envuelta, clave_recuperacion_envuelta) values ('${sobre}', '${sobre}');`));
    bien(como(B, `insert into perfiles (clave_envuelta, clave_recuperacion_envuelta) values ('${sobre}', '${sobre}');`));
    falla(como(A, `insert into perfiles (user_id, clave_envuelta, clave_recuperacion_envuelta) values ('${B}', 'x', 'x');`), /duplicate key|row-level security/);
    assert.equal(bien(como(A, "select count(*) from perfiles;")).split("\n").pop(), "1");
    assert.equal(bien(como(A, `update perfiles set clave_envuelta = 'nueva', clave_envuelta_anterior = '${sobre}' where true returning user_id;`)).split("\n").pop(), A, "solo cambia el propio");
    assert.equal(bien(`select clave_envuelta from perfiles where user_id = '${B}';`), sobre, "el perfil de otra persona no se toca");
    falla(como(A, `update perfiles set user_id = '${B}';`), /permission denied/);
    falla(como(A, "delete from perfiles;"), /permission denied/);

    // ---- cambios: se añaden y se leen los propios; el dueño es siempre quien inserta
    bien(como(A, `insert into cambios (dispositivo, registro, datos) values ('d1', 'r1', 'x1'), ('d1', 'r2', 'x2');`));
    bien(como(A, `insert into cambios (user_id, seq, dispositivo, registro, datos) values ('${B}', 1, 'd1', 'r3', 'x3');`));   // ni dueño ni número falsos
    bien(como(B, `insert into cambios (dispositivo, registro, datos) values ('d9', 'r1', 'de B');`));
    assert.equal(bien(`select count(*) from cambios where user_id = '${A}';`), "3");
    const seqs = bien(como(A, "select seq from cambios order by seq;")).split("\n").slice(1).map(Number);
    assert.equal(seqs.length, 3, "A solo ve sus tres cambios");
    assert.ok(seqs[0] < seqs[1] && seqs[1] < seqs[2] && seqs[2] > 1, "números de orden crecientes, puestos por el servidor");
    assert.equal(bien(como(B, "select datos from cambios;")).split("\n").pop(), "de B");
    assert.equal(bien(como(A, `select count(*) from cambios where seq > ${seqs[0]} and dispositivo <> 'd9';`)).split("\n").pop(), "2");
    falla(como(A, "update cambios set datos = 'manipulado';"), /permission denied/);
    falla(como(A, "delete from cambios;"), /permission denied/);
    falla(como(A, `insert into cambios (dispositivo, registro, datos) values ('${"d".repeat(41)}', 'r', 'x');`), /cambios_tamano/);
    // Sin sesión no se puede nada
    for (const t of ["perfiles", "cambios", "dispositivos"]) falla(`set role anon; select * from ${t};`, /permission denied/);
    falla("set role anon; insert into cambios (dispositivo, registro, datos) values ('d', 'r', 'x');", /permission denied/);

    // ---- dispositivos
    bien(como(A, `insert into dispositivos (dispositivo, nombre) values ('d1', 'n') on conflict (user_id, dispositivo) do update set nombre = excluded.nombre, visto = now();`));
    bien(como(A, `insert into dispositivos (dispositivo, nombre) values ('d1', 'n2') on conflict (user_id, dispositivo) do update set nombre = excluded.nombre, visto = now();`));
    assert.equal(bien(como(A, "select nombre from dispositivos;")).split("\n").pop(), "n2");
    assert.equal(bien(como(B, "select count(*) from dispositivos;")).split("\n").pop(), "0");
    bien(como(A, "delete from dispositivos where dispositivo = 'd1';"));

    // ---- Storage: cada persona, solo su carpeta del bucket privado
    assert.equal(bien("select public::text || ' ' || file_size_limit from storage.buckets where id = 'adjuntos';"), "false 16777216");
    bien(como(A, `insert into storage.objects (bucket_id, name) values ('adjuntos', '${A}/etiqueta');`));
    falla(como(A, `insert into storage.objects (bucket_id, name) values ('adjuntos', '${B}/etiqueta');`), /row-level security/);
    assert.equal(bien(como(B, "select count(*) from storage.objects;")).split("\n").pop(), "0");
    assert.equal(bien(como(A, "delete from storage.objects returning 1;")).split("\n").pop(), "1");

    // ---- Realtime y compactación
    assert.equal(bien("select count(*) from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'cambios';"), "1");
    falla(como(A, "select public.compactar_cambios();"), /permission denied/);
    bien(como(A, `insert into cambios (dispositivo, registro, datos) values ('d1', 'r1', 'x1 más nuevo');`));
    bien(`update cambios set creado = now() - interval '40 days' where datos in ('x1', 'x2');`);
    assert.equal(bien("select public.compactar_cambios();"), "1", "solo se borra la versión antigua que tiene otra posterior");
    assert.equal(bien(`select string_agg(datos, ',' order by seq) from cambios where user_id = '${A}';`), "x2,x3,x1 más nuevo");

    // ================================================================ 002: compartir ramas (espacios)
    const compartir = fs.readFileSync(path.join(RAIZ, "supabase", "migraciones", "002_compartir.sql"), "utf8");
    bien(compartir); bien(compartir);                                // también se puede repetir
    const [C, D] = bien("insert into auth.users (email) values ('c@x'), ('d@x') returning id;").split("\n");
    const E = "11111111-2222-3333-4444-555555555555", ultima = t => t.split("\n").pop();
    // A crea el espacio y se da de alta como dueño; nadie más puede darse de alta por su cuenta
    bien(como(A, `insert into espacios (id, info) values ('${E}', 'info cifrada');`));
    falla(como(B, `insert into espacios (id, dueno, info) values (gen_random_uuid(), '${A}', 'x');`), /row-level security/);
    falla(como(B, `insert into miembros (espacio, rol, clave_envuelta) values ('${E}', 'dueno', 'k');`), /row-level security/);
    falla(como(B, `insert into miembros (espacio, rol, clave_envuelta) values ('${E}', 'editor', 'k');`), /row-level security/);
    bien(como(A, `insert into miembros (espacio, rol, clave_envuelta, nombre) values ('${E}', 'dueno', 'kA', 'nA');`));
    assert.equal(ultima(bien(como(B, "select count(*) from espacios;"))), "0", "quien no es miembro no ve el espacio");
    // Invitaciones: solo el dueño las crea y las ve; el servidor guarda solo el hash del secreto
    const hash = s => `encode(sha256(convert_to('${s}', 'UTF8')), 'hex')`;
    bien(como(A, `insert into invitaciones (espacio, rol, token_hash) values ('${E}', 'editor', ${hash("secreto-editor")});`));
    bien(como(A, `insert into invitaciones (espacio, rol, token_hash, usos_max) values ('${E}', 'lector', ${hash("secreto-lector")}, 1);`));
    bien(como(A, `insert into invitaciones (espacio, rol, token_hash, caduca) values ('${E}', 'editor', ${hash("secreto-caducado")}, now() - interval '1 day');`));
    falla(como(B, `insert into invitaciones (espacio, rol, token_hash) values ('${E}', 'editor', ${hash("mio")});`), /row-level security/);
    assert.equal(ultima(bien(como(B, "select count(*) from invitaciones;"))), "0");
    // Ver y aceptar: con el secreto correcto y mientras valga
    assert.equal(ultima(bien(como(B, `select info || ' ' || rol from ver_invitacion('${E}', 'secreto-editor');`))), "info cifrada editor");
    assert.equal(ultima(bien(como(B, `select count(*) from ver_invitacion('${E}', 'otro');`))), "0");
    falla(como(B, `select aceptar_invitacion('${E}', 'otro', 'kB', 'nB');`), /invitacion_no_valida/);
    falla(como(B, `select aceptar_invitacion('${E}', 'secreto-caducado', 'kB', 'nB');`), /invitacion_no_valida/);
    assert.equal(ultima(bien(como(B, `select aceptar_invitacion('${E}', 'secreto-editor', 'kB', 'nB');`))), "editor");
    assert.equal(ultima(bien(como(C, `select aceptar_invitacion('${E}', 'secreto-lector', 'kC', 'nC');`))), "lector");
    falla(como(D, `select aceptar_invitacion('${E}', 'secreto-lector', 'kD', 'nD');`), /invitacion_no_valida/);      // era de un solo uso
    falla("set role anon; select aceptar_invitacion('" + E + "', 'secreto-editor', 'k', 'n');", /permission denied/);
    // Un enlace de lectura no le quita a nadie el permiso de edición
    bien(como(A, `insert into invitaciones (espacio, rol, token_hash) values ('${E}', 'lector', ${hash("otro-lector")});`));
    assert.equal(ultima(bien(como(B, `select aceptar_invitacion('${E}', 'otro-lector', 'kB2', 'nB');`))), "editor");
    assert.equal(ultima(bien(como(B, "select count(*) from miembros;"))), "3", "los miembros se ven entre sí");
    assert.equal(ultima(bien(como(D, "select count(*) from miembros;"))), "0");
    // Cambios del espacio: los leen los miembros; los añaden dueño y editores (la «solo lectura» la impone el servidor)
    bien(como(A, `insert into cambios_espacio (espacio, dispositivo, registro, datos) values ('${E}', 'dA', 'r1', 'de A');`));
    bien(como(B, `insert into cambios_espacio (espacio, user_id, dispositivo, registro, datos) values ('${E}', '${A}', 'dB', 'r2', 'de B');`));
    falla(como(C, `insert into cambios_espacio (espacio, dispositivo, registro, datos) values ('${E}', 'dC', 'r3', 'de C');`), /row-level security/);
    falla(como(D, `insert into cambios_espacio (espacio, dispositivo, registro, datos) values ('${E}', 'dD', 'r3', 'de D');`), /row-level security/);
    assert.equal(ultima(bien(como(C, "select string_agg(datos, ',' order by seq) from cambios_espacio;"))), "de A,de B");
    assert.equal(ultima(bien(como(D, "select count(*) from cambios_espacio;"))), "0");
    assert.equal(bien(`select user_id from cambios_espacio where datos = 'de B';`), B, "el autor es siempre quien inserta");
    falla(como(B, "update cambios_espacio set datos = 'x';"), /permission denied/);
    falla(como(A, "delete from cambios_espacio;"), /permission denied/);
    // Permisos: el dueño los cambia; nadie se los sube a sí mismo ni se hace dueño
    falla(como(C, `update miembros set rol = 'editor' where user_id = '${C}';`), /solo el dueño/);
    assert.equal(ultima(bien(como(B, `with x as (update miembros set rol = 'lector' where user_id = '${C}' returning 1) select count(*) from x;`))), "0", "un editor no cambia permisos");
    falla(como(A, `update miembros set rol = 'dueno' where user_id = '${B}';`), /solo el dueño/);
    falla(como(A, `update miembros set clave_envuelta = 'otra' where user_id = '${B}';`), /solo cada miembro/);
    bien(como(C, `update miembros set nombre = 'nC2' where user_id = '${C}';`));
    bien(como(A, `update miembros set rol = 'editor' where user_id = '${C}';`));
    bien(como(C, `insert into cambios_espacio (espacio, dispositivo, registro, datos) values ('${E}', 'dC', 'r3', 'de C');`));
    bien(como(A, `update miembros set rol = 'lector' where user_id = '${C}';`));
    falla(como(C, `insert into cambios_espacio (espacio, dispositivo, registro, datos) values ('${E}', 'dC', 'r3', 'otra vez');`), /row-level security/);
    // Storage: carpeta del espacio
    bien(como(B, `insert into storage.objects (bucket_id, name) values ('adjuntos', 'espacios/${E}/etiqueta');`));
    falla(como(C, `insert into storage.objects (bucket_id, name) values ('adjuntos', 'espacios/${E}/otra');`), /row-level security/);
    falla(como(D, `insert into storage.objects (bucket_id, name) values ('adjuntos', 'espacios/no-es-uuid/otra');`), /row-level security/);
    assert.equal(ultima(bien(como(C, "select count(*) from storage.objects;"))), "1", "los miembros leen las imágenes del espacio");
    assert.equal(ultima(bien(como(D, "select count(*) from storage.objects;"))), "0");
    // Quitar y salir: el dueño quita a otros; cada uno sale; el dueño no puede «salir» de lo suyo
    assert.equal(ultima(bien(como(B, `with x as (delete from miembros where user_id = '${C}' returning 1) select count(*) from x;`))), "0", "un editor no quita a nadie");
    assert.equal(ultima(bien(como(A, `with x as (delete from miembros where user_id = '${A}' returning 1) select count(*) from x;`))), "0");
    bien(como(A, `delete from miembros where user_id = '${C}';`));
    assert.equal(ultima(bien(como(C, "select count(*) from cambios_espacio;"))), "0", "a quien se quita deja de ver los cambios");
    bien(como(B, `delete from miembros where user_id = '${B}';`));
    assert.equal(ultima(bien(como(B, "select count(*) from espacios;"))), "0");
    // Dejar de compartir: el espacio y todo lo suyo desaparecen
    assert.equal(ultima(bien(como(A, `update espacios set info = 'nueva' returning 1;`))), "1");
    bien(como(A, `delete from espacios where id = '${E}';`));
    assert.equal(bien(`select (select count(*) from miembros) + (select count(*) from invitaciones) + (select count(*) from cambios_espacio);`), "0");
    assert.equal(bien("select count(*) from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'cambios_espacio';"), "1");
  } finally {
    correr("pg_ctl", ["-D", datos, "-m", "immediate", "stop"]);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

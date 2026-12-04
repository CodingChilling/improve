// Ramas compartidas entre cuentas (entrega 2: servidor, claves, sincronización y proyección; se maneja con la API
// de sync.js, la interfaz llega después). Contra el simulador de Supabase, con tres cuentas: Ana comparte una rama
// de su mapa; Bea entra con un enlace de edición y Carlos con uno de solo lectura.
import test from "node:test";
import assert from "node:assert/strict";
import { chromium, apiLocal, paginaLista, esperar, PNG_1X1, servirAppConCuenta, crearCuenta, entrarPorPrimeraVez, alDia, cerrarPanel } from "./util.mjs";
import { simuladorSupabase } from "./simulador-supabase.mjs";

const CLAVE = "una frase secreta larguísima";
const estado = p => apiLocal(p, "GET", "estado");
const nodos = async p => Object.fromEntries(Object.entries((await estado(p)).mnodes).map(([id, n]) => [id, n]));
const llega = (p, f, arg, que) => esperar(p, f, arg, { limite: 15000, que });
async function persona(nav, app, sim, email) {
  const ctx = await nav.newContext(), p = await ctx.newPage(), errores = [];
  p.on("pageerror", e => errores.push(String(e)));
  await p.goto(app.url); await paginaLista(p);
  await crearCuenta(p, sim, email, CLAVE); await entrarPorPrimeraVez(p, email, CLAVE); await alDia(p); await cerrarPanel(p);
  return { ctx, p, errores };
}
const S = (p, f, ...a) => p.evaluate(([f, a]) => window.AscensoSync[f](...a), [f, a]);

test("compartir una rama: solo esa rama, cifrada, con permisos de edición y de lectura", async () => {
  const sim = await simuladorSupabase(), app = await servirAppConCuenta(sim), nav = await chromium.launch();
  try {
    const A = await persona(nav, app, sim, "ana@ejemplo.com");
    // El mapa de Ana: Ciencias › (Mecánica › Cinemática › Circular) y (Óptica). Comparte «Mecánica».
    await apiLocal(A.p, "PUT", "adjuntos/fotoA", { tipo: "image/png", ancho: 1, alto: 1, datos: PNG_1X1 });
    await apiLocal(A.p, "PUT", "mapas/mf", { title: "Física", color: "#2E86AB", notes: "", order: 1 });
    const nodo = (p, id, d) => apiLocal(p, "PUT", "nodos/" + id, { map: "mf", x: 0, y: 0, notes: "", ...d });
    await nodo(A.p, "p0", { title: "Ciencias", parent: null });
    await nodo(A.p, "r", { title: "Mecánica", parent: "p0", x: 40, y: 50, notes: "Secreto de la rama" });
    await nodo(A.p, "a", { title: "Cinemática", parent: "r", notes: "Con foto ![f](imagen:fotoA)" });
    await nodo(A.p, "n", { title: "Circular", parent: "a" });
    await nodo(A.p, "o", { title: "Óptica", parent: "p0", notes: "Esto no se comparte" });
    await apiLocal(A.p, "PUT", "zonas/z1", { map: "mf", parent: "r", title: "Zona dentro", shape: "rect", x: 0, y: 0, w: 100, h: 80, color: "#2E86AB" });
    await alDia(A.p);

    const E = await S(A.p, "compartir", "mf", "r", { titulo: "Mecánica", color: "#2E86AB", nombre: "Ana Torres" });
    await alDia(A.p);
    let enA = await nodos(A.p);
    assert.equal(enA.r.esp, E); assert.equal(enA.n.esp, E); assert.equal(enA.p0.esp, undefined); assert.equal(enA.o.esp, undefined);
    assert.equal((await estado(A.p)).mzones.z1.esp, E);
    assert.equal(sim.bd.cambiosEspacio.length >= 5, true, "la rama (4 cosas y la imagen) está en el espacio");
    assert.ok(sim.bd.archivos.has([...sim.bd.archivos.keys()].find(k => k.startsWith("espacios/" + E + "/"))), "la imagen, en la carpeta de la rama");
    const visto = sim.todoLoVisto();
    for (const t of ["Mecánica", "Secreto de la rama", "Cinemática", "Ana Torres", "Óptica"]) assert.ok(!visto.includes(t), "el servidor no ve «" + t + "»");

    // ---- Bea: enlace para editar
    const enlaceB = await S(A.p, "crearInvitacion", E, "editor", { dias: 7 });
    assert.match(enlaceB, /#unirse=[0-9a-f-]{36}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/);
    const [, secreto, clave] = enlaceB.match(/\.([^.]+)\.([^.]+)$/);
    assert.ok(!sim.todoLoVisto().includes(secreto) && !sim.todoLoVisto().includes(clave), "ni el secreto ni la clave llegan al servidor");
    const B = await persona(nav, app, sim, "bea@ejemplo.com");
    const inv = await B.p.evaluate(t => window.AscensoSync.leerEnlace(t), enlaceB);
    const vista = await S(B.p, "verInvitacion", inv);
    assert.deepEqual([vista.titulo, vista.de, vista.rol], ["Mecánica", "Ana Torres", "editor"]);
    assert.equal(await S(B.p, "aceptarInvitacion", inv, "Bea"), "editor");
    await llega(B.p, () => window.AscensoLocal.api("GET", "estado").then(e => !!(e.mnodes.n && e.mzones.z1)), null, "la rama llega a Bea");
    let enB = await estado(B.p);
    assert.deepEqual(Object.keys(enB.mnodes).sort(), ["a", "n", "r"], "solo la rama: ni Ciencias ni Óptica");
    assert.equal(enB.mnodes.r.parent, null, "la raíz, arriba del todo");
    assert.equal(enB.maps.mf.title, "Mecánica", "se ve como un mapa propio, con el título de la rama");
    assert.deepEqual(enB.espacios.map(e => [e.id, e.rol, e.propio]), [[E, "editor", false]]);
    assert.ok(await B.p.evaluate(() => window.AscensoLocal.blobAdjunto("fotoA").then(b => b && b.size > 0)), "y su imagen");
    assert.equal((await S(A.p, "miembros", E)).map(m => m.nombre + ":" + m.rol).join(), "Ana Torres:dueno,Bea:editor");

    // Bea edita, crea y no puede borrar la raíz; Ana lo recibe
    await nodo(B.p, "a", { title: "Cinemática", parent: "r", notes: "Editado por Bea ![f](imagen:fotoA)" });
    await nodo(B.p, "b1", { title: "Nuevo de Bea", parent: "r", x: 9, y: 9 });
    await assert.rejects(apiLocal(B.p, "DELETE", "nodos/r"), /raíz de una rama compartida/);
    await nodo(B.p, "r", { title: "Mecánica clásica", parent: null, x: 500, y: 500, notes: "Secreto de la rama" });   // mover la raíz: solo para ella
    await llega(A.p, () => window.AscensoLocal.api("GET", "estado").then(e => e.mnodes.b1 && e.mnodes.a.notes.startsWith("Editado por Bea") && e.mnodes.r.title === "Mecánica clásica"), null, "los cambios de Bea llegan a Ana");
    enA = await nodos(A.p);
    assert.deepEqual([enA.b1.map, enA.b1.parent, enA.b1.esp], ["mf", "r", E]);
    assert.deepEqual([enA.r.parent, enA.r.x, enA.r.y], ["p0", 40, 50], "la raíz sigue en su sitio en el mapa de Ana");
    assert.deepEqual([(await nodos(B.p)).r.x, (await nodos(B.p)).r.y], [500, 500], "y en el de Bea, donde la dejó ella");
    await nodo(A.p, "n", { title: "Circular (Ana)", parent: "a" });
    await llega(B.p, () => window.AscensoLocal.api("GET", "estado").then(e => e.mnodes.n.title === "Circular (Ana)"), null, "los cambios de Ana llegan a Bea");

    // ---- Carlos: solo lectura (lo impone el servidor)
    const enlaceC = await S(A.p, "crearInvitacion", E, "lector", { unUso: true });
    const C = await persona(nav, app, sim, "carlos@ejemplo.com");
    const invC = await C.p.evaluate(t => window.AscensoSync.leerEnlace(t), enlaceC);
    assert.equal(await S(C.p, "aceptarInvitacion", invC, "Carlos"), "lector");
    await llega(C.p, () => window.AscensoLocal.api("GET", "estado").then(e => !!e.mnodes.b1), null, "la rama llega a Carlos");
    const antes = sim.bd.cambiosEspacio.length;
    await nodo(C.p, "n", { title: "Cambio de Carlos", parent: "a" });
    await alDia(C.p);
    assert.equal(sim.bd.cambiosEspacio.length, antes, "lo de un lector no se envía");
    const forzado = await C.p.evaluate(async ([url, e]) => {
      const c = await window.AscensoAlmacen.meta("cuenta");
      const r = await fetch(url + "/rest/v1/cambios_espacio", { method: "POST", headers: { apikey: "x", Authorization: "Bearer " + c.sesion.acceso, "Content-Type": "application/json" }, body: JSON.stringify({ espacio: e, dispositivo: "d", registro: "r", datos: "x" }) });
      return r.status;
    }, [sim.url, E]);
    assert.equal(forzado, 403, "y el servidor lo rechaza aunque se fuerce");
    // El enlace era de un solo uso
    await assert.rejects(S(C.p, "aceptarInvitacion", invC, "Otra vez"), /ya no sirve/);

    // ---- Ana saca «Circular» de la rama: desaparece para los demás
    await nodo(A.p, "n", { title: "Circular (Ana)", parent: "p0" });
    await llega(B.p, () => window.AscensoLocal.api("GET", "estado").then(e => !e.mnodes.n), null, "lo que sale de la rama desaparece para Bea");
    assert.equal((await nodos(A.p)).n.esp, undefined);

    // ---- Bea coloca la rama dentro de un mapa suyo, bajo un nodo
    await apiLocal(B.p, "PUT", "mapas/mb", { title: "Mi mapa", color: "#7A5C99", notes: "", order: 1 });
    await apiLocal(B.p, "PUT", "nodos/mio", { map: "mb", parent: null, title: "Lo mío", x: 0, y: 0, notes: "" });
    await apiLocal(B.p, "PUT", "montajes/" + E, { mapa: "mb", padre: "mio", x: 10, y: 20 });
    enB = await estado(B.p);
    assert.deepEqual([enB.mnodes.r.map, enB.mnodes.r.parent, enB.mnodes.a.map], ["mb", "mio", "mb"]);
    assert.ok(!enB.maps.mf, "el mapa de la rama ya no hace falta");
    assert.deepEqual(enB.espacios[0].colocada, { mapa: "mb", padre: "mio" });
    // Lo que crea dentro sigue siendo de la rama (y del mapa de Ana)
    await apiLocal(B.p, "PUT", "nodos/b2", { map: "mb", parent: "a", title: "Desde mi mapa", x: 0, y: 0, notes: "" });
    await llega(A.p, () => window.AscensoLocal.api("GET", "estado").then(e => e.mnodes.b2 && e.mnodes.b2.map === "mf"), null, "lo creado en la rama colocada llega a Ana en su mapa");
    assert.ok(!(await nodos(A.p)).mio, "lo de Bea fuera de la rama no llega a Ana");

    // ---- Ana quita a Bea: la rama desaparece de su dispositivo
    const bea = (await S(A.p, "miembros", E)).find(m => m.nombre === "Bea");
    await S(A.p, "quitarMiembro", E, bea.id);
    await B.p.evaluate(() => window.AscensoSync.sincronizarAhora());
    await llega(B.p, () => window.AscensoLocal.api("GET", "estado").then(e => !e.mnodes.r && !e.mnodes.a && !e.espacios && !!e.mnodes.mio), null, "a Bea se le va la rama (y conserva lo suyo)");

    // ---- Ana deja de compartir: Carlos la pierde y para Ana vuelve a ser solo suya
    await S(A.p, "dejarDeCompartir", E);
    await C.p.evaluate(() => window.AscensoSync.sincronizarAhora());
    await llega(C.p, () => window.AscensoLocal.api("GET", "estado").then(e => !e.mnodes.r), null, "Carlos pierde la rama");
    await llega(A.p, () => window.AscensoLocal.api("GET", "estado").then(e => !e.espacios && Object.values(e.mnodes).every(n => !n.esp) && e.mnodes.b2), null, "para Ana vuelve a ser solo suya");
    await alDia(A.p);
    for (const x of [A, B, C]) assert.deepEqual(x.errores, []);
  } finally { await nav.close(); await app.cerrar(); await sim.cerrar(); }
});

test("sin la migración 002 en el servidor, la sincronización sigue igual y compartir lo explica", async () => {
  const sim = await simuladorSupabase({ compartir: false }), app = await servirAppConCuenta(sim), nav = await chromium.launch();
  try {
    const A = await persona(nav, app, sim, "ana@ejemplo.com");
    await apiLocal(A.p, "PUT", "mapas/mf", { title: "Física", color: "#2E86AB", notes: "", order: 1 });
    await alDia(A.p);
    assert.equal(await A.p.evaluate(() => window.AscensoSync.compartirDisponible()), false);
    await assert.rejects(S(A.p, "compartir", "mf", null, { titulo: "Física" }), /002_compartir\.sql/);
    assert.deepEqual(A.errores, []);
  } finally { await nav.close(); await app.cerrar(); await sim.cerrar(); }
});

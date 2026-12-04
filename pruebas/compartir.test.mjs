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
    await assert.rejects(nodo(C.p, "n", { title: "Cambio de Carlos", parent: "a" }), /solo lectura/, "en el dispositivo ya no se deja");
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

test("compartir desde la interfaz: enlace, unirse, permisos, solo lectura y colocar", async () => {
  const sim = await simuladorSupabase(), app = await servirAppConCuenta(sim), nav = await chromium.launch();
  try {
    const A = await persona(nav, app, sim, "ana@ejemplo.com");
    await apiLocal(A.p, "PUT", "config", { perfil: { nombre: "Ana Torres" } }).catch(() => {});
    await apiLocal(A.p, "PUT", "mapas/mf", { title: "Física", color: "#2E86AB", notes: "", order: 1 });
    await apiLocal(A.p, "PUT", "nodos/p0", { map: "mf", parent: null, title: "Ciencias", x: 0, y: 0, notes: "" });
    await apiLocal(A.p, "PUT", "nodos/r", { map: "mf", parent: "p0", title: "Mecánica", x: 0, y: 0, notes: "Texto de la rama" });
    await apiLocal(A.p, "PUT", "nodos/a", { map: "mf", parent: "r", title: "Cinemática", x: 0, y: 0, notes: "" });
    await A.p.reload(); await paginaLista(A.p); await alDia(A.p);
    const abrirNodo = async (p, mapa, id) => { await p.evaluate(([m, n]) => { showBoards(); setMap(m); irANodo(n); }, [mapa, id]); await p.waitForTimeout(300); };

    // ---- Ana comparte «Mecánica» desde la libreta y crea un enlace para editar
    await abrirNodo(A.p, "mf", "r");
    await A.p.click("[data-mcompartir]");
    const hoja = A.p.locator("#compartirdlg");
    await hoja.locator(".cmp-col").waitFor();
    assert.match(await hoja.locator(".cmp-col").innerText(), /Invita con un enlace/);
    await hoja.locator("#cmp-rol").selectOption("editor");
    await hoja.locator('[data-col="invitar"]').click();
    const enlace = await hoja.locator(".cmp-enlace input").inputValue({ timeout: 15000 });
    assert.match(enlace, /#unirse=/);
    await hoja.locator("#cmp-miembros li").first().waitFor();
    assert.match(await hoja.locator("#cmp-miembros").innerText(), /\(tú\)/);
    assert.match(await hoja.locator("#cmp-enlaces").innerText(), /Puede editar/);
    // Y otro de solo lectura, de un solo uso
    await hoja.locator("#cmp-rol").selectOption("lector"); await hoja.locator("#cmp-unuso").check();
    await hoja.locator('[data-col="invitar"]').click();
    await esperar(A.p, e => document.querySelector(".cmp-enlace input") && document.querySelector(".cmp-enlace input").value !== e, enlace, { que: "segundo enlace" });
    const enlaceLector = await hoja.locator(".cmp-enlace input").inputValue();
    await hoja.locator(".dlg-x").click();
    await A.p.locator(".mv-rama").waitFor();
    assert.match(await A.p.locator(".mv-rama").innerText(), /Compartida/);

    // ---- Bea abre el enlace: invitación, se une y se abre la rama como un mapa
    const B = await persona(nav, app, sim, "bea@ejemplo.com");
    await B.p.goto(enlace); await paginaLista(B.p);
    const inv = B.p.locator("#invitaciondlg");
    await inv.locator(".cmp-inv-t").waitFor({ timeout: 15000 });
    assert.match(await inv.locator(".cmp-inv-t").innerText(), /te invita a «Mecánica»/);
    assert.ok(!B.p.url().includes("unirse"), "el enlace se quita de la barra de direcciones");
    await inv.locator('[data-inv="si"]').click();
    await esperar(B.p, () => !document.querySelector("#invitaciondlg[open]") && typeof curMapId === "function" && curMapId() === "mf", null, { limite: 20000, que: "se abre la rama" });
    assert.match(await B.p.locator(".mv-rama").innerText(), /Puede editar/);
    assert.ok(await B.p.locator('.mv.cerrado').count(), "fuera de la rama (primer nivel) no se añaden nodos");
    assert.ok(await B.p.locator('[data-mrama]').count());
    // Desde el ⋯ del mapa: salir (no eliminar)
    await B.p.click('[data-menu="map"]');
    assert.equal(await B.p.locator(".bmenu [data-delmap]").count(), 0);
    assert.equal(await B.p.locator(".bmenu [data-mrama]").count(), 1);
    await B.p.keyboard.press("Escape");

    // ---- Carlos, solo lectura
    const C = await persona(nav, app, sim, "carlos@ejemplo.com");
    await C.p.goto(enlaceLector); await paginaLista(C.p);
    await C.p.locator("#invitaciondlg .cmp-inv-t").waitFor({ timeout: 15000 });
    assert.match(await C.p.locator("#invitaciondlg .cmp-que").innerText(), /Solo lectura/);
    await C.p.locator('#invitaciondlg [data-inv="si"]').click();
    await esperar(C.p, () => typeof curMapId === "function" && curMapId() === "mf" && !!state.mnodes.a, null, { limite: 20000, que: "Carlos ve la rama" });
    await abrirNodo(C.p, "mf", "a");
    assert.ok(await C.p.locator(".mv.cerrado").count(), "sin herramientas para crear");
    assert.equal(await C.p.locator(".mn-lectura").innerText(), "Solo lectura");
    assert.ok(await C.p.locator("#mn-title").evaluate(i => i.readOnly));
    assert.equal(await C.p.locator("#mn-text").count(), 0, "la libreta no se puede escribir");
    // Aunque se fuerce un cambio en la página, no se guarda: se deshace y avisa
    await C.p.evaluate(() => { state.mnodes.a.title = "Forzado"; save(); });
    await esperar(C.p, () => state.mnodes.a && state.mnodes.a.title === "Cinemática", null, { limite: 8000, que: "el cambio se deshace" });
    assert.equal((await apiLocal(C.p, "GET", "estado")).mnodes.a.title, "Cinemática");

    // ---- Bea coloca la rama dentro de un mapa suyo
    await apiLocal(B.p, "PUT", "mapas/mb", { title: "Mi mapa", color: "#7A5C99", notes: "", order: 1 });
    await apiLocal(B.p, "PUT", "nodos/mio", { map: "mb", parent: null, title: "Lo mío", x: 0, y: 0, notes: "" });
    await B.p.evaluate(() => recargarYa());
    await B.p.click(".mv-rama");
    const hB = B.p.locator("#compartirdlg");
    await hB.locator('[data-col="colocar"]').click();
    await hB.locator("#cmp-col-mapa").selectOption("mb");
    await hB.locator("#cmp-col-padre").selectOption("mio");
    await hB.locator('[data-col="hecho-colocar"]').click();
    await esperar(B.p, () => curMapId() === "mb" && mapLevel === "mio" && state.mnodes.r && state.mnodes.r.parent === "mio", null, { que: "la rama aparece dentro de «Lo mío»" });
    assert.ok(!(await B.p.evaluate(() => !!state.maps.mf)), "el mapa de la rama ya no se ve aparte");
    // Bea crea dentro (desde su mapa) y le llega a Ana
    await B.p.evaluate(() => { state.mnodes.b9 = { map: "mb", parent: "r", title: "Hecho en mi mapa", color: "", x: 0, y: 0, notes: "", mode: "", created: "" }; save(); });
    await llega(A.p, () => window.AscensoLocal.api("GET", "estado").then(e => e.mnodes.b9 && e.mnodes.b9.map === "mf"), null, "lo de Bea llega a Ana");

    // ---- Ana ve a los miembros, cambia el permiso de Bea y la quita
    await abrirNodo(A.p, "mf", "r");
    await A.p.click(".mv-rama");
    const hA = A.p.locator("#compartirdlg");
    await hA.locator('#cmp-miembros select').first().waitFor({ timeout: 15000 });
    assert.match(await hA.locator("#cmp-miembros").innerText(), /bea[\s\S]*carlos/i);
    await hA.locator('#cmp-miembros li', { hasText: /bea/i }).locator("select").selectOption("lector");
    await esperar(A.p, () => /Permiso cambiado/.test(document.getElementById("cmp-col-estado").textContent), null, { que: "permiso cambiado" });
    assert.equal(sim.bd.miembros.find(m => sim.bd.usuarios.get(m.user_id).email === "bea@ejemplo.com").rol, "lector");
    const quitar = hA.locator('#cmp-miembros li', { hasText: /bea/i }).locator("[data-col-quitar]");
    await quitar.click(); await quitar.click();
    await esperar(A.p, () => !/bea/i.test(document.getElementById("cmp-miembros").textContent), null, { que: "Bea ya no está" });
    for (const x of [A, B, C]) assert.deepEqual(x.errores, []);
  } finally { await nav.close(); await app.cerrar(); await sim.cerrar(); }
});

test("a la vez: quién está dentro, cambios en vivo y aviso al escribir en la misma libreta", async () => {
  const sim = await simuladorSupabase(), app = await servirAppConCuenta(sim), nav = await chromium.launch();
  try {
    const A = await persona(nav, app, sim, "ana@ejemplo.com");
    await apiLocal(A.p, "PUT", "config", { perfil: { nombre: "Ana Torres" } }).catch(() => {});
    await apiLocal(A.p, "PUT", "mapas/mf", { title: "Física", color: "#2E86AB", notes: "", order: 1 });
    await apiLocal(A.p, "PUT", "nodos/r", { map: "mf", parent: null, title: "Mecánica", x: 0, y: 0, notes: "" });
    await apiLocal(A.p, "PUT", "nodos/a", { map: "mf", parent: "r", title: "Cinemática", x: 0, y: 0, notes: "Primera versión" });
    await apiLocal(A.p, "PUT", "nodos/b", { map: "mf", parent: "r", title: "Dinámica", x: 120, y: 0, notes: "" });
    await alDia(A.p);
    const E = await S(A.p, "compartir", "mf", "r", { titulo: "Mecánica", color: "#2E86AB", nombre: "Ana Torres" });
    const enlace = await S(A.p, "crearInvitacion", E, "editor", { dias: 7 });
    const B = await persona(nav, app, sim, "bea@ejemplo.com");
    await apiLocal(B.p, "PUT", "config", { perfil: { nombre: "Bea" } }).catch(() => {});
    const inv = await B.p.evaluate(t => window.AscensoSync.leerEnlace(t), enlace);
    await S(B.p, "aceptarInvitacion", inv, "Bea");
    await llega(B.p, () => window.AscensoLocal.api("GET", "estado").then(e => !!(e.mnodes.a && e.mnodes.b)), null, "la rama llega a Bea");
    for (const x of [A, B]) { await x.p.reload(); await paginaLista(x.p); await alDia(x.p); }
    const abrirNodo = async (p, id) => { await p.evaluate(n => { showBoards(); setMap("mf"); irANodo(n); }, id); await p.waitForTimeout(300); };
    const escribir = async (p, texto) => {
      if (!await p.locator("#mn-text").count()) await p.click("#mn-md");
      await p.locator("#mn-text").click(); await p.keyboard.press("Control+End"); await p.keyboard.type(texto);
    };

    // ---- Las dos abren «Cinemática»; Bea escribe y Ana lo ve (en la libreta, en la píldora y en el mapa)
    await abrirNodo(A.p, "a"); await abrirNodo(B.p, "a");
    await esperar(A.p, () => /Bea tiene abierta esta libreta/.test(document.getElementById("mn-presentes").textContent), null, { limite: 15000, que: "Ana ve que Bea está en la libreta" });
    await escribir(B.p, " y Bea");
    await esperar(A.p, () => /Bea está escribiendo aquí/.test(document.getElementById("mn-presentes").textContent), null, { limite: 15000, que: "«Bea está escribiendo aquí»" });
    assert.equal(await A.p.locator(".mv-rama .mv-quien .pres-punto").first().innerText(), "B");
    if (process.env.CAPTURAS) await A.p.screenshot({ path: process.env.CAPTURAS + "/a-la-vez-escribiendo.png" });
    assert.ok(await A.p.evaluate(() => presentesPorNodo("mf", mapLevel).has("a")), "su inicial, en el nodo del mapa");
    await esperar(B.p, () => /Ana Torres tiene abierta esta libreta/.test(document.getElementById("mn-presentes").textContent), null, { limite: 15000, que: "Bea ve a Ana" });
    // Lo que va por el servidor está cifrado: ni nombres, ni nodos, ni lo que se hace
    assert.ok(sim.bd.difusiones.length > 0);
    const difundido = sim.bd.difusiones.join("\n");
    for (const t of ["Bea", "Ana Torres", "escrib", "nodo", '"a"']) assert.ok(!difundido.includes(t), "el servidor no ve «" + t + "» en la presencia");
    assert.ok(!sim.todoLoVisto().includes("Mecánica"));

    // ---- Sin escribir, la libreta de Ana se actualiza sola con lo de Bea
    await B.p.locator("#mn-text").blur();
    await esperar(A.p, () => /Primera versión y Bea/.test(document.getElementById("mn-md") ? document.getElementById("mn-md").textContent : ""), null, { limite: 15000, que: "la libreta de Ana se actualiza sola" });
    await esperar(A.p, () => !/escribiendo/.test(document.getElementById("mn-presentes").textContent), null, { limite: 15000, que: "Bea ya no escribe" });

    // ---- Ana escribe; mientras, llega un cambio de Bea a la misma libreta: aviso, sin pisar lo que escribe
    await escribir(A.p, " · Ana");
    await alDia(A.p);
    await llega(B.p, () => window.AscensoLocal.api("GET", "estado").then(e => /· Ana/.test(e.mnodes.a.notes)), null, "lo de Ana llega a Bea");
    await B.p.evaluate(() => refrescarDatos());
    await esperar(B.p, () => /· Ana/.test(state.mnodes.a.notes), null, { que: "Bea tiene lo de Ana" });
    await B.p.evaluate(() => { state.mnodes.a.notes = "Versión de Bea"; save(); });
    await A.p.locator(".mn-cambio").waitFor({ timeout: 15000 });
    assert.match(await A.p.locator(".mn-cambio").innerText(), /Bea ha cambiado esta libreta/);
    if (process.env.CAPTURAS) await A.p.screenshot({ path: process.env.CAPTURAS + "/a-la-vez-aviso.png" });
    assert.ok(await A.p.evaluate(() => document.activeElement && document.activeElement.id === "mn-text"), "Ana sigue escribiendo");
    assert.match(await A.p.locator("#mn-text").innerText(), /· Ana/);
    await A.p.click("[data-versuversion]");
    await esperar(A.p, () => state.mnodes.a.notes === "Versión de Bea" && /Versión de Bea/.test((document.getElementById("mn-md") || {}).textContent || ""), null, { que: "Ana ve la versión de Bea" });
    assert.equal(await A.p.locator(".mn-cambio").count(), 0);
    await alDia(A.p); await A.p.waitForTimeout(500);
    assert.equal((await apiLocal(A.p, "GET", "estado")).mnodes.a.notes, "Versión de Bea", "no se ha guardado encima lo que Ana escribía");
    assert.equal((await apiLocal(B.p, "GET", "estado")).mnodes.a.notes, "Versión de Bea");

    // ---- Un cambio en el mapa (otro nodo) se ve al momento
    await B.p.evaluate(() => { state.mnodes.b.title = "Dinámica de Bea"; save(); });
    await esperar(A.p, () => state.mnodes.b && state.mnodes.b.title === "Dinámica de Bea", null, { limite: 15000, que: "el mapa de Ana se redibuja" });

    // ---- Bea sale del mapa: Ana deja de verla
    await B.p.evaluate(() => showDay());
    await esperar(A.p, () => document.getElementById("mn-presentes").hidden && !document.querySelector(".mv-rama .mv-quien"), null, { limite: 15000, que: "Bea ya no está" });
    for (const x of [A, B]) assert.deepEqual(x.errores, []);
  } finally { await nav.close(); await app.cerrar(); await sim.cerrar(); }
});

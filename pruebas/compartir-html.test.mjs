// Compartir una rama como copia en HTML: todo lo de la rama (y nada más), con imágenes, fórmulas y diagramas
// incrustados, sin scripts ni nada externo.
import test from "node:test";
import assert from "node:assert/strict";
import { servirApp, chromium, abrirConDatos, apiLocal, esperar, paginaLista, PNG_1X1 } from "./util.mjs";

test("compartir una rama: copia en HTML autónoma y segura", async () => {
  // Con un idioma UTF-8: sin él, Chromium cambia los nombres con tildes por «download»
  const app = await servirApp(), nav = await chromium.launch({ env: { ...process.env, LANG: "C.UTF-8" } });
  try {
    const ctx = await nav.newContext({ viewport: { width: 1280, height: 860 }, acceptDownloads: true });
    const { pagina: p } = await abrirConDatos(nav, app, { viewport: { width: 1280, height: 860 } });
    const errores = []; p.on("pageerror", e => errores.push(String(e)));
    // Un mapa: Raíz › (Hijo A › Nieto), (Hijo B); y un nodo «Fuera» que no es de la rama
    await apiLocal(p, "PUT", "adjuntos/fotoA", { tipo: "image/png", ancho: 1, alto: 1, datos: PNG_1X1 });
    await apiLocal(p, "PUT", "mapas/mc", { title: "Física", color: "#2E86AB", notes: "Notas del mapa", order: 5 });
    const nodo = (id, d) => apiLocal(p, "PUT", "nodos/" + id, { map: "mc", x: 0, y: 0, notes: "", ...d });
    await nodo("r", { title: "Mecánica", parent: null, x: 0, y: 0, notes: "Introducción <script>alert(1)</script> y [enlace](javascript:alert(1))" });
    await nodo("fuera", { title: "Óptica", parent: null, x: 300, y: 0, notes: "No debe salir" });
    await nodo("a", { title: "Cinemática", parent: "r", x: 0, y: 0, notes: "Velocidad $v=\\frac{dx}{dt}$\n\n$$\nE = mc^2\n$$\n\n![Una foto](imagen:fotoA)\n\n- [x] Hecho\n- [ ] Pendiente" });
    await nodo("b", { title: "Dinámica", parent: "r", x: 200, y: 100, notes: "```mermaid\nflowchart LR\n  A[Fuerza] --> B[Aceleración]\n```" });
    await nodo("n", { title: "Movimiento circular", parent: "a", x: 0, y: 0, notes: "Texto del nieto" });
    await p.reload(); await paginaLista(p);
    assert.ok(await p.evaluate(() => !!state.mnodes.n), "los nodos sembrados están");

    // La hoja «Compartir» desde la libreta del nodo
    await p.evaluate(() => { showBoards(); setMap("mc"); selectOnly("r"); selectionChanged(); }); await p.waitForTimeout(300);
    await p.click("[data-mcompartir]");
    await p.locator("#compartirdlg[open]").waitFor();
    assert.match(await p.locator(".cmp-que").innerText(), /4 nodos · 1 imagen/);

    const html = await p.evaluate(() => AscensoCompartir.html("mc", "r"));
    for (const t of ["Mecánica", "Cinemática", "Dinámica", "Movimiento circular", "Texto del nieto"]) assert.ok(html.includes(t), "incluye " + t);
    assert.ok(!html.includes("Óptica") && !html.includes("No debe salir"), "nada de fuera de la rama");
    assert.ok(!/<script/i.test(html), "sin scripts");
    assert.ok(!/\son\w+\s*=/i.test(html), "sin manejadores on…");
    assert.ok(!/(href|src)="\s*javascript:/i.test(html), "sin enlaces javascript:");
    assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"), "el texto se escapa");
    assert.match(html, /Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"/);
    assert.match(html, /<img src="data:image\/png;base64,[^"]+" alt="Una foto"/, "la imagen va incrustada");
    assert.match(html, /<math/, "las fórmulas en MathML");
    assert.match(html, /<svg[^>]*>[\s\S]*Fuerza/, "el diagrama dibujado en SVG");
    assert.match(html, /class="dibujo"><img src="data:image\/png/, "el dibujo del mapa");
    assert.match(html, /☑[\s\S]*Hecho[\s\S]*☐[\s\S]*Pendiente/, "las casillas");
    assert.match(html, /href="#n-n"/, "índice con enlaces");
    assert.ok(!/data-line|contenteditable|<button|<input/.test(html), "sin restos de la app");

    // Mapa entero: también «Óptica» y las notas del mapa
    const todo = await p.evaluate(() => AscensoCompartir.html("mc", null));
    assert.ok(todo.includes("Óptica") && todo.includes("Notas del mapa"));

    // Se abre sin conexión ni peticiones, sin errores
    const lector = await ctx.newPage(); const peticiones = [], errL = [];
    lector.on("request", r => { if (!r.url().startsWith("data:") && r.url() !== "about:blank") peticiones.push(r.url()); });
    lector.on("pageerror", e => errL.push(String(e))); lector.on("console", m => { if (m.type() === "error") errL.push(m.text()); });
    await lector.setContent(html); await lector.waitForTimeout(300);
    assert.deepEqual(peticiones, []); assert.deepEqual(errL, []);
    assert.equal(await lector.locator("h1").innerText(), "Mecánica");
    assert.equal(await lector.locator("img[alt='Una foto']").evaluate(i => i.naturalWidth), 1);

    // El botón descarga el archivo (en el ordenador)
    const [descarga] = await Promise.all([p.waitForEvent("download"), p.click("[data-cmp-copia]")]);
    assert.equal(descarga.suggestedFilename(), "Mecánica · Ascenso.html");
    await esperar(p, () => document.getElementById("cmp-estado").textContent.includes("Descargas"), null, { que: "avisa de la descarga" });
    // Y desde el ⋯ del mapa, el mapa entero
    await p.keyboard.press("Escape");
    await p.click('[data-menu="map"]'); await p.click('.bmenu [data-mcompartir=""]');
    await p.locator("#compartirdlg[open]").waitFor();
    assert.match(await p.locator(".cmp-que").innerText(), /El mapa entero: 5 nodos/);
    assert.deepEqual(errores, []);
  } finally { await nav.close(); await app.cerrar(); }
});

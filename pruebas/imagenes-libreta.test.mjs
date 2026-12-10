// Imágenes en las libretas del mapa: tantas como se quiera en la misma franja, con el texto en el hueco libre más
// ancho, y el texto sin estorbar para manejarlas (seleccionar, ver sus opciones, quitarlas de una en una).
import test from "node:test";
import assert from "node:assert/strict";
import { servirApp, chromium, devices, abrirConDatos, esperar } from "./util.mjs";

const TEXTO = Array.from({ length: 14 }, (_, i) => `Línea ${i + 1} de texto, lo bastante larga como para ocupar varias líneas al lado de las imágenes`).join("\n");
// Crea cuatro imágenes de colores (de verdad, con su tamaño), pone los apuntes en un nodo y abre su libreta
async function preparar(p, notas, modo = "") {
  return p.evaluate(async ([notas, modo]) => {
    for (const [id, w, h, col] of [["i1", 300, 200, "#c55"], ["i2", 240, 240, "#5a5"], ["i3", 200, 300, "#55c"], ["i4", 260, 180, "#cc5"]]) {
      const cv = document.createElement("canvas"); cv.width = w; cv.height = h; const c = cv.getContext("2d"); c.fillStyle = col; c.fillRect(0, 0, w, h);
      await api("PUT", "adjuntos/" + id, { tipo: "image/png", ancho: w, alto: h, datos: cv.toDataURL("image/png").split(",")[1] });
      attMeta[id] = { t: "image/png", w, h };
    }
    const id = Object.keys(state.mnodes).find(i => state.mnodes[i].map === "m1" && !state.mnodes[i].parent);
    state.mnodes[id].notes = notas; state.mnodes[id].mode = modo; save();
    showBoards(); setMap("m1"); irANodo(id); return id;
  }, [notas, modo]);
}
const notas = (p, id) => p.evaluate(i => state.mnodes[i].notes, id);
const lineaImg = (p, id) => p.evaluate(i => state.mnodes[i].notes.split("\n").find(l => isImgLine(l)) || "", id);
// Cajas (en pantalla) de los lados de la primera franja y de las líneas de texto que la siguen
async function medidas(p) {
  return p.evaluate(() => {
    const el = NP.el, a = el.querySelector(".ln-img"), fs = [...a.querySelectorAll(":scope > .mi-float")].map(f => f.getBoundingClientRect());
    const txt = [];
    for (const n of el.querySelectorAll(el.id === "mn-text" ? ":scope > .ln, :scope > [data-t]" : "[data-line]")) {
      if (n.classList.contains("ln-img") || !/Línea/.test(n.textContent)) continue;
      const r = document.createRange(); r.selectNodeContents(n);
      for (const q of r.getClientRects()) if (q.width > 2) txt.push({ l: q.left, r: q.right, t: q.top, b: q.bottom });
    }
    return { fs: fs.map(r => ({ l: r.left, r: r.right, t: r.top, b: r.bottom })), txt, el: el.getBoundingClientRect().toJSON() };
  });
}
// El texto que está a la altura de la franja va entre sus dos lados (en el hueco), nunca encima de una imagen
function textoEnElHueco(m) {
  const [izq, der] = m.fs, alto = Math.min(izq.b, der.b);
  const alLado = m.txt.filter(t => t.t < alto - 4);
  assert.ok(alLado.length >= 2, "hay texto al lado de las imágenes");
  for (const t of alLado) assert.ok(t.l >= izq.r - 1 && t.r <= der.l + 1, `el texto (${Math.round(t.l)}–${Math.round(t.r)}) va en el hueco (${Math.round(izq.r)}–${Math.round(der.l)})`);
}

test("varias imágenes en la misma franja: el texto va en el hueco libre más ancho, también en medio", async () => {
  const app = await servirApp(), nav = await chromium.launch();
  try {
    const { pagina: p } = await abrirConDatos(nav, app, { viewport: { width: 1280, height: 860 } });
    const errores = []; p.on("pageerror", e => errores.push(String(e)));
    // Tres imágenes: dos a la izquierda y una a la derecha; el hueco más ancho queda entre la segunda y la tercera
    const fila = "![a](imagen:i1|w=0.22,x=0) ![b](imagen:i2|w=0.18,x=0.25) ![c](imagen:i3|w=0.15,x=0.85)";
    const id = await preparar(p, "Arriba\n" + fila + "\n" + TEXTO);
    await p.locator("#mn-md .mi-cell img").nth(2).waitFor();
    let m = await medidas(p);
    assert.equal(m.fs.length, 2, "un lado a cada lado del hueco");
    textoEnElHueco(m);
    if (process.env.CAPTURAS) await p.screenshot({ path: process.env.CAPTURAS + "/imagenes-hueco.png" });
    // Igual al escribir (MD)…
    await p.click("#mn-md [data-line='5']"); await p.locator("#mn-text").waitFor();
    textoEnElHueco(await medidas(p));
    // … y en modo Texto
    await p.evaluate(() => document.activeElement.blur());
    await preparar(p, "Arriba\n" + fila + "\n" + TEXTO, "texto");
    await p.locator("#mn-text.mn-rico .mi-cell img").nth(2).waitFor();
    textoEnElHueco(await medidas(p));
    // Si las imágenes no dejan un hueco suficiente, la franja ocupa todo el ancho y el texto va debajo
    await preparar(p, "Arriba\n![a](imagen:i1|w=0.48,x=0) ![b](imagen:i2|w=0.48,x=0.52)\n" + TEXTO);
    await p.locator("#mn-md .mi-cell img").nth(1).waitFor();
    m = await medidas(p);
    assert.equal(m.fs.length, 1);
    assert.ok(m.txt.every(t => t.t >= m.fs[0].b - 1), "el texto, debajo");
    assert.deepEqual(errores, []);
  } finally { await nav.close(); await app.cerrar(); }
});

test("poner imágenes junto a otras: arrastrándolas o pegándolas sobre la franja, sin montarse", async () => {
  const app = await servirApp(), nav = await chromium.launch();
  try {
    const { pagina: p } = await abrirConDatos(nav, app, { viewport: { width: 1280, height: 860 } });
    const errores = []; p.on("pageerror", e => errores.push(String(e)));
    const id = await preparar(p, "Arriba\n![a](imagen:i1|w=0.25,x=0) ![b](imagen:i2|w=0.2,x=0.8)\nTexto\n\n\n\n\n\n\n\n![d](imagen:i4|w=0.2,x=0)\nFinal");
    await p.locator("#mn-md .mi-cell img").nth(2).waitFor();
    const caja = sel => p.locator(sel).boundingBox();
    const arrastrar = async (desde, x, y) => {
      const b = await desde.boundingBox(); await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down();
      for (let i = 1; i <= 12; i++) await p.mouse.move(b.x + b.width / 2 + (x - b.x - b.width / 2) * i / 12, b.y + b.height / 2 + (y - b.y - b.height / 2) * i / 12);
      await p.waitForTimeout(80); await p.mouse.up(); await p.waitForTimeout(250);
    };
    // La cuarta imagen, soltada a la altura de la franja y en su hueco: se une a ella
    const md = await caja("#mn-md"), f1 = await caja("#mn-md .ln-img .mi-cell >> nth=0");
    const d = p.locator("#mn-md .mi-cell", { has: p.locator('img[data-adj="i4"]') });
    await arrastrar(d, md.x + md.width * 0.5, f1.y + f1.height / 2);
    let l = await lineaImg(p, id);
    for (const i of ["i1", "i2", "i4"]) assert.ok(l.includes("imagen:" + i), "la franja tiene " + i);
    assert.equal((await notas(p, id)).split("\n").filter(x => x.includes("imagen:")).length, 1, "ya no hay otra línea de imagen");
    assert.equal((l.match(/imagen:/g) || []).length, 3);
    // Pegar con la franja seleccionada: la nueva se suma a ella (en un hueco libre)
    await p.click('#mn-md img[data-adj="i1"]'); await p.keyboard.press("Escape");          // (cierra la vista en grande)
    assert.equal(await p.locator(".mi-cell.sel").count(), 1, "un clic la deja seleccionada");
    await p.evaluate(() => { const cv = document.createElement("canvas"); cv.width = 120; cv.height = 90; const c = cv.getContext("2d"); c.fillStyle = "#c7c"; c.fillRect(0, 0, 120, 90);
      return new Promise(ok => cv.toBlob(b => ok(addImagesToNote([new File([b], "x.png", { type: "image/png" })], { fila: filaSeleccionada() })), "image/png")); });
    await esperar(p, i => (state.mnodes[i].notes.split("\n").find(l => isImgLine(l)).match(/imagen:/g) || []).length === 4, id, { que: "la pegada va a la franja" });
    // Ninguna se monta sobre otra
    const cajas = await p.locator("#mn-md .ln-img .mi-cell").evaluateAll(cs => cs.map(c => c.getBoundingClientRect().toJSON()));
    for (let i = 0; i < cajas.length; i++) for (let j = i + 1; j < cajas.length; j++)
      assert.ok(cajas[i].right <= cajas[j].left + 1 || cajas[j].right <= cajas[i].left + 1, "sin solaparse");
    // Soltar una encima de otra: va al hueco libre más cercano, sin montarse
    await arrastrar(p.locator('#mn-md .mi-cell:has(img[data-adj="i4"])'), (await caja('#mn-md img[data-adj="i1"]')).x + 20, f1.y + f1.height / 2);
    const cajas2 = await p.locator("#mn-md .ln-img .mi-cell").evaluateAll(cs => cs.map(c => c.getBoundingClientRect().toJSON()));
    assert.equal(cajas2.length, 4);
    for (let i = 0; i < cajas2.length; i++) for (let j = i + 1; j < cajas2.length; j++)
      assert.ok(cajas2[i].right <= cajas2[j].left + 1 || cajas2[j].right <= cajas2[i].left + 1, "sin solaparse tras soltarla encima");
    if (process.env.CAPTURAS) await p.screenshot({ path: process.env.CAPTURAS + "/imagenes-fila.png" });
    assert.deepEqual(errores, []);
  } finally { await nav.close(); await app.cerrar(); }
});

test("el texto no estorba: Retroceso selecciona la imagen y la siguiente pulsación quita solo esa", async () => {
  const app = await servirApp(), nav = await chromium.launch();
  try {
    const { pagina: p } = await abrirConDatos(nav, app, { viewport: { width: 1280, height: 860 } });
    const errores = []; p.on("pageerror", e => errores.push(String(e)));
    for (const modo of ["", "texto"]) {
      const antes = "Arriba\n![a](imagen:i1|w=0.25,x=0) ![b](imagen:i2|w=0.2,x=0.3)\nJusto debajo\nMás";
      const id = await preparar(p, antes, modo);
      if (!modo) { await p.locator("#mn-md .mi-cell img").nth(1).waitFor(); await p.click("#mn-md [data-line='3']"); }
      await p.locator("#mn-text .mi-cell img").nth(1).waitFor();
      // El cursor al principio de «Justo debajo»
      await p.evaluate(() => { const el = NP.el; el.focus();
        const b = [...el.children].find(n => n.textContent === "Justo debajo"), r = document.createRange();
        r.setStart(b.firstChild && b.firstChild.nodeType === 3 ? b.firstChild : b, 0); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r); });
      await p.keyboard.press("Backspace");
      assert.equal(await p.locator(".mi-cell.sel").count(), 1, "se selecciona la imagen de al lado (" + (modo || "md") + ")");
      assert.equal(await p.locator(".mi-cell.sel img").getAttribute("data-adj"), "i2", "la más cercana: la última de la franja");
      await p.waitForTimeout(800);
      assert.equal(await notas(p, id), antes, "todavía no se ha borrado nada");
      await p.keyboard.press("Backspace");
      await esperar(p, i => !state.mnodes[i].notes.includes("i2"), id, { que: "se quita la imagen" });
      const despues = await notas(p, id);
      assert.match(despues, /imagen:i1/, "la otra sigue");
      assert.match(despues, /Arriba\n.*imagen:i1.*\nJusto debajo\nMás$/, "el texto, intacto");
      // «Deshacer» la devuelve
      await p.click(".mv-toast button");
      await esperar(p, i => state.mnodes[i].notes.includes("i2"), id, { que: "Deshacer la devuelve" });
      await p.evaluate(() => document.activeElement && document.activeElement.blur && document.activeElement.blur());
    }
    assert.deepEqual(errores, []);
  } finally { await nav.close(); await app.cerrar(); }
});

test("en el móvil: un toque selecciona la imagen, se ven sus opciones encima del texto y × la quita", async () => {
  const app = await servirApp(), nav = await chromium.launch();
  try {
    const { pagina: p } = await abrirConDatos(nav, app, { ...devices["Pixel 7"] });
    const errores = []; p.on("pageerror", e => errores.push(String(e)));
    const id = await preparar(p, "Arriba\n![a](imagen:i1|w=0.3,x=0) ![b](imagen:i2|w=0.3,x=0.7)\n" + TEXTO);
    const img = p.locator('#mv-note img[data-adj="i2"]');
    await img.waitFor(); await img.scrollIntoViewIfNeeded();
    await img.tap();
    assert.equal(await p.locator(".lbx").count(), 0, "el primer toque no la amplía");
    const cel = p.locator(".mi-cell.sel"); assert.equal(await cel.count(), 1);
    await esperar(p, () => getComputedStyle(document.querySelector(".mi-cell.sel .mi-tb")).opacity === "1", null, { que: "su barra, a la vista" });
    // Ni la barra ni la esquina quedan tapadas por el texto
    for (const s of [".mi-tb [data-idel]", ".mi-tb [data-icap]", ".mi-rs"]) {
      const b = await cel.locator(s).boundingBox();
      assert.ok(await p.evaluate(([x, y, s]) => { const e = document.elementFromPoint(x, y); return !!e && !!e.closest(".mi-cell.sel") && !!e.closest(s); }, [b.x + b.width / 2, b.y + b.height / 2, s]), s + " se puede tocar");
    }
    if (process.env.CAPTURAS) await p.screenshot({ path: process.env.CAPTURAS + "/imagenes-movil.png" });
    await img.tap();
    await p.locator(".lbx").waitFor(); await p.click(".lbx-x");
    await cel.locator("[data-idel]").tap();
    await esperar(p, i => !state.mnodes[i].notes.includes("i2") && state.mnodes[i].notes.includes("i1"), id, { que: "× quita solo esa" });
    assert.deepEqual(errores, []);
  } finally { await nav.close(); await app.cerrar(); }
});

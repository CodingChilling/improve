// Compartir una rama de un mapa (un nodo y todo lo que cuelga de él, o el mapa entero).
//
// «Enviar una copia»: un único archivo HTML para leer, sin scripts y sin nada externo (se abre en cualquier navegador
// o móvil y se imprime a PDF): el dibujo de cada nivel de la rama, un índice y la libreta de cada nodo con sus
// imágenes, fórmulas (MathML) y diagramas (SVG) ya dibujados. Todo el texto pasa por mdRender, que lo escapa.
//
// Usa las funciones de ascenso.js (state, mdRender, dibujarNivel, childrenIndex, loadLib…), que son globales.
"use strict";
window.AscensoCompartir=(()=>{
  const MAX_LADO=1600;                       // las imágenes más grandes se reducen a este lado mayor

  // ---------------------------------------------------------------- la rama
  // raiz: id de un nodo, o null para el mapa entero (todos los nodos de primer nivel)
  function rama(mid,raiz){
    const ch=childrenIndex();
    const enLectura=(a,b)=>(a[1].y??0)-(b[1].y??0)||(a[1].x??0)-(b[1].x??0)||a[1].title.localeCompare(b[1].title,"es");
    const hijos=id=>(ch[id]||[]).map(k=>[k,state.mnodes[k]]).filter(([,n])=>n&&n.map===mid).sort(enLectura).map(([k])=>k);
    const primeros=raiz?[raiz]:Object.entries(state.mnodes).filter(([,n])=>n.map===mid&&!n.parent).sort(enLectura).map(([k])=>k);
    const ids=[]; const pila=[...primeros].reverse();
    while(pila.length){ const id=pila.pop(); ids.push(id); pila.push(...hijos(id).reverse()); }
    return {ids, primeros, hijos};
  }
  const cuenta=(mid,raiz)=>{ const r=rama(mid,raiz); let imgs=0; for(const id of r.ids) imgs+=countImages(state.mnodes[id].notes||"");
    if(!raiz) imgs+=countImages(state.maps[mid].notes||""); return {nodos:r.ids.length, imagenes:imgs}; };

  // ---------------------------------------------------------------- piezas
  const aDataURL=blob=>new Promise((ok,ko)=>{ const r=new FileReader(); r.onload=()=>ok(r.result); r.onerror=ko; r.readAsDataURL(blob); });
  async function blobImagen(id){
    if(window.AscensoLocal&&AscensoLocal.blobAdjunto) return AscensoLocal.blobAdjunto(id);
    const u=imgURL(id); if(!u) return null;
    const r=await fetch(u); return r.ok?await r.blob():null;
  }
  // Una imagen como data: (reducida si es muy grande o pesa mucho)
  async function imagenIncrustada(id){
    try{
      const b=await blobImagen(id); if(!b) return null;
      let bmp=null; try{ bmp=await createImageBitmap(b); }catch(e){}
      if(!bmp) return null;
      const lado=Math.max(bmp.width,bmp.height);
      if(lado<=MAX_LADO&&b.size<=1500000&&/^image\/(png|jpeg|webp|gif)$/.test(b.type)){ bmp.close&&bmp.close(); return await aDataURL(b); }
      const f=Math.min(1,MAX_LADO/lado), cv=document.createElement("canvas");
      cv.width=Math.round(bmp.width*f); cv.height=Math.round(bmp.height*f);
      cv.getContext("2d").drawImage(bmp,0,0,cv.width,cv.height); bmp.close&&bmp.close();
      let u=cv.toDataURL("image/webp",0.85); if(!u.startsWith("data:image/webp")) u=cv.toDataURL("image/jpeg",0.85);
      return u;
    }catch(e){ return null; }
  }
  // Diagramas, siempre con los colores claros (se leen bien sobre cualquier fondo, en su recuadro)
  let nDiag=0;
  async function diagramaSVG(src){
    await loadLib("mermaid");
    const hacer=async()=>{
      mermaid.initialize({startOnLoad:false, securityLevel:"strict", suppressErrorRendering:true, theme:"base", themeVariables:temaMermaid(false),
        fontFamily:"system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"});
      mermaidTheme=null;                      // la libreta vuelve a poner su tema la próxima vez que dibuje
      const id="cmp-mmd"+(++nDiag);
      try{
        let usar=src;
        try{ await mermaid.parse(src); }catch(e1){ const rep=repararMermaid(src); if(rep===src) throw e1; await mermaid.parse(rep); usar=rep; }
        return (await mermaid.render(id,usar)).svg;
      }catch(e){ return null; }
      finally{ for(const k of [id,"d"+id,"i"+id]){ const x=document.getElementById(k); if(x) x.remove(); } }
    };
    const p=colaMermaid.then(hacer,hacer); colaMermaid=p.catch(()=>{}); return p;
  }
  function formula(tex,bloque){
    try{ return katex.renderToString(tex,{output:"mathml", displayMode:bloque, throwOnError:false, strict:"ignore", trust:false}); }
    catch(e){ return `<code>${esc(tex)}</code>`; }
  }

  // Una libreta: el HTML de mdRender, sin lo que solo sirve dentro de la app y con lo rico ya dibujado
  async function libreta(md){
    if(!String(md||"").trim()) return "";
    const t=document.createElement("template"); t.innerHTML=mdRender(md);
    const r=t.content;
    if(r.querySelector(".mn-math,.mn-im")) await loadLib("katex");
    for(const n of r.querySelectorAll(".mn-math")){ const d=document.createElement("div"); d.className="formula"; d.innerHTML=formula(n.dataset.tex||"",true); n.replaceWith(d); }
    for(const n of r.querySelectorAll(".mn-im")){ const s=document.createElement("span"); s.innerHTML=formula(n.dataset.tex||"",false); n.replaceWith(s); }
    for(const n of r.querySelectorAll(".mn-mermaid")){
      const svg=await diagramaSVG(n.dataset.src||""), d=document.createElement("div"); d.className="diagrama";
      if(svg) d.innerHTML=svg; else { const pre=document.createElement("pre"); pre.textContent=n.dataset.src||""; d.appendChild(pre); }
      n.replaceWith(d);
    }
    for(const n of r.querySelectorAll(".ln-img")){
      const fila=document.createElement("div"); fila.className="imagenes";
      // Las imágenes de una franja, en el orden en que se ven (de izquierda a derecha) y con su ancho
      const refs=imgRefs(n.dataset.src||""), conSitio=refs.some(r=>r.x!=null);
      if(conSitio) refs.sort((a,b)=>(a.x??0)-(b.x??0));
      for(const ref of refs){
        const src=await imagenIncrustada(ref.id), f=document.createElement("figure");
        if(ref.w!=null&&ref.w<0.999) f.style.width=Math.round(ref.w*100)+"%";
        if(conSitio&&ref===refs[0]&&ref.x>0.02) f.style.marginLeft=Math.round(ref.x*100)+"%";
        if(src){ const im=document.createElement("img"); im.src=src; im.alt=ref.cap||""; f.appendChild(im); }
        else { const p=document.createElement("p"); p.className="sin-imagen"; p.textContent="(imagen no disponible)"; f.appendChild(p); }
        if(ref.cap){ const c=document.createElement("figcaption"); c.textContent=ref.cap; f.appendChild(c); }
        fila.appendChild(f);
      }
      n.replaceWith(fila);
    }
    for(const n of r.querySelectorAll("li.mn-ck")){
      const cb=n.querySelector("input"); const m=document.createElement("span"); m.className="casilla"; m.textContent=cb&&cb.checked?"☑":"☐";
      if(cb) cb.replaceWith(m);
    }
    for(const n of r.querySelectorAll(".mn-copy,.hx-rail,.mn-fence.end,.mn-empty")) n.remove();
    for(const n of r.querySelectorAll(".gap")){ const p=document.createElement("div"); p.className="hueco"; n.replaceWith(p); }
    limpiar(r);
    const d=document.createElement("div"); d.appendChild(r); return d.innerHTML;
  }
  // Por si acaso: fuera scripts, marcos, manejadores on… y enlaces que no sean http(s)/mailto, y los datos de la app
  function limpiar(raiz){
    for(const n of raiz.querySelectorAll("script,iframe,object,embed,link,meta,base,form,input,button,textarea,select")) n.remove();
    for(const el of raiz.querySelectorAll("*")){
      for(const a of [...el.attributes]){
        const k=a.name.toLowerCase();
        if(k.startsWith("on")||k==="contenteditable"||k==="tabindex"||k.startsWith("data-")) el.removeAttribute(a.name);
        else if((k==="href"||k==="xlink:href")&&!/^(https?:|mailto:|#)/i.test(a.value.trim())) el.removeAttribute(a.name);
        else if(k==="src"&&!/^data:image\//i.test(a.value.trim())) el.removeAttribute(a.name);
      }
    }
  }
  async function dibujo(mid,nivel){
    try{ const cv=dibujarNivel(mid,nivel); if(!cv) return "";
      return `<figure class="dibujo"><img src="${cv.toDataURL("image/png")}" alt="${esc("Dibujo de "+cv.ruta[cv.ruta.length-1])}"></figure>`; }
    catch(e){ return ""; }
  }

  // ---------------------------------------------------------------- el documento
  async function html(mid,raiz){
    const m=state.maps[mid], R=rama(mid,raiz), ids=new Set(R.ids);
    const titulo=raiz?state.mnodes[raiz].title:m.title;
    const ruta=raiz?[m.title,...rutaNivel(state.mnodes[raiz].parent).map(id=>state.mnodes[id].title)]:[];
    const fecha=new Date().toLocaleDateString("es-ES",{day:"numeric",month:"long",year:"numeric"});
    const color=n=>n.color||m.color;
    const indice=lista=>lista.length?`<ul>${lista.map(id=>{ const n=state.mnodes[id];
      return `<li><a href="#n-${id}"><i style="background:${color(n)}"></i>${esc(n.title)}</a>${indice(R.hijos(id))}</li>`; }).join("")}</ul>`:"";
    async function seccion(id,prof){
      const n=state.mnodes[id], hs=R.hijos(id), h=Math.min(6,prof+1);
      let s=`<section class="nodo" id="n-${id}" style="--c:${color(n)}"><h${h}><i></i>${esc(n.title)}</h${h}>`;
      const nota=await libreta(n.notes); if(nota) s+=`<div class="libreta">${nota}</div>`;
      if(hs.length){
        // (el dibujo del nivel de la raíz ya va arriba del todo)
        s+=`<details open><summary>${hs.length} ${hs.length===1?"nodo dentro":"nodos dentro"}</summary>`+(id===raiz?"":await dibujo(mid,id));
        for(const k of hs) s+=await seccion(k,prof+1);
        s+=`</details>`;
      }
      return s+`</section>`;
    }
    let cuerpo="";
    if(raiz) cuerpo=await seccion(raiz,1);
    else { const intro=await libreta(m.notes); if(intro) cuerpo+=`<div class="libreta intro">${intro}</div>`; for(const id of R.primeros) cuerpo+=await seccion(id,1); }
    // Dibujo de arriba: el nivel de dentro de la raíz (sus hijos); del mapa entero, su primer nivel
    const arriba=await dibujo(mid,raiz||null);
    const n=R.ids.length;
    return `<!doctype html>
<html lang="es"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="generator" content="Ascenso">
<title>${esc(titulo)}</title>
<style>${ESTILO.replace(/--acento:[^;]*/,"--acento:"+m.color)}</style></head>
<body><main>
<header><p class="ruta">${ruta.length?esc(ruta.join(" › "))+" › ":""}${raiz?"":"Mapa"}</p><h1>${esc(titulo)}</h1>
<p class="meta">${n} ${n===1?"nodo":"nodos"} · ${esc(fecha)} · Compartido desde Ascenso</p></header>
${arriba}
${n>1?`<nav class="indice" aria-label="Índice"><h2>Índice</h2>${raiz?indice([raiz]):indice(R.primeros)}</nav>`:""}
${cuerpo}
<footer>Copia para leer de «${esc(titulo)}», hecha con Ascenso el ${esc(fecha)}.</footer>
</main></body></html>`;
  }
  const ESTILO=`
:root{--acento:#9a6b2f;--fondo:#f6f4ef;--papel:#fff;--tinta:#1f2a2e;--suave:#5d6a6d;--linea:#d9dcd7;--blando:#eef0ec;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--fondo:#171c1f;--papel:#20272a;--tinta:#e8ecea;--suave:#9aa6a8;--linea:#354045;--blando:#2a3236}}
*{box-sizing:border-box}
body{margin:0;background:var(--fondo);color:var(--tinta);font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-text-size-adjust:100%}
main{max-width:860px;margin:0 auto;padding:32px 20px 60px}
h1,h2,h3,h4,h5,h6{font-family:Georgia,"Iowan Old Style","Times New Roman",serif;line-height:1.25;margin:1.2em 0 .4em}
h1{font-size:2.2rem;margin:.1em 0 .2em}
header .ruta,header .meta,footer{color:var(--suave);font-size:.9rem;margin:0}
header{border-bottom:3px solid var(--acento);padding-bottom:14px;margin-bottom:22px}
.dibujo{margin:18px 0;padding:0;background:var(--papel);border:1px solid var(--linea);border-radius:14px;overflow:auto}
.dibujo img{display:block;width:100%;height:auto}
.indice{background:var(--papel);border:1px solid var(--linea);border-radius:14px;padding:6px 20px 14px;margin:22px 0}
.indice h2{font-size:1.1rem;margin:.6em 0 .3em}
.indice ul{list-style:none;margin:0;padding-left:1.1em}.indice>ul{padding-left:0}
.indice li{margin:.2em 0}.indice a{color:inherit;text-decoration:none}.indice a:hover{text-decoration:underline}
.indice i,section.nodo>h2 i,section.nodo>h3 i,section.nodo>h4 i,section.nodo>h5 i,section.nodo>h6 i{display:inline-block;width:.6em;height:.6em;border-radius:50%;margin-right:.5em;vertical-align:.1em;background:var(--c,var(--acento))}
section.nodo{margin:10px 0 0;padding-left:14px;border-left:2px solid color-mix(in srgb,var(--c) 45%,transparent);scroll-margin-top:12px}
details>summary{cursor:pointer;color:var(--suave);font-size:.85rem;margin:8px 0;list-style-position:inside}
.libreta{background:var(--papel);border:1px solid var(--linea);border-radius:12px;padding:6px 18px;margin:6px 0 10px;overflow-wrap:anywhere}
.libreta p{margin:.5em 0}.libreta .hueco{height:.6em}
.libreta ul{padding-left:0;list-style:none;margin:.4em 0}
.libreta li{padding-left:calc(1.3em + var(--d,0) * 1.3em);position:relative;margin:.15em 0}
.libreta li.mn-uli::before{content:"•";position:absolute;left:calc(.3em + var(--d,0) * 1.3em);color:var(--suave)}
.libreta li .mn-num{position:absolute;left:calc(var(--d,0) * 1.3em);color:var(--suave);font-variant-numeric:tabular-nums}
.libreta li.mn-oli{padding-left:calc(1.8em + var(--d,0) * 1.3em)}
.libreta li.mn-ck{padding-left:calc(1.5em + var(--d,0) * 1.3em)}
.libreta .casilla{position:absolute;left:calc(var(--d,0) * 1.3em)}
.libreta .done{text-decoration:line-through;color:var(--suave)}
.libreta blockquote{margin:.6em 0;padding:.2em 0 .2em 1em;border-left:3px solid var(--acento);color:var(--suave)}
.libreta hr{border:0;border-top:1px solid var(--linea);margin:1em 0}
.libreta a{color:var(--acento)}
.libreta code,.libreta pre{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:.88em}
.libreta code{background:var(--blando);padding:.05em .3em;border-radius:4px}
.mn-code{background:var(--blando);border-radius:10px;margin:.6em 0;overflow:auto}
.mn-fence{font-size:.75rem;color:var(--suave);padding:6px 12px 0}
.mn-code pre{margin:0;padding:6px 12px 10px;white-space:pre}
.mn-table{overflow:auto;margin:.6em 0}.mn-table table{border-collapse:collapse;min-width:50%}
.mn-table th,.mn-table td{border:1px solid var(--linea);padding:4px 10px}.mn-table th{background:var(--blando)}
.formula{overflow-x:auto;margin:.6em 0;text-align:center}
math{font-size:1.1em}
.diagrama{background:#f4f5f4;border-radius:10px;padding:10px;margin:.6em 0;overflow:auto;text-align:center;color:#1f2a2e}
.diagrama svg{max-width:100%;height:auto}
.imagenes{display:flex;flex-wrap:wrap;gap:10px;margin:.6em 0}
.imagenes figure{margin:0;flex:1 1 200px;max-width:100%}
.imagenes figure[style*="width"]{flex:0 1 auto}
.imagenes img{display:block;width:100%;height:auto;border-radius:8px}
figcaption{font-size:.85rem;color:var(--suave);text-align:center;margin-top:4px}
.sin-imagen{color:var(--suave);font-style:italic}
footer{margin-top:40px;text-align:center}
@media print{body{background:#fff;color:#000}main{max-width:none;padding:0}details>summary{display:none}.libreta,.indice,.dibujo{border-color:#ccc;break-inside:avoid-page}section.nodo{break-inside:auto}}
`;

  // ---------------------------------------------------------------- enviar
  const nombreArchivo=t=>(String(t).replace(/[\\/:*?"<>|\n\r]+/g," ").trim().slice(0,100)||"Mapa")+" · Ascenso.html";
  async function enviarCopia(mid,raiz){
    const doc=await html(mid,raiz), titulo=raiz?state.mnodes[raiz].title:state.maps[mid].title;
    const file=new File([doc],nombreArchivo(titulo),{type:"text/html"});
    const tactil=matchMedia("(pointer: coarse)").matches;
    if(tactil&&navigator.canShare&&navigator.canShare({files:[file]})){
      try{ await navigator.share({files:[file], title:titulo}); return "compartido"; }
      catch(e){ if(e&&e.name==="AbortError") return "cancelado"; }
    }
    const a=document.createElement("a"); a.href=URL.createObjectURL(file); a.download=file.name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(a.href),4000);
    return "descargado";
  }

  // ---------------------------------------------------------------- la hoja «Compartir»
  let hoja=null, actual=null;
  function abrir(mid,raiz){
    if(!state.maps[mid]) return;
    actual={mid, raiz:raiz&&state.mnodes[raiz]?raiz:null}; col={};
    if(!hoja){
      hoja=document.createElement("dialog"); hoja.className="tdlg cmp"; hoja.id="compartirdlg"; hoja.setAttribute("aria-label","Compartir");
      document.body.appendChild(hoja);
      hoja.addEventListener("click",alClic);
      hoja.addEventListener("mousedown",e=>{ hoja._fondo=e.target===hoja; });
      hoja.addEventListener("close",()=>{ actual=null; col={}; hoja.innerHTML=""; });
      hoja.addEventListener("change",async e=>{
        const s=e.target.closest("[data-col-rol]"), r=actual&&ramaActual(); if(!s||!r) return;
        try{ await Sync().cambiarRol(r.id,s.dataset.colRol,s.value); estadoCol("Permiso cambiado."); }catch(err){ estadoCol(err.message||"No se pudo."); }
      });
    }
    pintar(); if(!hoja.open) hoja.showModal();
    hoja.querySelector("[data-cmp-copia]").focus();
  }
  function pintar(){
    const {mid,raiz}=actual, m=state.maps[mid], t=raiz?state.mnodes[raiz].title:m.title, c=cuenta(mid,raiz);
    const partes=[`${c.nodos} ${c.nodos===1?"nodo":"nodos"}`]; if(c.imagenes) partes.push(`${c.imagenes} ${c.imagenes===1?"imagen":"imágenes"}`);
    hoja.innerHTML=`<div class="dlg-head"><p class="cacc-t">Compartir «${esc(t)}»</p><button type="button" class="dlg-x" aria-label="Cerrar">×</button></div>
      <div class="cmp-cuerpo">
        <p class="cmp-que">${raiz?"Este nodo y todo lo que cuelga de él":"El mapa entero"}: ${partes.join(" · ")}.</p>
        <section class="cmp-bloque">
          <h4>Enviar una copia</h4>
          <p class="cmp-nota">Un archivo HTML para leer: el dibujo del mapa, un índice y cada libreta con sus imágenes, fórmulas y diagramas. Se abre en cualquier navegador o móvil, sin Ascenso, y se puede imprimir como PDF. Es una copia: no cambia aunque luego edites el mapa.</p>
          <button type="button" class="add cmp-btn" data-cmp-copia>Enviar copia (HTML)</button>
          <p class="cmp-estado" id="cmp-estado" role="status"></p>
        </section>
        <div id="cmp-colaborar"></div>
      </div>`;
    pintarColaborar();
  }

  // ---------------------------------------------------------------- Colaborar (con cuenta)
  // Una rama (o un mapa entero) compartida con otras cuentas de Ascenso, por enlace de invitación, para leer o editar
  const Sync=()=>window.AscensoSync&&window.AscensoSync.disponible?window.AscensoSync:null;
  const ROL={dueno:"La compartes tú",editor:"Puede editar",lector:"Solo lectura"};
  const miNombre=()=>{ const n=(state.perfil&&state.perfil.nombre)||""; if(n) return n.slice(0,60);
    const e=(Sync()&&Sync().informe().email)||""; return e.split("@")[0].slice(0,60); };
  let col={};                       // estado de este bloque mientras la hoja está abierta
  // La rama de lo que se va a compartir: si está dentro de una, esa; si se comparte el mapa entero, la del mapa
  function ramaActual(){
    const {mid,raiz}=actual;
    return raiz?ramaDeNodo(raiz):ramaDelMapa(mid);
  }
  // Ramas mías que quedarían dentro de lo que se quiere compartir (no se pueden anidar)
  function ramasDentro(){
    const {mid,raiz}=actual, ids=new Set(rama(mid,raiz).ids);
    return ramas.filter(r=>r.propio&&(r.raiz.tipo==="nodo"?ids.has(r.raiz.nodo):!raiz&&r.raiz.mapa===mid));
  }
  const fechaCorta=f=>{ try{ return new Date(f).toLocaleDateString("es-ES",{day:"numeric",month:"short"}); }catch(e){ return ""; } };
  function pintarColaborar(){
    const sitio=hoja.querySelector("#cmp-colaborar"); if(!sitio) return;
    const S=Sync();
    if(!S){ sitio.innerHTML=""; return; }                 // versión clásica: solo la copia
    let h=`<section class="cmp-bloque cmp-col"><h4>Colaborar</h4>`;
    const r=ramaActual();
    if(!S.conCuenta()){
      h+=`<p class="cmp-nota">Para trabajar a la vez con otras personas de Ascenso (para leer o para editar) hace falta una cuenta: es la que guarda y cifra lo compartido.</p>
        <button type="button" class="add alt cmp-btn" data-col="cuenta">Ir a la cuenta</button>`;
    } else if(S.compartirDisponible()===false){
      h+=`<p class="cmp-nota">El servidor de la cuenta aún no admite compartir. Hay que ejecutar <code>supabase/migraciones/002_compartir.sql</code> en el proyecto de Supabase (una vez).</p>`;
    } else if(r&&r.raiz.tipo==="nodo"&&actual.raiz!==r.raiz.nodo||r&&r.raiz.tipo==="mapa"&&actual.raiz){
      const t=r.raiz.tipo==="nodo"&&state.mnodes[r.raiz.nodo]?state.mnodes[r.raiz.nodo].title:r.titulo;
      h+=`<p class="cmp-nota">Esto ya está dentro de «${esc(t)}», que está compartida (${esc(ROL[r.rol]||"").toLowerCase()}).</p>
        <button type="button" class="add alt cmp-btn" data-col="ir-rama">Ver «${esc(t)}»</button>`;
    } else if(!r){
      const dentro=ramasDentro();
      if(dentro.length) h+=`<p class="cmp-nota">Dentro ya hay una rama compartida («${esc(dentro[0].titulo)}»). Para compartir todo junto, deja antes de compartir esa.</p>`;
      else h+=`<p class="cmp-nota">Invita con un enlace a otras personas de Ascenso: lo verán como un mapa suyo${actual.raiz?", solo con esta rama,":""} y, si les dejas, lo editarán contigo a la vez. Todo va cifrado: el servidor no puede leerlo.</p>
        ${formInvitar()}`;
    } else if(r.propio){
      h+=`<p class="cmp-nota">Compartida. Quien tenga un enlace puede unirse con el permiso que elijas.</p>
        ${formInvitar()}
        <h5>Quién está</h5><ul class="cmp-lista" id="cmp-miembros"><li class="cmp-cargando">Cargando…</li></ul>
        <div id="cmp-enlaces"></div>
        <button type="button" class="add alt cmp-btn danger" data-col="dejar">Dejar de compartir</button>
        <p class="cmp-nota cmp-peque">Al dejar de compartir o quitar a alguien, deja de recibir lo nuevo y lo compartido se borra de sus dispositivos la próxima vez que se conecten (una copia que haya hecho por su cuenta no se puede borrar).</p>`;
    } else {
      const col0=r.colocada, mp=col0&&state.maps[col0.mapa], pn=col0&&col0.padre&&state.mnodes[col0.padre];
      h+=`<p class="cmp-nota">${r.de?esc(r.de)+" te la ha compartido":"Te la han compartido"} · <b>${esc(ROL[r.rol]||"")}</b>.${r.rol==="lector"?" Puedes leerla y colocarla donde quieras, pero no cambiarla.":" Puedes cambiar todo lo que hay dentro, salvo mover o borrar la raíz."}</p>
        <h5>Quién está</h5><ul class="cmp-lista" id="cmp-miembros"><li class="cmp-cargando">Cargando…</li></ul>
        ${r.raiz.tipo==="nodo"?(col0?`<p class="cmp-nota">Está colocada dentro de «${esc(mp?mp.title:"")}»${pn?" › «"+esc(pn.title)+"»":""}.</p><button type="button" class="add alt cmp-btn" data-col="descolocar">Volver a su propio mapa</button>`
          :`<button type="button" class="add alt cmp-btn" data-col="colocar">Colocar dentro de otro mapa…</button><div id="cmp-colocar"></div>`):""}
        <button type="button" class="add alt cmp-btn danger" data-col="salir">Salir de la rama</button>`;
    }
    h+=`<p class="cmp-estado" id="cmp-col-estado" role="status"></p>`;
    sitio.innerHTML=h+`</section>`;
    if(r&&S.conCuenta()) cargarMiembros(r);
  }
  const formInvitar=()=>`<div class="cmp-invitar">
      <label>Permiso <select id="cmp-rol"><option value="editor">Puede editar</option><option value="lector">Solo lectura</option></select></label>
      <label>Caduca <select id="cmp-dias"><option value="7">en 7 días</option><option value="30">en 30 días</option><option value="">nunca</option></select></label>
      <label class="cmp-check"><input type="checkbox" id="cmp-unuso"> De un solo uso</label>
      <button type="button" class="add cmp-btn" data-col="invitar">Crear enlace de invitación</button>
    </div>${col.enlace?`<div class="cmp-enlace"><input type="text" readonly value="${esc(col.enlace)}" aria-label="Enlace de invitación"><button type="button" class="add cmp-btn" data-col="copiar">Copiar</button>${navigator.share?`<button type="button" class="add alt cmp-btn" data-col="enviar">Enviar…</button>`:""}<p class="cmp-nota cmp-peque">Quien lo tenga puede unirse${col.unUso?" (una sola vez)":""}: compártelo solo con quien quieras. ${col.dias?"Caduca en "+col.dias+" días.":"No caduca: puedes anularlo abajo."}</p></div>`:""}`;
  async function cargarMiembros(r){
    const S=Sync(), ul=hoja.querySelector("#cmp-miembros"); if(!ul) return;
    try{
      const l=await S.miembros(r.id);
      if(!hoja.open||!hoja.contains(ul)) return;
      ul.innerHTML=l.map(m=>`<li><span class="cmp-ini" aria-hidden="true">${esc((m.nombre||"?").trim().charAt(0).toUpperCase()||"?")}</span>
        <span class="cmp-quien">${esc(m.nombre||"Sin nombre")}${m.yo?" <small>(tú)</small>":""}</span>
        ${r.propio&&!m.yo&&m.rol!=="dueno"?`<select data-col-rol="${m.id}" aria-label="Permiso de ${esc(m.nombre)}"><option value="editor"${m.rol==="editor"?" selected":""}>Puede editar</option><option value="lector"${m.rol==="lector"?" selected":""}>Solo lectura</option></select>
          <button type="button" class="cmp-quitar" data-col-quitar="${m.id}" aria-label="Quitar a ${esc(m.nombre)}">Quitar</button>`
          :`<small class="cmp-rol">${m.rol==="dueno"?"Compartió la rama":esc(ROL[m.rol]||"")}</small>`}</li>`).join("");
      if(r.propio){
        const inv=await S.invitaciones(r.id), caja=hoja.querySelector("#cmp-enlaces");
        if(caja&&hoja.open) caja.innerHTML=inv.length?`<h5>Enlaces activos</h5><ul class="cmp-lista">${inv.map(i=>`<li><span class="cmp-quien">${esc(ROL[i.rol])}<small> · ${i.caduca?"hasta el "+fechaCorta(i.caduca):"sin caducidad"} · ${i.usos_max?i.usos+" de "+i.usos_max+" usos":i.usos+(i.usos===1?" uso":" usos")}</small></span><button type="button" class="cmp-quitar" data-col-anular="${i.id}">Anular</button></li>`).join("")}</ul>`:"";
      }
    }catch(e){ if(ul.isConnected) ul.innerHTML=`<li class="cmp-cargando">${esc(e.message||"No se pudo cargar")}</li>`; }
  }
  const estadoCol=t=>{ const e=hoja.querySelector("#cmp-col-estado"); if(e) e.textContent=t; };
  const trasCambio=()=>recargarYa();
  // Confirmación de dos toques para lo que no se deshace
  const confirmado=b=>{ if(b.dataset.armado) return true; b.dataset.armado="1"; const t=b.textContent; b.textContent="Pulsa otra vez para confirmar"; setTimeout(()=>{ if(b.isConnected){ delete b.dataset.armado; b.textContent=t; } },4000); return false; };
  async function accionColaborar(b,e){
    const S=Sync(), r=ramaActual(), que=b.dataset.col;
    if(que==="cuenta"){ hoja.close(); if(window.AscensoCuenta&&AscensoCuenta.abrir) AscensoCuenta.abrir(); return; }
    if(que==="ir-rama"){ abrir(r.raiz.tipo==="nodo"?state.mnodes[r.raiz.nodo].map:r.raiz.mapa,r.raiz.tipo==="nodo"?r.raiz.nodo:null); return; }
    if(que==="copiar"){ const i=hoja.querySelector(".cmp-enlace input"); i.select(); try{ await navigator.clipboard.writeText(i.value); estadoCol("Enlace copiado."); }catch(err){ document.execCommand&&document.execCommand("copy"); estadoCol("Enlace copiado."); } return; }
    if(que==="enviar"){ try{ await navigator.share({title:"Invitación a Ascenso",url:col.enlace}); }catch(err){} return; }
    b.disabled=true;
    try{
      if(que==="invitar"){
        const rol=hoja.querySelector("#cmp-rol").value, dias=Number(hoja.querySelector("#cmp-dias").value)||null, unUso=hoja.querySelector("#cmp-unuso").checked;
        let id=r&&r.propio?r.id:null;
        if(!id){
          estadoCol("Compartiendo…");
          flushSave();
          const {mid,raiz}=actual, t=raiz?state.mnodes[raiz]:state.maps[mid];
          id=await S.compartir(mid,raiz,{titulo:t.title,color:(raiz&&state.mnodes[raiz].color)||state.maps[mid].color,nombre:miNombre()});
          await trasCambio();
        }
        estadoCol("Creando el enlace…");
        col={enlace:await S.crearInvitacion(id,rol,{dias,unUso}),dias,unUso};
        pintar(); estadoCol(""); return;
      }
      if(que==="dejar"){ if(!confirmado(b)){ b.disabled=false; return; } await S.dejarDeCompartir(r.id); col={}; await trasCambio(); pintar(); estadoCol("Ya no está compartida."); return; }
      if(que==="salir"){ if(!confirmado(b)){ b.disabled=false; return; } await S.salirDeRama(r.id); await trasCambio(); hoja.close(); if(typeof setBoard==="function"&&!state.maps[curMapId()]) setBoard("home"); return; }
      if(que==="colocar"){ pintarColocar(r); return; }
      if(que==="hecho-colocar"){
        const mapa=hoja.querySelector("#cmp-col-mapa").value, padre=hoja.querySelector("#cmp-col-padre").value||null;
        await AscensoLocal.api("PUT","montajes/"+r.id,{mapa,padre,x:null,y:null});
        await trasCambio(); hoja.close();
        showBoards(); setMap(mapa); if(padre){ goLevel(padre); renderBoards(); }
        mvToast("Colocada dentro de «"+state.maps[mapa].title+"»",false); return;
      }
      if(que==="descolocar"){
        await AscensoLocal.api("PUT","montajes/"+r.id,{mapa:null,padre:null,x:null,y:null});
        await trasCambio(); hoja.close(); showBoards(); setMap(r.raiz.mapa); return;
      }
    }catch(err){ estadoCol(err.message||"No se pudo."); }
    finally{ if(b.isConnected) b.disabled=false; }
  }
  // Elegir dónde colocar una rama recibida: un mapa mío y, si se quiere, un nodo dentro del que ponerla
  function pintarColocar(r){
    const caja=hoja.querySelector("#cmp-colocar"); if(!caja) return;
    const propios=Object.entries(state.maps).filter(([id])=>!ramaDelMapa(id)).sort((a,b)=>a[1].title.localeCompare(b[1].title,"es"));
    if(!propios.length){ caja.innerHTML=`<p class="cmp-nota">Aún no tienes ningún mapa propio donde colocarla.</p>`; return; }
    caja.innerHTML=`<div class="cmp-invitar"><label>Mapa <select id="cmp-col-mapa">${propios.map(([id,m])=>`<option value="${id}">${esc(m.title)}</option>`).join("")}</select></label>
      <label>Dentro de <select id="cmp-col-padre"></select></label>
      <button type="button" class="add cmp-btn" data-col="hecho-colocar">Colocar aquí</button></div>`;
    const sm=caja.querySelector("#cmp-col-mapa"), sp=caja.querySelector("#cmp-col-padre");
    const nodos=()=>{ const mid=sm.value;
      sp.innerHTML=`<option value="">Arriba del todo</option>`+Object.entries(state.mnodes).filter(([id,n])=>n.map===mid&&!ramaDeNodo(id))
        .map(([id,n])=>[id,rutaNodo(n).split(" › ").slice(1).join(" › ")]).sort((a,b)=>a[1].localeCompare(b[1],"es"))
        .map(([id,t])=>`<option value="${id}">${esc(t)}</option>`).join(""); };
    sm.addEventListener("change",nodos); nodos();
  }
  async function accionMiembro(e){
    const S=Sync(), r=ramaActual(); if(!r||!r.propio) return false;
    const q=e.target.closest("[data-col-quitar]"), a=e.target.closest("[data-col-anular]");
    try{
      if(q){ if(!confirmado(q)) return true; q.disabled=true; await S.quitarMiembro(r.id,q.dataset.colQuitar); cargarMiembros(r); return true; }
      if(a){ a.disabled=true; await S.anularInvitacion(a.dataset.colAnular); cargarMiembros(r); return true; }
    }catch(err){ estadoCol(err.message||"No se pudo."); }
    return !!(q||a);
  }
  async function alClic(e){
    if(e.target===hoja){ if(hoja._fondo) hoja.close(); return; }
    if(e.target.closest(".dlg-x")){ hoja.close(); return; }
    const bc=e.target.closest("[data-col]"); if(bc){ accionColaborar(bc,e); return; }
    if(await accionMiembro(e)) return;
    const b=e.target.closest("[data-cmp-copia]");
    if(b&&actual){
      const est=hoja.querySelector("#cmp-estado"), {mid,raiz}=actual;
      b.disabled=true; est.textContent="Preparando la copia…";
      try{
        const r=await enviarCopia(mid,raiz);
        est.textContent=r==="descargado"?"Copia guardada en Descargas.":r==="compartido"?"Copia enviada.":"";
      }catch(err){ est.textContent="No se pudo preparar la copia."; }
      finally{ if(b.isConnected) b.disabled=false; }
    }
  }
  // ---------------------------------------------------------------- abrir un enlace de invitación
  // «…/ascenso.html#unirse=<rama>.<secreto>.<clave>»: se lee al abrir la página y se quita de la barra de direcciones
  // (no queda en el historial ni en ningún almacenamiento; solo en memoria mientras se decide)
  let invitacion=null, dlgInv=null;
  function leerInvitacion(){
    const S=Sync(); if(!S) return;
    const inv=S.leerEnlace(location.hash); if(!inv) return;
    invitacion=inv;
    try{ history.replaceState(null,"",location.pathname+location.search); }catch(e){}
    // Se espera a que la cuenta esté cargada (o se sepa que no hay)
    let hecho=false; const seguir=()=>{ if(hecho) return; hecho=true; mostrarInvitacion(); };
    document.addEventListener("ascenso:sync",()=>setTimeout(seguir,50),{once:true}); setTimeout(seguir,1500);
  }
  function hojaInvitacion(){
    if(!dlgInv){
      dlgInv=document.createElement("dialog"); dlgInv.className="tdlg cmp"; dlgInv.id="invitaciondlg"; dlgInv.setAttribute("aria-label","Invitación");
      document.body.appendChild(dlgInv);
      dlgInv.addEventListener("click",alClicInvitacion);
    }
    if(!dlgInv.open) dlgInv.showModal();
    return dlgInv;
  }
  const cabInv=`<div class="dlg-head"><p class="cacc-t">Invitación a una rama</p><button type="button" class="dlg-x" aria-label="Cerrar">×</button></div>`;
  async function mostrarInvitacion(){
    const S=Sync(); if(!S||!invitacion) return;
    const d=hojaInvitacion();
    if(!S.conCuenta()){
      d.innerHTML=cabInv+`<div class="cmp-cuerpo"><p class="cmp-nota">Te han invitado a colaborar en una rama de un mapa de Ascenso. Para unirte hace falta una cuenta: entra en la tuya y la invitación seguirá aquí.</p>
        <p class="cmp-nota cmp-peque">Si creas una cuenta nueva, después de confirmarla por email vuelve a abrir el enlace.</p>
        <div class="cmp-acciones"><button type="button" class="add cmp-btn" data-inv="cuenta">Entrar en mi cuenta</button><button type="button" class="add alt cmp-btn" data-inv="no">Ahora no</button></div></div>`;
      return;
    }
    d.innerHTML=cabInv+`<div class="cmp-cuerpo"><p class="cmp-nota">Comprobando la invitación…</p></div>`;
    try{
      const v=await S.verInvitacion(invitacion);
      d.innerHTML=cabInv+`<div class="cmp-cuerpo">
        <p class="cmp-inv-t">${v.de?esc(v.de)+" te invita a":"Te invitan a"} «${esc(v.titulo||"una rama")}»</p>
        <p class="cmp-que">${v.rol==="editor"?"Puede editar: podrás cambiar todo lo que hay dentro, a la vez que los demás.":"Solo lectura: podrás leerla, pero no cambiarla."}</p>
        <p class="cmp-nota">La verás como un mapa tuyo${v.raiz&&v.raiz.tipo==="nodo"?" (solo esta rama, nada de lo que la rodea)":""} y podrás colocarla dentro de otro mapa. Quienes estén dentro verán tu nombre: <b>${esc(miNombre()||"sin nombre")}</b>.</p>
        <div class="cmp-acciones"><button type="button" class="add cmp-btn" data-inv="si">Unirme</button><button type="button" class="add alt cmp-btn" data-inv="no">Ahora no</button></div>
        <p class="cmp-estado" id="cmp-inv-estado" role="status"></p></div>`;
      d._vista=v;
    }catch(e){
      d.innerHTML=cabInv+`<div class="cmp-cuerpo"><p class="cmp-nota">${esc(e.message||"No se pudo abrir la invitación.")}</p><div class="cmp-acciones"><button type="button" class="add alt cmp-btn" data-inv="no">Cerrar</button></div></div>`;
      invitacion=null;
    }
  }
  async function alClicInvitacion(e){
    const d=dlgInv;
    if(e.target===d||e.target.closest(".dlg-x")){ d.close(); return; }
    const b=e.target.closest("[data-inv]"); if(!b) return;
    if(b.dataset.inv==="no"){ invitacion=null; d.close(); return; }
    if(b.dataset.inv==="cuenta"){
      d.close(); if(window.AscensoCuenta&&AscensoCuenta.abrir) AscensoCuenta.abrir();
      // Al entrar en la cuenta (en esta misma página), la invitación vuelve a aparecer
      const alEntrar=()=>{ const S=Sync(); if(invitacion&&S&&S.conCuenta()&&S.informe().estado!=="sin-cuenta"){ document.removeEventListener("ascenso:sync",alEntrar); setTimeout(mostrarInvitacion,800); } };
      document.addEventListener("ascenso:sync",alEntrar);
      return;
    }
    if(b.dataset.inv==="si"){
      const S=Sync(), est=d.querySelector("#cmp-inv-estado"), v=d._vista, inv=invitacion;
      b.disabled=true; est.textContent="Uniéndote…";
      try{
        await S.aceptarInvitacion(inv,miNombre());
        invitacion=null;
        est.textContent="Descargando la rama…";
        // Llega con la sincronización: se espera un poco a que esté y se abre
        const raiz=v.raiz||{};
        for(let i=0;i<40;i++){
          await recargarYa();
          if(state.maps[raiz.mapa]&&(raiz.tipo!=="nodo"||state.mnodes[raiz.nodo])) break;
          await new Promise(r=>setTimeout(r,250));
        }
        d.close();
        if(state.maps[raiz.mapa]){ showBoards(); setMap(raiz.mapa); mvToast("Te has unido a «"+(v.titulo||state.maps[raiz.mapa].title)+"»",false); }
      }catch(err){ est.textContent=err.message||"No se pudo."; b.disabled=false; }
    }
  }
  leerInvitacion();
  window.addEventListener("hashchange",leerInvitacion);

  return {abrir, html, enviarCopia, rama, nombreArchivo, miNombre, hoja:()=>hoja};
})();

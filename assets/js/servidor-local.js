// «Servidor de bolsillo» de Ascenso: las mismas rutas, respuestas, validaciones y límites que servidor.py,
// pero dentro del navegador y con los datos en IndexedDB (ver almacen.js). No usa la red.
//
// Cada entidad es un registro {tabla, id, actualizado, borrado, valores}; «valores» tiene la misma forma
// que usa la página. Las relaciones (marcas de un día, etiquetas de una tarea, checklist de una tarjeta)
// van dentro de su registro. Borrar marca «borrado» (y lo que cuelga de él); las lecturas lo ignoran.
// Cada escritura deja además una entrada en «pendientes», que es lo que se envía a la cuenta.
"use strict";
window.AscensoLocal=(()=>{
  const Almacen=window.AscensoAlmacen;

  const FECHA_RE=/^\d{4}-\d{2}-\d{2}$/, ID_RE=/^[A-Za-z0-9_-]{1,40}$/, COLOR_RE=/^#[0-9A-Fa-f]{6}$/;
  const HORA_RE=/^([01][0-9]|2[0-3]):[0-5][0-9]$/;
  const TIPOS_BASE=new Set(["climb","strength","active","rest"]);     // los de siempre (formato antiguo de «tipos»)
  const MAX_TIPOS=20, MAX_PLANES=400;
  const FORMAS_ZONA=new Set(["rect","cuadrado","ovalo","circulo"]);   // áreas de los mapas
  const TIPOS_OBJETIVO=new Set(["racha","habito","tareas","reflexiones","libros","nivel"]);
  const UMBRALES=new Set([0.5,0.66,0.75,1.0]);
  const PRIORIDADES=new Set(["urgente","alta","media","baja"]);
  const PRIORIDADES_TARJETA=new Set([...PRIORIDADES,"ninguna"]);
  const LISTAS=new Set(["pendiente","proceso","hecha"]);
  const MAX_DIAS_EVENTO=366;
  const LIMITE_LIBRETA=1000000;          // caracteres por libreta (de un mapa o de un nodo)
  const MAX_IMAGEN=15*1024*1024;         // bytes por imagen
  const DIAS_HUERFANAS=30;               // días que se conserva una imagen que ya no está en ninguna libreta
  const TIPOS_IMAGEN=new Set(["image/webp","image/png","image/jpeg","image/gif"]);
  const VERSION_APP=19;
  const TABLAS=["config","habitos","dias","historial","etiquetas","tareas","notas","eventos","tableros",
                "etiquetas_tablero","listas","tarjetas","mapas","nodos","conexiones","zonas","objetivos","adjuntos",
                "libros","lecturas","subrayados","archivos","montajes"];
  // Lo que puede ir en una rama compartida (un «espacio»)
  const TABLAS_ESPACIO=new Set(["mapas","nodos","conexiones","zonas","adjuntos"]);
  // La librería: no entra en la copia de seguridad (los archivos pesan demasiado), así que importar una copia no la toca
  const TABLAS_LIBRERIA=new Set(["libros","lecturas","subrayados","archivos"]);
  const MAX_LIBRO=300*1024*1024;         // bytes por libro en este dispositivo
  const MAX_PORTADA=120000;              // caracteres de la portada en miniatura (data:image/jpeg;base64,…)
  const FORMATOS_LIBRO={epub:"application/epub+zip",pdf:"application/pdf"};
  const COLORES_SUBRAYADO=new Set(["amarillo","verde","azul","rosa"]);

  class ErrorDatos extends Error{}
  const mal=m=>{ throw new ErrorDatos(m); };
  const errorBD=()=>{ throw new ErrorDatos("error de la base de datos"); };

  // ---- utilidades que imitan a Python ----
  const texto=v=>v?String(v):"";                                  // str(v or "")
  const cortar=(s,n)=>s.length<=n?s:[...s].slice(0,n).join("");   // s[:n], sin partir caracteres
  const esDic=x=>!!x&&typeof x==="object"&&!Array.isArray(x);
  const comprobarId=(v,que)=>{ if(!ID_RE.test(String(v))) mal("id de "+que+" no válido"); return String(v); };
  const entero=(v,que)=>{
    const n=typeof v==="number"?v:typeof v==="string"&&/^\s*[+-]?\d+\s*$/.test(v)?Number(v):typeof v==="boolean"?+v:NaN;
    if(!Number.isFinite(n)) mal(que+" no válido");
    return Math.trunc(n);
  };
  const realONada=v=>{
    if(v===null||v===undefined||v==="") return null;
    const n=typeof v==="number"?v:typeof v==="string"&&v.trim()!==""?Number(v):NaN;
    if(Number.isNaN(n)||!(n>-1e7&&n<1e7)) mal("posición no válida");
    return n;
  };
  const dato=(d,k,defecto)=>k in d?d[k]:defecto;                  // dict.get(k, defecto)
  const fechaReal=f=>{ const [a,m,d]=f.split("-").map(Number), t=new Date(Date.UTC(a,m-1,d));
    return t.getUTCFullYear()===a&&t.getUTCMonth()===m-1&&t.getUTCDate()===d?t.getTime():null; };
  const hoyLocal=()=>{ const d=new Date(); return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0"); };

  // ---- datos en memoria (copia de «registros») ----
  let mem=null, lista=null;
  const escuchas=[];
  const canal=typeof BroadcastChannel==="function"?new BroadcastChannel("ascenso"):null;
  let ultimoMs=0, dispositivo="";
  // Ramas compartidas que conoce este dispositivo (las pone sync.js): id → {id, rol, propio, raiz:{tipo, mapa, nodo}, titulo, color}.
  // «propio»: la compartí yo. Cada registro de una rama lleva su «espacio» (fuera de «valores»).
  let espacios=new Map();
  const ajeno=e=>!!e&&espacios.has(e)&&!espacios.get(e).propio;
  const espacioDeRegistro=(t,id)=>{ const r=mem[t].get(id); return r&&r.espacio||null; };
  // Marca de tiempo de cada cambio (ISO, UTC): nunca retrocede en este dispositivo y siempre es posterior
  // a la versión del registro que sustituye (así un cambio hecho aquí gana a lo que ya se había visto)
  function ahora(previa){
    ultimoMs=Math.max(Date.now(),ultimoMs+1,previa?Date.parse(previa)+1||0:0);
    return new Date(ultimoMs).toISOString();
  }
  const idAleatorio=()=>{ const b=crypto.getRandomValues(new Uint8Array(12)); return "d"+[...b].map(x=>x.toString(16).padStart(2,"0")).join(""); };

  async function cargar(){
    const m={}; for(const t of TABLAS) m[t]=new Map();
    for(const r of await Almacen.todos("registros")){
      if(!m[r.tabla]) continue;
      m[r.tabla].set(r.id,r);
    }
    mem=m;
    espacios=new Map(((await Almacen.meta("espacios"))||[]).map(e=>[e.id,e]));
    if(!dispositivo){
      dispositivo=await Almacen.meta("dispositivo");
      if(!dispositivo){ dispositivo=idAleatorio(); await Almacen.ponerMeta("dispositivo",dispositivo); }
    }
  }
  function preparar(){
    if(!lista){
      lista=cargar().then(()=>{
        try{ if(navigator.storage&&navigator.storage.persist) navigator.storage.persist().catch(()=>{}); }catch(e){}
        setTimeout(()=>limpiarAdjuntos().catch(()=>{}),5000);
        setInterval(()=>limpiarAdjuntos().catch(()=>{}),3600000);
      });
      lista.catch(()=>{ lista=null; });
    }
    return lista;
  }
  // Otra pestaña ha guardado algo: se vuelve a leer la base de datos
  if(canal) canal.onmessage=e=>{
    if(!e.data||e.data.tipo!=="cambio"||!mem) return;
    encolar(cargar).then(()=>{
      for(const u of urls.values()) URL.revokeObjectURL(u); urls.clear();
      document.dispatchEvent(new CustomEvent("ascenso:datos-externos"));
      for(const f of escuchas){ try{ f([]); }catch(err){} }
    }).catch(()=>{});
  };

  // ---- operación en curso: los cambios se acumulan y se guardan todos a la vez (o ninguno) ----
  class Operacion{
    constructor(){ this.cambios=new Map(); this.blobs=new Map(); this.sinBlob=new Set(); }
    _k(t,id){ return t+"\u0000"+id; }
    leer(t,id){
      const c=this.cambios.get(this._k(t,id));
      if(c) return c.borrado?null:c.valores;
      const r=mem[t].get(id);
      return r&&!r.borrado?r.valores:null;
    }
    todos(t){
      const out=new Map();
      for(const [id,r] of mem[t]) if(!r.borrado) out.set(id,r.valores);
      for(const c of this.cambios.values()) if(c.tabla===t){ if(c.borrado) out.delete(c.id); else out.set(c.id,c.valores); }
      return out;
    }
    poner(t,id,valores){ this.cambios.set(this._k(t,id),{tabla:t,id,borrado:false,valores}); }
    borrar(t,id){ this.cambios.set(this._k(t,id),{tabla:t,id,borrado:true,valores:null}); }
  }

  // A qué rama compartida pertenece cada nodo, área, hilo y mapa tal como quedarán tras la operación:
  // la raíz de una rama y lo que cuelga de ella; todo un mapa compartido entero; lo recibido de otros, en su rama.
  // Devuelve un Map «tabla\0id» → espacio (o null), o null si no hay ramas de las que ocuparse.
  function calcularEspacios(op){
    let hay=espacios.size>0;
    if(!hay) for(const t of TABLAS_ESPACIO){ for(const r of mem[t].values()) if(r.espacio){ hay=true; break; } if(hay) break; }
    if(!hay) return null;
    const raizDe=new Map(), mapaDe=new Map();
    for(const e of espacios.values()){ if(e.raiz.tipo==="nodo") raizDe.set(e.raiz.nodo,e.id); else mapaDe.set(e.raiz.mapa,e.id); }
    const nodos=op.todos("nodos"), memo=new Map(), out=new Map();
    const deOtro=id=>{ const e=espacioDeRegistro("nodos",id); return ajeno(e)?e:null; };
    const esp=(id,prof)=>{
      if(memo.has(id)) return memo.get(id);
      const v=nodos.get(id); let r;
      if(raizDe.has(id)) r=raizDe.get(id);
      else if(!v||deOtro(id)) r=deOtro(id);
      else if(v.parent&&prof<500) r=esp(v.parent,prof+1);
      else r=mapaDe.get(v.map)||null;
      memo.set(id,r); return r;
    };
    for(const id of nodos.keys()) out.set("nodos\u0000"+id,esp(id,0));
    for(const [id,z] of op.todos("zonas")) out.set("zonas\u0000"+id,z.parent?esp(z.parent,0):mapaDe.get(z.map)||null);
    for(const [id,c] of op.todos("conexiones")){ const a=esp(c.a,0); out.set("conexiones\u0000"+id,a&&a===esp(c.b,0)?a:null); }
    for(const id of op.todos("mapas").keys()) out.set("mapas\u0000"+id,mapaDe.get(id)||null);
    return out;
  }

  async function confirmar(op){
    const regs=[], esp=calcularEspacios(op), bajas=[];
    const espacioPara=(t,id,prev)=>{
      if(t==="adjuntos") return prev&&prev.espacio||null;            // las imágenes de otros siguen siendo suyas
      if(!esp||!TABLAS_ESPACIO.has(t)) return null;
      const k=t+"\u0000"+id; return esp.has(k)?esp.get(k):prev&&prev.espacio||null;
    };
    for(const c of op.cambios.values()){
      const prev=mem[c.tabla].get(c.id), e=c.borrado?(prev&&prev.espacio||null):espacioPara(c.tabla,c.id,prev);
      if(c.borrado){ if(!prev||prev.borrado) continue; }
      else if(prev&&!prev.borrado&&(prev.espacio||null)===e&&JSON.stringify(prev.valores)===JSON.stringify(c.valores)&&!op.blobs.has(c.id)) continue;
      // En una rama de solo lectura no se cambia nada (el servidor tampoco lo aceptaría)
      const lectura=x=>ajeno(x)&&espacios.get(x).rol==="lector"&&c.tabla!=="adjuntos";
      if(lectura(e)||lectura(prev&&prev.espacio)) throw new ErrorDatos("esta rama compartida es de solo lectura");
      regs.push({tabla:c.tabla,id:c.id,actualizado:ahora(prev&&prev.actualizado),borrado:c.borrado,valores:c.valores,dispositivo,espacio:e});
    }
    // Lo que entra en una rama o sale de ella sin haber cambiado (al compartir, al mover un nodo con todo lo suyo…)
    if(esp) for(const [k,e] of esp){
      if(op.cambios.has(k)) continue;
      const [t,id]=k.split("\u0000"), prev=mem[t].get(id);
      if(prev&&!prev.borrado&&(prev.espacio||null)!==e) regs.push({...prev,actualizado:ahora(prev.actualizado),dispositivo,espacio:e});
    }
    // Al salir de una rama, en esa rama queda borrado (si es mía y sigue compartida)
    for(const r of regs){
      const prev=mem[r.tabla].get(r.id), antes=prev&&prev.espacio;
      if(antes&&antes!==r.espacio&&espacios.has(antes)&&espacios.get(antes).propio) bajas.push({espacio:antes,tabla:r.tabla,id:r.id,actualizado:r.actualizado});
    }
    if(!regs.length) return [];
    for(const r of regs) if(!r.espacio) delete r.espacio;
    await Almacen.tx(["registros","pendientes","adjuntos","meta"],"readwrite",async s=>{
      if(bajas.length){
        const m=await Almacen.pedir(s.meta.get("bajas_espacio"));
        s.meta.put({clave:"bajas_espacio",valor:[...((m&&m.valor)||[]),...bajas]});
      }
      for(const r of regs){
        s.registros.put(r);
        s.pendientes.put({tabla:r.tabla,id:r.id,actualizado:r.actualizado,borrado:r.borrado,datos:r.valores,...(r.espacio?{espacio:r.espacio}:{})});
        if(r.tabla==="adjuntos"||r.tabla==="archivos"){
          if(r.borrado) s.adjuntos.delete(r.id);
          else if(op.blobs.has(r.id)) s.adjuntos.put({id:r.id,tipo:r.valores.t,datos:op.blobs.get(r.id)});
        }
      }
    });
    for(const r of regs){
      mem[r.tabla].set(r.id,r);
      if(r.tabla==="adjuntos"){
        const u=urls.get(r.id); if(u){ URL.revokeObjectURL(u); urls.delete(r.id); }
      }
    }
    if(canal) canal.postMessage({tipo:"cambio"});
    for(const f of escuchas){ try{ f(regs); }catch(e){} }
    return regs;
  }

  // Las peticiones se atienden de una en una, como las transacciones del servidor
  let cola=Promise.resolve();
  function encolar(f){ const p=cola.then(f,f); cola=p.catch(()=>{}); return p; }

  // ---------------------------------------------------------------- lectura
  function leerEstado(){
    const vivos=t=>{ const o=new Map(); for(const [id,r] of mem[t]) if(!r.borrado) o.set(id,r.valores); return o; };
    const config={}; for(const [k,v] of vivos("config")) config[k]=v.v;
    const habitosT=vivos("habitos");
    const habitos=[...habitosT].sort((a,b)=>a[1].orden-b[1].orden||(a[0]<b[0]?-1:1))
      .map(([id,h])=>({id,t:h.t,s:h.s,streak:!!h.streak,week:!!h.week,days:h.days.map(Boolean)}));
    const dias={};
    for(const [fecha,v] of vivos("dias")){
      const d={};
      if(v.w!==null&&v.w!==undefined) d.w=v.w;
      if(v.type) d.type=v.type;
      if(v.a) d.a=v.a;
      for(const hid of Object.keys(v.c||{})) if(habitosT.has(hid)) (d.c=d.c||{})[hid]=true;
      if(Object.keys(d).length) dias[fecha]=d;
    }
    const historial={};
    for(const [fecha,v] of vivos("historial")){ const e={}; if(v.q) e.q=v.q; if(v.img) e.img=v.img; historial[fecha]=e; }
    const etiquetasT=vivos("etiquetas"), etiquetas={};
    for(const [id,v] of etiquetasT) etiquetas[id]={name:v.name,color:v.color};
    const tareas={};
    for(const [id,v] of vivos("tareas")) tareas[id]={date:v.date,title:v.title,notes:v.notes,prio:v.prio,list:v.list,created:v.created,
      tags:(v.tags||[]).filter(e=>etiquetasT.has(e)),check:(v.check||[]).map(p=>({id:p.id,t:p.t,d:!!p.d})),done:v.done||null,archived:v.archived||null};
    const notas={}; for(const [f,v] of vivos("notas")) notas[f]={r:v.r,n:v.n};
    const eventos={};
    for(const [id,v] of vivos("eventos")) eventos[id]={start:v.start,end:v.end,time:v.time||"",title:v.title,color:v.color,created:v.created};
    // Tableros: lo que cuelga de algo que ya no existe no se muestra
    const tablerosT=vivos("tableros"), tableros={};
    for(const [id,v] of tablerosT) tableros[id]={name:v.name,color:v.color,fav:!!v.fav,order:v.order,created:v.created};
    const etiquetasTab={}, idsEtiquetasTab=new Set();
    for(const [id,v] of vivos("etiquetas_tablero")) if(tablerosT.has(v.board)){ etiquetasTab[id]={board:v.board,name:v.name,color:v.color}; idsEtiquetasTab.add(id); }
    const listas={};
    for(const [id,v] of vivos("listas")) if(tablerosT.has(v.board)) listas[id]={board:v.board,title:v.title,order:v.order,collapsed:!!v.collapsed};
    const tarjetas={};
    for(const [id,v] of vivos("tarjetas")) if(listas[v.list]) tarjetas[id]={list:v.list,title:v.title,desc:v.desc,prio:v.prio,due:v.due||"",
      labels:(v.labels||[]).filter(e=>idsEtiquetasTab.has(e)),check:(v.check||[]).map(p=>({id:p.id,t:p.t,d:!!p.d})),order:v.order,created:v.created,archived:v.archived||null};
    // Mapas (y las ramas que otros me han compartido, que se ven como un mapa propio o colocadas dentro de otro)
    const mapasT=vivos("mapas"), mapas={};
    for(const [id,v] of mapasT) mapas[id]={title:v.title,color:v.color,fav:!!v.fav,order:v.order,notes:v.notes,mode:v.mode||"",created:v.created};
    const pr=proyeccion(mapasT);
    for(const [id,m] of pr.virtuales) mapas[id]=m;
    const nodosT=vivos("nodos"), nodos={}, visible=new Map();
    const padreDe=id=>pr.raices.has(id)?null:nodosT.get(id).parent;
    const seVe=(id,camino)=>{
      if(visible.has(id)) return visible.get(id);
      const n=nodosT.get(id);
      let ok=!!n&&(mapasT.has(n.map)||pr.virtuales.has(n.map));
      if(ok&&padreDe(id)) ok=!camino.has(id)&&seVe(padreDe(id),new Set(camino).add(id));
      visible.set(id,ok); return ok;
    };
    for(const [id,v] of nodosT) if(seVe(id,new Set())){
      nodos[id]={map:v.map,parent:padreDe(id)||null,title:v.title,color:v.color||"",x:v.x,y:v.y,notes:v.notes,mode:v.mode||"",created:v.created};
      const e=espacioDeRegistro("nodos",id); if(e) nodos[id].esp=e;
    }
    // Raíces de ramas recibidas: su sitio es el que le da quien la recibe (sin colocar, arriba del todo de su mapa)
    for(const [id,e] of pr.raices) if(nodos[id]){
      const m=pr.montajes.get(e);
      if(m&&m.x!==null&&m.y!==null){ nodos[id].x=m.x; nodos[id].y=m.y; }
      if(m&&m.colocada){ nodos[id].parent=m.padre||null; }
    }
    // Ramas colocadas dentro de otro mapa: sus nodos aparecen en ese mapa
    for(const n of Object.values(nodos)) if(n.esp&&pr.colocadas.has(n.esp)) n.map=pr.colocadas.get(n.esp);
    for(const [id,m] of pr.virtuales) if(!Object.values(nodos).some(n=>n.map===id)&&pr.soloColocadas.has(id)) delete mapas[id];
    for(const [id,v] of mapasT){ const e=espacioDeRegistro("mapas",id); if(e&&mapas[id]) mapas[id].esp=e; }
    const conexiones={};
    for(const [id,v] of vivos("conexiones")) if(nodos[v.a]&&nodos[v.b]) conexiones[id]={a:v.a,b:v.b};
    const objetivos={};
    for(const [id,v] of vivos("objetivos")) objetivos[id]={titulo:v.titulo,tipo:v.tipo,ref:v.ref||null,meta:v.meta,desde:v.desde,hasta:v.hasta,archivado:!!v.archivado,creado:v.creado};
    // Áreas de color de los mapas: las de un mapa o un nivel que ya no existe no se muestran
    const zonas={};
    for(const [id,v] of vivos("zonas")) if(mapas[v.map]&&(!v.parent||nodos[v.parent])){
      zonas[id]={map:v.map,parent:v.parent||null,title:v.title,shape:v.shape,x:v.x,y:v.y,w:v.w,h:v.h,color:v.color,locked:!!v.locked,order:v.order,created:v.created};
      const e=espacioDeRegistro("zonas",id); if(e){ zonas[id].esp=e; if(pr.colocadas.has(e)) zonas[id].map=pr.colocadas.get(e); }
    }
    const adjuntos={}; for(const [id,v] of vivos("adjuntos")) adjuntos[id]={t:v.t,w:v.w,h:v.h};
    const hay=o=>Object.keys(o).length>0;
    const vacia=!hay(config)&&!habitos.length&&!hay(dias)&&!hay(historial)&&!hay(etiquetas)&&!hay(tareas)&&!hay(notas)&&!hay(eventos)&&!hay(tableros)&&!hay(mapas);
    const nada=v=>v===undefined?null:v;
    const out={plan:nada(config.plan),planes:nada(config.planes),thr:nada(config.thr),tipos:nada(config.tipos),perfil:nada(config.perfil),habits:habitos,days:dias,hist:historial,tags:etiquetas,tasks:tareas,
      notes:notas,events:eventos,boards:tableros,blabels:etiquetasTab,blists:listas,cards:tarjetas,maps:mapas,mnodes:nodos,mlinks:conexiones,mzones:zonas,objetivos,
      att:adjuntos,vacia,version:VERSION_APP};
    // Solo con ramas compartidas (la versión clásica no las tiene)
    if(espacios.size) out.espacios=[...espacios.values()].map(e=>{ const m=pr.montajes.get(e.id);
      return {id:e.id,rol:e.rol,propio:!!e.propio,raiz:{...e.raiz},titulo:e.titulo||"",de:e.de||"",colocada:m&&m.colocada?{mapa:m.mapa,padre:m.padre||null}:null}; });
    return out;
  }

  // Cómo se ven las ramas que otros me han compartido. La raíz de una rama de un nodo no tiene padre aquí (su padre
  // es de otra persona): se ve arriba del todo de un mapa con el id del mapa original (un mapa «virtual» si no tengo
  // uno propio con ese id, con el título de la rama), o colocada dentro de otro mapa mío según su «montaje».
  function proyeccion(mapasT){
    const virtuales=new Map(), raices=new Map(), montajes=new Map(), colocadas=new Map(), soloColocadas=new Set(), usados=new Set();
    if(!espacios.size) return {virtuales,raices,montajes,colocadas,soloColocadas};
    const nodosVivos=id=>{ const r=mem.nodos.get(id); return r&&!r.borrado?r.valores:null; };
    for(const e of espacios.values()){
      const mr=mem.montajes.get(e.id), m=mr&&!mr.borrado?{...mr.valores}:null;
      if(m){
        // Colocada: el mapa y el nodo padre (si lo hay) deben seguir existiendo y ser míos
        const padre=m.padre?nodosVivos(m.padre):null;
        m.colocada=!!m.mapa&&mapasT.has(m.mapa)&&!espacioDeRegistro("mapas",m.mapa)&&(!m.padre||(!!padre&&padre.map===m.mapa&&!ajeno(espacioDeRegistro("nodos",m.padre))));
        montajes.set(e.id,m);
      }
      if(e.propio||e.raiz.tipo!=="nodo") continue;
      raices.set(e.raiz.nodo,e.id);
      if(m&&m.colocada){ colocadas.set(e.id,m.mapa); if(!usados.has(e.raiz.mapa)) soloColocadas.add(e.raiz.mapa); }
      else { usados.add(e.raiz.mapa); soloColocadas.delete(e.raiz.mapa); }
      if(!mapasT.has(e.raiz.mapa)&&!virtuales.has(e.raiz.mapa))
        virtuales.set(e.raiz.mapa,{title:cortar(String(e.titulo||"Rama compartida"),80),color:COLOR_RE.test(e.color||"")?e.color.toUpperCase():"#2E86AB",
          fav:false,order:1000,notes:"",mode:"",created:""});
    }
    return {virtuales,raices,montajes,colocadas,soloColocadas};
  }
  // ¿Existe el mapa? (también el de una rama que me han compartido, aunque no tenga uno propio con ese id)
  const mapaExiste=(op,mid)=>!!op.leer("mapas",mid)||[...espacios.values()].some(e=>!e.propio&&e.raiz.mapa===mid);
  const raizAjena=id=>{ for(const e of espacios.values()) if(!e.propio&&e.raiz.tipo==="nodo"&&e.raiz.nodo===id) return e; return null; };

  // ---------------------------------------------------------------- validación y guardado
  function validarPlan(plan){
    if(!Array.isArray(plan)||plan.length!==7||plan.some(p=>typeof p!=="string"||!ID_RE.test(p))) mal("plan semanal no válido");
    return plan.slice();
  }
  // Tipos de entreno: lista de {id, name, color, oculto}. (Formato antiguo: nombres propios de los cuatro de siempre)
  function validarTipos(tipos){
    if(esDic(tipos)){
      const o={};
      for(const [k,v] of Object.entries(tipos)){ const t=String(v).trim(); if(TIPOS_BASE.has(k)&&t) o[k]=cortar(t,30); }
      return o;
    }
    if(!Array.isArray(tipos)||!tipos.length||tipos.length>MAX_TIPOS) mal("tipos de entreno no válidos");
    const vistos=new Set(), out=[];
    for(const t of tipos){
      if(!esDic(t)||typeof t.id!=="string"||!ID_RE.test(t.id)||vistos.has(t.id)) mal("tipos de entreno no válidos");
      const nombre=cortar(texto(t.name).trim(),30), color=texto(t.color);
      if(!nombre||!COLOR_RE.test(color)) mal("tipos de entreno no válidos");
      vistos.add(t.id); out.push({id:t.id,name:nombre,color:color.toUpperCase(),oculto:t.oculto===true});
    }
    if(out.every(t=>t.oculto)) mal("tipos de entreno no válidos");
    return out;
  }
  // Versiones del plan semanal por fechas: [{desde, plan}], ordenadas y sin fechas repetidas
  function validarPlanes(planes){
    if(!Array.isArray(planes)||planes.length>MAX_PLANES) mal("planes no válidos");
    const out=[], vistas=new Set();
    for(const v of planes){
      if(!esDic(v)) mal("planes no válidos");
      const desde=texto(v.desde);
      if(!FECHA_RE.test(desde)||fechaReal(desde)===null||vistas.has(desde)) mal("planes no válidos");
      vistas.add(desde); out.push({desde,plan:validarPlan(v.plan)});
    }
    return out.sort((a,b)=>a.desde<b.desde?-1:1);
  }
  function validarUmbral(thr){
    const n=typeof thr==="number"?thr:typeof thr==="string"&&thr.trim()!==""?Number(thr):NaN;
    if(!UMBRALES.has(n)) mal("umbral de racha no válido");
    return n;
  }
  // Perfil: figura (hombre o mujer), nombre, «mi porqué» y qué hábitos, tipos de entreno o etiquetas
  // reúne cada zona del cuerpo (null: aún sin elegir; se propone un reparto automático)
  const ZONAS_CUERPO=["cabeza","pecho","brazos","manos","abdomen","piernas"], REF_RE=/^[hte]:[A-Za-z0-9_-]{1,40}$/;
  function validarPerfil(p){
    if(!esDic(p)) mal("perfil no válido");
    const figura=texto(p.figura)||"hombre";
    if(figura!=="hombre"&&figura!=="mujer") mal("perfil no válido");
    let zonas=null;
    if(p.zonas!==null&&p.zonas!==undefined){
      if(!esDic(p.zonas)) mal("perfil no válido");
      zonas={};
      for(const z of ZONAS_CUERPO){
        const l=p.zonas[z]===undefined?[]:p.zonas[z];
        if(!Array.isArray(l)||l.length>60) mal("perfil no válido");
        const out=[];
        for(const r of l){ if(typeof r!=="string"||!REF_RE.test(r)) mal("perfil no válido"); if(!out.includes(r)) out.push(r); }
        zonas[z]=out;
      }
    }
    // Accesos rápidos a nodos de los mapas: sus ids, en orden
    const acc=p.accesos===null||p.accesos===undefined?[]:p.accesos;
    if(!Array.isArray(acc)||acc.length>30) mal("perfil no válido");
    const accesos=[];
    for(const a of acc){ if(typeof a!=="string"||!/^[A-Za-z0-9_-]{1,40}$/.test(a)) mal("perfil no válido"); if(!accesos.includes(a)) accesos.push(a); }
    return {figura,nombre:cortar(texto(p.nombre).trim(),40),porque:cortar(texto(p.porque).trim(),300),zonas,accesos};
  }
  function guardarConfig(op,d){
    if(!esDic(d)) d={};
    if("plan" in d) op.poner("config","plan",{v:validarPlan(d.plan)});
    if("thr" in d) op.poner("config","thr",{v:validarUmbral(d.thr)});
    if("tipos" in d) op.poner("config","tipos",{v:validarTipos(d.tipos)});
    if("planes" in d) op.poner("config","planes",{v:validarPlanes(d.planes)});
    if("perfil" in d) op.poner("config","perfil",{v:validarPerfil(d.perfil)});
  }
  function guardarHabitos(op,listaH){
    if(!Array.isArray(listaH)||listaH.length>100) mal("lista de hábitos no válida");
    const vistos=new Set(), limpios=[];
    for(const h of listaH){
      if(!esDic(h)||!ID_RE.test(String(dato(h,"id","")))) mal("hábito sin identificador válido");
      const hid=String(h.id);
      if(vistos.has(hid)) mal("hábito repetido: "+hid);
      vistos.add(hid);
      let dias=h.days; if(!Array.isArray(dias)||dias.length!==7) dias=[true,true,true,true,true,true,true];
      limpios.push([hid,{t:cortar(String(h.t||"Hábito").trim()||"Hábito",60),s:cortar(texto(h.s),120),
        streak:h.streak!==false,week:h.week!==false,days:dias.map(Boolean)}]);
    }
    // Quitar solo los hábitos eliminados (sus marcas dejan de contar)
    for(const id of op.todos("habitos").keys()) if(!vistos.has(id)) op.borrar("habitos",id);
    limpios.forEach(([id,v],orden)=>op.poner("habitos",id,{...v,orden}));
  }
  function guardarDia(op,fecha,d){
    if(!FECHA_RE.test(fecha)) mal("fecha no válida");
    if(!esDic(d)) mal("día no válido");
    let peso=d.w;
    if(peso!==null&&peso!==undefined){
      peso=typeof peso==="number"?peso:typeof peso==="string"&&peso.trim()!==""?Number(peso):typeof peso==="boolean"?+peso:NaN;
      if(Number.isNaN(peso)) mal("peso no válido");
      peso=Math.round(peso*10)/10;
      if(!(peso>=20&&peso<=400)) mal("peso fuera de rango");
    } else peso=null;
    const tipo=d.type===undefined?null:d.type;
    if(tipo!==null&&(typeof tipo!=="string"||!ID_RE.test(tipo))) mal("tipo de entreno no válido");
    // Ánimo del día: de 1 (muy mal) a 5 (muy bien)
    const animo=d.a===undefined?null:d.a;
    if(animo!==null&&!(typeof animo==="number"&&Number.isInteger(animo)&&animo>=1&&animo<=5)) mal("ánimo no válido");
    const marcas=d.c||{};
    if(!esDic(marcas)) mal("marcas no válidas");
    const v={}, c={};
    if(peso!==null) v.w=peso;
    if(tipo!==null) v.type=tipo;
    if(animo!==null) v.a=animo;
    // Solo se guardan marcas de hábitos que existen
    for(const [k,val] of Object.entries(marcas)) if(val===true&&ID_RE.test(k)&&op.leer("habitos",k)) c[k]=true;
    if(Object.keys(c).length) v.c=c;
    if(Object.keys(v).length) op.poner("dias",fecha,v); else op.borrar("dias",fecha);
  }
  function guardarHistorial(op,fecha,d){
    if(!FECHA_RE.test(fecha)) mal("fecha no válida");
    if(!esDic(d)) mal("historial no válido");
    const v={};
    const frase=d.q;
    if(frase!==null&&frase!==undefined){ if(!ID_RE.test(String(frase))) mal("id de frase no válido"); v.q=String(frase); }
    if(d.img!==null&&d.img!==undefined){
      const imagen=String(d.img);
      if(imagen.length>300||imagen.includes("\u0000")) mal("ruta de imagen no válida");
      if(imagen) v.img=imagen;
    }
    op.poner("historial",fecha,v);
  }
  function nombreYColor(d){
    const nombre=cortar(texto(d.name).trim(),30), color=texto(d.color);
    if(!nombre) mal("la etiqueta necesita un nombre");
    if(!COLOR_RE.test(color)) mal("color no válido");
    return {nombre,color:color.toUpperCase()};
  }
  function guardarEtiqueta(op,eid,d){
    eid=comprobarId(eid,"etiqueta");
    if(!esDic(d)) mal("etiqueta no válida");
    const {nombre,color}=nombreYColor(d);
    op.poner("etiquetas",eid,{name:nombre,color});
  }
  function guardarTarea(op,tid,d){
    tid=comprobarId(tid,"tarea");
    if(!esDic(d)) mal("tarea no válida");
    const fecha=texto(d.date);
    if(!FECHA_RE.test(fecha)) mal("fecha de la tarea no válida");
    const titulo=cortar(texto(d.title).trim(),120);
    if(!titulo) mal("la tarea necesita un título");
    if(!PRIORIDADES.has(d.prio)) mal("prioridad no válida");
    if(!LISTAS.has(d.list)) mal("lista no válida");
    const etiquetas=d.tags||[], checklist=d.check||[];
    if(!Array.isArray(etiquetas)) mal("etiquetas no válidas");
    if(!Array.isArray(checklist)||checklist.length>100) mal("tarea no válida");
    const check=[];
    for(const punto of checklist){
      if(!esDic(punto)) mal("elemento de la checklist no válido");
      const t=cortar(texto(punto.t).trim(),300);
      if(t) check.push({id:comprobarId(punto.id,"elemento"),t,d:!!punto.d});
    }
    const prev=op.leer("tareas",tid);
    const tags=[];
    // Solo se asocian etiquetas que existen
    for(const e of etiquetas){ const s=String(e); if(ID_RE.test(s)&&op.leer("etiquetas",s)&&!tags.includes(s)) tags.push(s); }
    op.poner("tareas",tid,{date:fecha,title:titulo,notes:cortar(texto(d.notes),2000),prio:d.prio,list:d.list,
      created:prev?prev.created:(cortar(texto(d.created),40)||fecha),tags,check,done:d.done?cortar(String(d.done),40):null,archived:d.archived?cortar(String(d.archived),40):null});
  }
  function guardarNotas(op,fecha,d){
    if(!FECHA_RE.test(fecha)) mal("fecha no válida");
    if(!esDic(d)) mal("notas no válidas");
    const r=cortar(texto(d.r),20000), n=cortar(texto(d.n),20000);
    if(!r.trim()&&!n.trim()){ op.borrar("notas",fecha); return; }   // día sin nada escrito
    op.poner("notas",fecha,{r,n});
  }
  function guardarEvento(op,eid,d){
    eid=comprobarId(eid,"evento");
    if(!esDic(d)) mal("evento no válido");
    const inicio=texto(d.start), fin=texto(d.end||d.start);
    if(!FECHA_RE.test(inicio)||!FECHA_RE.test(fin)) mal("fechas del evento no válidas");
    const a=fechaReal(inicio), b=fechaReal(fin);
    if(a===null||b===null) mal("fechas del evento no válidas");
    const dias=Math.round((b-a)/86400000);
    if(dias<0) mal("el evento termina antes de empezar");
    if(dias>MAX_DIAS_EVENTO) mal("el evento dura demasiado");
    const hora=texto(d.time);
    if(hora&&!HORA_RE.test(hora)) mal("hora no válida");
    const titulo=cortar(texto(d.title).trim(),120);
    if(!titulo) mal("el evento necesita un título");
    const color=texto(d.color);
    if(!COLOR_RE.test(color)) mal("color no válido");
    const prev=op.leer("eventos",eid);
    op.poner("eventos",eid,{start:inicio,end:fin,time:hora,title:titulo,color:color.toUpperCase(),
      created:prev?prev.created:(cortar(texto(d.created),40)||inicio)});
  }

  // ---- tableros ----
  function guardarTablero(op,bid,d){
    bid=comprobarId(bid,"tablero");
    if(!esDic(d)) mal("tablero no válido");
    const nombre=cortar(texto(d.name).trim(),60), color=texto(d.color);
    if(!nombre) mal("el tablero necesita un nombre");
    if(!COLOR_RE.test(color)) mal("color no válido");
    const prev=op.leer("tableros",bid);
    op.poner("tableros",bid,{name:nombre,color:color.toUpperCase(),fav:!!d.fav,order:entero(dato(d,"order",0),"orden"),
      created:prev?prev.created:cortar(texto(d.created),40)});
  }
  function guardarEtiquetaTablero(op,eid,d){
    eid=comprobarId(eid,"etiqueta");
    if(!esDic(d)) mal("etiqueta no válida");
    const {nombre,color}=nombreYColor(d);
    const tablero=comprobarId(d.board,"tablero");
    if(!op.leer("tableros",tablero)) errorBD();
    op.poner("etiquetas_tablero",eid,{board:tablero,name:nombre,color});
  }
  function guardarLista(op,lid,d){
    lid=comprobarId(lid,"lista");
    if(!esDic(d)) mal("lista no válida");
    const titulo=cortar(texto(d.title).trim(),60);
    if(!titulo) mal("la lista necesita un título");
    const tablero=comprobarId(d.board,"tablero"), orden=entero(dato(d,"order",0),"orden");
    if(!op.leer("tableros",tablero)) errorBD();
    op.poner("listas",lid,{board:tablero,title:titulo,order:orden,collapsed:!!d.collapsed});
  }
  function guardarTarjeta(op,cid,d){
    cid=comprobarId(cid,"tarjeta");
    if(!esDic(d)) mal("tarjeta no válida");
    const listaId=comprobarId(d.list,"lista");
    const titulo=cortar(texto(d.title).trim(),200);
    if(!titulo) mal("la tarjeta necesita un título");
    if(!PRIORIDADES_TARJETA.has(d.prio)) mal("prioridad no válida");
    const limite=texto(d.due);
    if(limite&&!FECHA_RE.test(limite)) mal("fecha límite no válida");
    const etiquetas=d.labels||[], checklist=d.check||[];
    if(!Array.isArray(etiquetas)||!Array.isArray(checklist)||checklist.length>100) mal("tarjeta no válida");
    const orden=entero(dato(d,"order",0),"orden");
    const enLista=op.leer("listas",listaId);
    if(!enLista) errorBD();
    const prev=op.leer("tarjetas",cid);
    const labels=[];
    // Solo etiquetas que existen y son del mismo tablero que la tarjeta
    for(const e of etiquetas){
      const s=String(e), et=ID_RE.test(s)?op.leer("etiquetas_tablero",s):null;
      if(et&&et.board===enLista.board&&!labels.includes(s)) labels.push(s);
    }
    const check=[];
    for(const punto of checklist){
      if(!esDic(punto)) mal("elemento de la checklist no válido");
      const t=cortar(texto(punto.t).trim(),300);
      if(t) check.push({id:comprobarId(punto.id,"elemento"),t,d:!!punto.d});
    }
    op.poner("tarjetas",cid,{list:listaId,title:titulo,desc:cortar(texto(d.desc),10000),prio:d.prio,due:limite,labels,check,order:orden,
      created:prev?prev.created:cortar(texto(d.created),40),archived:d.archived?cortar(String(d.archived),40):null});
  }

  // ---- mapas de nodos ----
  function guardarMapa(op,mid,d){
    mid=comprobarId(mid,"mapa");
    if(!esDic(d)) mal("mapa no válido");
    const titulo=cortar(texto(d.title).trim(),80), color=texto(d.color);
    if(!titulo) mal("el mapa necesita un título");
    if(!COLOR_RE.test(color)) mal("color no válido");
    const prev=op.leer("mapas",mid);
    op.poner("mapas",mid,{title:titulo,color:color.toUpperCase(),fav:!!d.fav,order:entero(dato(d,"order",0),"orden"),
      notes:cortar(texto(d.notes),LIMITE_LIBRETA),mode:modoLibreta(d),created:prev?prev.created:cortar(texto(d.created),40)});
  }
  // Cómo se escribe la libreta: «texto» (con barra de herramientas) o Markdown (vacío). Lo demás cuenta como Markdown.
  const modoLibreta=d=>d.mode==="texto"?"texto":"";
  function guardarNodo(op,nid,d){
    nid=comprobarId(nid,"nodo");
    if(!esDic(d)) mal("nodo no válido");
    let mapa=comprobarId(d.map,"mapa");
    let padre=d.parent;
    // Un nodo de una rama colocada en otro mapa se ve en ese mapa, pero sigue siendo del mapa de su rama
    const anterior=op.leer("nodos",nid), raiz=raizAjena(nid);
    if(anterior&&ajeno(espacioDeRegistro("nodos",nid))) mapa=anterior.map;
    else if(padre&&ID_RE.test(String(padre))&&ajeno(espacioDeRegistro("nodos",String(padre)))){ const f=op.leer("nodos",String(padre)); if(f) mapa=f.map; }
    if(raiz&&anterior){
      // La raíz de una rama recibida: su padre es de otra persona y su sitio, mío (en el montaje)
      const x=realONada(d.x), y=realONada(d.y);
      if(x!==null&&y!==null&&(x!==anterior.x||y!==anterior.y)){
        const m=op.leer("montajes",raiz.id)||{mapa:null,padre:null};
        op.poner("montajes",raiz.id,{mapa:m.mapa||null,padre:m.padre||null,x,y});
      }
      d={...d,x:anterior.x,y:anterior.y};
      padre=anterior.parent||null;
      if(padre){ const titulo=cortar(texto(d.title).trim(),120); if(!titulo) mal("el nodo necesita un título");
        const color=texto(d.color); if(color&&!COLOR_RE.test(color)) mal("color no válido");
        op.poner("nodos",nid,{...anterior,title:titulo,color:color.toUpperCase(),notes:cortar(texto(d.notes),LIMITE_LIBRETA),mode:modoLibreta(d)});
        return; }
    }
    if(padre){
      padre=comprobarId(padre,"nodo");
      const fila=op.leer("nodos",padre);
      if(!fila||fila.map!==mapa||padre===nid) mal("el nodo padre no es de este mapa");
    } else padre=null;
    // De una rama de otra persona no se saca nada (solo quien la compartió puede hacerlo)
    const suya=anterior&&espacioDeRegistro("nodos",nid);
    if(ajeno(suya)&&!raiz&&(!padre||espacioDeRegistro("nodos",padre)!==suya)) mal("no se puede sacar un nodo de una rama compartida");
    const titulo=cortar(texto(d.title).trim(),120);
    if(!titulo) mal("el nodo necesita un título");
    const color=texto(d.color);
    if(color&&!COLOR_RE.test(color)) mal("color no válido");
    const x=realONada(d.x), y=realONada(d.y);
    if(!mapaExiste(op,mapa)) errorBD();
    const prev=op.leer("nodos",nid);
    op.poner("nodos",nid,{map:mapa,parent:padre,title:titulo,color:color.toUpperCase(),x,y,
      notes:cortar(texto(d.notes),LIMITE_LIBRETA),mode:modoLibreta(d),created:prev?prev.created:cortar(texto(d.created),40)});
  }
  function guardarConexion(op,cid,d){
    cid=comprobarId(cid,"conexión");
    if(!esDic(d)) mal("conexión no válida");
    const a=comprobarId(d.a,"nodo"), b=comprobarId(d.b,"nodo");
    const na=op.leer("nodos",a), nb=op.leer("nodos",b);
    if(a===b||!na||!nb) mal("conexión no válida");
    // Solo se conectan nodos del mismo nivel (mismo mapa y mismo nodo padre)
    if(na.map!==nb.map||(na.parent||null)!==(nb.parent||null)) mal("solo se pueden conectar nodos del mismo nivel");
    op.poner("conexiones",cid,{a,b});
  }
  // Objetivo con fecha: racha, % de un hábito, tareas, reflexiones, libros o nivel; su progreso se calcula de los datos
  function guardarObjetivo(op,oid,d){
    oid=comprobarId(oid,"objetivo");
    if(!esDic(d)) mal("objetivo no válido");
    const tipo=texto(d.tipo);
    if(!TIPOS_OBJETIVO.has(tipo)) mal("tipo de objetivo no válido");
    const ref=d.ref===undefined||d.ref===null||d.ref===""?null:d.ref;
    if(ref!==null&&(typeof ref!=="string"||!ID_RE.test(ref))) mal("objetivo no válido");
    if(tipo==="habito"&&!ref) mal("el objetivo necesita un hábito");
    const meta=d.meta;
    if(!(typeof meta==="number"&&Number.isInteger(meta)&&meta>=1&&meta<=(tipo==="habito"?100:100000))) mal("meta no válida");
    const desde=texto(d.desde), hasta=texto(d.hasta);
    if(!FECHA_RE.test(desde)||!FECHA_RE.test(hasta)) mal("fechas del objetivo no válidas");
    const a=fechaReal(desde), b=fechaReal(hasta);
    if(a===null||b===null) mal("fechas del objetivo no válidas");
    const dias=Math.round((b-a)/86400000);
    if(dias<0) mal("el objetivo termina antes de empezar");
    if(dias>1830) mal("el objetivo dura demasiado");
    const prev=op.leer("objetivos",oid);
    op.poner("objetivos",oid,{titulo:cortar(texto(d.titulo).trim(),80),tipo,ref,meta,desde,hasta,archivado:d.archivado===true,
      creado:prev?prev.creado:cortar(texto(d.creado),40)});
  }
  // Área de color de un mapa: rectángulo, cuadrado, óvalo o círculo, en un nivel (el del mapa o el de dentro de un nodo)
  function guardarZona(op,zid,d){
    zid=comprobarId(zid,"área");
    if(!esDic(d)) mal("área no válida");
    let mapa=comprobarId(d.map,"mapa");
    let padre=d.parent;
    // Dentro de una rama colocada en otro mapa: el mapa es el de la rama
    const anterior=op.leer("zonas",zid);
    if(anterior&&ajeno(espacioDeRegistro("zonas",zid))) mapa=anterior.map;
    else if(padre&&ID_RE.test(String(padre))&&ajeno(espacioDeRegistro("nodos",String(padre)))){ const f=op.leer("nodos",String(padre)); if(f) mapa=f.map; }
    if(!mapaExiste(op,mapa)) mal("el mapa no existe");
    if(padre){
      padre=comprobarId(padre,"nodo");
      const fila=op.leer("nodos",padre);
      if(!fila||fila.map!==mapa) mal("el nodo no es de este mapa");
    } else padre=null;
    const forma=texto(d.shape);
    if(!FORMAS_ZONA.has(forma)) mal("forma no válida");
    const x=realONada(d.x), y=realONada(d.y);
    if(x===null||y===null) mal("posición no válida");
    const num=v=>typeof v==="number"?v:typeof v==="string"&&v.trim()!==""?Number(v):NaN;
    const ancho=num(d.w), alto0=num(d.h);
    if(!(Number.isFinite(ancho)&&ancho>=10&&ancho<=100000&&Number.isFinite(alto0)&&alto0>=10&&alto0<=100000)) mal("tamaño de área no válido");
    const alto=forma==="cuadrado"||forma==="circulo"?ancho:alto0;          // cuadrados y círculos: igual de anchos que de altos
    const color=texto(d.color);
    if(!COLOR_RE.test(color)) mal("color no válido");
    const prev=op.leer("zonas",zid);
    op.poner("zonas",zid,{map:mapa,parent:padre,title:cortar(texto(d.title).trim(),80),shape:forma,x,y,w:ancho,h:alto,color:color.toUpperCase(),
      locked:d.locked===true,order:entero(dato(d,"order",0),"orden"),created:prev?prev.created:cortar(texto(d.created),40)});
  }

  // ---- imágenes de las libretas ----
  function deBase64(b64){
    let bin; try{ bin=atob(b64); }catch(e){ mal("imagen no válida"); }
    const u=new Uint8Array(bin.length); for(let i=0;i<bin.length;i++) u[i]=bin.charCodeAt(i);
    return u;
  }
  function aBase64(buf){
    const u=new Uint8Array(buf); let s="";
    for(let i=0;i<u.length;i+=0x8000) s+=String.fromCharCode.apply(null,u.subarray(i,i+0x8000));
    return btoa(s);
  }
  // Se comprueba que el contenido es de verdad una imagen del tipo indicado
  function guardarAdjunto(op,aid,d){
    aid=comprobarId(aid,"imagen");
    if(!esDic(d)) mal("imagen no válida");
    const tipo=texto(d.tipo);
    if(!TIPOS_IMAGEN.has(tipo)) mal("tipo de imagen no admitido");
    const crudo=deBase64(texto(d.datos));
    if(!(crudo.length>0&&crudo.length<=MAX_IMAGEN)) mal("imagen demasiado grande");
    const es=(desde,bytes)=>bytes.every((x,i)=>crudo[desde+i]===x), asc=s=>[...s].map(c=>c.charCodeAt(0));
    const firmas={"image/png":es(0,[0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A]),"image/jpeg":es(0,[0xFF,0xD8,0xFF]),
      "image/gif":es(0,asc("GIF87a"))||es(0,asc("GIF89a")),"image/webp":es(0,asc("RIFF"))&&es(8,asc("WEBP"))};
    if(!firmas[tipo]) mal("el contenido no es una imagen válida");
    const ancho=entero(d.ancho,"ancho"), alto=entero(d.alto,"alto");
    if(!(ancho>0&&ancho<=20000&&alto>0&&alto<=20000)) mal("tamaño de imagen no válido");
    const prev=op.leer("adjuntos",aid);
    op.poner("adjuntos",aid,{t:tipo,w:ancho,h:alto,bytes:crudo.length,creado:prev?prev.creado:new Date().toISOString()});
    op.blobs.set(aid,crudo.buffer);
    op.sinBlob.delete(aid);
  }
  async function copiaAdjuntos(){
    const out={};
    for(const a of await Almacen.todos("adjuntos")){
      const r=mem.adjuntos.get(a.id);
      if(r&&!r.borrado&&a.datos) out[a.id]={tipo:r.valores.t,ancho:r.valores.w,alto:r.valores.h,datos:aBase64(a.datos)};
    }
    return out;
  }
  // Marca las imágenes que ya no están en ninguna libreta y borra las que llevan 30 días así
  let limpiezaPermitida=()=>true;
  function limpiarAdjuntos(){
    return encolar(async()=>{
      if(!mem||!limpiezaPermitida()) return;
      const huerfanos=(await Almacen.meta("huerfanos"))||{}, hoy=hoyLocal(), op=new Operacion();
      const libretas=[]; for(const t of ["nodos","mapas"]) for(const r of mem[t].values()) if(!r.borrado&&r.valores.notes) libretas.push(r.valores.notes);
      let cambia=false;
      for(const [id,r] of mem.adjuntos){
        if(r.borrado){ if(huerfanos[id]){ delete huerfanos[id]; cambia=true; } continue; }
        if(r.espacio) continue;                                   // las de una rama compartida las cuida quien las subió
        const usada=libretas.some(n=>n.includes("imagen:"+id+")")||n.includes("imagen:"+id+"|"));
        if(usada&&huerfanos[id]){ delete huerfanos[id]; cambia=true; }
        else if(!usada&&!huerfanos[id]){ huerfanos[id]=hoy; cambia=true; }
        else if(!usada&&(fechaReal(hoy)-fechaReal(huerfanos[id]))/86400000>=DIAS_HUERFANAS){ op.borrar("adjuntos",id); delete huerfanos[id]; cambia=true; }
      }
      await confirmar(op);
      if(cambia) await Almacen.ponerMeta("huerfanos",huerfanos);
    });
  }

  // ---- borrados: se marca el registro y, como los ON DELETE CASCADE del esquema, lo que cuelga de él ----
  function borrarTablero(op,id){
    id=comprobarId(id,"tablero"); op.borrar("tableros",id);
    for(const [eid,e] of op.todos("etiquetas_tablero")) if(e.board===id) op.borrar("etiquetas_tablero",eid);
    for(const [lid,l] of op.todos("listas")) if(l.board===id) borrarLista(op,lid);
  }
  function borrarLista(op,id){
    id=comprobarId(id,"lista"); op.borrar("listas",id);
    for(const [cid,c] of op.todos("tarjetas")) if(c.list===id) op.borrar("tarjetas",cid);
  }
  // Lo que otros me han compartido no se borra desde aquí (se sale de la rama)
  function borrarMapa(op,id){
    id=comprobarId(id,"mapa");
    if(ajeno(espacioDeRegistro("mapas",id))) mal("este mapa es compartido: para quitarlo, sal de él");
    op.borrar("mapas",id);
    const fuera=new Set();
    for(const [nid,n] of op.todos("nodos")) if(n.map===id&&!ajeno(espacioDeRegistro("nodos",nid))){ op.borrar("nodos",nid); fuera.add(nid); }
    for(const [cid,c] of op.todos("conexiones")) if(fuera.has(c.a)||fuera.has(c.b)) op.borrar("conexiones",cid);
    for(const [zid,z] of op.todos("zonas")) if(z.map===id&&!ajeno(espacioDeRegistro("zonas",zid))) op.borrar("zonas",zid);
  }
  function borrarNodo(op,id){
    id=comprobarId(id,"nodo");
    if(raizAjena(id)) mal("es la raíz de una rama compartida: para quitarla, sal de ella");
    const nodos=op.todos("nodos"), fuera=new Set([id]);
    for(let crece=true;crece;){ crece=false; for(const [nid,n] of nodos) if(n.parent&&fuera.has(n.parent)&&!fuera.has(nid)){ fuera.add(nid); crece=true; } }
    for(const nid of fuera) op.borrar("nodos",nid);
    for(const [cid,c] of op.todos("conexiones")) if(fuera.has(c.a)||fuera.has(c.b)) op.borrar("conexiones",cid);
    for(const [zid,z] of op.todos("zonas")) if(z.parent&&fuera.has(z.parent)) op.borrar("zonas",zid);
  }
  const borrarSimple=(tabla,que)=>(op,id)=>op.borrar(tabla,comprobarId(id,que));

  // Dónde veo una rama que me han compartido: colocada dentro de un mapa mío (y bajo un nodo, si se elige) y
  // dónde está su raíz. Es mío: va a mi cuenta, no a la rama.
  function guardarMontaje(op,eid,d){
    eid=comprobarId(eid,"rama");
    if(!esDic(d)) mal("montaje no válido");
    const mapa=d.mapa?comprobarId(d.mapa,"mapa"):null, padre=d.padre?comprobarId(d.padre,"nodo"):null;
    if(mapa&&(!op.leer("mapas",mapa)||espacioDeRegistro("mapas",mapa))) mal("el mapa no existe");
    if(padre){ const f=op.leer("nodos",padre); if(!mapa||!f||f.map!==mapa||ajeno(espacioDeRegistro("nodos",padre))) mal("el nodo no es de este mapa"); }
    op.poner("montajes",eid,{mapa,padre,x:realONada(d.x),y:realONada(d.y)});
  }

  // ---- librería: libros, por dónde va la lectura y subrayados ----
  const fechaISO=(v,defecto)=>{ const t=texto(v); return t&&!Number.isNaN(Date.parse(t))?new Date(Date.parse(t)).toISOString():defecto; };
  const fraccion=v=>{ const n=Number(v); return Number.isFinite(n)?Math.min(1,Math.max(0,n)):0; };
  function guardarLibro(op,id,d){
    id=comprobarId(id,"libro");
    if(!esDic(d)) mal("libro no válido");
    const formato=texto(d.formato);
    if(!FORMATOS_LIBRO[formato]) mal("formato de libro no admitido");
    const titulo=cortar(texto(d.titulo).trim(),200);
    if(!titulo) mal("el libro necesita un título");
    const portada=texto(d.portada);
    if(portada&&!(portada.length<=MAX_PORTADA&&/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(portada))) mal("portada no válida");
    const bytes=entero(d.bytes,"tamaño");
    if(!(bytes>0&&bytes<=MAX_LIBRO)) mal("tamaño de libro no válido");
    const prev=op.leer("libros",id);
    op.poner("libros",id,{titulo,autor:cortar(texto(d.autor).trim(),200),formato,bytes,archivo:comprobarId(d.archivo,"archivo"),
      portada,creado:prev?prev.creado:fechaISO(d.creado,new Date().toISOString())});
  }
  function borrarLibro(op,id){
    id=comprobarId(id,"libro");
    const libro=op.leer("libros",id);
    op.borrar("libros",id); op.borrar("lecturas",id);
    for(const [sid,sub] of op.todos("subrayados")) if(sub.libro===id) op.borrar("subrayados",sid);
    if(libro&&op.leer("archivos",libro.archivo)) op.borrar("archivos",libro.archivo);
  }
  function guardarLectura(op,id,d){
    id=comprobarId(id,"libro");
    if(!esDic(d)) mal("lectura no válida");
    if(!op.leer("libros",id)) mal("el libro no existe");
    const lugar=entero(d.lugar,"lugar");
    if(!(lugar>=0&&lugar<100000)) mal("lugar no válido");
    op.poner("lecturas",id,{lugar,frac:fraccion(d.frac),pct:fraccion(d.pct),leido:fechaISO(d.leido,new Date().toISOString())});
  }
  function guardarSubrayado(op,id,d){
    id=comprobarId(id,"subrayado");
    if(!esDic(d)) mal("subrayado no válido");
    const libro=comprobarId(d.libro,"libro");
    if(!op.leer("libros",libro)) mal("el libro no existe");
    const lugar=entero(d.lugar,"lugar"), ini=entero(d.ini,"inicio"), fin=entero(d.fin,"fin");
    if(!(lugar>=0&&lugar<100000&&ini>=0&&fin>ini&&fin-ini<=20000)) mal("subrayado no válido");
    const color=texto(d.color)||"amarillo";
    if(!COLORES_SUBRAYADO.has(color)) mal("color no válido");
    const prev=op.leer("subrayados",id);
    op.poner("subrayados",id,{libro,lugar,ini,fin,texto:cortar(texto(d.texto),1000),nota:cortar(texto(d.nota),5000),color,
      creado:prev?prev.creado:fechaISO(d.creado,new Date().toISOString())});
  }
  // Lo que cuelga de un libro que ya no existe no se muestra
  async function leerLibreria(){
    const vivos=t=>{ const o=new Map(); for(const [id,r] of mem[t]) if(!r.borrado) o.set(id,r.valores); return o; };
    const aqui=new Set(await Almacen.tx(["adjuntos"],"readonly",s=>Almacen.pedir(s.adjuntos.getAllKeys())));
    const librosT=vivos("libros"), archivosT=vivos("archivos"), out={libros:{},lecturas:{},subrayados:{},archivos:{}};
    for(const [id,v] of librosT){
      out.libros[id]={...v};
      // «aqui»: el archivo está en este dispositivo; «cuenta»: consta como archivo del libro (y puede estar en la cuenta)
      out.archivos[v.archivo]={bytes:archivosT.has(v.archivo)?archivosT.get(v.archivo).bytes:v.bytes,aqui:aqui.has(v.archivo),cuenta:archivosT.has(v.archivo)};
    }
    for(const [id,v] of vivos("lecturas")) if(librosT.has(id)) out.lecturas[id]={...v};
    for(const [id,v] of vivos("subrayados")) if(librosT.has(v.libro)) out.subrayados[id]={...v};
    return out;
  }
  // El contenido de un libro no viaja como texto: se guarda tal cual (ArrayBuffer), tras comprobar que es lo que dice ser
  function guardarArchivo(id,formato,datos){
    return encolar(async()=>{
      await preparar();
      id=comprobarId(id,"archivo");
      if(!FORMATOS_LIBRO[formato]) mal("formato de libro no admitido");
      if(!(datos instanceof ArrayBuffer)||!(datos.byteLength>0&&datos.byteLength<=MAX_LIBRO)) mal("libro demasiado grande");
      const u=new Uint8Array(datos,0,Math.min(1024,datos.byteLength));
      const cabecera=String.fromCharCode.apply(null,u);
      if(formato==="pdf"?!cabecera.includes("%PDF-"):!(u[0]===0x50&&u[1]===0x4B&&u[2]===0x03&&u[3]===0x04)) mal("el archivo no es un "+formato.toUpperCase()+" válido");
      const op=new Operacion(), prev=op.leer("archivos",id);
      op.poner("archivos",id,{t:FORMATOS_LIBRO[formato],bytes:datos.byteLength,creado:prev?prev.creado:new Date().toISOString()});
      op.blobs.set(id,datos);
      await confirmar(op);
    });
  }
  // Devuelve el contenido de un libro (ArrayBuffer) o null. Con cuenta, si no está en este dispositivo se descarga
  async function leerArchivo(id){
    await preparar();
    let a=await Almacen.leer("adjuntos",id);
    if((!a||!a.datos)&&alFaltar&&mem.archivos.has(id)&&!mem.archivos.get(id).borrado) a=await alFaltar(id);
    return a&&a.datos?a.datos:null;
  }

  const RUTAS={
    "etiquetas/":[guardarEtiqueta,borrarSimple("etiquetas","etiqueta")],
    "tareas/":[guardarTarea,borrarSimple("tareas","tarea")],
    "eventos/":[guardarEvento,borrarSimple("eventos","evento")],
    "tableros/":[guardarTablero,borrarTablero],
    "etiquetas-tablero/":[guardarEtiquetaTablero,borrarSimple("etiquetas_tablero","etiqueta")],
    "listas/":[guardarLista,borrarLista],
    "tarjetas/":[guardarTarjeta,borrarSimple("tarjetas","tarjeta")],
    "mapas/":[guardarMapa,borrarMapa],
    "nodos/":[guardarNodo,borrarNodo],
    "conexiones/":[guardarConexion,borrarSimple("conexiones","conexión")],
    "zonas/":[guardarZona,borrarSimple("zonas","área")],
    "objetivos/":[guardarObjetivo,borrarSimple("objetivos","objetivo")],
    "montajes/":[guardarMontaje,borrarSimple("montajes","rama")],
    "libros/":[guardarLibro,borrarLibro],
    "lecturas/":[guardarLectura,borrarSimple("lecturas","libro")],
    "subrayados/":[guardarSubrayado,borrarSimple("subrayados","subrayado")],
  };

  // ---- importar una copia (la que exporta Ascenso, también la versión clásica de Python) ----
  function importar(op,estado){
    if(!esDic(estado)||!esDic(estado.days)) mal("copia no válida");
    // Se sustituye todo menos las imágenes, igual que en el servidor
    for(const t of TABLAS) if(t!=="adjuntos"&&!TABLAS_LIBRERIA.has(t)) for(const id of op.todos(t).keys()) if(!ajeno(espacioDeRegistro(t,id))) op.borrar(t,id);
    const config={}; for(const k of ["plan","planes","thr","tipos","perfil"]) if(estado[k]!==null&&estado[k]!==undefined) config[k]=estado[k];
    guardarConfig(op,config);
    guardarHabitos(op,estado.habits||[]);
    for(const [fecha,d] of Object.entries(estado.days)) guardarDia(op,fecha,d);
    const cada=(clave,guardar)=>{ const c=estado[clave]||{}; if(esDic(c)) for(const [id,d] of Object.entries(c)) guardar(op,id,d); };
    cada("hist",guardarHistorial); cada("tags",guardarEtiqueta); cada("tasks",guardarTarea); cada("notes",guardarNotas); cada("events",guardarEvento);
    cada("boards",guardarTablero); cada("blabels",guardarEtiquetaTablero); cada("blists",guardarLista); cada("cards",guardarTarjeta); cada("maps",guardarMapa);
    cada("adjuntos",guardarAdjunto);
    const nodos=estado.mnodes||{};
    if(esDic(nodos)){
      // Un padre siempre antes que sus hijos
      const prof=(id,visto)=>{ const p=(nodos[id]||{}).parent; return !p||!(p in nodos)||visto.includes(p)?0:1+prof(p,[...visto,id]); };
      const orden=Object.entries(nodos).map(e=>[prof(e[0],[]),e]).sort((a,b)=>a[0]-b[0]);
      for(const [,[id,d]] of orden) guardarNodo(op,id,d);
    }
    cada("mlinks",guardarConexion);
    cada("mzones",guardarZona);
    cada("objetivos",guardarObjetivo);
  }

  // ---- imágenes del día: la lista se genera al publicar (herramientas/generar.py) ----
  async function listarImagenes(){
    const r=await fetch("assets/images/lista.json",{cache:"no-cache"});
    if(!r.ok) throw new Error("no hay lista de imágenes");
    const l=await r.json();
    if(!Array.isArray(l)) throw new Error("lista de imágenes no válida");
    return l.filter(x=>x&&typeof x.nombre==="string"&&typeof x.url==="string");
  }

  // ---- direcciones de las imágenes de las libretas (se leen de la base de datos según hacen falta) ----
  const urls=new Map(), cargando=new Set();
  const HUECO="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";
  let alFaltar=null;
  function urlAdjunto(id){
    if(urls.has(id)) return urls.get(id);
    if(!cargando.has(id)){
      cargando.add(id);
      (async()=>{
        let a=await Almacen.leer("adjuntos",id);
        if((!a||!a.datos)&&alFaltar) a=await alFaltar(id);          // con cuenta: se descarga
        if(!a||!a.datos) return;
        const u=URL.createObjectURL(new Blob([a.datos],{type:a.tipo}));
        urls.set(id,u);
        for(const im of document.querySelectorAll('img[data-adj="'+CSS.escape(id)+'"]')) im.src=u;
      })().catch(()=>{}).then(()=>cargando.delete(id));
    }
    return HUECO;
  }

  // La imagen de una libreta como Blob (para la copia en HTML de una rama); null si no está ni se puede descargar
  async function blobAdjunto(id){
    let a=await Almacen.leer("adjuntos",id);
    if((!a||!a.datos)&&alFaltar) a=await alFaltar(id);
    return a&&a.datos?new Blob([a.datos],{type:a.tipo}):null;
  }

  // ---------------------------------------------------------------- sincronización con la cuenta
  // ¿Gana la versión «a» a la «b»? El último cambio según «actualizado»; si empatan, el dispositivo mayor
  const gana=(a,b)=>!b||a.actualizado>b.actualizado||(a.actualizado===b.actualizado&&(a.dispositivo||"")>(b.dispositivo||""));
  const registroValido=r=>esDic(r)&&TABLAS.includes(r.tabla)&&typeof r.id==="string"&&r.id.length>0&&r.id.length<=40
    &&typeof r.actualizado==="string"&&!Number.isNaN(Date.parse(r.actualizado))&&(r.borrado===true||esDic(r.valores));

  // Un cambio que llega por una rama compartida (r.deEspacio): solo puede tocar lo de esa rama, y solo lo que
  // la rama permite. Lo que no cuadra se ignora (devuelve null); la raíz solo la mueve o la borra quien compartió.
  function filtrarDeEspacio(r,local){
    const e=espacios.get(r.deEspacio);
    if(!e||!TABLAS_ESPACIO.has(r.tabla)) return null;
    if(local&&(local.espacio||null)!==r.deEspacio) return null;               // no pisar nada de fuera de la rama
    if(r.tabla==="adjuntos"&&r.borrado) return null;                             // una imagen no se borra a los demás
    if(!r.borrado){
      if(r.tabla==="mapas"&&!(e.raiz.tipo==="mapa"&&e.raiz.mapa===r.id)) return null;
      if((r.tabla==="nodos"||r.tabla==="zonas")&&r.valores.map!==e.raiz.mapa) return null;
      if(r.tabla==="nodos"&&r.valores.parent&&r.id!==e.raiz.nodo){
        const p=mem.nodos.get(String(r.valores.parent));
        if(p&&(p.espacio||null)!==r.deEspacio) return null;                       // sacar un nodo de la rama, no
      }
    }
    const esRaiz=(r.tabla==="nodos"&&r.id===e.raiz.nodo)||(r.tabla==="mapas"&&e.raiz.tipo==="mapa"&&r.id===e.raiz.mapa);
    if(esRaiz&&!r.deDueno){
      if(r.borrado) return null;
      if(r.tabla==="nodos"&&local&&!local.borrado) return {...r,valores:{...r.valores,parent:local.valores.parent,x:local.valores.x,y:local.valores.y}};
    }
    return r;
  }
  // Aplica cambios llegados de otros dispositivos, sin volver a apuntarlos como pendientes.
  // «meta» son ajustes que se guardan en la misma transacción (por ejemplo, el último cambio recibido).
  function aplicarRemotos(remotos,meta){
    return encolar(async()=>{
      await preparar();
      const pendientes=new Map((await Almacen.todos("pendientes")).map(p=>[p.tabla+"\u0000"+p.id,p]));
      const ganan=new Map(), reafirmar=new Map();
      for(const r0 of remotos){
        if(!registroValido(r0)) continue;
        const k=r0.tabla+"\u0000"+r0.id, local=ganan.get(k)||mem[r0.tabla].get(r0.id);
        const r=r0.deEspacio?filtrarDeEspacio(r0,local):r0;
        if(!r) continue;
        const reg={tabla:r.tabla,id:r.id,actualizado:r.actualizado,borrado:r.borrado===true,valores:r.borrado===true?null:r.valores,dispositivo:String(r.dispositivo||"")};
        const e=r.deEspacio||(typeof r.espacio==="string"&&ID_RE.test(r.espacio)?r.espacio:null);
        if(e&&TABLAS_ESPACIO.has(r.tabla)) reg.espacio=e;
        if(gana(reg,local)){ ganan.set(k,reg); reafirmar.delete(k); }
        // Lo de aquí es más reciente y ya se había enviado: se vuelve a enviar, para que lo último que tenga la cuenta sea lo que vale
        else if(local&&(local.dispositivo||dispositivo)===dispositivo&&!pendientes.has(k)&&(local.actualizado!==reg.actualizado||local.dispositivo!==reg.dispositivo)) reafirmar.set(k,local);
      }
      await Almacen.tx(["registros","pendientes","adjuntos","meta"],"readwrite",s=>{
        for(const [k,r] of ganan){
          s.registros.put(r);
          if(pendientes.has(k)) s.pendientes.delete([r.tabla,r.id]);          // el cambio local pendiente ha perdido
          if((r.tabla==="adjuntos"||r.tabla==="archivos")&&r.borrado) s.adjuntos.delete(r.id);
        }
        for(const r of reafirmar.values()) s.pendientes.put({tabla:r.tabla,id:r.id,actualizado:r.actualizado,borrado:r.borrado,datos:r.valores,...(r.espacio?{espacio:r.espacio}:{})});
        for(const [clave,valor] of Object.entries(meta||{})) s.meta.put({clave,valor});
      });
      for(const r of ganan.values()){
        mem[r.tabla].set(r.id,r);
        const ms=Date.parse(r.actualizado); if(ms>ultimoMs&&ms<Date.now()+300000) ultimoMs=ms;
        if(r.tabla==="adjuntos"&&r.borrado){ const u=urls.get(r.id); if(u){ URL.revokeObjectURL(u); urls.delete(r.id); } }
      }
      if(ganan.size){
        if(canal) canal.postMessage({tipo:"cambio"});
        document.dispatchEvent(new CustomEvent("ascenso:datos-externos"));
      }
      return {aplicados:ganan.size,reenviar:reafirmar.size};
    });
  }
  // Las ramas compartidas de esta cuenta (las da sync.js al leerlas de la cuenta). Si una rama que me habían
  // compartido ya no está (me han quitado o se ha dejado de compartir), su contenido se borra de este dispositivo
  // sin avisar a nadie. Si era mía, lo suyo vuelve a ser solo mío. Devuelve true si algo ha cambiado.
  const ponerEspacios=lista=>encolar(async()=>{
    await preparar();
    const limpia=(lista||[]).filter(e=>esDic(e)&&ID_RE.test(String(e.id))&&esDic(e.raiz)&&ID_RE.test(String(e.raiz.mapa))&&(e.raiz.tipo==="mapa"||(e.raiz.tipo==="nodo"&&ID_RE.test(String(e.raiz.nodo)))))
      .map(e=>({id:String(e.id),rol:["dueno","editor","lector"].includes(e.rol)?e.rol:"lector",propio:e.propio===true,
        raiz:e.raiz.tipo==="nodo"?{tipo:"nodo",mapa:String(e.raiz.mapa),nodo:String(e.raiz.nodo)}:{tipo:"mapa",mapa:String(e.raiz.mapa)},
        titulo:cortar(texto(e.titulo),120),color:COLOR_RE.test(texto(e.color))?texto(e.color).toUpperCase():"",de:cortar(texto(e.de),60)}))
      .sort((a,b)=>a.id<b.id?-1:1);
    const antes=espacios;
    if(JSON.stringify([...antes.values()])===JSON.stringify(limpia)) return false;
    const fuera=[...antes.values()].filter(e=>!e.propio&&!limpia.some(x=>x.id===e.id)).map(e=>e.id);
    espacios=new Map(limpia.map(e=>[e.id,e]));
    await Almacen.ponerMeta("espacios",limpia);
    if(fuera.length){
      const quitar=[];
      for(const t of TABLAS_ESPACIO) for(const r of mem[t].values()) if(r.espacio&&fuera.includes(r.espacio)) quitar.push(r);
      await Almacen.tx(["registros","pendientes","adjuntos"],"readwrite",s=>{
        for(const r of quitar){ s.registros.delete([r.tabla,r.id]); s.pendientes.delete([r.tabla,r.id]); if(r.tabla==="adjuntos") s.adjuntos.delete(r.id); }
      });
      for(const r of quitar) mem[r.tabla].delete(r.id);
    }
    // Lo que entra o sale de una rama por el cambio
    await confirmar(new Operacion());
    if(canal) canal.postMessage({tipo:"cambio"});
    document.dispatchEvent(new CustomEvent("ascenso:datos-externos"));
    return true;
  });
  // Un registro tal como está aquí (para que sync.js suba a una rama las imágenes que usan sus libretas)
  const registro=(tabla,id)=>encolar(async()=>{ await preparar(); const r=mem[tabla]&&mem[tabla].get(id); return r?JSON.parse(JSON.stringify(r)):null; });
  // Apunta todo lo que hay en este dispositivo como pendiente de enviar (al unirlo a una cuenta)
  const encolarTodo=()=>encolar(async()=>{
    await preparar();
    await Almacen.tx(["pendientes"],"readwrite",s=>{
      for(const t of TABLAS) for(const r of mem[t].values()) s.pendientes.put({tabla:r.tabla,id:r.id,actualizado:r.actualizado,borrado:r.borrado,datos:r.valores,...(r.espacio?{espacio:r.espacio}:{})});
    });
  });
  // Borra los datos de este dispositivo (no la cuenta ni el identificador del dispositivo)
  const vaciarDatos=()=>encolar(async()=>{
    await preparar();
    await Almacen.tx(["registros","pendientes","adjuntos","meta"],"readwrite",s=>{
      s.registros.clear(); s.pendientes.clear(); s.adjuntos.clear(); s.meta.delete("huerfanos"); s.meta.delete("semilla");
      s.meta.delete("espacios"); s.meta.delete("bajas_espacio");
    });
    espacios=new Map();
    for(const u of urls.values()) URL.revokeObjectURL(u); urls.clear();
    for(const t of TABLAS) mem[t]=new Map();
    if(canal) canal.postMessage({tipo:"cambio"});
  });
  // Datos iniciales de una instalación nueva: se anota cuándo se pusieron, para saber si después se ha escrito algo propio
  const marcarSemilla=()=>encolar(async()=>{ await preparar(); await Almacen.ponerMeta("semilla",new Date(ultimoMs||Date.now()).toISOString()); });
  const hayDatosPropios=()=>encolar(async()=>{
    await preparar();
    const semilla=await Almacen.meta("semilla");
    // (El historial lo apunta la página sola cada día: no cuenta como algo escrito por la persona)
    for(const t of TABLAS) if(t!=="historial") for(const r of mem[t].values()) if(!semilla||r.actualizado>semilla) return true;
    return false;
  });
  // Guarda el contenido de una imagen descargada de la cuenta
  const guardarBlob=(id,tipo,datos)=>Almacen.guardar("adjuntos",{id,tipo,datos});
  // Imágenes de las libretas y archivos de libros que constan en los datos pero cuyo contenido aún no está aquí
  // (para tenerlos sin conexión: sync.js los descarga mientras hay red)
  const faltanEnDispositivo=()=>encolar(async()=>{
    await preparar();
    const aqui=new Set(await Almacen.tx(["adjuntos"],"readonly",s=>Almacen.pedir(s.adjuntos.getAllKeys())));
    const out=[];
    for(const t of ["adjuntos","archivos"]) for(const [id,r] of mem[t]) if(!r.borrado&&!aqui.has(id)) out.push({id,tabla:t,tipo:r.valores.t,bytes:r.valores.bytes||0});
    return out;
  });

  // ---------------------------------------------------------------- rutas
  async function atender(metodo,ruta,cuerpo){
    ruta=String(ruta).replace(/^\/?(api\/)?/,"");
    if(metodo==="GET"&&ruta==="ping") return {app:"ascenso",version:VERSION_APP};
    if(metodo==="POST"&&ruta==="apagar") return {ok:true};
    if(metodo==="GET"&&ruta==="imagenes") return listarImagenes();
    await preparar();
    if(metodo==="GET"&&ruta==="estado") return leerEstado();
    if(metodo==="GET"&&ruta==="adjuntos-copia") return copiaAdjuntos();
    if(metodo==="GET"&&ruta==="libreria") return leerLibreria();
    const op=new Operacion(), nada=v=>v===undefined?null:v;
    cuerpo=nada(cuerpo);
    if(metodo==="PUT"&&ruta.startsWith("adjuntos/")) guardarAdjunto(op,ruta.slice(9),cuerpo);
    else if(metodo==="PUT"&&ruta==="config") guardarConfig(op,cuerpo||{});
    else if(metodo==="PUT"&&ruta==="habitos") guardarHabitos(op,cuerpo);
    else if(metodo==="PUT"&&ruta.startsWith("dias/")) guardarDia(op,ruta.slice(5),cuerpo||{});
    else if(metodo==="PUT"&&ruta.startsWith("historial/")) guardarHistorial(op,ruta.slice(10),cuerpo||{});
    else if(metodo==="PUT"&&ruta.startsWith("notas/")) guardarNotas(op,ruta.slice(6),cuerpo);
    else if(metodo==="POST"&&ruta==="importar") importar(op,cuerpo);
    else {
      const prefijo=(metodo==="PUT"||metodo==="DELETE")?Object.keys(RUTAS).find(p=>ruta.startsWith(p)):null;
      if(!prefijo) throw new ErrorDatos("ruta desconocida");
      const [guardar,borrar]=RUTAS[prefijo], id=ruta.slice(prefijo.length);
      if(metodo==="PUT") guardar(op,id,cuerpo); else borrar(op,id);
    }
    await confirmar(op);
    return {ok:true};
  }
  // Lo que recibe la página es siempre una copia: nunca los objetos internos
  const api=(metodo,ruta,cuerpo)=>encolar(()=>atender(metodo,ruta,cuerpo===undefined?undefined:JSON.parse(JSON.stringify(cuerpo))))
    .then(r=>JSON.parse(JSON.stringify(r)));

  return {
    api, urlAdjunto, blobAdjunto, limpiarAdjuntos, preparar,
    // Para la sincronización con la cuenta (sync.js)
    alCambiar:f=>{ escuchas.push(f); },
    dispositivo:()=>preparar().then(()=>dispositivo),
    aplicarRemotos, encolarTodo, vaciarDatos, ponerEspacios, registro,
    espacios:()=>encolar(async()=>{ await preparar(); return JSON.parse(JSON.stringify([...espacios.values()])); }), marcarSemilla, hayDatosPropios, guardarBlob, faltanEnDispositivo,
    alFaltarAdjunto:f=>{ alFaltar=f; },
    // Para la librería (libreria.js)
    guardarArchivo, leerArchivo,
    permitirLimpieza:f=>{ limpiezaPermitida=f; },
  };
})();

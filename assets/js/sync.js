// Sincronización de Ascenso con la cuenta (Supabase), cifrada de extremo a extremo.
//
// Habla directamente con las API de Supabase usando fetch (Auth, PostgREST, Storage) y un WebSocket (Realtime):
// no hace falta ninguna librería. Lo que sube y baja son «cambios»: una fila por cada versión de un registro,
// con una etiqueta opaca y el contenido cifrado (ver cifrado.js). El servidor no puede leer nada.
//
//   Subida   cada cambio local espera en «pendientes» y se envía en lotes, 0,8 s después del último cambio.
//            Sin conexión se queda esperando y se reintenta (al volver la conexión, al volver a la app y cada cierto tiempo).
//   Bajada   se piden los cambios posteriores al último recibido. Realtime solo avisa de que hay algo nuevo.
//   Conflictos  gana la versión más reciente de cada registro (lo decide servidor-local.js al aplicarlos).
//
// La sesión (tokens) y las claves viven en IndexedDB; las claves no se pueden exportar. Nada va a localStorage
// ni a la consola.
"use strict";
window.AscensoSync=(()=>{
  const config=window.ASCENSO_CONFIG||{}, Local=window.AscensoLocal, Almacen=window.AscensoAlmacen, Cifrado=window.AscensoCifrado;
  const URL_BASE=String(config.supabaseUrl||"").replace(/\/+$/,""), CLAVE_PUBLICA=String(config.supabaseClave||"");
  const disponible=!config.clasico&&!!URL_BASE&&!!CLAVE_PUBLICA&&!!Local&&!!Cifrado&&typeof crypto==="object"&&!!crypto.subtle;
  const ESPERA_SUBIDA=800, LOTE_FILAS=40, LOTE_BYTES=3000000, PAGINA=100;
  // Un libro de la librería solo se sube a la cuenta si cabe en el tope por archivo del almacenamiento (16 MB, con margen
  // para el cifrado); los más grandes se quedan en el dispositivo donde se añadieron
  const LIMITE_ARCHIVO=16*1024*1024-4096;
  // Versión de lo que este código sabe leer. Al subir, se vuelve a descargar todo una vez: una versión anterior de
  // Ascenso pudo saltarse registros de tablas que no conocía (la librería)
  const ESQUEMA=2;

  // ---------------------------------------------------------------- peticiones
  class ErrorRed extends Error{ constructor(){ super("sin conexión"); } }
  class ErrorServidor extends Error{ constructor(estado,codigo,mensaje){ super(mensaje||codigo||("error "+estado)); this.estado=estado; this.codigo=String(codigo||""); } }
  class ErrorSesion extends Error{ constructor(){ super("la sesión ha caducado"); } }

  async function pedir(ruta,{metodo="GET",cuerpo,token,cabeceras,binario}={}){
    const h={apikey:CLAVE_PUBLICA,...(cabeceras||{})};
    if(token) h.Authorization="Bearer "+token;
    let body;
    if(cuerpo instanceof Uint8Array){ body=cuerpo; h["Content-Type"]="application/octet-stream"; }
    else if(cuerpo!==undefined){ body=JSON.stringify(cuerpo); h["Content-Type"]="application/json"; }
    let r;
    // Una red que no contesta (wifi sin salida, cobertura muy mala) cuenta como «sin conexión», en vez de dejar la
    // sincronización esperando para siempre. Los archivos tienen más margen: pueden pesar varios megas.
    const corte=new AbortController(), reloj=setTimeout(()=>corte.abort(),binario||body instanceof Uint8Array?300000:30000);
    try{ r=await fetch(URL_BASE+ruta,{method:metodo,headers:h,body,cache:"no-store",credentials:"omit",referrerPolicy:"no-referrer",signal:corte.signal}); }
    catch(e){ clearTimeout(reloj); throw new ErrorRed(); }
    if(!r.ok){
      let j={}; try{ j=await r.json(); }catch(e){}
      throw new ErrorServidor(r.status,j.error_code||j.code||j.error||j.statusCode,j.msg||j.message||j.error_description);
    }
    try{
      if(binario) return await r.arrayBuffer();
      const t=await r.text();
      return t?JSON.parse(t):null;
    }catch(e){ if(e instanceof SyntaxError) throw e; throw new ErrorRed(); }
    finally{ clearTimeout(reloj); }
  }
  const direccionVuelta=()=>location.origin+location.pathname;      // adonde vuelven los enlaces de los emails

  // ---------------------------------------------------------------- cuenta y sesión
  // {email, userId, sesion:{acceso, renovacion, caduca}, claves:{cifrado, etiquetas}}
  let cuenta=null, dispositivo="", lider=false, tRelevo=null;
  const canal=typeof BroadcastChannel==="function"?new BroadcastChannel("ascenso-sync"):null;

  const sesionDe=j=>({acceso:j.access_token,renovacion:j.refresh_token,caduca:Date.now()+(Number(j.expires_in)||3600)*1000});
  async function guardarCuenta(){ await Almacen.ponerMeta("cuenta",cuenta); if(canal) canal.postMessage({tipo:"cuenta"}); }

  // La sesión se renueva con un testigo de un solo uso: si dos ventanas de Ascenso (la aplicación instalada y una
  // pestaña del navegador, por ejemplo) usaran el mismo, el servidor anularía la sesión entera. Por eso la renovación
  // va de una en una entre todas las ventanas (candado «ascenso-sesion») y parte siempre de la sesión guardada en el
  // dispositivo, que es la última: si otra ventana ya la renovó, se usa la suya en vez de pedir otra.
  const conCandado=(nombre,f)=>navigator.locks&&navigator.locks.request?navigator.locks.request(nombre,f):f();
  // Respuestas que de verdad significan que la sesión ya no vale (cualquier otro fallo se reintenta más tarde)
  const SESION_PERDIDA=/refresh_token_not_found|refresh_token_already_used|session_not_found|session_expired|invalid_grant|user_not_found|user_banned|invalid refresh token/i;
  // Pone al día la sesión en memoria con la guardada. Devuelve false si en el dispositivo ya no hay sesión de esta cuenta
  async function sesionGuardada(c){
    const g=await Almacen.meta("cuenta");
    if(!g||!g.sesion||g.userId!==c.userId) return false;
    if(g.sesion.renovacion!==c.sesion.renovacion){ c.sesion=g.sesion; tiempoReal.nuevoToken(); }
    return true;
  }
  let renovando=null;
  function renovar(rechazado){
    if(!renovando) renovando=conCandado("ascenso-sesion",async()=>{
      const c=cuenta; if(!c) throw new ErrorSesion();
      if(!await sesionGuardada(c)) throw new ErrorSesion();             // se cerró la sesión en otra ventana
      // Otra ventana acaba de renovarla: sirve la suya
      if(c.sesion.acceso!==rechazado&&c.sesion.caduca-Date.now()>60000) return;
      let j;
      try{ j=await pedir("/auth/v1/token?grant_type=refresh_token",{metodo:"POST",cuerpo:{refresh_token:c.sesion.renovacion}}); }
      catch(e){
        if(e instanceof ErrorServidor&&(e.estado===400||e.estado===401||e.estado===403)&&SESION_PERDIDA.test(e.codigo+" "+e.message)) throw new ErrorSesion();
        throw e;
      }
      if(cuenta!==c) throw new ErrorSesion();
      c.sesion=sesionDe(j); await guardarCuenta();
      tiempoReal.nuevoToken();
    }).finally(()=>{ renovando=null; });
    return renovando;
  }
  // Ejecuta una petición con el token de la sesión; si ha caducado, lo renueva y repite una vez
  async function conSesion(f){
    if(!cuenta) throw new ErrorSesion();
    if(cuenta.sesion.caduca-Date.now()<60000) await renovar();
    const usado=cuenta.sesion.acceso;
    try{ return await f(usado); }
    catch(e){
      if(!(e instanceof ErrorServidor)||e.estado!==401) throw e;
      await renovar(usado); return f(cuenta.sesion.acceso);
    }
  }

  // ---------------------------------------------------------------- estado visible
  // "sin-cuenta" | "sincronizado" | "sincronizando" | "sin-conexion" | "error"
  let estado="sin-cuenta", detalle="", pendientes=0;
  function poner(e,d){
    estado=e; detalle=d||"";
    const info=informe();
    document.dispatchEvent(new CustomEvent("ascenso:sync",{detail:info}));
    if(canal&&lider) canal.postMessage({tipo:"estado",info});
  }
  // guardado: {faltan, persistente} — cuántos archivos de la cuenta faltan aún en el dispositivo (para usarlo sin
  // conexión) y si el navegador se ha comprometido a no borrar los datos de Ascenso cuando le falte espacio
  let guardado={faltan:null,persistente:null};
  const informe=()=>({estado,detalle,pendientes,email:cuenta?cuenta.email:null,guardado});

  // ---------------------------------------------------------------- ramas compartidas (espacios)
  // esps: id → {claves, dueno (id de su cuenta), rol, propio}. Las claves no se pueden exportar y se guardan en el
  // dispositivo (como las de datos) para ver las imágenes de una rama sin conexión. Si el servidor aún no tiene la
  // migración 002_compartir.sql, no hay ramas y todo lo demás sigue igual.
  let esps=new Map(), compartirDisponible=null;
  const TABLAS_ESPACIO=new Set(["mapas","nodos","conexiones","zonas","adjuntos"]);
  const sinMigracion=e=>e instanceof ErrorServidor&&(e.estado===404||/PGRST20[0-9]|42P01|42883/.test(e.codigo));
  async function cargarEspacios(){
    const c=cuenta; if(!c) return;
    let filas;
    try{ filas=await conSesion(t=>pedir("/rest/v1/miembros?select=espacio,rol,clave_envuelta,espacios(dueno,info)&user_id=eq."+c.userId,{token:t})); }
    catch(e){ if(sinMigracion(e)){ compartirDisponible=false; filas=[]; } else throw e; }
    if(filas.length||compartirDisponible!==false) compartirDisponible=true;
    if(cuenta!==c) return;
    const nuevos=new Map(), lista=[];
    for(const f of filas||[]){
      try{
        const bruta=await Cifrado.desenvolverConDatos(c.claves,f.clave_envuelta);
        let claves; try{ claves=await Cifrado.clavesDeDatos(bruta); } finally{ bruta.fill(0); }
        const s=f.espacios||{}, info=await Cifrado.descifrar(claves,s.info), propio=s.dueno===c.userId;
        // El canal de presencia de la rama se llama como una etiqueta de su clave: sin la clave no se puede encontrar
        const tema="realtime:presencia-"+await Cifrado.etiqueta(claves,"presencia",f.espacio);
        nuevos.set(f.espacio,{claves,dueno:s.dueno,rol:propio?"dueno":f.rol,propio,tema});
        lista.push({id:f.espacio,rol:propio?"dueno":f.rol,propio,raiz:info.raiz,titulo:info.titulo,color:info.color,de:info.de});
      }catch(e){ /* una rama que no se puede abrir se ignora */ }
    }
    if(cuenta!==c) return;
    const antes=[...esps.keys()].sort().join();
    esps=nuevos;
    await Almacen.ponerMeta("espacios_claves",[...nuevos].map(([id,e])=>({id,...e})));
    await Local.ponerEspacios(lista);
    if(antes!==[...nuevos.keys()].sort().join()){ tiempoReal.reconectar(); presencia.limpiar(); }
  }
  const escribible=k=>!!k&&(k.propio||k.rol==="editor");
  const rutaAdjuntoEspacio=async(e,k,id)=>"/storage/v1/object/adjuntos/espacios/"+e+"/"+await Cifrado.etiqueta(k.claves,"adjunto",id);

  // ---------------------------------------------------------------- bajada
  async function bajarEspacios(c){
    for(const [e,k] of esps){
      for(;;){
        const ultimo=(await Almacen.meta("seq_espacio:"+e))||0, completa=!!(await Almacen.meta("completa_espacio:"+e));
        const filtro=completa?"&dispositivo=neq."+encodeURIComponent(dispositivo):"";
        const filas=await conSesion(t=>pedir("/rest/v1/cambios_espacio?select=seq,user_id,dispositivo,registro,datos&espacio=eq."+e+"&seq=gt."+ultimo+filtro+"&order=seq.asc&limit="+PAGINA,{token:t}));
        if(cuenta!==c||esps.get(e)!==k) return;
        const remotos=[]; let hasta=ultimo;
        for(const f of filas||[]){
          hasta=Math.max(hasta,Number(f.seq)||0);
          try{
            const o=await Cifrado.descifrar(k.claves,f.datos);
            if(!o||!TABLAS_ESPACIO.has(o.tabla)||await Cifrado.etiqueta(k.claves,o.tabla,o.id)!==f.registro) continue;
            remotos.push({tabla:o.tabla,id:o.id,actualizado:o.actualizado,borrado:o.borrado===true,valores:o.valores,dispositivo:f.dispositivo,deEspacio:e,deDueno:f.user_id===k.dueno});
          }catch(err){ /* se ignora */ }
        }
        const fin=!filas||filas.length<PAGINA, meta={["seq_espacio:"+e]:hasta};
        if(fin&&!completa) meta["completa_espacio:"+e]=true;
        await Local.aplicarRemotos(remotos,meta);
        if(fin) break;
      }
    }
  }
  async function bajar(){
    const c=cuenta;
    for(;;){
      const ultimo=(await Almacen.meta("ultimo_seq"))||0, completa=!!(await Almacen.meta("descarga_completa"));
      // Tras la primera descarga completa, lo que ha subido este mismo dispositivo no hace falta volver a bajarlo
      const filtro=completa?"&dispositivo=neq."+encodeURIComponent(dispositivo):"";
      const filas=await conSesion(t=>pedir("/rest/v1/cambios?select=seq,dispositivo,registro,datos&seq=gt."+ultimo+filtro+"&order=seq.asc&limit="+PAGINA,{token:t}));
      if(cuenta!==c) return;
      const remotos=[]; let hasta=ultimo;
      for(const f of filas||[]){
        hasta=Math.max(hasta,Number(f.seq)||0);
        try{
          const o=await Cifrado.descifrar(c.claves,f.datos);
          // La etiqueta debe corresponder al contenido: el servidor no puede hacer pasar un registro por otro
          if(!o||await Cifrado.etiqueta(c.claves,o.tabla,o.id)!==f.registro) continue;
          remotos.push({tabla:o.tabla,id:o.id,actualizado:o.actualizado,borrado:o.borrado===true,valores:o.valores,dispositivo:f.dispositivo,...(o.espacio?{espacio:o.espacio}:{})});
        }catch(e){ /* una fila que no se puede descifrar se ignora: no debe parar al resto */ }
      }
      const fin=!filas||filas.length<PAGINA;
      const meta={ultimo_seq:hasta}; if(fin&&!completa) meta.descarga_completa=true;
      await Local.aplicarRemotos(remotos,meta);
      if(fin) break;
    }
    await bajarEspacios(c);
  }

  // ---------------------------------------------------------------- subida
  const rutaAdjunto=async(c,id)=>"/storage/v1/object/adjuntos/"+c.userId+"/"+await Cifrado.etiqueta(c.claves,"adjunto",id);
  async function subirAdjunto(c,id){
    const a=await Almacen.leer("adjuntos",id);
    if(!a||!a.datos) return;                                   // no está en este dispositivo: lo subió (o lo subirá) otro
    const ruta=await rutaAdjunto(c,id), cifrado=await Cifrado.cifrarArchivo(c.claves,a.datos);
    try{ await conSesion(t=>pedir(ruta,{metodo:"POST",cuerpo:cifrado,token:t})); }
    catch(e){ if(!(e instanceof ErrorServidor)||!(e.estado===409||/duplicate|exists/i.test(e.codigo+" "+e.message))) throw e; }   // ya estaba subida
  }
  // Libros cuyo archivo no se pudo subir: se vuelve a intentar una vez cada vez que se abre Ascenso
  async function anotarSinSubir(id,falta){
    const l=new Set((await Almacen.meta("archivos_sin_subir"))||[]);
    if(l.has(id)===falta) return;
    if(falta) l.add(id); else l.delete(id);
    await Almacen.ponerMeta("archivos_sin_subir",[...l]);
  }
  let reintentado=false;
  async function reintentarArchivos(c){
    if(reintentado) return; reintentado=true;
    for(const id of (await Almacen.meta("archivos_sin_subir"))||[]){
      try{ await subirAdjunto(c,id); await anotarSinSubir(id,false); }
      catch(e){ if(!(e instanceof ErrorServidor)||e.estado===401||e.estado>=500) throw e; }
    }
  }
  // Las imágenes que usa una libreta de una rama también van a la rama (cifradas con su clave), una vez cada una
  async function adjuntosParaEspacio(c,e,k,notas,filasE){
    const ids=[...new Set([...String(notas||"").matchAll(/imagen:([A-Za-z0-9_-]{1,40})/g)].map(m=>m[1]))];
    if(!ids.length) return;
    const hechos=new Set((await Almacen.meta("adj_espacio:"+e))||[]), nuevos=[];
    for(const id of ids){
      if(hechos.has(id)) continue;
      const r=await Local.registro("adjuntos",id);
      if(!r||r.borrado||r.espacio) continue;                   // no existe, o ya es de una rama
      let a=await Almacen.leer("adjuntos",id);
      if(!a||!a.datos) a=await descargarAdjunto(id);
      if(!a||!a.datos) continue;                               // se intentará la próxima vez
      try{ await conSesion(async t=>pedir(await rutaAdjuntoEspacio(e,k,id),{metodo:"POST",cuerpo:await Cifrado.cifrarArchivo(k.claves,a.datos),token:t})); }
      catch(err){ if(!(err instanceof ErrorServidor)||!(err.estado===409||/duplicate|exists/i.test(err.codigo+" "+err.message))) throw err; }
      filasE.push({espacio:e,dispositivo,registro:await Cifrado.etiqueta(k.claves,"adjuntos",id),
        datos:await Cifrado.cifrar(k.claves,{tabla:"adjuntos",id,actualizado:r.actualizado,borrado:false,valores:r.valores})});
      nuevos.push(id);
    }
    return nuevos;
  }
  // Lo que sale de una rama mía queda borrado en ella
  async function subirBajas(c){
    const bajas=(await Almacen.meta("bajas_espacio"))||[];
    if(!bajas.length) return;
    const filas=[];
    for(const b of bajas){
      const k=esps.get(b.espacio); if(!escribible(k)) continue;
      filas.push({espacio:b.espacio,dispositivo,registro:await Cifrado.etiqueta(k.claves,b.tabla,b.id),
        datos:await Cifrado.cifrar(k.claves,{tabla:b.tabla,id:b.id,actualizado:b.actualizado,borrado:true,valores:null})});
    }
    if(filas.length) await conSesion(t=>pedir("/rest/v1/cambios_espacio",{metodo:"POST",cuerpo:filas,token:t,cabeceras:{Prefer:"return=minimal"}}));
    await Almacen.tx(["meta"],"readwrite",async s=>{
      const m=await Almacen.pedir(s.meta.get("bajas_espacio")), resto=((m&&m.valor)||[]).slice(bajas.length);
      if(resto.length) s.meta.put({clave:"bajas_espacio",valor:resto}); else s.meta.delete("bajas_espacio");
    });
  }
  async function subir(){
    const c=cuenta;
    await reintentarArchivos(c);
    await subirBajas(c);
    for(;;){
      let todos=(await Almacen.todos("pendientes")).sort((a,b)=>a.actualizado<b.actualizado?-1:1);
      // De una rama: si es de otra persona y solo puedo leerla, o es una imagen suya, no se envía (y se olvida);
      // si aún no tengo su clave, espera
      const olvidar=todos.filter(p=>{ const k=p.espacio&&esps.get(p.espacio); return k&&!k.propio&&(k.rol!=="editor"||p.tabla==="adjuntos"); });
      if(olvidar.length) await Almacen.tx(["pendientes"],"readwrite",s=>{ for(const p of olvidar) s.pendientes.delete([p.tabla,p.id]); });
      todos=todos.filter(p=>!olvidar.includes(p)&&(!p.espacio||esps.has(p.espacio)));
      pendientes=todos.length;
      if(!todos.length||cuenta!==c) return;
      poner("sincronizando");
      const lote=[], filas=[], filasE=[], adjE=new Map(); let bytes=0;
      for(const p of todos){
        const k=p.espacio?esps.get(p.espacio):null;
        // A la rama (cifrado con su clave), y las imágenes que use su libreta
        if(k&&escribible(k)){
          const datosE=await Cifrado.cifrar(k.claves,{tabla:p.tabla,id:p.id,actualizado:p.actualizado,borrado:p.borrado===true,valores:p.borrado?null:p.datos});
          filasE.push({espacio:p.espacio,dispositivo,registro:await Cifrado.etiqueta(k.claves,p.tabla,p.id),datos:datosE});
          bytes+=datosE.length;
          if(!p.borrado&&(p.tabla==="nodos"||p.tabla==="mapas")){
            const n=await adjuntosParaEspacio(c,p.espacio,k,p.datos&&p.datos.notes,filasE);
            if(n&&n.length) adjE.set(p.espacio,[...(adjE.get(p.espacio)||[]),...n]);
          }
          // Lo de una rama de otra persona va solo a la rama
          if(!k.propio){ lote.push(p); if(lote.length>=LOTE_FILAS||bytes>=LOTE_BYTES) break; continue; }
        }
        if(p.tabla==="archivos"&&!p.borrado){
          // El archivo de un libro: si la cuenta no lo admite (demasiado grande para el almacenamiento), se anota y se sigue
          if(p.datos&&p.datos.bytes<=LIMITE_ARCHIVO){
            try{ await subirAdjunto(c,p.id); await anotarSinSubir(p.id,false); }
            catch(e){ if(!(e instanceof ErrorServidor)||e.estado===401||e.estado>=500) throw e; await anotarSinSubir(p.id,true); }
          }
        }
        else if(p.tabla==="adjuntos"||p.tabla==="archivos"){
          if(!p.borrado) await subirAdjunto(c,p.id);
          else { try{ await conSesion(async t=>pedir(await rutaAdjunto(c,p.id),{metodo:"DELETE",token:t})); }catch(e){ if(e instanceof ErrorRed||e instanceof ErrorSesion) throw e; } }
        }
        const datos=await Cifrado.cifrar(c.claves,{tabla:p.tabla,id:p.id,actualizado:p.actualizado,borrado:p.borrado===true,valores:p.borrado?null:p.datos,...(k?{espacio:p.espacio}:{})});
        filas.push({dispositivo,registro:await Cifrado.etiqueta(c.claves,p.tabla,p.id),datos});
        lote.push(p); bytes+=datos.length;
        if(lote.length>=LOTE_FILAS||bytes>=LOTE_BYTES) break;
      }
      if(filas.length) await conSesion(t=>pedir("/rest/v1/cambios",{metodo:"POST",cuerpo:filas,token:t,cabeceras:{Prefer:"return=minimal"}}));
      if(filasE.length){
        try{ await conSesion(t=>pedir("/rest/v1/cambios_espacio",{metodo:"POST",cuerpo:filasE,token:t,cabeceras:{Prefer:"return=minimal"}})); }
        catch(e){
          // Ya no puedo escribir en la rama (me han dejado en solo lectura o me han quitado): se deja como está
          if(!(e instanceof ErrorServidor)||!(e.estado===401||e.estado===403||/42501/.test(e.codigo))) throw e;
          adjE.clear();
        }
        for(const [e,ids] of adjE){ const h=(await Almacen.meta("adj_espacio:"+e))||[]; await Almacen.ponerMeta("adj_espacio:"+e,[...new Set([...h,...ids])]); }
      }
      // Se quitan de la cola solo si no han vuelto a cambiar mientras se enviaban
      await Almacen.tx(["pendientes"],"readwrite",async s=>{
        for(const p of lote){
          const ahora=await Almacen.pedir(s.pendientes.get([p.tabla,p.id]));
          if(ahora&&ahora.actualizado===p.actualizado) s.pendientes.delete([p.tabla,p.id]);
        }
      });
    }
  }

  // ---------------------------------------------------------------- ciclo: bajar y subir
  let enCurso=false, otraVez=false, temporizador=null, fallos=0, ultimoCiclo=0;
  function pedirCiclo(espera=0){
    if(!cuenta||!lider) return;
    clearTimeout(temporizador);
    temporizador=setTimeout(ciclo,espera);
  }
  async function ciclo(){
    if(!cuenta||!lider) return;
    if(enCurso){ otraVez=true; return; }
    enCurso=true; otraVez=false;
    const c=cuenta;
    try{
      if(estado!=="sincronizado") poner("sincronizando");
      await cargarEspacios();
      await bajar();
      await subir();
      if(cuenta!==c) return;
      pendientes=(await Almacen.todos("pendientes")).length;
      fallos=0; ultimoCiclo=Date.now();
      try{ await anotarDispositivo(); }catch(e){ /* la lista de dispositivos es informativa: no debe parar nada */ }
      poner(pendientes?"sincronizando":"sincronizado");
      if(pendientes) otraVez=true;
      tiempoReal.conectar();
      if(!pendientes) setTimeout(guardarParaSinConexion,1500);
    }catch(e){
      if(cuenta!==c) return;
      try{ pendientes=(await Almacen.todos("pendientes")).length; }catch(e2){}
      fallos++;
      if(e instanceof ErrorSesion){ poner("error","sesion"); tiempoReal.cerrar(); return; }
      if(e instanceof ErrorRed) poner("sin-conexion");
      else poner("error",e instanceof ErrorServidor?"servidor":"interno");
      // Reintento con espera creciente: 2 s, 4 s, 8 s… hasta 1 minuto (5 minutos si el fallo no es de conexión)
      clearTimeout(temporizador);
      temporizador=setTimeout(ciclo,Math.min(e instanceof ErrorRed?60000:300000,1000*2**Math.min(fallos,9)));
    }finally{
      enCurso=false;
      if(otraVez&&cuenta===c){ otraVez=false; pedirCiclo(ESPERA_SUBIDA); }
    }
  }

  // ---------------------------------------------------------------- Realtime: aviso de cambios en la cuenta
  const tiempoReal=(()=>{
    let ws=null, latido=null, ref=0, reintento=null, intentos=0, tema="", canales=new Map();   // canales: tema → espacio
    const enviarA=(t,evento,carga)=>{ if(ws&&ws.readyState===1) ws.send(JSON.stringify({topic:t,event:evento,payload:carga,ref:String(++ref)})); };
    const enviar=(evento,carga)=>enviarA(evento==="heartbeat"?"phoenix":tema,evento,carga);
    function cerrar(){
      clearInterval(latido); clearTimeout(reintento); latido=reintento=null;
      if(ws){ ws.onclose=ws.onmessage=ws.onerror=ws.onopen=null; try{ ws.close(); }catch(e){} ws=null; }
      canales=new Map();
    }
    function conectar(){
      if(ws||!cuenta||!lider||typeof WebSocket!=="function") return;
      const c=cuenta;
      tema="realtime:cambios-"+c.userId;
      let s;
      try{ s=new WebSocket(URL_BASE.replace(/^http/,"ws")+"/realtime/v1/websocket?apikey="+encodeURIComponent(CLAVE_PUBLICA)+"&vsn=1.0.0"); }catch(e){ return; }
      ws=s;
      s.onopen=()=>{
        intentos=0;
        enviar("phx_join",{config:{broadcast:{self:false},presence:{key:""},
          postgres_changes:[{event:"INSERT",schema:"public",table:"cambios",filter:"user_id=eq."+c.userId},
            ...[...esps.keys()].map(e=>({event:"INSERT",schema:"public",table:"cambios_espacio",filter:"espacio=eq."+e}))]},access_token:c.sesion.acceso});
        // Un canal de Broadcast por rama, para la presencia (quién está dentro y qué libreta tiene abierta)
        canales=new Map([...esps].filter(([,k])=>k.tema).map(([e,k])=>[k.tema,e]));
        for(const t of canales.keys()) enviarA(t,"phx_join",{config:{broadcast:{self:false,ack:false},presence:{key:""},postgres_changes:[],private:false},access_token:c.sesion.acceso});
        latido=setInterval(()=>enviar("heartbeat",{}),25000);
        pedirCiclo(0);
        presencia.reenviar();                                     // quien ya estaba dentro vuelve a saber de esta pestaña                                            // por si llegó algo mientras no había conexión
      };
      s.onmessage=m=>{
        let d; try{ d=JSON.parse(m.data); }catch(e){ return; }
        // Solo es un aviso: los cambios se piden después por la vía normal (una libreta puede no caber en el mensaje)
        if(d&&d.event==="broadcast"&&canales.has(d.topic)&&d.payload&&d.payload.event==="presencia"){
          presencia.recibir(canales.get(d.topic),d.payload.payload); return;
        }
        if(d&&d.event==="postgres_changes"){
          const fila=d.payload&&d.payload.data&&d.payload.data.record;
          if(!fila||fila.dispositivo!==dispositivo) pedirCiclo(150);
        }
      };
      s.onclose=s.onerror=()=>{
        if(ws!==s) return;
        cerrar();
        if(cuenta&&lider&&estado!=="error") reintento=setTimeout(conectar,Math.min(60000,1000*2**Math.min(++intentos,6)));
      };
    }
    const nuevoToken=()=>{ if(cuenta){ enviar("access_token",{access_token:cuenta.sesion.acceso}); for(const t of canales.keys()) enviarA(t,"access_token",{access_token:cuenta.sesion.acceso}); } };
    const reconectar=()=>{ if(ws){ cerrar(); conectar(); } };
    // Envía algo a los demás de una rama (si su canal está abierto)
    const difundir=(espacio,carga)=>{ for(const [t,e] of canales) if(e===espacio) enviarA(t,"broadcast",{type:"broadcast",event:"presencia",payload:carga}); };
    return {conectar,cerrar,nuevoToken,reconectar,difundir};
  })();

  // ---------------------------------------------------------------- presencia en las ramas compartidas
  // Quién está dentro de una rama, qué nodo tiene abierto y si está escribiendo en su libreta. Va por Broadcast de
  // Realtime, en un canal por rama cuyo nombre sale de la clave de la rama, y cifrado con esa clave: el servidor
  // solo ve que alguien envía algo. No se guarda en ninguna parte (ni en el dispositivo ni en el servidor).
  // Con varias pestañas, la que sincroniza envía y recibe por todas (las demás le pasan su estado por el canal).
  const presencia=(()=>{
    const pestana=Cifrado.aB64u(crypto.getRandomValues(new Uint8Array(6)));
    const VIVE=50000, CADA=20000;
    let propia=null;               // lo que esta pestaña cuenta de sí: {espacio, nodo, escribiendo, nombre}
    const mias=new Map();          // (en la pestaña que sincroniza) pestaña → {espacio, nodo, escribiendo, nombre, t}
    const otros=new Map();         // espacio|quien → {espacio, quien, nombre, nodo, escribiendo, hasta}
    let lista=[], tReenvio=null;
    function publicar(){
      lista=[...otros.values()].map(({hasta,...o})=>o);
      document.dispatchEvent(new CustomEvent("ascenso:presencia",{detail:{lista}}));
      if(canal&&lider) canal.postMessage({tipo:"presentes",lista});
    }
    async function emitir(quien,d){
      const k=d&&esps.get(d.espacio), c=cuenta; if(!k||!c) return;
      try{ tiempoReal.difundir(d.espacio,{c:await Cifrado.cifrar(k.claves,{q:quien,u:c.userId,n:String(d.nombre||"").slice(0,60),nodo:d.nodo||null,e:!!d.escribiendo})}); }catch(e){}
    }
    async function salirDe(quien,espacio){
      const k=esps.get(espacio), c=cuenta; if(!k||!c) return;
      try{ tiempoReal.difundir(espacio,{c:await Cifrado.cifrar(k.claves,{q:quien,u:c.userId,fuera:true})}); }catch(e){}
    }
    // En la pestaña que sincroniza: el estado de una pestaña (esta u otra) cambia
    function anotar(quien,d){
      const antes=mias.get(quien);
      if(antes&&(!d||antes.espacio!==d.espacio)) salirDe(quien,antes.espacio);
      if(d&&d.espacio){ mias.set(quien,{...d,t:Date.now()}); if(!antes||JSON.stringify({...antes,t:0})!==JSON.stringify({...d,t:0})) emitir(quien,d); }
      else mias.delete(quien);
    }
    // La página cuenta dónde está: d = {espacio, nodo, escribiendo, nombre} o null (fuera de toda rama)
    function poner(d){
      propia=d&&d.espacio?{espacio:d.espacio,nodo:d.nodo||null,escribiendo:!!d.escribiendo,nombre:d.nombre||""}:null;
      if(lider) anotar(pestana,propia);
      else if(canal) canal.postMessage({tipo:"presencia",quien:pestana,d:propia});
    }
    function recibir(espacio,carga){
      const k=esps.get(espacio), c=cuenta; if(!k||!c||!carga||typeof carga.c!=="string") return;
      Cifrado.descifrar(k.claves,carga.c).then(m=>{
        if(!m||typeof m.q!=="string"||m.u===c.userId||cuenta!==c) return;      // (otra pestaña o dispositivo de esta cuenta)
        const id=espacio+"|"+m.q;
        if(m.fuera){ if(otros.delete(id)) publicar(); return; }
        const nuevo=!otros.has(id);
        otros.set(id,{espacio,quien:m.q,nombre:String(m.n||"").slice(0,60),nodo:typeof m.nodo==="string"?m.nodo:null,escribiendo:!!m.e,hasta:Date.now()+VIVE});
        publicar();
        if(nuevo) reenviar();                                   // quien acaba de llegar sabe enseguida quién hay
      }).catch(()=>{});
    }
    // Vuelve a contar a todos dónde están las pestañas de este dispositivo (al conectar o al llegar alguien)
    function reenviar(){ clearTimeout(tReenvio); tReenvio=setTimeout(()=>{ for(const [q,d] of mias) emitir(q,d); },400); }
    function limpiar(){                                           // las ramas han cambiado
      for(const [id,o] of otros) if(!esps.has(o.espacio)) otros.delete(id);
      for(const [q,d] of mias) if(!esps.has(d.espacio)) mias.delete(q);
      publicar();
    }
    setInterval(()=>{
      const ahora=Date.now();
      if(!lider){ if(propia&&canal) canal.postMessage({tipo:"presencia",quien:pestana,d:propia}); return; }
      if(propia) mias.set(pestana,{...propia,t:ahora});
      for(const [q,d] of mias) if(ahora-d.t>VIVE) mias.delete(q); else emitir(q,d);
      let cambio=false; for(const [id,o] of otros) if(o.hasta<ahora){ otros.delete(id); cambio=true; }
      if(cambio) publicar();
    },CADA);
    // Al cerrar la pestaña, los demás dejan de verla enseguida
    window.addEventListener("pagehide",()=>{ if(propia) poner(null); });
    // Mensajes entre pestañas
    function deCanal(d){
      if(d.tipo==="presencia"&&lider) anotar(String(d.quien),d.d||null);
      if(d.tipo==="presentes"&&!lider&&Array.isArray(d.lista)){ lista=d.lista; document.dispatchEvent(new CustomEvent("ascenso:presencia",{detail:{lista}})); }
    }
    function vaciar(){ mias.clear(); otros.clear(); propia=null; publicar(); }
    return {poner,recibir,reenviar,limpiar,deCanal,vaciar,lista:()=>lista};
  })();

  // ---------------------------------------------------------------- imágenes de las libretas
  const tipoDe=u=>u[0]===0x89&&u[1]===0x50?"image/png":u[0]===0xFF&&u[1]===0xD8?"image/jpeg":u[0]===0x47&&u[1]===0x49?"image/gif":"image/webp";
  // Una imagen que está en la cuenta pero aún no en este dispositivo se descarga la primera vez que hace falta
  async function descargarAdjunto(id,tipoConocido){
    const c=cuenta; if(!c) return null;
    try{
      // Una imagen de una rama compartida está en la carpeta de la rama, cifrada con su clave
      const r=await Local.registro("adjuntos",id), k=r&&r.espacio?esps.get(r.espacio):null;
      if(r&&r.espacio&&!k) return null;
      const cifrado=await conSesion(async t=>pedir(k?await rutaAdjuntoEspacio(r.espacio,k,id):await rutaAdjunto(c,id),{token:t,binario:true}));
      const datos=await Cifrado.descifrarArchivo(k?k.claves:c.claves,cifrado), tipo=tipoConocido||tipoDe(new Uint8Array(datos));
      if(cuenta!==c) return null;
      await Local.guardarBlob(id,tipo,datos);
      document.dispatchEvent(new CustomEvent("ascenso:archivos"));
      return {id,tipo,datos};
    }catch(e){ return null; }
  }

  // ---------------------------------------------------------------- todo a mano para usarlo sin conexión
  // Con conexión, se van bajando las imágenes de las libretas y los libros que aún no estén en este dispositivo,
  // de uno en uno y sin prisa. Así, sin conexión se ve lo mismo que la última vez que hubo red.
  let guardando=false, noDisponibles=new Set();
  async function comprobarPersistencia(){
    try{ if(navigator.storage&&navigator.storage.persisted) guardado={...guardado,persistente:await navigator.storage.persisted()}; }catch(e){}
  }
  async function pedirPersistencia(){
    try{ if(navigator.storage&&navigator.storage.persist&&!(await navigator.storage.persisted())) await navigator.storage.persist(); }catch(e){}
    await comprobarPersistencia();
  }
  async function guardarParaSinConexion(){
    if(guardando||!cuenta||!lider) return;
    guardando=true;
    const c=cuenta;
    try{
      let faltan=(await Local.faltanEnDispositivo()).filter(a=>!(a.tabla==="archivos"&&a.bytes>LIMITE_ARCHIVO));   // esos nunca llegan a la cuenta
      // Primero las imágenes (pesan poco), después los libros, de menor a mayor
      faltan.sort((a,b)=>(a.tabla==="archivos")-(b.tabla==="archivos")||a.bytes-b.bytes);
      for(const a of faltan){
        if(cuenta!==c||!navigator.onLine||estado==="error"&&detalle==="sesion") break;
        if(noDisponibles.has(a.id)) continue;
        // Con poco espacio libre, los libros se dejan para cuando se abran
        if(a.tabla==="archivos"){
          try{ const e=await navigator.storage.estimate(); if(e.quota&&e.usage+a.bytes*1.2>e.quota*0.8) continue; }catch(err){}
          try{ if(navigator.connection&&navigator.connection.saveData) continue; }catch(err){}
        }
        if(!await descargarAdjunto(a.id,a.tipo)){
          if(!navigator.onLine) break;
          noDisponibles.add(a.id);                     // no está en la cuenta (o falló): se reintenta la próxima vez que se abra Ascenso
        }
      }
      if(cuenta===c){
        guardado={...guardado,faltan:(await Local.faltanEnDispositivo()).length};
        await comprobarPersistencia();
        poner(estado,detalle);
      }
    }catch(e){ /* otra vez será */ }
    finally{ guardando=false; }
  }

  // ---------------------------------------------------------------- dispositivos
  function nombrePorDefecto(){
    const ua=navigator.userAgent||"";
    const nav=/Edg\//.test(ua)?"Edge":/Firefox\//.test(ua)?"Firefox":/Chrome\//.test(ua)?"Chrome":/Safari\//.test(ua)?"Safari":"Navegador";
    const so=/iPhone/.test(ua)?"iPhone":/iPad/.test(ua)?"iPad":/Android/.test(ua)?"Android":/Mac OS X/.test(ua)?"Mac":/Windows/.test(ua)?"Windows":/Linux/.test(ua)?"Linux":"";
    return so?nav+" en "+so:nav;
  }
  const hoy=()=>new Date().toISOString().slice(0,10);
  // Una vez al día, este dispositivo anota en la cuenta que sigue en uso (su nombre va cifrado)
  async function anotarDispositivo(forzar){
    const c=cuenta; if(!c) return;
    if(!forzar&&await Almacen.meta("dispositivo_visto")===hoy()) return;
    const nombre=(await Almacen.meta("dispositivo_nombre"))||nombrePorDefecto();
    await conSesion(async t=>pedir("/rest/v1/dispositivos?on_conflict=user_id,dispositivo",{metodo:"POST",token:t,
      cabeceras:{Prefer:"resolution=merge-duplicates,return=minimal"},
      cuerpo:{dispositivo,nombre:await Cifrado.cifrar(c.claves,{nombre}),visto:new Date().toISOString()}}));
    await Almacen.ponerMeta("dispositivo_visto",hoy());
  }
  async function dispositivos(){
    const c=cuenta; if(!c) return [];
    const filas=await conSesion(t=>pedir("/rest/v1/dispositivos?select=dispositivo,nombre,creado,visto&order=visto.desc",{token:t}));
    const out=[];
    for(const f of filas||[]){
      let nombre="Dispositivo"; try{ nombre=String((await Cifrado.descifrar(c.claves,f.nombre)).nombre||nombre).slice(0,60); }catch(e){}
      out.push({id:f.dispositivo,nombre,creado:f.creado,visto:f.visto,este:f.dispositivo===dispositivo});
    }
    return out;
  }
  async function renombrarDispositivo(nombre){
    await Almacen.ponerMeta("dispositivo_nombre",String(nombre||"").trim().slice(0,60)||nombrePorDefecto());
    await anotarDispositivo(true);
  }
  const quitarDispositivo=id=>conSesion(t=>pedir("/rest/v1/dispositivos?dispositivo=eq."+encodeURIComponent(id),{metodo:"DELETE",token:t}));

  // ---------------------------------------------------------------- crear cuenta, entrar, salir
  const mensajeDe=e=>{
    if(e instanceof ErrorRed) return "No hay conexión. Inténtalo de nuevo cuando la tengas.";
    if(e instanceof ErrorSesion) return "La sesión ha caducado. Inicia sesión de nuevo.";
    if(e instanceof ErrorServidor){
      const c=e.codigo+" "+e.message;
      if(/invalid_credentials|invalid login|invalid_grant/i.test(c)) return "El email o la contraseña no son correctos.";
      if(/email_not_confirmed|not confirmed/i.test(c)) return "Falta confirmar el email: abre el enlace que te enviamos.";
      if(/user_already_exists|already registered/i.test(c)) return "Ya hay una cuenta con ese email.";
      if(/rate_limit|too many|429/i.test(c)||e.estado===429) return "Demasiados intentos seguidos. Espera unos minutos.";
      if(/email_address_invalid|validation_failed/i.test(c)) return "Ese email no parece válido.";
      if(/signup_disabled/i.test(c)) return "El registro de cuentas nuevas está desactivado en el servidor.";
      if(/same_password/i.test(c)) return "La contraseña nueva es igual que la anterior.";
      if(/otp_expired|expired/i.test(c)) return "El enlace ha caducado. Pide uno nuevo.";
      return "El servidor no lo ha aceptado ("+(e.codigo||e.estado)+").";
    }
    return e&&e.message?e.message:"No se pudo completar.";
  };
  // Los fallos que llegan a la interfaz llevan ya un mensaje para la persona
  const paraPersona=async f=>{ try{ return await f(); }catch(e){ const x=new Error(mensajeDe(e)); x.causa=e; throw x; } };

  const crearCuenta=(email,contrasena)=>paraPersona(async()=>{
    email=Cifrado.normalizarEmail(email);
    const d=await Cifrado.derivar(email,contrasena);
    const j=await pedir("/auth/v1/signup?redirect_to="+encodeURIComponent(direccionVuelta()),{metodo:"POST",cuerpo:{email,password:d.acceso}});
    // Con la confirmación por email activada no hay sesión hasta abrir el enlace
    return {confirmar:!(j&&j.access_token)};
  });

  // Entrar es en dos pasos: «entrar» comprueba la contraseña y abre las claves; «activar» une este dispositivo a la cuenta
  let entrada=null;
  async function abrirPerfil(sesion,userId,envoltorio){
    const leer=()=>pedir("/rest/v1/perfiles?select=clave_envuelta,clave_envuelta_anterior,clave_recuperacion_envuelta&user_id=eq."+userId,{token:sesion.acceso});
    let perfil=(await leer()||[])[0], claveRecuperacion=null;
    if(!perfil){
      // Primera vez que se entra en la cuenta: se crea la clave de datos y, con ella, la clave de recuperación
      const bruta=Cifrado.nuevaClaveDeDatos(), recuperacion=Cifrado.nuevaClaveRecuperacion();
      try{
        await pedir("/rest/v1/perfiles",{metodo:"POST",token:sesion.acceso,cabeceras:{Prefer:"return=minimal"},cuerpo:{
          clave_envuelta:await Cifrado.envolver(envoltorio,bruta),
          clave_recuperacion_envuelta:await Cifrado.envolver(await Cifrado.envoltorioDeRecuperacion(recuperacion),bruta),
          version_cifrado:Cifrado.VERSION}});
        return {claves:await Cifrado.clavesDeDatos(bruta),nueva:true,claveRecuperacion:recuperacion};
      }catch(e){
        if(!(e instanceof ErrorServidor)||e.estado!==409) throw e;
        perfil=(await leer()||[])[0];                             // otro dispositivo la creó a la vez
        if(!perfil) throw e;
      }finally{ bruta.fill(0); }
    }
    for(const sobre of [perfil.clave_envuelta,perfil.clave_envuelta_anterior]){
      if(!sobre) continue;
      try{ const bruta=await Cifrado.desenvolver(envoltorio,sobre); try{ return {claves:await Cifrado.clavesDeDatos(bruta),nueva:false,claveRecuperacion}; } finally{ bruta.fill(0); } }
      catch(e){ /* se prueba con la siguiente */ }
    }
    throw new Error("La contraseña es correcta, pero no abre la clave de tus datos. Usa «He olvidado la contraseña» con tu clave de recuperación.");
  }
  const entrar=(email,contrasena)=>paraPersona(async()=>{
    email=Cifrado.normalizarEmail(email);
    const d=await Cifrado.derivar(email,contrasena);
    const j=await pedir("/auth/v1/token?grant_type=password",{metodo:"POST",cuerpo:{email,password:d.acceso}});
    const sesion=sesionDe(j), userId=j.user&&j.user.id;
    if(!userId) throw new Error("El servidor no ha devuelto la cuenta.");
    const p=await abrirPerfil(sesion,userId,d.envoltorio);
    entrada={email,userId,sesion,claves:p.claves};
    return {nueva:p.nueva,claveRecuperacion:p.claveRecuperacion,hayDatosLocales:await Local.hayDatosPropios()};
  });
  // modo: "fusionar" (lo de aquí se une a lo de la cuenta) o "reemplazar" (lo de aquí se borra y se baja lo de la cuenta)
  async function activar(modo){
    if(!entrada) throw new Error("No hay ningún inicio de sesión en curso.");
    const nueva=entrada; entrada=null;
    detener();
    // La misma cuenta que ya estaba en este dispositivo (la sesión había caducado): se sigue donde se estaba. Los
    // cambios pendientes se envían y solo se baja lo que falte; nada se vuelve a subir ni a descargar entero.
    const anterior=await Almacen.meta("cuenta");
    if(anterior&&anterior.userId===nueva.userId&&modo!=="reemplazar"){
      cuenta=nueva; await guardarCuenta();
      noDisponibles=new Set(); pedirPersistencia(); arrancar();
      return "continuar";
    }
    await olvidarEspacios();
    if(modo==="reemplazar") await Local.vaciarDatos(); else await Local.encolarTodo();
    await Almacen.tx(["meta"],"readwrite",s=>{ s.meta.put({clave:"ultimo_seq",valor:0}); s.meta.delete("descarga_completa"); s.meta.delete("dispositivo_visto"); });
    cuenta=nueva; await guardarCuenta();
    noDisponibles=new Set(); pedirPersistencia(); arrancar();
    return modo;
  }
  const cancelarEntrada=()=>{ entrada=null; };

  // Cierra la sesión en este dispositivo: se borran la sesión y las claves y, si se pide, también los datos
  async function salir(borrarDatos){
    const c=cuenta;
    detener();
    if(c){
      // De cortesía (si hay conexión): se retira este dispositivo de la lista y se anula la sesión en el servidor
      try{ await pedir("/rest/v1/dispositivos?dispositivo=eq."+encodeURIComponent(dispositivo),{metodo:"DELETE",token:c.sesion.acceso}); }catch(e){}
      try{ await pedir("/auth/v1/logout?scope=local",{metodo:"POST",token:c.sesion.acceso}); }catch(e){}
    }
    cuenta=null;
    await Almacen.tx(["meta"],"readwrite",s=>{ for(const k of ["cuenta","ultimo_seq","descarga_completa","dispositivo_visto","archivos_sin_subir","espacios_claves","bajas_espacio"]) s.meta.delete(k); });
    await olvidarEspacios();
    if(borrarDatos) await Local.vaciarDatos();
    if(canal) canal.postMessage({tipo:"cuenta"});
    pendientes=0; guardado={faltan:null,persistente:guardado.persistente}; poner("sin-cuenta");
  }

  const cambiarContrasena=(actual,nueva)=>paraPersona(async()=>{
    const c=cuenta; if(!c) throw new ErrorSesion();
    const viejo=await Cifrado.derivar(c.email,actual);
    const perfil=(await conSesion(t=>pedir("/rest/v1/perfiles?select=clave_envuelta,clave_envuelta_anterior&user_id=eq."+c.userId,{token:t}))||[])[0];
    if(!perfil) throw new Error("No se encuentra el perfil de la cuenta.");
    let bruta=null;
    for(const sobre of [perfil.clave_envuelta,perfil.clave_envuelta_anterior]){ if(sobre&&!bruta){ try{ bruta=await Cifrado.desenvolver(viejo.envoltorio,sobre); }catch(e){} } }
    if(!bruta) throw new Error("La contraseña actual no es correcta.");
    try{ await reenvolver(c.userId,c.email,nueva,bruta,perfil.clave_envuelta,t=>conSesion(t)); }
    finally{ bruta.fill(0); }
  });
  // Cambia la contraseña sin volver a cifrar los datos: solo se envuelve de nuevo la clave de datos.
  // Primero se guarda el envoltorio nuevo (conservando el anterior) y después se cambia la clave de acceso:
  // si el segundo paso falla, se sigue pudiendo entrar con la contraseña anterior.
  async function reenvolver(userId,email,contrasena,bruta,envueltaActual,conToken){
    const d=await Cifrado.derivar(email,contrasena);
    const filtro="/rest/v1/perfiles?user_id=eq."+userId, minimo={Prefer:"return=minimal"};
    await conToken(async t=>pedir(filtro,{metodo:"PATCH",token:t,cabeceras:minimo,cuerpo:{clave_envuelta:await Cifrado.envolver(d.envoltorio,bruta),clave_envuelta_anterior:envueltaActual}}));
    try{ await conToken(t=>pedir("/auth/v1/user",{metodo:"PUT",token:t,cuerpo:{password:d.acceso}})); }
    catch(e){
      try{ await conToken(t=>pedir(filtro,{metodo:"PATCH",token:t,cabeceras:minimo,cuerpo:{clave_envuelta:envueltaActual,clave_envuelta_anterior:null}})); }catch(e2){}
      throw e;
    }
  }

  // ---- contraseña olvidada: enlace por email + clave de recuperación ----
  const pedirEnlace=email=>paraPersona(()=>pedir("/auth/v1/recover?redirect_to="+encodeURIComponent(direccionVuelta()),{metodo:"POST",cuerpo:{email:Cifrado.normalizarEmail(email)}}));
  // «enlace» es la sesión temporal que trae el enlace del email: {acceso, renovacion, caduca}
  const recuperar=(enlace,contrasena,claveRecuperacion)=>paraPersona(async()=>{
    const u=await pedir("/auth/v1/user",{token:enlace.acceso});
    const email=Cifrado.normalizarEmail(u&&u.email), userId=u&&u.id;
    if(!email||!userId) throw new Error("El enlace no es válido. Pide uno nuevo.");
    const perfil=(await pedir("/rest/v1/perfiles?select=clave_envuelta,clave_recuperacion_envuelta&user_id=eq."+userId,{token:enlace.acceso})||[])[0];
    if(!perfil) throw new Error("Esta cuenta aún no tiene datos guardados: crea la cuenta de nuevo o inicia sesión.");
    let bruta;
    try{ bruta=await Cifrado.desenvolver(await Cifrado.envoltorioDeRecuperacion(claveRecuperacion),perfil.clave_recuperacion_envuelta); }
    catch(e){ throw new Error("La clave de recuperación no es correcta."); }
    try{
      await reenvolver(userId,email,contrasena,bruta,perfil.clave_envuelta,f=>f(enlace.acceso));
      entrada={email,userId,sesion:enlace,claves:await Cifrado.clavesDeDatos(bruta)};
    } finally { bruta.fill(0); }
    return {nueva:false,claveRecuperacion:null,hayDatosLocales:await Local.hayDatosPropios()};
  });

  // ---------------------------------------------------------------- compartir ramas con otras cuentas
  // Al salir de la cuenta (o cambiar de cuenta) se olvidan las ramas: sus claves y lo que otros me habían compartido
  async function olvidarEspacios(){
    esps=new Map();
    presencia.vaciar();
    const metas=await Almacen.todos("meta");
    await Almacen.tx(["meta"],"readwrite",s=>{ for(const m of metas) if(/^(seq_espacio|completa_espacio|adj_espacio):/.test(m.clave)) s.meta.delete(m.clave); s.meta.delete("espacios_claves"); });
    await Local.ponerEspacios([]);
  }
  const conCuenta=()=>{ if(!cuenta) throw new Error("Para colaborar hace falta una cuenta de Ascenso (Perfil › Ajustes › Cuenta)."); return cuenta; };
  const enComun=async(f)=>paraPersona(async()=>{
    try{ return await f(); }
    catch(e){ if(sinMigracion(e)) throw new Error("El servidor aún no admite compartir: hay que ejecutar supabase/migraciones/002_compartir.sql en el proyecto de Supabase."); throw e; }
  });
  const minimo={Prefer:"return=minimal"};
  // Mi clave de una rama, en bruto (para el enlace de invitación): quien la pide la borra enseguida
  async function claveBruta(c,e){
    const f=((await conSesion(t=>pedir("/rest/v1/miembros?select=clave_envuelta&espacio=eq."+e+"&user_id=eq."+c.userId,{token:t})))||[])[0];
    if(!f) throw new Error("No formas parte de esta rama.");
    return Cifrado.desenvolverConDatos(c.claves,f.clave_envuelta);
  }
  // Comparte una rama (nodo) o un mapa entero (nodo null). Devuelve el id de la rama.
  const compartir=(mapa,nodo,{titulo="",color="",nombre=""}={})=>enComun(async()=>{
    const c=conCuenta(), id=crypto.randomUUID(), bruta=Cifrado.nuevaClaveDeDatos();
    try{
      const claves=await Cifrado.clavesDeDatos(bruta);
      const raiz=nodo?{tipo:"nodo",mapa,nodo}:{tipo:"mapa",mapa};
      await conSesion(async t=>pedir("/rest/v1/espacios",{metodo:"POST",token:t,cabeceras:minimo,cuerpo:{id,info:await Cifrado.cifrar(claves,{titulo,color,raiz,de:nombre})}}));
      await conSesion(async t=>pedir("/rest/v1/miembros",{metodo:"POST",token:t,cabeceras:minimo,
        cuerpo:{espacio:id,rol:"dueno",clave_envuelta:await Cifrado.envolverConDatos(c.claves,bruta),nombre:await Cifrado.cifrar(claves,{nombre})}}));
    } finally{ bruta.fill(0); }
    await cargarEspacios(); pedirCiclo(0);
    return id;
  });
  // Enlace de invitación: el secreto y la clave van tras «#», que el navegador nunca envía al servidor
  const crearInvitacion=(e,rol,{dias=null,unUso=false}={})=>enComun(async()=>{
    const c=conCuenta(), secreto=Cifrado.secreto(), bruta=await claveBruta(c,e);
    try{
      await conSesion(async t=>pedir("/rest/v1/invitaciones",{metodo:"POST",token:t,cabeceras:minimo,cuerpo:{espacio:e,rol:rol==="editor"?"editor":"lector",
        token_hash:await Cifrado.hashHex(secreto),caduca:dias?new Date(Date.now()+dias*86400000).toISOString():null,usos_max:unUso?1:null}}));
      return direccionVuelta()+"#unirse="+e+"."+secreto+"."+Cifrado.aB64u(bruta);
    } finally{ bruta.fill(0); }
  });
  // «…#unirse=<rama>.<secreto>.<clave>» → {espacio, secreto, clave}, o null
  function leerEnlace(texto){
    const m=String(texto||"").match(/unirse=([0-9a-f-]{36})\.([A-Za-z0-9_-]{16,64})\.([A-Za-z0-9_-]{43})/);
    return m?{espacio:m[1],secreto:m[2],clave:m[3]}:null;
  }
  const clavesDelEnlace=async inv=>{ const b=Cifrado.deB64u(inv.clave); try{ if(b.length!==32) throw new Error("El enlace no es válido."); return await Cifrado.clavesDeDatos(b); } finally{ b.fill(0); } };
  // Lo que dice una invitación antes de aceptarla: {titulo, de, rol, caduca, raiz}
  const verInvitacion=inv=>enComun(async()=>{
    conCuenta();
    const filas=await conSesion(t=>pedir("/rest/v1/rpc/ver_invitacion",{metodo:"POST",token:t,cuerpo:{p_espacio:inv.espacio,p_token:inv.secreto}}));
    const f=(filas||[])[0];
    if(!f) throw new Error("Este enlace ya no sirve: ha caducado, se ha usado o lo han anulado.");
    let info; try{ info=await Cifrado.descifrar(await clavesDelEnlace(inv),f.info); }catch(e){ throw new Error("El enlace no es válido."); }
    return {titulo:String(info.titulo||""),de:String(info.de||""),raiz:info.raiz,rol:f.rol,caduca:f.caduca||null};
  });
  const aceptarInvitacion=(inv,nombre)=>enComun(async()=>{
    const c=conCuenta(), b=Cifrado.deB64u(inv.clave);
    let rol;
    try{
      if(b.length!==32) throw new Error("El enlace no es válido.");
      const claves=await Cifrado.clavesDeDatos(b);
      rol=await conSesion(async t=>pedir("/rest/v1/rpc/aceptar_invitacion",{metodo:"POST",token:t,cuerpo:{p_espacio:inv.espacio,p_token:inv.secreto,
        p_clave_envuelta:await Cifrado.envolverConDatos(c.claves,b),p_nombre:await Cifrado.cifrar(claves,{nombre:String(nombre||"").slice(0,60)})}}));
    }catch(e){ if(e instanceof ErrorServidor&&/invitacion_no_valida/.test(e.message)) throw new Error("Este enlace ya no sirve: ha caducado, se ha usado o lo han anulado."); throw e; }
    finally{ b.fill(0); }
    await cargarEspacios(); pedirCiclo(0);
    return rol;
  });
  // Miembros de una rama: [{id, nombre, rol, unido, yo}]
  const miembros=e=>enComun(async()=>{
    const c=conCuenta(), k=esps.get(e);
    const filas=await conSesion(t=>pedir("/rest/v1/miembros?select=user_id,rol,nombre,unido&espacio=eq."+e+"&order=unido.asc",{token:t}));
    const out=[];
    for(const f of filas||[]){
      let nombre=""; try{ nombre=String((await Cifrado.descifrar(k.claves,f.nombre)).nombre||"").slice(0,60); }catch(err){}
      out.push({id:f.user_id,nombre,rol:f.rol,unido:f.unido,yo:f.user_id===c.userId});
    }
    return out;
  });
  const cambiarRol=(e,usuario,rol)=>enComun(()=>conSesion(t=>pedir("/rest/v1/miembros?espacio=eq."+e+"&user_id=eq."+usuario,{metodo:"PATCH",token:t,cabeceras:minimo,cuerpo:{rol:rol==="editor"?"editor":"lector"}})));
  const quitarMiembro=(e,usuario)=>enComun(()=>conSesion(t=>pedir("/rest/v1/miembros?espacio=eq."+e+"&user_id=eq."+usuario,{metodo:"DELETE",token:t})));
  const invitaciones=e=>enComun(()=>conSesion(t=>pedir("/rest/v1/invitaciones?select=id,rol,caduca,usos_max,usos,creado&espacio=eq."+e+"&order=creado.desc",{token:t})));
  const anularInvitacion=id=>enComun(()=>conSesion(t=>pedir("/rest/v1/invitaciones?id=eq."+id,{metodo:"DELETE",token:t})));
  // Dejar de compartir (quien compartió: la rama vuelve a ser solo suya) o salir (los demás: desaparece de aquí)
  const dejarDeCompartir=e=>enComun(async()=>{ const c=conCuenta(); await conSesion(t=>pedir("/rest/v1/espacios?id=eq."+e,{metodo:"DELETE",token:t})); if(cuenta===c){ await cargarEspacios(); pedirCiclo(0); } });
  const salirDeRama=e=>enComun(async()=>{ const c=conCuenta(); await conSesion(t=>pedir("/rest/v1/miembros?espacio=eq."+e+"&user_id=eq."+c.userId,{metodo:"DELETE",token:t})); if(cuenta===c){ await cargarEspacios(); pedirCiclo(0); } });

  // ---------------------------------------------------------------- arranque
  function detener(){
    clearTimeout(temporizador); temporizador=null; tiempoReal.cerrar(); fallos=0;
  }
  function arrancar(){
    if(!cuenta){ poner("sin-cuenta"); return; }
    if(lider){ poner("sincronizando"); pedirCiclo(0); }
  }
  async function cargarCuenta(){
    const c=await Almacen.meta("cuenta");
    cuenta=c&&c.sesion&&c.claves?c:null;
    esps=new Map(cuenta?((await Almacen.meta("espacios_claves"))||[]).map(({id,...e})=>[id,e]):[]);
  }
  async function iniciar(){
    if(!disponible) return;
    dispositivo=await Local.dispositivo();
    await cargarCuenta();
    // Con cuenta, se pide al navegador que no borre los datos de Ascenso aunque le falte espacio
    if(cuenta) pedirPersistencia(); else comprobarPersistencia();
    if((await Almacen.meta("esquema"))!==ESQUEMA){
      await Almacen.tx(["meta"],"readwrite",m=>{
        if(cuenta){ m.meta.put({clave:"ultimo_seq",valor:0}); m.meta.delete("descarga_completa"); }
        m.meta.put({clave:"esquema",valor:ESQUEMA});
      });
    }
    Local.alFaltarAdjunto(descargarAdjunto);
    // Con cuenta, las imágenes huérfanas solo se borran cuando este dispositivo está al día
    Local.permitirLimpieza(()=>!cuenta||estado==="sincronizado");
    Local.alCambiar(()=>{ if(cuenta&&lider){ if(estado==="sincronizado") poner("sincronizando"); pedirCiclo(ESPERA_SUBIDA); } });
    window.addEventListener("online",()=>pedirCiclo(0));
    document.addEventListener("visibilitychange",()=>{ if(!document.hidden&&(estado!=="sincronizado"||Date.now()-ultimoCiclo>30000)) pedirCiclo(0); });
    // Por si Realtime no llega (redes que cortan los WebSocket): una comprobación cada 5 minutos con la app a la vista
    setInterval(()=>{ if(!document.hidden&&cuenta&&lider&&estado!=="error"&&Date.now()-ultimoCiclo>240000) pedirCiclo(0); },60000);
    if(canal) canal.onmessage=async e=>{
      const d=e.data; if(!d) return;
      if(d.tipo==="cuenta"){                                      // otra pestaña ha entrado, salido o renovado la sesión
        // Misma cuenta: solo cambia la sesión, y se actualiza sin interrumpir lo que esta pestaña tenga a medias
        if(cuenta&&await sesionGuardada(cuenta)) return;
        await cargarCuenta(); detener(); arrancar();
      }
      if(d.tipo==="pregunta"&&lider) canal.postMessage({tipo:"estado",info:informe()});
      if(d.tipo==="presencia"||d.tipo==="presentes") presencia.deCanal(d);      // una pestaña recién abierta pregunta cómo va
      if(d.tipo==="estado") clearTimeout(tRelevo);              // la pestaña que sincroniza está viva
      if(d.tipo==="estado"&&!lider&&d.info){ estado=d.info.estado; detalle=d.info.detalle; pendientes=d.info.pendientes; if(d.info.guardado) guardado=d.info.guardado; document.dispatchEvent(new CustomEvent("ascenso:sync",{detail:informe()})); }
    };
    poner(cuenta?"sincronizando":"sin-cuenta");
    // Con varias pestañas abiertas, solo una sincroniza; las demás ven sus cambios al momento
    const serLider=async()=>{
      lider=true; clearTimeout(tRelevo);
      try{ if(cuenta&&!await sesionGuardada(cuenta)) await cargarCuenta(); }catch(e){}       // por si esta pestaña se perdió un aviso
      arrancar();
    };
    const pedirTurno=robar=>navigator.locks.request("ascenso-sync",robar?{steal:true}:{},()=>{ serLider(); return new Promise(()=>{}); })
      .catch(e=>{
        // Otra pestaña ha tomado el relevo (esta estaba dormida): deja de sincronizar y vuelve a la cola
        if(e&&e.name==="AbortError"){ lider=false; detener(); pedirTurno(false); }
        else serLider();
      });
    // La pestaña que sincroniza puede estar dormida (el teléfono congela las que no se ven) y no soltar el turno:
    // si esta está a la vista y la otra no contesta en unos segundos, toma el relevo
    const comprobarRelevo=()=>{
      clearTimeout(tRelevo);
      if(lider||!canal||document.hidden) return;
      canal.postMessage({tipo:"pregunta"});
      tRelevo=setTimeout(()=>{ if(!lider&&cuenta&&!document.hidden) pedirTurno(true); },3000);
    };
    if(navigator.locks&&navigator.locks.request){
      pedirTurno(false);
      setTimeout(comprobarRelevo,300);
      document.addEventListener("visibilitychange",()=>{ if(!document.hidden) comprobarRelevo(); });
    }
    else serLider();
  }

  return {disponible, LIMITE_ARCHIVO, iniciar, informe, crearCuenta, entrar, activar, cancelarEntrada, salir, cambiarContrasena, pedirEnlace, recuperar,
          dispositivos, renombrarDispositivo, quitarDispositivo, sincronizarAhora:()=>{ fallos=0; pedirCiclo(0); }, sesionDe,
          // Ramas compartidas
          compartir, crearInvitacion, leerEnlace, verInvitacion, aceptarInvitacion, miembros, cambiarRol, quitarMiembro,
          invitaciones, anularInvitacion, dejarDeCompartir, salirDeRama, actualizarRamas:()=>paraPersona(cargarEspacios),
          compartirDisponible:()=>compartirDisponible, conCuenta:()=>!!cuenta,
          presencia:d=>presencia.poner(d), presentes:()=>presencia.lista()};
})();

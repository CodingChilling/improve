# Ascenso

Aplicación personal para seguir hábitos, tareas y progreso, con una frase para cada día.

Se puede usar de dos maneras:

- **Aplicación instalable** (móvil y escritorio): una página que se instala como una app, guarda todo en el
  propio dispositivo y funciona sin conexión. Si quieres, con una cuenta sincroniza tus dispositivos entre sí,
  **cifrando los datos de extremo a extremo**: el servidor nunca puede leerlos.
- **Versión clásica**, solo en tu ordenador: la misma página servida por un pequeño servidor en Python que guarda
  todo en una base de datos SQLite. No necesita internet ni cuenta.

En los dos casos, sin dependencias: ni frameworks, ni paquetes que instalar para usarla.

## Qué incluye

- **Hábitos** diarios configurables (en qué días aplican, si cuentan para la racha o el porcentaje semanal), racha y progreso semanal, registro de peso.
- **Plan semanal** de entrenamiento: escalada, fuerza, descanso activo, descanso y los tipos que añadas, cada uno
  con su nombre y su color (en «Tipos de entreno»). Cambiar el entreno de un día de esta semana o de una siguiente lo
  cambia para ese día y los mismos días de las semanas que vienen; en una semana pasada, solo para ese día. Las
  semanas pasadas no cambian nunca por lo que se haga después. Al quitar un tipo ya usado, eliges a cuál pasan sus
  días desde esta semana; las semanas pasadas lo conservan.
- **Tareas** por día al estilo de Trello: tres listas (Pendientes, En proceso, Hechas), arrastrar y soltar, prioridades (urgente, alta, media, baja), etiquetas con color (se crean y editan en Perfil › Ajustes) y una checklist en la ficha de cada tarea. La página del día va sin leyendas ni ayudas: el tipo de entreno de cada día de la semana se lee al pasar el ratón por él.
- **Frase del día** y **imagen del día**, sin repetirse hasta agotar todas, con historial guardado.
- **Copia de seguridad**: exportar e importar todos los datos en JSON.

Además, hay varias funciones que no se ven a simple vista (ver más abajo).

## Funciones ocultas

Para mantener la página limpia, algunas funciones no tienen botón propio: se abren pulsando
elementos que ya están en la página y que, a primera vista, parecen solo decorativos.

| Dónde pulsar | Qué se abre |
|---|---|
| El título **«Ascenso»** | Los tableros |
| La **fecha** bajo el título | El calendario con los eventos |
| Las **comillas** de la frase del día | La reflexión y las notas del día (y, desde ahí, «Todas tus notas») |
| El **marco** de la imagen del día | Otra imagen para ese día |
| El **texto de estado** («Guardado…», al pie de la página y en la cabecera de los tableros) | Perfil › Ajustes › Cuenta |
| El recuadro de la **racha** | Tu perfil |
| El **nombre del autor** de la frase del día | La librería (solo en la aplicación instalable) |

Todas se cierran con <kbd>Esc</kbd>, pulsando fuera o volviendo a pulsar el mismo elemento
(en los tableros, pulsando de nuevo «Ascenso» para volver al día).

### Tableros (título «Ascenso»)

Una vista propia, al estilo de Trello, que no depende del día: lo que hay en los tableros es igual
hoy que dentro de un mes.

- **Tableros**: varios, cada uno con su color (que tiñe su cabecera). Una página de inicio los muestra
  todos; se pueden marcar como favoritos (★, aparecen primero) y ordenar arrastrándolos. Al crear uno,
  se elige empezar vacío o con las listas «Por hacer · En proceso · Hecho». Ascenso recuerda el último
  tablero abierto.
- **Listas**: con el título que se quiera (se cambia haciendo clic en él), con contador de tarjetas.
  Se ordenan arrastrándolas por la cabecera. Desde su menú ⋯ se pueden plegar, mover a otro tablero o
  eliminar (eligiendo si sus tarjetas pasan a otra lista o se borran).
- **Tarjetas**: se crean escribiendo al final de una lista y pulsando Intro, y se arrastran entre listas
  o dentro de la misma. Al hacer clic se abre su ficha: prioridad (o sin prioridad), etiquetas propias
  del tablero, fecha límite opcional (gris, naranja si vence hoy o mañana, roja si ya venció),
  descripción y checklist. También se pueden duplicar.
- **Buscador**: busca en todos los tableros, por título, descripción o checklist.
- **Pasar entre tareas y tableros**: desde la ficha de una tarjeta, «Pasar a tareas del día»; desde la
  ficha de una tarea, «Pasar a un tablero». La checklist viaja con ella en los dos sentidos.
- **Acciones rápidas**: clic derecho sobre una tarjeta (o mantenerla pulsada en el móvil) abre una hoja con
  «Mover a…» (cualquier lista del tablero), prioridad, fecha límite, abrir, archivar y eliminar.
- **En el móvil**: se ve una lista cada vez, a pantalla completa, con **pestañas** arriba (título y número de
  tarjetas) para saltar entre ellas o **deslizando de lado en cualquier punto**, también sobre las tarjetas.
  La página no se mueve: cada lista llega hasta la barra de abajo y **se desplaza por su cuenta**, y recuerda
  por dónde ibas al cambiar de lista y volver. Cabecera en una línea y buscador tras la lupa.
  El botón **+** flotante añade una tarjeta a la lista que se ve. Gestos con una tarjeta: **mantenerla
  pulsada** sin moverla abre sus acciones; mantenerla y **arrastrarla** la coloca en otro sitio. Mientras se
  arrastra, acercarla al borde de arriba o de abajo desplaza la lista (más deprisa cuanto más cerca);
  **llevarla al borde izquierdo o derecho** y esperar un momento pasa a la lista de ese lado (el borde se
  ilumina); soltarla sobre una pestaña la manda a esa lista, y quedarse encima un momento abre la lista para
  colocarla.
- **En una tableta** (o cualquier pantalla táctil ancha): deslizar de lado sobre las tarjetas desplaza las listas,
  y al arrastrar una tarjeta cerca de los bordes, las listas y la página se desplazan solas.

#### Mapas

En la misma vista, bajo los tableros, están los **mapas**: nodos unidos por hilos, cada uno con su libreta y,
dentro, su propio nivel con más nodos. El botón **?** del mapa muestra todos los gestos y atajos.

**Libretas en modo Texto o MD.** Arriba de cada libreta (de un nodo o del propio mapa), un selector
**«Texto | MD»** elige cómo se escribe; los nodos y mapas nuevos empiezan en **Texto**.
- **Texto**: el formato se ve mientras escribes y hay una barra sencilla arriba: título, subtítulo, **negrita**,
  *cursiva*, subrayado, tachado, checklist, viñetas, lista numerada, cita, enlace y separador. Intro en una checklist
  o lista añade otro elemento debajo (Intro en uno vacío sale de la lista), Tab y Mayús+Tab sangran, Retroceso al
  principio quita el formato, y escribir `- `, `1. `, `[] `, `# `, `## ` o `> ` al empezar una línea la convierte.
  Atajos: Ctrl+B, Ctrl+I, Ctrl+U, Ctrl+Mayús+X (tachado) y Ctrl+K (enlace; Ctrl+clic lo abre). Tocar una casilla la
  marca. Las imágenes, el índice y las páginas funcionan igual que en MD.
- **MD**: el Markdown de siempre, al estilo de Obsidian.
- Por debajo, las dos guardan el mismo Markdown (el subrayado es `++así++`), así que se puede cambiar de modo en
  cualquier momento sin perder nada; el código, las tablas y las fórmulas se ven en Texto como texto tal cual.

**Imágenes en las libretas.** Se pegan (Ctrl+V), se arrastran desde el explorador o se añaden con «+ Imagen».
- **Tantas como quieras en la misma franja**: arrastra una imagen hasta la altura de otras y suéltala (se marca
  «Junto a las otras»); se queda donde la sueltes o, si ahí no cabe, en el hueco libre más cercano, sin montarse
  nunca sobre otra. Con una imagen seleccionada, lo que pegues o añadas va a su misma franja.
- **El texto va en el hueco libre más ancho** de la franja, aunque esté en medio de dos imágenes; si no queda un
  hueco de al menos 80 px, va debajo.
- **El texto no estorba**: las imágenes, su barra (pie de foto, ver en grande, quitar) y su esquina de tamaño
  quedan siempre por encima del texto. Un clic (en el móvil, un toque) **selecciona** la imagen y deja a la vista
  sus opciones; Supr o Retroceso quitan solo esa, con «Deshacer». Retroceso justo detrás de una franja (o Supr justo
  delante) ya no borra la franja: selecciona la imagen más cercana, y otra pulsación la quita.

**Accesos rápidos.** El marcador (🔖) junto al título de la libreta de un nodo lo añade a los **accesos rápidos**
(hasta 30). Aparecen en una fila fina bajo la cabecera del mapa, con los de todos los mapas (los de otro mapa
dicen de cuál son), y en el menú de tableros y mapas, bajo «Accesos rápidos». Tocar uno lleva al nodo, con su
nivel y su libreta abiertos. Para quitarlo, vuelve a tocar el marcador o mantén pulsado el acceso (clic derecho
en el ordenador), con «Deshacer». Se guardan en el perfil y se sincronizan; si el nodo se borra, su acceso desaparece.

**Compartir una rama.** El botón de compartir junto al título de la libreta de un nodo (o «Compartir el mapa…» en
el ⋯ del mapa) abre la hoja «Compartir» para ese nodo y todo lo que cuelga de él: hijos, nietos… con sus libretas.
**Enviar copia (HTML)** genera un único archivo para leer, que se abre en cualquier navegador o móvil sin Ascenso
y se puede imprimir como PDF: arriba el dibujo del mapa, después un índice y cada nodo con su libreta (las
imágenes, fórmulas y diagramas van dentro del archivo; las ramas se pliegan sin JavaScript; claro u oscuro según
el sistema). En el móvil se abre el panel de compartir; en el ordenador se descarga «‹título› · Ascenso.html».
Es una copia: no cambia si luego editas el mapa. El archivo no lleva ningún script y su CSP no le deja cargar nada
de fuera.

**Colaborar en una rama** (con cuenta). Una rama compartida (o un mapa entero, si se comparte desde el ⋯ del mapa)
la ven y, si tienen permiso, la editan otras cuentas de Ascenso a la vez. Quien la recibe la ve como un mapa suyo,
solo con esa rama (nada de lo que hay alrededor), y puede colocarla dentro de otro mapa suyo, bajo el nodo que
quiera; lo que cree dentro sigue siendo de la rama. Con **«Puede editar»** se puede hacer todo dentro de la rama
salvo mover o borrar su raíz o sacar nodos de ella; con **«Solo lectura»**, nada, y eso lo impone el servidor.
Quien comparte puede sacar un nodo de la rama (deja de verse para los demás), quitar a alguien (ya no recibe nada
nuevo; lo que ya tenía en su dispositivo se le borra la próxima vez que se conecte) o dejar de compartir.
Todo se hace en la hoja «Compartir» › **Colaborar**: elige el permiso, cuándo caduca el enlace (7 días, 30 días o
nunca) y si es de un solo uso, y envía el enlace. Ahí mismo se ve quién está, se cambia su permiso, se le quita, se
anulan los enlaces activos o se deja de compartir. Quien abre el enlace ve «Ana te invita a “Mecánica” · Puede
editar» y, al unirse, se le abre la rama. En la cabecera del mapa, una píldora («Compartida», «Puede editar» o
«Solo lectura») lleva a esa hoja, donde quien la recibió puede **colocarla dentro de otro mapa** (y volver a su
propio mapa) o **salir de la rama**.
**A la vez.** Mientras alguien tiene abierta una libreta de la rama, los demás ven su inicial en ese nodo del mapa
(y en la píldora de la cabecera) y, en la libreta, «Bea tiene abierta esta libreta» o «Bea está escribiendo aquí».
Lo que cambian los demás aparece solo: el mapa se redibuja y una libreta que no estás escribiendo se actualiza sin
más. Si llega un cambio de la libreta que estás escribiendo, no se toca lo que escribes: sale el aviso «Bea ha
cambiado esta libreta» con **«Ver su versión»** (deja lo tuyo sin guardar y pasa a la suya) o × para seguir con
la tuya. Gana el último guardado, como entre tus dispositivos. La presencia va por Realtime de Supabase en un canal
por rama cuyo nombre sale de la clave de la rama y **cifrada con esa clave**: el servidor solo ve que alguien envía
algo, y no se guarda en ninguna parte.
Cada rama tiene **su propia clave**, que el servidor nunca ve: viaja en el enlace de invitación, detrás de «#»
(esa parte de una dirección no se envía a ningún servidor), y cada miembro la guarda cifrada con su propia clave.
El servidor solo ve quién está en cada rama, con qué permiso, y contenido cifrado.

**Áreas de color.** Con **«+ Área»** se añade una zona de color (rectángulo, cuadrado, óvalo o círculo) para
delimitar partes del mapa, con su título y, al lado, cuántos nodos hay dentro (por ejemplo «Terminados · 12»).
Al seleccionar un área aparece arriba del mapa su **panel**: título, forma, color, bloqueo, más opciones
(mover sin los nodos, delante o detrás, eliminar). El color se elige de una **paleta amplia** de 30 tonos apagados
(diez colores en tres intensidades), distinta de la de los nodos, o de cualquier otro con «Otro…».
- Se agarran por el **título** o el **borde**: así, dentro de un área grande se sigue pudiendo desplazar el mapa
  y seleccionar nodos. Al moverla, **los nodos de dentro van con ella**; con <kbd>Alt</kbd> (o, en el móvil,
  desde sus opciones › «Mover sin los nodos») se mueve sola.
- Las **esquinas** cambian el tamaño (los cuadrados y los círculos no pierden la proporción).
- **Doble clic** en el título (o <kbd>F2</kbd>) para cambiarlo. **Clic derecho** (en el móvil, tocar otra vez el
  título de un área seleccionada) para la forma, el color, **bloquearla** (no se mueve ni cambia de tamaño sin
  querer), traerla al frente o enviarla al fondo, o eliminarla (los nodos se quedan).
- El buscador de tableros y mapas también encuentra las áreas por su título, y la imagen PNG del mapa las incluye.

### Calendario (la fecha)

Calendario mensual con eventos de colores. Cada evento tiene título, color, hora opcional y puede durar
uno o varios días (se dibuja como una barra que cruza las casillas). Al pulsar un día, toda la página
salta a ese día. Los eventos solo aparecen dentro del calendario.

### Reflexión y notas (las comillas de la frase)

Una ventanita con dos pestañas, **Reflexión** y **Notas**, ligada al día seleccionado. Se guarda sola
mientras escribes, sin botones. Los días en que hay algo escrito, las comillas se ven un poco más intensas.

En el pie del bloc, **«Todas tus notas»** abre el diario: todas tus reflexiones y notas, de la más reciente a la más
antigua, cada una con la frase de ese día. Se puede buscar (también en las frases), ver solo reflexiones o solo
notas, e ir a cualquier día para seguir escribiendo.

### Imagen del día (el marco)

Al pulsar el marco, Ascenso pregunta sobre la propia imagen si quieres otra («Sí» o «No»), para que un toque sin
querer no la cambie. Con «Sí» se elige otra imagen para ese día, que queda guardada en el historial. La pregunta se
va sola a los pocos segundos, con <kbd>Esc</kbd> o pulsando fuera.

### Librería (el nombre del autor de la frase)

En la aplicación instalable, el nombre del autor de la frase abre una estantería de libros. En el móvil está
también en la barra de abajo. No existe en la versión clásica.

- **Añadir libros** en **EPUB** o **PDF** (sin protección anticopia), con el botón o arrastrándolos a la ventana.
  El título, el autor y la portada salen del propio archivo; se pueden corregir en la ficha del libro (⋯).
- **Leer** dentro de Ascenso, también sin conexión. El EPUB se muestra con la letra y el tema del lector (no con los
  estilos del libro); el PDF, página a página. Hay índice, y las flechas del teclado pasan de capítulo o de página.
- **Se recuerda por dónde ibas** en cada libro, y la estantería muestra el porcentaje leído.
- **Ajustes de lectura** (botón «Aa»): tamaño y tipo de letra en EPUB, tamaño de página en PDF y tema automático,
  claro, sepia u oscuro. Son de cada dispositivo.
- **Subrayados y notas**: selecciona un pasaje y elige un color o «Nota». Pulsando un subrayado se cambia su color,
  se le escribe una nota o se quita. El botón del lápiz reúne todos los del libro y lleva a cada uno. En un PDF
  escaneado (sin texto) no hay nada que seleccionar.
- **Con cuenta**, la ficha, la lectura y los subrayados se sincronizan cifrados, como todo lo demás. El archivo del
  libro también, si pesa menos de 16 MB (el tope por archivo del almacén de la cuenta): en los demás
  dispositivos se descarga la primera vez que lo abres. Un libro más grande se queda en el dispositivo donde lo
  añadiste; en los otros aparece en la estantería y se puede elegir ahí el archivo.
- Los libros **no entran en la copia de seguridad** (pesarían demasiado) y quitar un libro lo quita de todos tus
  dispositivos, con sus subrayados.

### Accesos rápidos

Una barra con **Hoy, Tareas, Tableros, Librería y Perfil**: abajo en el móvil y, en el ordenador, como columna fija
a la izquierda.

### Perfil (la racha o el botón Perfil)

Presidido por un **Hombre o una Mujer de Vitruvio** (a elegir): un dibujo propio con el canon clásico (ocho cabezas de
alto, tanto de brazos abiertos como de altura, el ombligo en el centro del círculo) y la segunda postura tocando el
círculo, con acabado de lámina de cuaderno renacentista: papel con grano, borde irregular y manchas; tinta sepia con
temblor de pluma, más peso en el lado de la sombra y trazos de búsqueda alrededor del contorno; volumen modelado con
luces y sombras (los músculos se sugieren con tono, no con líneas), aguada de sanguina y sombreado a plumilla; rostro
con párpados, iris y labios, y cabello hebra a hebra; manos con dedos, nudillos y uñas. Los anillos de nivel y de
objetivos son dorados, con una esfera graduada, y la lámina se firma con un sello de lacre. En el tema oscuro, tinta
clara sobre papel oscuro.
- **Movimiento** (respeta «reducir movimiento» del sistema): al entrar en el perfil el dibujo se traza solo y el anillo
  crece hasta tu progreso; al subir de nivel o empezar una etapa, una línea lo celebra una vez y el anillo late.
- **Nivel**: la experiencia se calcula con todo lo que haces (hábitos cumplidos, rachas, semanas completas, tareas y
  tarjetas hechas, checklists, reflexiones y notas, lectura). Desmarcar un hábito o borrar una tarea hecha la resta;
  archivar no. Hay **120 niveles con nombre**, en 12 etapas de 10 (del Valle al Cielo); a partir del 120 se sigue
  sumando. El círculo de la figura marca lo que falta para el siguiente nivel.
- **La lámina se completa con los años**: cada etapa añade una capa al dibujo (la segunda postura, rostro y cabello,
  las proporciones en cabezas, la anatomía, manos y pies, el sombreado a plumilla, notas en escritura especular, líneas
  guía, el compás, el sombreado cruzado y el acabado final con firma y sello), que se va trazando a medida que avanzas
  en ella.
- **Cómo se navega**: tres pestañas, **Resumen · Progreso · Descubrimientos**, y el engranaje ⚙ arriba a la derecha
  para Ajustes. Tocando la figura del Resumen se abren las **zonas del cuerpo**, y desde su tarjeta, los **objetivos**;
  esas vistas tienen «‹ Volver» (y el botón atrás del móvil vuelve a la pestaña). **Progreso** reúne Hábitos y Tareas
  con un selector. El periodo (semana, mes, año o siempre) se elige dentro de cada sección que lo usa.
- **Estadísticas** por periodo (semana, mes, año o siempre; se recuerda el último elegido), comparadas con el
  periodo anterior:
  - **Resumen**: hábitos cumplidos, tareas terminadas, ánimo medio y una gráfica del ánimo de cada día.
  - **Cuerpo**: cada zona de la figura (cabeza, pecho, brazos, manos, abdomen, piernas) brilla según lo cumplido
    de lo que reúne; al tocarla se ve el detalle. Qué reúne cada zona se elige en Ajustes › Zonas del cuerpo;
    mientras no se elija, Ascenso propone un reparto por el nombre (dormir → cabeza, proteína → abdomen…).
  - **Progreso › Hábitos**: % por hábito y por día de la semana, rachas de cada hábito y el calendario del último año.
  - **Progreso › Tareas**: tareas terminadas en el tiempo, por prioridad y por etiqueta, cuánto se tarda en terminarlas,
    atrasadas, tarjetas y checklists.
  - **Objetivos**: metas con fecha límite, medidas con tus datos: una racha de N días, un hábito al N % de los días,
    N tareas terminadas, N reflexiones, N libros leídos (aplicación nueva) o llegar a un nivel. Se ve el progreso, lo
    que falta y los días que quedan; los cumplidos y no alcanzados aparte; se pueden archivar o eliminar. Cada objetivo
    cumplido suma 150 puntos de experiencia, y el **cuadrado de la figura** se completa con el progreso medio de los
    que tienes en curso. En el Resumen aparecen los que están en curso.
  - **Descubrimientos**: relaciones en tus datos (hábitos que van juntos, cómo influyen en el ánimo o en las tareas,
    tu mejor día de la semana, lo que falla primero cuando se rompe la racha, tendencias…). Solo aparecen con al
    menos dos semanas de datos en cada caso y diferencias claras, y se presentan como coincidencias, no como causas.
- **Resúmenes** de la semana, el mes y el año ya terminados (en el Resumen, «Tus resúmenes»): hábitos cumplidos y el más
  constante, mejor racha, tareas por prioridad, ánimo medio, reflexiones, objetivos cumplidos, experiencia ganada y
  niveles subidos, y un descubrimiento con los datos de entonces. Con ‹ › se va a los anteriores, y **«Guardar como
  imagen»** descarga una lámina de 1080 × 1350 para compartir («Ascenso - Semana del 9 de noviembre.png»). El lunes, el
  día 1 y el 1 de enero, una línea discreta en la página del día avisa de que el resumen está listo.
- **Ánimo**: bajo los hábitos del día, cinco caras para decir cómo te sientes (tocar la misma otra vez lo quita).
- **Ajustes**: tu figura, tu nombre (para saludarte) y «mi porqué»; las zonas del cuerpo; el tema (automático, claro u oscuro, de cada
  dispositivo); el **Bloqueo**; la **Cuenta**; y la configuración que antes estaba al final de la página del día: hábitos, tipos de
  entreno, **etiquetas de las tareas**, imágenes y copia de seguridad. A las etiquetas también se llega con «Gestionar…»
  al elegir las etiquetas de una tarea (en la nueva tarea o en su ficha).

### Bloqueo con PIN o huella (Perfil › Ajustes › Bloqueo)

Solo en la aplicación instalable, y de cada dispositivo. Con un **PIN** de 4 a 8 cifras (y, si el dispositivo lo
permite, con la **huella o la cara**), Ascenso no muestra nada al abrirse hasta desbloquearlo, y vuelve a pedirlo al
volver de segundo plano tras el tiempo elegido (al salir, 1, 5 o 15 minutos). Tras 5 intentos fallidos hay que esperar
(30 s, 1 min, 5 min…). Si se olvida el PIN, la única salida es borrar los datos de Ascenso de ese dispositivo (con
cuenta, se recuperan al volver a entrar). Es una barrera para quien coja el dispositivo, no un cifrado de los datos.

### Cuenta y sincronización (Perfil › Ajustes › Cuenta)

En la aplicación instalable, la cuenta está en Perfil › Ajustes; el texto que dice «Guardado en este dispositivo»
lleva directamente hasta ella. Sin cuenta,
Ascenso funciona igual, solo en ese dispositivo. Con cuenta:

- **Crear una cuenta**: email y contraseña. Llega un email para confirmarla. La primera vez que inicias sesión se
  muestra, una sola vez, tu **clave de recuperación**: guárdala.
- **Iniciar sesión** en otro dispositivo: se escribe la contraseña una vez y el dispositivo queda conectado hasta
  que cierres la sesión. Si ese dispositivo ya tenía datos, Ascenso pregunta si los fusiona con la cuenta o los
  sustituye por los de la cuenta.
- **Sin conexión**: la sesión se queda guardada en el dispositivo y Ascenso abre igual sin red, con todo lo que había
  la última vez que hubo conexión. Mientras hay conexión se van guardando en el dispositivo, sin abrirlas, las
  imágenes de las libretas y los libros de la cuenta (los libros, si hay espacio libre y el modo de ahorro de datos
  está apagado). El panel de la cuenta dice si ya está todo o cuánto falta. Si la sesión llegara a caducar, todo
  sigue a la vista y al volver a entrar se continúa donde se estaba, sin volver a subir ni descargar nada entero.
- **Estado**, siempre a la vista en ese mismo texto: sincronizado, sincronizando, sin conexión (con los cambios
  pendientes) o error. Sin conexión todo sigue funcionando; los cambios se envían solos al volver.
- **Cambiar la contraseña**, **recuperarla** (enlace por email + clave de recuperación), ver los **dispositivos**
  y **cerrar sesión** (eligiendo si los datos se quedan en el dispositivo o se borran de él).

> **Importante.** Tu contraseña es la llave de tus datos y nunca sale de tu dispositivo. Si la olvidas, solo la
> clave de recuperación permite recuperarlos. **Sin la contraseña y sin la clave de recuperación, los datos de la
> cuenta no se pueden recuperar**: nadie más tiene con qué descifrarlos.

Si dos dispositivos cambian lo mismo a la vez, queda el último cambio (por tarea, tarjeta, nota, nodo…).

## Aplicación instalable

La aplicación se publica como una página web con HTTPS (por ejemplo en GitHub Pages, ver más abajo) y desde ahí
se instala. Una vez instalada abre sin conexión.

### Instalarla

- **Android (Chrome)**: abre la dirección de la aplicación, pulsa el menú ⋮ y «Instalar aplicación» (o «Añadir a
  pantalla de inicio»).
- **iPhone y iPad (Safari)**: abre la dirección en Safari, pulsa **Compartir** y «Añadir a pantalla de inicio».
  Tiene que ser Safari: desde otros navegadores no se instala. Ábrela siempre desde su icono: en iOS, la app
  instalada y Safari guardan sus datos por separado.
- **Ordenador (Chrome o Edge)**: abre la dirección y pulsa el icono de instalar que aparece en la barra de
  direcciones.

Cuando haya una versión nueva, aparece un aviso discreto para recargar.

Los datos viven en el almacenamiento del navegador de ese dispositivo (IndexedDB). Ascenso pide al navegador que
no los borre por falta de espacio, pero conviene **exportar una copia** de vez en cuando (o usar una cuenta):
desinstalar la app o borrar los datos del sitio los elimina.

### Publicarla en GitHub Pages

1. En GitHub: *Settings → Pages → Build and deployment → Source: **GitHub Actions***.
2. Cada vez que se actualiza `main`, el workflow `.github/workflows/pages.yml` publica la aplicación en
   `https://<usuario>.github.io/<repositorio>/`. Solo sube los archivos de la aplicación (ni `servidor.py`, ni
   los lanzadores, ni `instalar.py`, ni las pruebas).

GitHub Pages gratuito exige que el repositorio sea público: el código y las imágenes de `assets/images` quedan a
la vista (tus datos no: nunca están en el repositorio).

### Crear el proyecto de Supabase (para la cuenta)

Solo hace falta si quieres sincronizar. Paso a paso:

1. Crea un proyecto en [supabase.com](https://supabase.com) (el plan gratuito basta).
2. **Ejecuta la migración**: *SQL Editor → New query*, pega el contenido de
   `supabase/migraciones/001_inicial.sql` y pulsa *Run*. Crea las tablas, las reglas de acceso (RLS), el
   almacén privado de imágenes y libros y activa los avisos en tiempo real. Se puede ejecutar más de una vez.
   Después, igual, **`supabase/migraciones/002_compartir.sql`**: añade lo necesario para compartir ramas de los
   mapas con otras cuentas. Sin ella todo lo demás funciona igual; solo «Colaborar» avisa de que falta.
3. **Comprueba Realtime**: en *Database → Publications*, la publicación `supabase_realtime` debe incluir las tablas
   `cambios` y `cambios_espacio` (las migraciones ya las añaden).
   Para ver quién está dentro de una rama se usan canales de *Broadcast* públicos (lo que va por ellos está cifrado
   y su nombre sale de la clave de la rama): deja activado «Allow public access» en *Realtime → Settings* (viene así).
   Si lo desactivas, solo se pierde ese aviso; todo lo demás funciona igual.
4. **Email de confirmación**: en *Authentication → Sign In / Providers → Email*, deja activado «Confirm email».
   En *Authentication → URL Configuration*, pon en **Site URL** la dirección de la aplicación
   (`https://<usuario>.github.io/<repositorio>/ascenso.html`) y añádela también en **Redirect URLs**. Ahí vuelven
   los enlaces de confirmación y de «contraseña olvidada».
5. **Rellena `assets/js/config.js`** con la *Project URL* y la clave *publishable* (o la `anon`) de
   *Project Settings → API Keys*. Las dos son públicas: lo que puede hacer cada persona lo deciden las reglas de la
   base de datos. **Nunca pongas ahí la clave `service_role`** ni ningún otro secreto.
6. Ejecuta `python3 herramientas/generar.py` (actualiza en `ascenso.html` el dominio al que la página tiene
   permitido conectarse) y sube los cambios.

El servicio de email que trae Supabase por defecto envía muy pocos mensajes por hora; para un uso personal es
suficiente. La compactación del historial de cambios es opcional y está explicada al final de la migración.

### Pasar los datos desde la versión clásica

1. En la versión clásica (la de `servidor.py`), abre «Copia de seguridad» y pulsa **Exportar datos**. La copia
   incluye las imágenes de las libretas.
2. En la aplicación instalable, abre «Copia de seguridad» y pulsa **Importar datos** con ese archivo.
3. Si tienes cuenta, lo importado se sube solo y aparece en tus demás dispositivos.

Importar sustituye los datos que hubiera en ese dispositivo.

## Versión clásica (solo en tu ordenador)

Requisitos:

- Python 3.8 o superior (solo la biblioteca estándar).
- Para abrirlo en su propia ventana, como una aplicación: Chrome, Edge o Brave (en Windows, Edge viene de serie).

### Uso

| Qué | Windows | macOS / Linux |
|---|---|---|
| Crear el icono de la aplicación | `instalar.bat` | `instalar.command` o `python3 instalar.py` |
| Abrir con consola (en el navegador) | `iniciar-ascenso.bat` | `iniciar-ascenso.command` |
| Ver errores al abrir como aplicación | `diagnostico.bat` | `python3 servidor.py --app` |

Opciones de `servidor.py`:

```
python servidor.py               # abre http://127.0.0.1:8000 en el navegador
python servidor.py --app         # ventana propia; se cierra al cerrar la ventana
python servidor.py --puerto 8080 # otro puerto
python servidor.py --red         # accesible desde otros dispositivos de la misma wifi
```

Con `--red`, la consola muestra una dirección con una clave (`?clave=...`) que cambia en cada arranque: los demás dispositivos solo pueden entrar con ella.

Para quitar los iconos: `python instalar.py --quitar`.

## Estructura

```
ascenso.html              Página (estructura HTML)
index.html                Redirige a ascenso.html (para la dirección de la carpeta)
service-worker.js         Guarda la aplicación en el dispositivo para abrirla sin conexión
assets/
  css/estilos.css         Estilos
  css/fuentes.css         Tipografías incrustadas (Cormorant Garamond y Figtree, licencia OFL)
  js/ascenso.js           Lógica de la página (la interfaz)
  js/config.js            Dirección y clave pública del proyecto de Supabase
  js/almacen.js           Base de datos del dispositivo (IndexedDB)
  js/servidor-local.js    «Servidor de bolsillo»: las mismas rutas y validaciones que servidor.py, en el navegador
  js/cifrado.js           Derivación de claves y cifrado (WebCrypto)
  js/sync.js              Sincronización con la cuenta (Supabase)
  js/cuenta.js            Panel de la cuenta
  js/movil.js             Barra de accesos (abajo en el móvil, a la izquierda en el ordenador) y botón «atrás»
  js/perfil.js            El perfil: resumen con la figura y el nivel, y Ajustes
  js/niveles.js           Experiencia, rachas y los 120 niveles con nombre
  js/estadisticas.js      Estadísticas del perfil, zonas del cuerpo y descubrimientos
  js/objetivos.js         Objetivos con fecha: cómo van, calculado con los datos
  js/resumenes.js         Resúmenes de la semana, el mes y el año, y su imagen para compartir
  js/compartir.js         Compartir una rama de un mapa: la copia en HTML para leer
  js/bloqueo.js           Bloqueo del dispositivo con PIN o huella (WebAuthn)
  js/texto.js             Modo «Texto» de las libretas: editor con formato y barra de herramientas
  js/figura.js            El Hombre y la Mujer de Vitruvio (SVG propio) y sus capas de detalle
  js/tema.js              Tema claro, oscuro o automático
  js/libreria.js          La librería: estantería y lector de EPUB y PDF, subrayados y notas
  js/epub.js              Abre un EPUB y deja cada capítulo limpio para mostrarlo
  js/pwa.js               Registro del service worker y aviso de versión nueva
  icono/                  Iconos de la aplicación
  images/                 Imágenes del marco
  manifest.webmanifest    Datos de la aplicación para el navegador
  vendor/                 KaTeX y Mermaid (fórmulas y diagramas de las libretas) y pdf.js (para leer los PDF de
                          la librería), con sus licencias
supabase/migraciones/     SQL del proyecto de Supabase
herramientas/generar.py   Prepara lo que se publica (lista de imágenes, precaché, política de seguridad)
pruebas/                  Pruebas automáticas (ver pruebas/LEEME.md)
.github/workflows/        Publicación en GitHub Pages

servidor.py               Versión clásica: servidor local y base de datos SQLite
instalar.py               Versión clásica: crea el icono de la aplicación (Windows, macOS, Linux)
*.bat / *.command         Versión clásica: lanzadores de doble clic
```

```
ascenso.js (interfaz)
   └─ api(método, ruta, datos) ──► servidor-local.js
                                      ├─ almacen.js   → IndexedDB (la fuente de verdad en el dispositivo)
                                      ├─ cifrado.js   → WebCrypto
                                      └─ sync.js      → Supabase (cambios cifrados + avisos en tiempo real)
```

En la versión clásica, `servidor.py` responde él mismo a `assets/js/config.js` y la página guarda en su base de
datos, como siempre. Se crean al usarla, y están excluidos del repositorio: `ascenso.db` (tus datos), `ascenso.log`
y `.perfil-app/`.

## Imágenes

Copia las imágenes en `assets/images/`. Si el nombre de un archivo contiene el de un autor
(`seneca`, `marco-aurelio`, `epicteto`, `zenon`, `montaigne`...), aparece los días en que la frase es suya.

En la aplicación instalable, las imágenes son las que hay en el repositorio al publicar, y las ve todo el que use
la aplicación. Se van guardando en el dispositivo en segundo plano para verlas también sin conexión.

La aplicación las encuentra por la lista `assets/images/lista.json`. Al añadir o quitar imágenes, actualízala con
`python3 herramientas/generar.py` y sube el cambio (al publicar en GitHub Pages, el workflow lo hace solo).

## Base de datos

En la aplicación instalable, cada tarea, tarjeta, nota, nodo… es un registro en la base de datos del navegador
(IndexedDB), con la fecha de su último cambio y una marca de borrado; lo que se borra queda marcado (así el
borrado también llega a los demás dispositivos) y deja de mostrarse.

En la versión clásica, tablas de `ascenso.db`:

- Día a día: `config`, `habitos`, `dias`, `marcas`, `historial`, `etiquetas`, `tareas`, `tarea_etiquetas` y `notas`.
- Calendario: `eventos`.
- Tableros: `tableros`, `listas`, `tarjetas`, `etiquetas_tablero`, `tarjeta_etiquetas_tablero` y `checklist`.
- La checklist de cada tarea diaria: `checklist_tarea`.
- Objetivos del perfil: `objetivos` (el perfil y la figura van en `config`).

Al arrancar, el servidor crea o actualiza las tablas sin tocar los datos existentes.

## Seguridad

### Aplicación instalable y cuenta

**Cifrado de extremo a extremo.** Todo se cifra en tu dispositivo antes de enviarse, con claves que salen de tu
contraseña:

- De la contraseña y el email se obtiene una clave maestra (PBKDF2-SHA256, 600.000 vueltas) que no sale del
  dispositivo. De ella se derivan (HKDF) dos claves: una **clave de acceso**, que es lo que el servidor recibe como
  «contraseña», y una **clave de envoltorio**.
- Tus datos se cifran con una **clave de datos** aleatoria (AES-256-GCM). En la cuenta se guarda solo *envuelta*
  (cifrada) con la clave de envoltorio, y otra copia envuelta con la **clave de recuperación**. Por eso cambiar la
  contraseña no obliga a volver a cifrar nada.
- En el dispositivo, la clave de datos se guarda de forma que el navegador puede usarla pero no mostrarla ni
  exportarla, junto con la sesión, en IndexedDB. La contraseña no se guarda nunca. Nada de esto va a
  `localStorage` ni a la consola.

**Los libros no son de fiar.** Un EPUB es, por dentro, una web: su contenido nunca se inserta tal cual. De cada
capítulo se copian solo las etiquetas de texto conocidas, sin scripts, sin estilos y sin atributos que no estén en
una lista corta; las imágenes salen del propio archivo y los enlaces de fuera se abren en otra pestaña. Los PDF los
dibuja pdf.js (incluido en el repositorio, sin servicios externos) en un lienzo, sin `eval` ni WebAssembly, de modo
que la política de seguridad de la página no se relaja.

**Qué ve Supabase (el servidor):**

- tu email y la clave de acceso (que no sirve para descifrar);
- la clave de datos envuelta (inútil sin la contraseña o la clave de recuperación);
- bloques cifrados: cuántos cambios haces, cuándo, desde qué dispositivo (un identificador al azar) y cuánto
  ocupan; y una etiqueta opaca por registro, que permite saber que dos cambios son del mismo registro, pero no de
  qué registro ni de qué tipo;
- tu dirección IP, como cualquier servidor.

**Qué no ve:** el contenido (hábitos, tareas, tableros, notas, mapas, imágenes), los nombres de las tablas, los
identificadores, los nombres de tus dispositivos ni tu contraseña.

**Además:**

- Cada persona solo puede leer y añadir sus propias filas (RLS); los cambios no se pueden modificar ni borrar
  desde un dispositivo. En el repositorio y en la página solo están la dirección del proyecto y su clave pública.
- La página lleva una política de seguridad de contenido (CSP) estricta: solo carga sus propios archivos, sin
  scripts externos ni `eval`, y solo puede conectarse al proyecto de Supabase configurado.
- El texto que se muestra se escapa antes de insertarlo en la página.

**Limitaciones conocidas:**

- Quien publica la aplicación controla su código: una versión manipulada podría robar la contraseña al escribirla.
  Publica desde un repositorio que controles y protege tu cuenta de GitHub.
- En el dispositivo, los datos están sin cifrar en el almacenamiento del navegador (como en cualquier app):
  conviene tener bloqueo de pantalla y el cifrado del dispositivo activado.
- **Bloqueo de Ascenso.** El PIN no se guarda: solo un resumen PBKDF2-SHA256 (250 000 iteraciones, sal aleatoria) en
  la base de datos del dispositivo, que no se sincroniza; de la huella o la cara se guarda solo el identificador de la
  credencial (WebAuthn, con verificación de la persona obligatoria). En `localStorage` solo queda una marca de «hay
  bloqueo» para ocultar la página antes de pintarla. Es una barrera de la interfaz, no un cifrado: quien pueda leer el
  almacenamiento del navegador (con las herramientas de desarrollo, por ejemplo) puede ver los datos.
- El email de la cuenta no se puede cambiar (forma parte de la derivación de las claves).
- Los conflictos se resuelven por registro, quedándose con el último cambio; no se mezclan dos ediciones del
  mismo texto.

### Versión clásica

Pensada para uso personal en tu propio equipo.

- El servidor solo escucha en `127.0.0.1` (este equipo). Con `--red` escucha en la red local, pero los demás dispositivos necesitan la clave que muestra la consola.
- Solo sirve `ascenso.html` y la carpeta `assets`; la base de datos, el registro y los scripts no son accesibles desde el navegador.
- Las escrituras exigen JSON, una cabecera propia y el mismo origen, para que otras webs abiertas en el navegador no puedan modificar los datos (CSRF). Se rechazan las peticiones dirigidas a dominios que no sean `localhost`, una IP o el nombre del equipo (DNS rebinding).
- La página lleva una política de seguridad de contenido (CSP) que solo permite sus propios archivos, y cabeceras que impiden incrustarla en otras webs.
- Todas las consultas a la base de datos usan parámetros; el texto que se muestra se escapa antes de insertarlo en la página.
- No hace ninguna conexión a internet.

Limitaciones conocidas: con `--red` la conexión no va cifrada (HTTP), así que úsalo solo en redes de confianza; y `ascenso.db` y las copias exportadas no están cifradas, por lo que conviene tener activado el cifrado del disco (BitLocker, FileVault).

## Pruebas

Hay pruebas automáticas del almacenamiento, la aplicación instalable, el móvil, el cifrado, la sincronización y el
SQL de Supabase. Cómo lanzarlas: [`pruebas/LEEME.md`](pruebas/LEEME.md).

## Créditos

- Frases: autores clásicos de dominio público; traducciones propias.
- pdf.js (Mozilla), bajo licencia Apache 2.0 (ver `assets/vendor/pdfjs/LICENSE`).
- Tipografías: Cormorant Garamond y Figtree, bajo SIL Open Font License 1.1 (ver `assets/css/LICENCIA-FUENTES.txt`).

# Despensa — cómo publicarla

## 1. Sube los ficheros a GitHub Pages

Si ya tienes el repositorio de la versión anterior de Despensa, puedes reutilizarlo: borra su contenido y sube estos ficheros nuevos en su lugar (esta versión sustituye por completo a la anterior — usa Firestore en vez de localStorage).

Si empiezas de cero:

1. Ve a github.com → "New repository" → nómbralo `despensa` → público → sin README.
2. En el repo, "Add file" → "Upload files" → arrastra estos 8 ficheros:
   `index.html`, `style.css`, `app.js`, `data.js`, `firebase-config.js`, `manifest.json`, `service-worker.js`, `icon-192.png`, `icon-512.png`
3. "Commit changes".
4. Ve a "Settings" → "Pages" → en "Branch" elige `main` y carpeta `/ (root)` → "Save".
5. Espera 1-2 minutos. Tu URL será algo como `https://TU-USUARIO.github.io/despensa/`.

## 2. Instalar en el iPhone (tú y Beatriz, cada uno en el suyo)

1. Abre la URL en Safari.
2. Botón compartir → "Añadir a pantalla de inicio".
3. Ábrela desde el icono nuevo — funciona como una app normal.

No hace falta ninguna cuenta ni login: los dos veis y editáis los mismos datos porque comparten la misma base de datos de Firebase.

## 3. Cómo funciona

- **Inventario**: productos agrupados por ubicación en casa (Nevera, Despensa, Congelador, Otros) — así ves de un vistazo qué hay en cada sitio real de tu casa. Cada producto muestra su zona de Mercadona como etiqueta informativa. Toca +/− para ajustar stock. Toca el nombre (o mantén pulsado) para editar.
- **Menú**: pestañas de los próximos 7 días, con Comida y Cena. Puedes asignar una receta guardada (desde "Gestionar recetas") o escribir algo suelto. Si la receta usa un ingrediente marcado como "requiere descongelar" y está en el congelador, aparece un aviso.
- **Aviso de descongelar**: al abrir la app, si hay algo que sacar del congelador hoy o mañana según el menú planificado, aparece un banner arriba. Esto **no es una notificación push** — solo se ve si abrís la app. Si en la práctica veis que se os olvida, podemos añadir notificaciones push de verdad más adelante (requiere activar el plan de pago de Firebase, gratuito en vuestro uso pero con tarjeta asociada).
- **Compra**: se genera sola con los productos en o por debajo de su mínimo, agrupados por zona. Los checks se sincronizan en tiempo real — si estáis comprando juntos, cada uno ve lo que el otro va marcando. "Confirmar compra" repone el stock al mínimo y lo guarda en el historial. El botón de WhatsApp abre un mensaje con la lista para que lo envíes tú mismo (no se envía automáticamente).
- **Historial**: registro de compras confirmadas, con lo que cambió cada vez.

## 4. Seguridad — léelo

Las reglas de Firestore que configuramos son abiertas (`allow read, write: if true`): cualquiera que conozca la URL de tu proyecto (`despensa-c75`) y sepa cómo hacer una petición a Firestore podría leer o modificar los datos. Para datos de comida entre dos personas el riesgo real es bajo, pero si más adelante quieres cerrarlo, se puede añadir autenticación anónima de Firebase (gratis, sin pedir registro a Beatriz ni a ti) en una siguiente iteración.

## 4b. Escanear ticket (nuevo)

En la pestaña Compra, botón "📷 Escanear ticket":
1. Adjunta la foto del ticket (se comprime y se guarda en el histórico — funciona en el plan gratuito porque se guarda como texto dentro de Firestore, no en Firebase Storage, que dejó de ser gratuito el 3 de febrero de 2026).
2. Abre esa misma foto en la app **Fotos** del iPhone, toca el icono de **Live Text** (rayitas amarillas, abajo a la derecha de la imagen) → "Seleccionar todo" → "Copiar".
3. Vuelve a Despensa, pega el texto, pulsa "Detectar productos".
4. Revisa la lista — el detector no es perfecto (a veces incluye peso o unidades en el nombre, o se cuela alguna línea rara). Borra o corrige lo que no encaje.
5. Guardar. Queda en el Historial marcado con 🧾, con la foto y el precio de cada línea.

Nota: esto **no actualiza el stock del inventario automáticamente** — es un registro de lo comprado con precios, separado de "Confirmar compra" (que sí actualiza stock). Si quieres que además reponga stock automáticamente al escanear el ticket, dímelo y lo añadimos enlazando cada línea detectada a un producto existente.

## 5. Próximos pasos posibles (cuando los pidas)

- Notificaciones push reales (requiere plan Blaze + tarjeta).
- Autenticación anónima para cerrar el acceso a la base de datos.
- Enlace directo a la búsqueda de cada producto en tienda.mercadona.es (no hay integración real posible, ver conversación anterior).
- Código de barras para añadir productos con la cámara.

## 6. Guardar un ticket como archivo único (nuevo)

En el Historial, cada entrada de ticket (🧾) tiene un botón **"Guardar"**. Genera una imagen única (fecha + foto + lista de productos con precios + total) y abre el panel para compartir del iPhone, donde puedes guardarla en Fotos, Archivos, enviarla por WhatsApp, etc. Si tu navegador no soporta compartir archivos directamente, se abre en una pestaña nueva — mantén pulsada la imagen y elige "Guardar imagen".

## 7. Qué puedo cocinar (nuevo)

En la pestaña Menú, botón **"💡 Qué puedo cocinar"**. Muestra tus recetas guardadas ordenadas por cuántos ingredientes ya tienes en casa (ej. "4/6 en casa"), con lo que falta listado debajo. Botones rápidos "Comida" / "Cena" la planifican directamente en el día seleccionado.

**Importante para que funcione bien**: esto solo puede evaluar recetas cuyos ingredientes estén **vinculados a productos del inventario** (se hace desde "Gestionar recetas" → editar receta → elegir el producto en cada ingrediente, no solo escribir el nombre suelto). Si vuestras recetas no tienen ingredientes vinculados, aparecerán como "sin ingredientes vinculados" y no se podrán puntuar.

## 8. Seguimiento de compra por producto (nuevo)

En la ficha de cada producto hay una nueva casilla: **"Avisar y añadir a la lista de la compra cuando falte"**, activada por defecto.

- **Activada** (comportamiento de siempre): si el stock baja al mínimo o menos, entra en la lista de la compra y cuenta en "Por comprar".
- **Desactivada**: el producto puede quedarse en 0 sin que nunca aparezca en la lista de la compra ni en el contador. Útil para cosas que tenéis "por si acaso" y no compráis activamente — en el inventario se ve marcado con la etiqueta "sin seguimiento" en vez del mínimo.

Los productos que ya teníais antes de esta actualización se comportan como si estuviera activada (no cambia nada hasta que la desactivéis manualmente en cada uno).

## 9. Selección múltiple para desactivar seguimiento (nuevo)

En Inventario, arriba de la lista, enlace **"Seleccionar varios"**. Al activarlo, toca cualquier producto para marcarlo (aparece un check a la izquierda) y usa **"Desactivar seguimiento"** o **"Activar seguimiento"** para aplicarlo a todos los marcados de golpe. "Cancelar" sale del modo selección sin cambiar nada.

## 10. Unidades de medida por producto (nuevo)

Cada producto tiene ahora una **unidad de medida**: unidades, bolsas, botes/tarros, paquetes, gramos, kilos, mililitros o litros. Se elige al añadir o editar el producto. Ejemplos de vuestro caso:

- **Filetes de pollo congelados en bolsas** → unidad "bolsas", stock = número de bolsas que tenéis. En la nota opcional puedes escribir "cada bolsa lleva 4 filetes" para no tener que recordarlo.
- **Pasta en botes de cristal** → unidad "botes/tarros", o si prefieres controlar el peso real, unidad "gramos" con el stock aproximado.

Los botones +/− ahora suman una cantidad distinta según la unidad (de 1 en 1 para bolsas/botes/unidades, de 100 en 100 para gramos/mililitros, de 0,5 en 0,5 para kilos/litros) — más rápido que tocar 20 veces para llegar a 2000 g.

**Limitación real que quiero que conozcas**: esto no calcula automáticamente "cuántos filetes sueltos quedan" a partir de "3 bolsas × 4 filetes" — la nota es solo un recordatorio de texto, no hace la multiplicación por ti. Si en el futuro quieres ese nivel de detalle (saber exactamente 12 filetes sueltos, no 3 bolsas), se podría añadir, pero añade una capa más de mantenimiento (tendríais que actualizar dos números cada vez en vez de uno). Lo dejé fuera por simplicidad, tal como pediste desde el principio — dímelo si en la práctica os hace falta.

Los productos que ya teníais se migran automáticamente a unidad "unidades" (el comportamiento que ya tenían), no hace falta que hagáis nada salvo cambiarlo en los que os interese.

## 11. Inspiración externa y recetas con enlace (nuevo)

Al planificar una comida (Menú → Planificar), verás un botón **"🔗 Inspiración para comida/cena (Mara Olmos)"** que abre su web ya filtrada por ese tipo de comida, en pestaña nueva.

Cuando encuentres algo que te guste, pulsa **"+ Añadir la receta completa"** justo debajo — abre el editor de recetas con un campo nuevo, **"Enlace a la receta original"**, donde pegas la URL de esa receta. Al guardar, queda asignada automáticamente a ese día y comida, y el enlace aparece luego en "Gestionar recetas" como 🔗 para volver a la receta completa cuando cocines.

**Confirmado, no adivinado**: los filtros por tipo de comida (`?comida=comida`, `?comida=cena`) los verifiqué directamente en el HTML de la web — son enlaces reales, no una suposición.

**Limitación que ya te adelanté y sigue igual**: no pude confirmar el parámetro de "Ingrediente principal" (Pollo, Legumbres...), así que el filtrado por ingrediente no está automatizado — solo por tipo de comida. Si en algún momento encuentras (mirando la barra de direcciones al usar ese filtro en su web) cómo se llama realmente ese parámetro, dímelo y lo añado.

## 12. Ideas guardadas — sustituye al enlace fijo de Mara Olmos

En vez de un botón fijo a una web concreta, ahora hay una colección propia: **"💭 Ideas guardadas"** (botón en la cabecera de Menú, y también dentro de cada ficha de planificar comida).

- **Guardar un enlace**: pega cualquier URL (web, Instagram, TikTok, YouTube, Pinterest...), ponle un título para reconocerlo, y unos alimentos que lleve separados por comas (ej. "pollo, arroz, curry"). La app detecta el origen automáticamente y le pone un icono (📸 Instagram, 🎵 TikTok, ▶️ YouTube, 🌐 web genérica).
- **Filtrar por alimento**: escribe en el buscador de la ficha y solo verás las ideas que mencionen ese alimento en el título o las etiquetas.
- **"Solo con alimentos que tengo en casa ahora"**: casilla que filtra a las ideas cuyas etiquetas coinciden con productos que tienes en stock — así optimizas antes de comprar nada nuevo.
- **"Usar receta"**: convierte esa idea guardada en una receta completa (con el enlace ya puesto), para que puedas vincular ingredientes concretos del inventario y que cuente en "Qué puedo cocinar".

**Cómo funciona el filtrado por alimento, en concreto**: es una coincidencia de texto simple entre tus etiquetas y los nombres de tus productos (ej. la etiqueta "pollo" coincide con el producto "Pechuga de pollo" porque uno contiene al otro). No es una base de datos de ingredientes ni entiende sinónimos ("ave" no coincidirá con "pollo") — si le pones etiquetas que no se parecen al nombre exacto del producto en tu inventario, no lo detectará como "con lo que tienes". Merece la pena poner etiquetas parecidas a como llamas a tus productos.

## 13. Rellenado automático desde el enlace (nuevo, "mejor esfuerzo")

Al guardar un enlace nuevo, botón **"🔍 Intentar rellenar automáticamente"**:

- **Webs normales** (blogs de recetas): intenta leer los datos estructurados (`schema.org/Recipe`) que muchas webs incluyen para que Google las entienda. Si los tiene, rellena el título y detecta ingredientes automáticamente, y los deja visibles en la lista.
- **Instagram, TikTok, Pinterest, YouTube**: NUNCA funciona — ni lo intenta, te avisa directamente para que rellenes a mano. No es un fallo, es un límite real: esas plataformas bloquean activamente el acceso automatizado, y solo hay servicios de pago de terceros que lo consiguen (y de forma frágil).
- **Webs sin esos datos estructurados**: fallará también, con aviso claro, y rellenas a mano como hasta ahora.

**Dependencia externa que debes conocer**: esto pasa por un servicio intermediario gratuito (`allorigins.win`) que ni tú ni yo controlamos, necesario porque el navegador no puede leer directamente el contenido de otra web por seguridad. Si ese servicio cae, cambia sus condiciones o desaparece, esta función dejará de funcionar hasta que busquemos una alternativa — el resto de la app (inventario, menú, compra) no se vería afectado, es una función aislada.

**No he podido probarlo en vivo**: mi entorno bloquea ese dominio por sus propias restricciones de red (no es que el servicio esté caído). Pruébalo tú con un enlace real de un blog de recetas — si falla, dime la web exacta y reviso si es un problema del código o del servicio.

Al pulsar "Usar receta" sobre una idea con ingredientes detectados, se trasladan como texto a las notas de la receta — siguen sin estar vinculados a productos concretos del inventario (para eso, edítalos a mano en "Gestionar recetas" como siempre).

## 14. Unidades siempre visibles ("uds" en vez de vacío)

Antes, si un producto tenía la unidad "unidades" (la que tienen por defecto casi todos), no se mostraba nada junto al número — ahora siempre aparece "uds" (ej. "3 uds", "500 g", "2 botes"), tanto en el inventario como en la lista de la compra y el historial.

## 15. Importar menú PDF con vinculación automática (nuevo)

En la pestaña Compra, botón **"📋 Importar menú (PDF nutricionista)"**:

1. Sube el PDF exportado desde DietoPro (o software similar con el mismo formato de página "LISTA DE LA COMPRA").
2. Pulsa "Analizar PDF" — lee la página de lista de la compra ya agregada para la semana y la compara contra tu inventario.
3. Cada producto aparece como: **✓ vinculado** (ya lo tienes, no se toca nada), **añadir** (no está en tu inventario), o **ignorado** (marcado como secundario).
4. Edita la lista de "ingredientes secundarios a ignorar" si hace falta (aceite, sal, especias... ya vienen precargados) — se guarda para la próxima vez.
5. "Añadir los que faltan" crea un producto nuevo por cada ingrediente no vinculado y no ignorado, con stock 0 y el mínimo puesto a la cantidad semanal del menú — así entra directo en tu lista de la compra.

**Cómo funciona por dentro, para que sepas qué esperar:**
- Lee únicamente la página que dice "LISTA DE LA COMPRA" — es la única parte del PDF con formato lo bastante regular como para leerla con fiabilidad (el desglose diario de recetas es texto libre, mucho más frágil).
- La vinculación a tu inventario es por **presencia**, no por cantidad: no calcula si 225g de lentejas cocidas te alcanzan o no — solo si "lentejas" ya existe como producto tuyo. Cruzar gramos de una receta con "botes" o "bolsas" de tu inventario habría exigido inventar una tabla de conversión frágil, y preferí evitarlo.
- El emparejamiento de nombres es por coincidencia de texto (ej. "Guisante, congelado, crudo" en el PDF encuentra tu producto "Guisantes congelados"), no entiende plurales distintos ("Huevo de gallina" no encontrará tu producto "Huevos") ni sinónimos. Revisa la lista antes de confirmar.

**Validado contra un PDF real de DietoPro** (el tuyo, con 63 productos) antes de escribir el código — no es una suposición sobre el formato. Aun así, **no he podido ejecutarlo dentro de un navegador de verdad** (mi entorno no tiene uno disponible), así que la parte de leer el fichero con la librería pdf.js dentro de Safari es la única pieza sin probar en vivo. Si al subir tu PDF real no encuentra productos o da error, pégame el mensaje exacto y lo reviso.

## 15b. Arreglo: detección de fuente para el importador de PDF

Si al analizar un PDF ves "Encontré la página pero no pude leer los productos", era un fallo real en cómo detectaba qué texto era "producto" — pdf.js entrega los fragmentos de texto agrupados de forma distinta a como lo probé inicialmente. Lo corregí y lo validé contra dos formas distintas de agrupar el texto (por palabra suelta y por línea completa), ambas dan 63/63 productos correctos contra tu PDF real.

Si vuelve a fallar, ahora aparece un botón **"Ver texto extraído"** que muestra en una caja de texto lo que la app ha leído del PDF — cópiamelo y lo diagnostico con datos reales en vez de a ciegas.

## 16. Simplificación: sin seguimiento por producto ni selección múltiple

Se ha quitado la casilla "Avisar y añadir a la lista de la compra cuando falte" y todo lo relacionado (la etiqueta "sin seguimiento", la selección múltiple de productos y sus dos botones de activar/desactivar — eran solo para gestionar esa casilla). **Las secciones 8 y 9 de esta guía ya no aplican.**

Ahora, como al principio: **todo** producto que baje a su mínimo o por debajo entra automáticamente en la lista de la compra, sin excepción y sin nada que configurar.

También se ha quitado el texto "Sincronizado con Beatriz" de la cabecera.

## 17. Sin mínimo automático: marcado manual para la compra

Se ha quitado el concepto de "mínimo". Ahora cada producto tiene un botón 🛒 a la izquierda, en Inventario — lo tocas para marcarlo como "necesario para la compra" (se pone verde) viendo la cantidad que tienes al lado, sin ningún cálculo automático. Vuelve a tocarlo para desmarcarlo.

- **Compra** muestra solo los productos marcados así — nada relacionado con umbrales.
- **Confirmar compra** ahora solo los desmarca y lo apunta en el Historial — **ya no cambia el stock automáticamente** (antes lo ponía al mínimo; sin mínimo no hay a qué reponer). Actualiza el stock a mano con +/− en Inventario cuando guardes la compra.
- El importador de PDF marca directamente como "necesario" los ingredientes que no tenías, en vez de ponerles un mínimo.

**Aviso**: los productos que ya tenías con mínimo puesto pierden ese dato (deja de leerse) y no arrancan marcados para comprar — tendrás que marcar tú los que hagan falta la primera vez que abras la app actualizada.

## 18. Cabecera de Inventario más limpia

Quitados los tres números de arriba (Productos / Por comprar / En congelador) — no aportaban y ocupaban espacio. El selector de ubicaciones queda justo debajo del título.

## 19. Importar la semana completa (Comida y Cena) desde el PDF

En Menú, botón **"📥 Importar semana (PDF)"**. Sube el PDF (la página de la tabla Día 1-7), indica a qué fecha corresponde el "Día 1", y "Analizar PDF". Verás los 7 días con Comida y Cena detectadas, editables antes de confirmar — "Añadir al menú" los planifica todos de golpe como texto libre (igual que si los escribieras a mano uno a uno).

**Por qué solo Comida y Cena**: la tabla del PDF tiene 5 franjas (Desayuno, Media Mañana, Comida, Merienda, Cena), pero Despensa solo gestiona esas dos — es lo más simple sin rediseñar el Menú. Si más adelante quieres las otras tres también, es una ampliación aparte.

**Validado contra tu PDF real** con los 35 huecos (7 días × 5 franjas) correctos antes de escribir el código — incluido un fallo real que encontré y corregí en el camino (la fila "Merienda 1" se desplazaba mal porque venía como un único bloque de texto, no palabra por palabra). Como siempre, la ejecución dentro de Safari con pdf.js de verdad es la única pieza que no he podido probar en vivo.

## 20. Check real en vez de botón carrito, sin sombreado rojo

El botón 🛒 de marcar para comprar se sustituye por un check cuadrado normal (igual que el resto de la app) — verde con ✓ cuando está marcado, vacío cuando no. Y se quita el sombreado rojo de fondo que tenían los productos marcados — la única señal ahora es el propio check.

(El mínimo y las cabeceras de Productos/Por comprar/En congelador ya se habían quitado en la actualización anterior — nada nuevo ahí.)

## 21. Arreglo crítico: la app no cargaba

Había dos variables (`DOW`, la lista de días de la semana, y `selectedLocation`, la pestaña de ubicación activa) declaradas más abajo en el código de lo que a veces se necesitaban. Si Firestore respondía muy rápido (por ejemplo, desde caché local del móvil), la app intentaba usarlas antes de que existieran, y el navegador cancelaba la ejecución entera — pantalla en gris/blanco, nada funcionaba.

Lo encontré ejecutando la app de verdad en un navegador (no solo comprobando que el código "parece" correcto, que es lo que había estado haciendo hasta ahora) y reproduje el error exacto. Corregido y vuelto a probar en un navegador real: carga sin errores.

**Recomendación**: si alguna vez la app "no carga" de nuevo, es el primer sitio donde miraré — y a partir de ahora pienso verificar así (en un navegador real) los cambios grandes en vez de solo revisar la sintaxis, que es una comprobación mucho más débil.

## 22. Quitado: escanear ticket e importar lista de la compra en PDF

Se han quitado los dos botones de la pestaña Compra:
- **"Escanear ticket"** — según tu feedback, no funcionaba bien. En vez de intentar parchear algo que no va, lo he quitado. Si quieres retomarlo más adelante, dime qué fallaba exactamente (¿no detectaba productos? ¿se colgaba al analizar? ¿error visible?) y lo reviso desde cero con esa información.
- **"Importar menú (PDF nutricionista)"** — este en realidad importaba la *lista de la compra* del PDF (no el menú de comidas), de ahí la confusión con el nombre. Lo he quitado también. Lo que sí se queda, en la pestaña **Menú**, es **"📥 Importar semana (PDF)"** — ese sí importa el menú de verdad (Comida y Cena de cada día) y ya estaba donde debía estar.

Las entradas del Historial que ya tuvierais guardadas de tickets escaneados anteriormente (con foto y precios) siguen viéndose y siguen teniendo su botón "Guardar" para exportarlas — solo se ha quitado la forma de crear tickets *nuevos*.

**Verificado en un navegador real** tras el cambio (las cuatro pestañas cargan sin errores) antes de entregarlo, aprendiendo la lección del fallo anterior.

## 23. Menú en formato tabla, con Desayuno y proyección de inventario

Rediseño completo de la pestaña Menú:

- **Tres franjas por día** (Desayuno, Comida, Cena), cada una con una banda de color propia.
- **Ingredientes necesarios**: si el plato tiene una receta con ingredientes vinculados a productos del inventario, aparece una tabla bajo el nombre: cuánto usa, cuánto tienes, y cuánto quedaría.
- **Botón "Cocinar"**: resta de verdad esas cantidades del inventario, con confirmación previa (y aviso si algún ingrediente se quedaría por debajo de 0).

**Cambio de fondo que esto exige**: la cantidad de cada ingrediente de una receta ahora se introduce en la misma unidad que ya tiene ese producto en tu inventario (si "Arroz" está en kg, pones la cantidad en kg), en vez de texto libre. Es la única forma de calcular "cuánto quedaría" sin inventar conversiones entre unidades distintas. Las recetas que ya tenías con la cantidad en texto libre antiguo no van a mostrar la tabla de ingredientes hasta que edites cada ingrediente y pongas la cantidad numérica en la unidad correcta.

También añadido: el importador de semana en PDF ahora trae Desayuno además de Comida y Cena.

De paso, arreglé otro botón roto que encontré: "Pegar receta desde web/Instagram" llamaba a una función que no existía en ningún sitio. Lo he quitado en vez de dejarlo ahí roto. Si te interesa esa función, dímelo y la construyo de verdad.

Verificado en un navegador real con una receta de ejemplo vinculada a productos antes de entregarlo.

## 24. Carrito visual en Inventario, y crear recetas desde la despensa

- Inventario: el check cuadrado se sustituye por un icono de carrito de la compra, circulo verde relleno cuando esta marcado.
- Nueva receta / Editar receta: en vez de anadir ingredientes uno a uno con un desplegable, ahora ves la lista de tus productos (con buscador) y pones la cantidad que necesita la receta junto a cada uno, en su misma unidad. Solo los que pongas con cantidad mayor que 0 se guardan. Hay una seccion aparte para ingredientes sueltos sin vincular.

Verificado en un navegador real, incluidos ambos estados del carrito y el buscador.

## 25. Boton flotante de nueva receta en Menu

Icono de cubiertos (tenedor y cuchillo) abajo a la derecha, solo en la pestana Menu, mismo estilo que el "+" de Inventario. Abre directamente "Nueva receta" sin pasar por "Gestionar recetas" primero.

## 26. Rediseno de Planificar comida - tarjetas grandes

Al tocar Planificar o Cambiar en cualquier comida, en vez de un desplegable perdido entre enlaces, aparecen 4 tarjetas grandes: Elegir receta guardada, Crear receta nueva, Buscar inspiracion, Apunte rapido.

## 27. Boton mas para comidas vacias, tocar para modificar, cabecera mas limpia

- Comida sin planificar: boton grande con mas, en vez del texto Planificar.
- Comida ya planificada: tocas el nombre del plato para modificarla, se abren las 5 tarjetas (elegir receta, que puedo cocinar, crear nueva, inspiracion, apunte rapido). Quitar queda aparte, Cocinar sigue igual.
- Cabecera: quitados Que puedo cocinar e Ideas guardadas, ya estan en las tarjetas. Quedan Importar semana PDF y Gestionar recetas.

Nota: no anadi soporte para varios platos en la misma franja. Si eso es lo que querias decir con anadir algo mas, dimelo y lo miro aparte.

## 28. Varios platos en la misma comida

Cada franja admite ahora varios platos, no solo uno. Cada plato tiene su X para quitarlo, y hay un enlace + Anadir otro plato. Los ingredientes se suman entre todos los platos de la franja y Cocinar resta de golpe lo que usan todos juntos.

Compatible con lo que ya tenias planificado, se sigue viendo igual.

Un matiz: si desde Que puedo cocinar anades una receta mientras editabas un plato concreto, se anade como plato nuevo en vez de sustituir el que estabas editando.

## 29. Cabecera de Menu sin Importar semana ni Gestionar recetas

Quitados los dos enlaces de arriba de la pestana Menu. Gestionar recetas: su funcion se conserva, dentro de Elegir receta guardada cada receta tiene un icono de lapiz para editarla o eliminarla. Importar semana PDF: esta si se pierde del todo, no tenia otro sitio natural. La funcion sigue en el codigo sin boton que la abra, dimelo si la quieres recuperar en otro sitio.

## 30. Cocinar ahora es editable

El boton Cocinar abre una ficha en vez de aplicar directo la cantidad por defecto: ves las cantidades habituales precargadas pero editables, puedes quitar un ingrediente que no usaste, y anadir algo que no estaba en la receta con el buscador. El quedaria se actualiza en vivo. Al confirmar se resta lo que dejes en la lista, no lo que dice la receta por defecto. La receta en si no cambia.

El historial de compras con foto de ticket queda en pausa, no se ha tocado nada.

## 31. Cocinar: seleccionas que ingredientes, no solo cuanto

Ahora la ficha de Cocinar no viene con nada precargado. Ves la lista de ingredientes habituales de la receta como checks sin marcar, y marcas solo los usados esta vez. Al marcar uno aparece con su cantidad habitual, editable. Los que no marques no se tocan en el inventario. El buscador sigue para anadir algo que no suele llevar la receta.

## 32. Cocinar guarda historial, sirve como idea para repetir

Al confirmar Cocinar, ademas de restar del inventario, queda una entrada en el Historial con icono de sarten: fecha, franja, nombres de los platos, y al desplegar, los ingredientes exactos usados esa vez con su cantidad.

Cada entrada tiene un boton Repetir hoy que anade esos mismos platos a la franja correspondiente de hoy - el historial funciona tambien como fuente de ideas de lo que ya habeis hecho antes.

## 33. Cantidades mas precisas (medias unidades)

Los botones +/- de unidades, bolsas, botes y paquetes ahora se mueven de 0,5 en 0,5 en vez de solo de 1 en 1 - asi llegas a media bolsa tocando el boton, sin abrir la ficha.

Los campos de cantidad (stock, ingrediente de receta, cantidad al Cocinar) ya aceptaban decimales escribiendolos a mano, eso no cambio - solo se hizo mas comodo el acceso rapido con los botones.

## 34. Editor de recetas: ingredientes anadidos separados, agrupados por ubicacion

Los ingredientes ya anadidos a la receta aparecen en su propia seccion Ingredientes de esta receta, con cantidad editable y boton para quitarlos - antes se mezclaban con todo el inventario y costaba encontrarlos. La lista para anadir esta agrupada por ubicacion en casa igual que en Inventario, en vez de alfabetica plana.

## 35. Ajustar ingredientes de un plato ya planificado

Nuevo boton ajustar (icono lapiz) junto a cada plato con receta con ingredientes vinculados. Al tocarlo se abre el mismo selector de Cocinar (checks sin marcar, cantidad editable, buscador para anadir algo suelto) pero para guardarlo como plan, sin restar del inventario todavia.

Una vez ajustado: la tabla de vista previa de la comida muestra solo lo marcado, no el conjunto completo de la receta. El icono se pone verde. Al pulsar Cocinar viene precargado con esa misma seleccion, sigue siendo editable ahi tambien.

Si no ajustas un plato, la vista previa sigue mostrando el conjunto completo habitual como hasta ahora.

## 36. Edicion de ingredientes directamente en la fila, sin ventana aparte

Quitado el boton ajustar y la ficha separada. Cada ingrediente de cada plato se ve y edita directamente en su propia fila dentro de la tarjeta de la comida: cantidad editable ahi mismo, boton X para quitarlo, y Anadir ingrediente despliega un buscador ahi mismo sin ventana emergente.

Cada cambio se guarda al momento. Cocinar parte de lo mismo que se ve en la fila.

Arreglo tecnico de paso: mismo fallo de orden de variables que rompio la carga hace unos mensajes, encontrado en otro sitio y corregido. Revise todo el fichero para no toparme con un tercero.

## 37. Fila de ingrediente compacta, con los tres colores de antes

Rediseno visual de cada fila de ingrediente: nombre en negrita y negro, mas destacado. Tienes X como subtitulo pequeno en gris debajo del nombre. Cantidad a usar editable en rojo. A la derecha en verde, flecha con lo que quedaria (rojo si baja de 0). Todo en una sola linea, con la X de quitar al final.

## 39. Quitado congelador, calendario para saltar de fecha, sin limite de 2 semanas

Quitado del todo el aviso de sacar del congelador: banner de arriba, casilla en la ficha de producto, aviso en las comidas.

Anadir menu a un dia pasado ya funcionaba, no habia restriccion de fecha, lo confirme en vez de reconstruir algo que ya existia.

Pestana Menu: ya no hay limite fijo de 2 semanas hacia atras. Nuevo boton de calendario junto a las pestanas de dia, abre un mes navegable sin limite, tocas un dia y salta directo ahi.

Encontrado y corregido de paso un fallo de CSS: un bloque de estilos se quedo sin selector al reorganizar el fichero.

## 40. Confirmar Cocinar deja la comida marcada, con resumen y Modificar

Calendario: icono mas pequeno y discreto, no estorba a los dias. Barra de dias: ya no se ve la barra de scroll visible debajo, el arrastre tactil sigue igual.

Al confirmar Cocinar, esa franja cambia de formato: fondo verde suave, nombre del plato con check, cada ingrediente en modo resumen fijo (usaste X, ahora tienes Y en vivo), sin campos editables ni boton Cocinar. En su lugar aparece Modificar (lapiz): reabre el selector precargado con lo usado, y al guardar solo corrige la diferencia contra el inventario, no resta todo de nuevo.

## 41. Cinco arreglos: enlaces diferenciados, titulo de receta, calendario, historial, iconos

1. Anadir ingrediente (gris, pequeno, dentro de cada plato) y Anadir otro plato (boton ancho con borde discontinuo) ya no se confunden.
2. Arreglado: el titulo de la receta se borraba al elegir ingredientes, era un fallo real de regeneracion del campo.
3. Salto de fecha desde el calendario mas robusto para Safari/iOS. Corregido de paso: el boton del calendario se re-enlazaba en cada render.
4. Cocinar ya no se guarda en Historial de compras, solo vive en el dia del Menu. Entradas antiguas de tipo cocinado dejan de mostrarse en Historial, sin borrarlas.
5. El mas de Inventario es ahora un icono de cesta con insignia naranja. El de Menu (cubiertos) recibe la misma insignia para que combinen.

## 42. Zoom en formularios, insignia Cocinado, texto Anadir plato, puntos calendario, paso por producto

1. Zoom iOS: campos de texto/numero en fichas pasan a 16px, el umbral que evita el zoom automatico de Safari al tocar un campo.
2. Tick verde quitado, insignia COCINADO en verde en su lugar.
3. Planificar desayuno/comida/cena pasa a Anadir plato.
4. Calendario: puntos de color por dia segun desayuno/comida/cena registrados, mismos colores que las bandas.
5. Paso configurable por producto: checkbox Permitir medias unidades en la ficha, visible solo para unidades/bolsas/botes/paquetes. Marcado por defecto, desmarcalo para algo siempre entero como huevos.

Verificado en navegador real: los botones +/- respetan el paso por producto, el checkbox se oculta con gramos/kg/ml/litros, el punto del calendario y la insignia Cocinado se ven bien.

## 43. Ingredientes no medir en recetas

Cada ingrediente vinculado en el editor de recetas tiene un checkbox No medir (va en la receta pero no resta del inventario). Al marcarlo, el campo de cantidad se sustituye por una etiqueta gris no se mide, bloqueado.

Al planificar esa receta en el Menu, ese ingrediente no aparece como fila editable ni cuenta para Cocinar, en su lugar una linea informativa Tambien lleva X, Y (no medido) bajo el plato. Si toda la receta queda sin nada medido, no aparece el boton Cocinar.

Pensado para arroz, pasta, legumbres a granel.

## 44. Checkbox "No medir" mucho mas visible

El checkbox no estaba bien, no es que faltara: aparece justo despues de anadir un ingrediente a la receta (sube a "Ingredientes de esta receta" arriba), pero antes era una linea gris pequena, facil de no ver. Ahora es una caja destacada con fondo de color y un icono de balanza, imposible de pasar por alto.

## 45. Formato corregido: tienes/quedaria junto al nombre

En las fichas de Cocinar y Modificar, tienes X y quedaria Y ya no son una linea suelta descolocada debajo de toda la fila. Ahora son dos lineas pequenas apiladas justo debajo del nombre del ingrediente, en la misma columna.

## 46. Colores de vuelta, nombre mas grande

En Cocinar/Modificar: nombre en negrita mas grande. Tienes X en rojo suave, quedaria Y en verde (rojo fuerte si baja de 0), apiladas, letra mas grande para que el bloque pese visualmente como el nombre.

Sobre no medir en recetas ya creadas: confirmado que ya funciona, se accede con el lapiz en Elegir receta guardada.

## 47. Editor de recetas rediseñado, mas simple y visual

Nombre como campo grande destacado, sin etiqueta encima. Enlace y Notas ocultos por defecto detras de un boton pequeño (se abren solos si la receta ya tenia datos ahi). Quitado Anadir ingrediente suelto, lo cubre mejor No medir. Ingredientes para anadir ahora son chips redondeados agrupados por ubicacion en vez de filas de texto. Menos texto explicativo en general.

## 48. Inventario en cuadricula de tarjetas con icono por categoria

En vez de una lista de filas apiladas, ahora son tarjetas en dos columnas, cada una con un icono segun la zona Mercadona (verduras, carnes, pescado, lacteos...), nombre, el carrito para marcar como necesario, y el paso +/- debajo. Ocupa mucho menos alto para la misma cantidad de productos.

Sigue funcionando igual: tocar la tarjeta abre la ficha de edicion, los botones +/- respetan el paso configurado por producto.

## 49. Tarjetas de Inventario mas pequenas, sin icono por zona

Quitado el icono por zona, no representaba el alimento real. En su lugar, un circulo de color con la inicial del nombre. Tarjetas mas pequenas, tres por fila en vez de dos.

Si una ubicacion tiene menos de 3 productos se vera espacio vacio en esa fila, es el comportamiento normal de una cuadricula de 3 columnas.

## 50. Sin avatar de inicial, solo nombre, carrito mas grande

Quitado el circulo de color con la inicial. La tarjeta es ahora solo el nombre del alimento (algo mas grande y legible) y el paso +/-. El boton del carrito se amplio de 22px a 32px y se movio a la esquina superior derecha.

## 51. Ficha de Añadir/Editar producto rediseñada

Nombre como campo grande destacado, sin etiqueta. Etiquetas mas cortas (Ubicacion, Zona, Unidad). Nota oculta por defecto detras de un boton pequeño, se abre sola si el producto ya tenia una. El checkbox de medias unidades mantiene su caja destacada con texto mas corto. Mismo patron ya probado en el editor de recetas.

## 52. Las tres propuestas: copia de seguridad, buscador, vista semanal

1. Exportar copia de seguridad: boton en Historial que descarga un JSON con productos, recetas, menu, historial e ideas guardadas.
2. Buscador en Inventario: campo arriba, filtra por nombre en toda la despensa sin importar la pestana de ubicacion activa.
3. Vista semanal compacta: icono 🗓️ junto al calendario, tabla de los 7 proximos dias con Desayuno/Comida/Cena. Tocar un dia salta directo ahi.

Nota: el entorno se reinicio a mitad de tarea, recuperado desde el ultimo ZIP entregado sin perder trabajo.

## 53. Vista semanal: lunes a domingo de verdad

Antes mostraba hoy + 6 dias en rueda continua. Ahora calcula la semana natural (lunes-domingo) que contiene el dia seleccionado, y anade el rango en el titulo (Semana del 14 al 20). Si ves un dia de la semana que viene y abres la vista semanal, muestra esa semana completa, no la de hoy.

## 54. Nuevas ubicaciones: Lavadero, Baño 1, Baño 2

Añadidas junto a Nevera/Despensa/Congelador/Otros. Aparecen automaticamente como pestañas en Inventario y en el desplegable de Ubicacion al añadir o editar un producto, sin tocar nada mas.

## 55. Cantidades en compra, stock automatico, foto+precio, Mercadona/BM separados

1. Cantidades en la lista: campo editable cuanto vas a comprar, con tras comprar X en vivo.
2. Confirmar compra sube el stock solo, segun la cantidad puesta. Ya no hace falta ajustarlo a mano.
3. Al confirmar se abre una ficha para tienda, precio total (opcional) y foto del ticket (opcional, se comprime). En Historial cada compra es una tarjeta visual con foto, tienda, fecha y precio, se toca para ver el detalle.
4. Mercadona y BM: marca solo lo comprado en cada tienda y confirma por separado, cada confirmacion genera su propia tarjeta de historial con su tienda, foto y precio. Lo no marcado se queda en la lista para la otra tienda.

Nota: la cantidad a comprar se guarda en el mismo documento compartido de Firestore de los checks, se ve en tiempo real entre los dos moviles.

## 56. Añadir productos a la compra sin pasar por Inventario

Nuevo boton flotante (carrito) en la pestaña Compra. Al tocarlo: buscador con chips de productos que ya tienes pero no estan en la lista, tocas uno y se añade al momento sin cerrar la ficha. Boton Crear producto nuevo abre un formulario corto (nombre, ubicacion, zona, unidad) para algo que nunca has tenido en casa, se crea en Inventario con stock 0 y entra directo en la lista.

En ambos casos, al confirmar la compra el stock sube solo segun la cantidad puesta.

## 57. Foto del ticket: elegir entre camara o archivo guardado

Quitado el atributo que forzaba la camara directamente en el campo de foto del ticket (al confirmar una compra). En iOS, sin ese atributo, el boton de "Foto del ticket" deberia abrir el menu nativo con las opciones de hacer foto, elegir de Fotos, o elegir archivo - en vez de ir directo a la camara.

Nota: esto es un comportamiento del propio Safari/iOS, no algo que pueda verificar con capturas desde aqui (el navegador de pruebas no es Safari ni tiene camara). Pruebalo en tu iPhone y dime si no aparecen las opciones.

## 58. Editar compras del historial (tienda, precio y foto a posteriori)

Nuevo boton de lapiz en cada tarjeta de compra del Historial, junto a la X de eliminar. Abre la ficha de tienda/precio/foto precargada con lo que ya habia, para anadir la foto mas tarde, corregir tienda o precio, o quitar una foto puesta.

Editar aqui no toca el inventario ni las cantidades, solo los datos de la compra. Necesite anadir updateHistoryEntry en data.js, que no existia hasta ahora.

## 59. Editar compra: tambien productos y cantidades, por diferencia

La ficha de editar compra ahora permite ademas cambiar cantidades, quitar productos o anadir uno que faltaba (buscandolo igual que en Anadir a la compra).

Al guardar, el inventario se ajusta solo por la diferencia entre lo que habia antes y lo nuevo, igual que el Modificar de las comidas cocinadas. No se vuelve a sumar todo desde cero.

Los articulos de compras muy antiguas sin productId vinculado se muestran marcados como no ajustable, porque no hay forma de saber a que producto correspondian.

---

## Datos sensibles (plan de dieta): login solo ahí

La despensa funciona sin login. Solo la futura sección de nutrición pedirá correo y contraseña (una vez por móvil; la sesión se queda guardada).

**Antes de subir datos de dieta:**
1. Firebase Console → Authentication → Sign-in method → activa Correo electrónico/contraseña.
2. Authentication → Users → Add user: crea tu usuario y el de tu mujer. Apunta los UID.
3. Firestore → Reglas, pega esto (cambia los UID) y Publicar:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /diet/{doc=**} {
      allow read, write: if request.auth != null
        && request.auth.uid in ["UID_TOMAS", "UID_PAREJA"];
    }
    match /{coll}/{doc=**} {
      allow read, write: if coll != "diet";
    }
  }
}
```

Límites: el resto de la despensa sigue abierto a quien conozca el proyecto (podría borrar datos; por eso existe "Exportar copia"). El repo es público: los datos de dieta irán solo a Firestore, nunca a GitHub.

**Estado real hoy:** la pestaña Plan guarda el plan en las colecciones `recipes` y `state/plan`, que siguen con reglas abiertas como el resto de la despensa (no usa la colección protegida `diet` ni pide login). Es lo que acordamos porque no compartís nada confidencial. Si algún día quieres protegerlo, habría que mover esos datos a `diet` y añadir el login a la pestaña; avísame y lo hago.

---

## Pestaña Plan (plan del nutricionista)

1. Sube a GitHub los ficheros nuevos/cambiados: `plan.js`, `app.js`, `data.js`, `index.html`, `style.css`, `service-worker.js`.
2. Abre la app → pestaña **Plan** → **Cargar plan** → elige `plan-271126.json` (el fichero del plan NO va a GitHub; solo lo cargas desde el móvil).
3. Revisa el enlace de cada ingrediente con tu inventario (puedes cambiarlo) y confirma. Los productos nuevos se crean con stock 0, en gramos (ml los líquidos).
4. Desde Plan: **Al calendario** (rellena el Menú desde la fecha que elijas como Día 1) y **Compra** (suma ingredientes, resta tu stock y manda lo que falte a la lista de la compra).

Notas: el plan no incluye peso ni objetivos, solo platos, ingredientes y recetas. Aceite, sal, especias y similares se guardan como "no se mide".


---

## Plan v2: alternativas con receta y nuevo formato (DietoPro)

**Qué cambia en la app**
- Ficha del plato a pantalla completa con pestañas **Ingredientes | Preparación**, chips "Para 1 persona" y minutos, y tarjeta aparte "Valora este plato" (tus estrellas).
- Botón fijo **Intercambiar plato** → pantalla **Cambiar plato** con buscador y la lista de alternativas del plato. Al tocar una alternativa ves su receta y confirmas el cambio con el mismo botón.
- Menú ☰ de la ficha: Editar receta, Añadir a la compra, Quitar del plan.
- Editar receta ahora tiene campo de **tiempo (minutos)** y conserva los gramos y medidas caseras del plan.
- Si un plato (o una alternativa) pertenece a una lista, el cambio siempre te ofrece esa misma lista, estés en el plato base o en una alternativa ya elegida.

**Cómo actualizar**
1. Sube a GitHub (reemplazando los existentes): `index.html` (lleva la pestaña Plan), `app.js`, `data.js`, `plan.js`, `pdf-import.js`, `style.css`, `service-worker.js` (cache v4, para que el móvil recoja los cambios; si no, cierra y abre la app dos veces).
2. Pestaña **Plan** → "Volver a cargar el plan (fichero)" → elige `plan-271126.json` (no va a GitHub).
3. Deja **desmarcado** "Reemplazar plan y recetas ya cargados": así solo se añaden los platos y alternativas nuevos, se enlazan las listas y se rellenan minutos y recetas vacías. Tus valoraciones y cambios en recetas ya cargadas no se tocan. Márcalo solo si quieres volver al estado original de DietoPro.
4. En la lista de ingredientes aparecen **primero los que no encuentra en tu inventario** ("Crear producto"). Revísalos: si ya tienes ese producto con otro nombre, elígelo en el desplegable. Aceite, sal, especias y similares van marcados "No medir" por defecto (si quieres que el aceite cuente en la compra, cámbialo ahí).

**Contenido del fichero v2:** 137 platos; los 24 del plan de la semana más 79 alternativas de la comida del día 1 (con ingredientes, pasos y tiempo) y 35 alternativas del desayuno (solo nombre). Las demás comidas (media mañana, merienda, cena, resto de días) aún no tienen lista de alternativas cargada.


### Elegir qué ingredientes se crean en el Inventario (v2.1)

Al cargar el plan, cada ingrediente que no encuentra en tu inventario tiene tres opciones:
- **➕ Crear producto**: se añade ya al Inventario con stock 0.
- **⏳ Crear al usarlo**: no se crea nada ahora. La receta lo guarda como "pendiente" y el producto se crea solo cuando eliges ese plato con "Intercambiar plato", lo mandas a la compra o lo editas.
- **🚫 No medir**: aparece en la receta pero nunca cuenta en la compra.

Por defecto se crean ya solo los ingredientes de los platos de los 7 días del plan; los de las alternativas quedan en "Crear al usarlo". Con los botones de arriba puedes cambiarlo de golpe (**Solo los del plan semanal**, **Crear todos**, **Ninguno ahora**) y luego ajustar uno a uno.

Antes, con el plan completo se creaban unos 90 productos. Ahora salen unos 50 y el resto aparece al usar cada alternativa. Si ya existe un producto tuyo con ese nombre, se enlaza en vez de duplicarse.


### Editar un plato e incluir ingredientes después (v2.2)

En la ficha de cualquier plato (también en la vista previa de una alternativa), menú ☰ → **Editar plato e ingredientes**. Ahí puedes:
- Cambiar nombre, tiempo y pasos de preparación (un paso por línea).
- Cambiar los gramos de cada ingrediente, quitarlo con ×, o **añadir uno nuevo** con "+ Añadir ingrediente" (si el nombre coincide con un producto tuyo, se enlaza solo).
- Elegir para cada ingrediente: un producto de tu inventario, **⏳ Sin producto aún** (queda en la receta y el producto se crea cuando uses el plato o lo mandes a la compra) o **🚫 No medir** (aparece, pero no cuenta en la compra).

Así, un ingrediente que no importaste lo puedes incluir más adelante en cualquier plato sin volver a cargar el plan.


---

## v3: Menú y Plan unificados (una sola pestaña)

**Qué cambia**
- Desaparecen las pestañas **Plan** e **Historial**. La barra queda en **Inventario · Menú · Compra**.
- **Menú** muestra una semana (Lun…Dom, sin fechas). Flechas ‹ › para cambiar de semana; tocando el título ("Esta semana") se abre el calendario, donde al tocar un día se marca y se abre su semana entera. Sirve para ver semanas pasadas y preparar futuras.
- Cada comida es una tarjeta con el formato del Plan. Al tocar un plato se abre su ficha (ingredientes, preparación, valoración, **Intercambiar plato**). Intercambiar cambia **solo ese día**; el plan base no se toca.
- **✓ Hecho** en cada comida la deja registrada (es el historial de lo que habéis comido: se ve navegando por semanas). Pregunta si quieres descontar del inventario (solo propone lo que tiene existencias) o solo marcarla como hecha. "Marcar el día como hecho" marca todas de una vez sin descontar. **↩ Deshacer** la devuelve a pendiente y repone lo descontado.
- **⋯** (arriba a la derecha): Aplicar el plan a la semana que estás viendo (eliges qué día de la semana es el Día 1 y si solo se rellenan huecos), Resumen de la semana, Ver plan base (Día 1–7) y Cargar o actualizar el plan (fichero JSON).
- **Compra**: pestañas **Lista | Historial** (el historial de compras vive ahora aquí) y botón **🍽️ Del menú**, que suma lo que falta para los platos pendientes de lo que queda de semana o de la próxima.
- Quitado el importador de menú en PDF (el plan ya se carga desde el JSON) y el título "DietoPro 27-11-2026".
- Aspecto: toda la app usa los colores y las tarjetas del Plan.

**Cómo actualizar**
1. Sube a GitHub, reemplazando: `index.html`, `app.js`, `plan.js`, `style.css`, `manifest.json`, `service-worker.js` (cache v5) (y `data.js` y `pdf-import.js` si no están ya).
2. Cierra y abre la app dos veces (o Ctrl+Shift+R en el ordenador).
3. El plan ya cargado en Firestore se conserva. Para llenar una semana: Menú → ⋯ → "Aplicar el plan a esta semana".

Nota: las secciones anteriores de esta guía que hablan de la pestaña Plan, de Historial o del importador de PDF describen versiones antiguas.


---

## v3.1: imagen de cada plato

- En la ficha de cualquier plato hay un recuadro **📷 Añadir imagen del plato** (arriba). Elige una foto o imagen del móvil; se reduce sola (≈ 900 px, menos de 400 KB) y se guarda en Firestore. Con imagen puesta, el botón pasa a **📷 Cambiar**; para quitarla: ☰ → **Quitar imagen**.
- La imagen aparece en grande en la ficha y como miniatura en Menú, plan base y listas de platos.
- **Cargar varias a la vez:** Menú → ⋯ → **Cargar imágenes de platos**. Elige todas las imágenes; cada una se asigna al plato cuyo nombre coincide con el del fichero (da igual mayúsculas, tildes y signos: `bacalao-con-arroz-basmati-y-setas.png` vale). La hoja te avisa de las que no encuentran plato antes de subir. El fichero `nombres-platos.txt` lista los 137 nombres exactos.
- Dónde se guarda: la miniatura (≈ 5–12 KB) va en la propia receta y la imagen grande en la colección `images`, que se lee solo al abrir la ficha. No usa Firebase Storage (exige plan de pago); las reglas actuales ya permiten la colección `images`.
- Volver a cargar el plan con "Reemplazar" conserva las imágenes.
- Límite práctico: unos 137 platos × ~300 KB ≈ 40 MB, muy por debajo del 1 GiB gratuito de Firestore.

## v3.2: unidades editables y editor único de platos

- **Cantidad + unidad por ingrediente.** En «Editar plato» cada ingrediente tiene cantidad, unidad (g, kg, ml, l, cda, cdta, taza, ud, bolsa, bote, paq.) y producto del inventario. Al enlazar un producto, la unidad por defecto es la del producto (no «g»), salvo que ya haya cantidad o hayas elegido otra. Los platos de la nutricionista conservan sus gramos.
- **Equivalencias.** 1 cda = 15 g/ml, 1 cdta = 5, 1 taza = 240 (aproximadas); 1 ml ≈ 1 g. Si la unidad no equivale a la del producto (p. ej. «ud» sobre un producto en g), se guarda la cantidad, aparece un aviso y no se descuenta del inventario.
- **Cambios que no se veían:** (1) al cambiar el producto enlazado se perdía la cantidad y quedaba «no medido»; (2) la medida casera original («1 cucharada») se conservaba aunque cambiaras la cantidad; (3) las cantidades en unidades se perdían. Los tres corregidos. La medida casera solo se mantiene mientras no toques cantidad ni unidad.
- **Un solo editor.** «Receta nueva» y «Editar receta» usan el mismo editor que los platos del plan (con enlace, y «Eliminar este plato» en las recetas propias; al eliminar se borra también su imagen).
- **Guardado sin colgarse:** si no hay conexión, «Guardar» ya no se queda esperando al servidor (el cambio se sincroniza al volver la red).
- **iPhone:** todos los campos tienen ahora 16 px para que Safari no haga zoom al enfocarlos (causa probable de que la pantalla se viera cortada por la derecha).
- Ficheros que cambian: `app.js`, `plan.js`, `style.css`, `service-worker.js` (cache v7).

## v3.3: «Cambiar plato» solo con las alternativas del plan

- **Cambiar plato** (sobre un plato ya puesto) muestra únicamente las alternativas que propone la nutricionista para ese plato (p. ej. las 79 de la comida del día 1, las 35 del desayuno). El buscador filtra solo dentro de ellas. No aparecen platos de otros días ni recetas guardadas.
- Botón fijo **«Elegir otro plato · mis recetas y más»**: abre una pantalla con tus recetas guardadas y los demás platos del plan que *no* están ya entre las alternativas, con buscador y los atajos Receta nueva / Apunte rápido / Qué puedo cocinar / Inspiración. Lo que elijas (o crees desde esos atajos) **sustituye** el plato, no se añade.
- Si el plato no tiene alternativas cargadas (media mañana, merienda, cena, «Pera», recetas propias…), «Cambiar plato» va directamente a «Elegir otro plato» con un aviso. Las alternativas de esos huecos hay que cargarlas en el JSON del plan, igual que las de la comida del día 1.
- «+ Añadir plato» (hueco vacío o plato extra) no cambia: lista completa y atajos.
- Ficheros que cambian: `plan.js`, `app.js`, `service-worker.js` (cache v8).

## v3.4 — Simplificación, «Mis recetas» y raciones (Tomás + Bea)

**Quitado:** «Qué puedo cocinar» e «Inspiración» (pantallas, atajos y código). Los datos antiguos de `inspirations` siguen en Firestore pero ya no se ven; no se borran.

**Mis recetas** (Menú ⋯ → 📖 Mis recetas): lista de recetas propias con buscador, «+ Nueva receta» (nombre, ingredientes, pasos y **enlace**) y, en la ficha, botón «🔗 Ver receta original». Se usan desde «Cambiar plato → Elegir otro plato» y «Añadir plato».

**Raciones** (Menú ⋯ → 👥 Raciones, o tocando «Tomás + Bea» en una ficha): factor de Tomás y de Bea sobre la ración base (1 = la de la receta/nutricionista; Bea 0,8 = un 80 %). Se guarda en Firestore `state/portions` (`{tomas, bea}`).
- Fichas: total y desglose «Tomás … · Bea …» por ingrediente.
- Compra del plan: cantidades para los dos (se retira el campo «Personas»).
- «Hecho»: descuenta del inventario la suma de los dos.
- Por defecto 1 + 1 (el doble que antes). Si Bea come menos, ajústalo en Raciones.

**Arreglo:** «Añadir a la compra» desde una receta propia fallaba si no había plan cargado.

Archivos: `app.js`, `plan.js`, `data.js`, `style.css`, `service-worker.js` (caché `despensa-v9`). No se toca `firebase-config.js`, `index.html` ni `pdf-import.js`.

## v3.5 — Cambiar plato: alternativas por comida y atajo «Mis recetas»

- Las alternativas se buscan por **día y comida del plan** (el día 1 es el día de la semana elegido en «Aplicar el plan»), no solo por el plato actual. Si ya sustituiste el bacalao por una receta tuya, «Cambiar plato» sigue ofreciendo las 79 alternativas de esa comida + el plato original.
- «Cambiar plato» muestra directamente las alternativas, con los atajos arriba: ✨ Receta nueva · ✏️ Apunte rápido · 📖 Mis recetas.
- «Mis recetas» ya no se mezcla con las alternativas: el atajo abre un selector solo con tus recetas propias.
- «Elegir otro plato del plan» (pie) lista otros platos del plan, sin recetas propias.
- Caché `despensa-v10`.

## v3.6 — Favoritos y alternativas en orden alfabético

- **⭐ Favoritos:** estrella ☆/★ en cada fila (alternativas, Mis recetas, Elegir otro plato) y chip «☆ Favorito» en la ficha. Se guarda en la receta (`fav`), así que lo ven los dos móviles.
- Filtro «⭐ Favoritos n» sobre la lista de alternativas (también en Mis recetas y Elegir otro plato). Se conserva al abrir una ficha y volver.
- Las alternativas se ordenan **alfabéticamente**.
- Recargar el plan con «Reemplazar» conserva los favoritos.
- Caché `despensa-v11`.

## v3.7 — Pantalla de alternativas más visual

- Una **sola fila de selectores** arriba: ⭐ (n) favoritos · ✨ Nueva · ✏️ Apunte · 📖 Mis recetas. Sin cabecera ni texto de relleno.
- Lista en **tarjetas** con miniatura de 60 px, nombre y estrella; la flecha › desaparece.
- «Mis recetas» (selector) y «Elegir otro plato» usan el mismo formato.
- Caché `despensa-v12`.

## v3.8 — Alternativas del postre y «Restaurar plato original»

- **Postre (Pera):** 5 alternativas propias (albaricoque, cereza, ciruela, dátil, granada) que van en el **JSON del plan** (`plan-271126.json`, no está en el repo): recarga con Menú ⋯ → «Cargar o actualizar el plan» sin marcar «Reemplazar».
- Cada plato usa solo las alternativas **de su posición** en la comida: el postre no ofrece las del principal ni al revés, aunque hayas puesto una receta tuya en su hueco.
- **↺ Restaurar plato original:** en cualquier comida, si el plato elegido es una alternativa, la ficha muestra el botón con el nombre del original y lo repone de un toque.
- Caché `despensa-v13`.

## v3.9 — Quitar alternativas

- En «Cambiar plato», menú ☰ (arriba a la derecha): **✂️ Quitar alternativas** y **👁 Quitadas (n)**.
- Modo quitar: ✕ en cada alternativa, aviso «Quitada: … · Deshacer» y botón «Listo». Tocar la fila no abre la ficha en este modo.
- No se borra nada: la alternativa recibe `hidden: true` en su receta. Se recupera desde «Quitadas» (↺ Incluir). Es común a los dos móviles, vale para todos los días en que aparezca ese plato y sobrevive a recargar el plan.
- Las quitadas no salen ni en la lista de alternativas, ni desde otra alternativa elegida, ni en «Elegir otro plato». El plato original nunca se puede quitar.
- Caché `despensa-v14`.

## v3.10 — Eliminar alternativas deslizando

- En «Cambiar plato», **desliza una alternativa hacia la izquierda**: aparece una papelera roja que crece con el dedo; púlsala para **eliminarla del todo** (receta, imagen y vínculo con su plato base). Tocar la fila abierta solo la cierra. Una pista lo explica las primeras veces.
- Sustituye al modo ✕ de la v3.9. Si aún tienes alternativas «quitadas» de esa versión, siguen en ☰ → Quitadas.
- **No se puede eliminar** una alternativa que esté elegida en el menú de hoy en adelante: avisa con la fecha.
- Las eliminadas se apuntan en `state/removed`: **recargar el plan con el JSON no las recrea**. El diálogo de carga indica cuántas hay y permite «Permitirlas de nuevo».
- Caché `despensa-v15`.

## v3.11 — Copiar semana y comidas sin menú

- **Menú ⋯ → 📋 Copiar semana**: eliges semana de origen y de destino (por defecto, la que estás viendo → la siguiente). Dos modos: *solo rellenar huecos vacíos* o *sustituir lo que haya*. Muestra antes cuántas comidas se copian y cuántas se mantienen. Las comidas ya marcadas como hechas en destino **nunca se tocan**, y no se copia el estado «hecho».
- **🍽️ Sin menú** en cada comida: para cuando comemos fuera o no cocinamos. Quita los platos asignados y deja un comentario opcional («qué comimos o dónde»). La tarjeta pasa a gris con el comentario; ✏️ Comentario lo edita y ↩ Elegir plato la devuelve a normal.
- Las comidas sin menú no cuentan para la compra, el descuento de inventario ni «Marcar el día como hecho»; «Aplicar el plan a la semana» las respeta; el Resumen de la semana las muestra con 🍽️ y el comentario; se copian con «Copiar semana».
- Formato en Firestore: `menu/{fecha}.{comida} = {dishes: [], cooked: null, skipped: true, note: "…"}` (compatible con lo anterior).
- Caché `despensa-v16`.

## v3.12 — Eliminar definitivamente y cargar alternativas sueltas

- **Eliminar:** deslizar una alternativa a la izquierda y pulsar la papelera la borra del todo. Ya no hay ninguna lista visible de «eliminadas» ni el enlace «Permitirlas de nuevo» en la pantalla de carga. Internamente se sigue apuntando el id en `state/removed` (invisible) para que volver a cargar un plan no la recree.
- **Alternativas quitadas (versión antigua):** en «Cambiar plato» → ☰ → «Quitadas» cada una tiene ↺ Incluir y 🗑 (eliminar para siempre), y hay «Eliminar todas las quitadas».
- **Ficheros de plan «solo enlazar»:** un plato con `"linkOnly": true` solo actualiza sus alternativas/vínculos, aunque marques «Reemplazar plan y recetas». Sirve para añadir alternativas a un plato sin tocar su receta.
- Caché del service worker: `despensa-v17`.

## v3.13 — Pestaña «Progreso» (peso y composición corporal)

- Nueva pestaña 📈 **Progreso**: peso, % grasa, masa muscular, % agua y grasa visceral. Calcula masa grasa y masa magra, dibuja la evolución y da una lectura orientativa entre mediciones.
- **Datos compartidos:** se guardan en Firestore, colección `progress` (una medición por documento, con `persona`: Tomás o Bea). Los dos ven todo desde cualquier móvil; un selector arriba cambia de persona. Las reglas de Firestore son abiertas (ver sección 4): quien conozca el proyecto podría leer estas mediciones. Si algún día se quiere protegerlas, hay que moverlas a la colección protegida `diet` y añadir login.
- Las mediciones que se guardaron solo en el móvil en la primera versión se suben solas una vez (a «Tomás» salvo que el nombre empiece por «Bea») y se borran del móvil.
- **Aparato:** cada medición lleva el aparato (báscula Withings, consulta de Laura, la báscula nueva…). Solo se comparan mediciones del mismo aparato.
- **Withings:** «Importar de Withings (CSV)» lee el `weight.csv` de «Exportar todos los datos de salud» (app Health Mate) y lo asigna a la persona seleccionada. Una pesada por día (la primera). No se usa la API de Withings: exige un servidor para guardar el secreto de la aplicación y Despensa no tiene backend. Apple Salud no se puede leer desde una web/PWA.
- «Guardar copia» / «Recuperar copia»: fichero JSON con las mediciones de las dos personas. «Copiar resumen»: tabla de texto de la persona seleccionada, para pegarla en el chat.
- Caché del service worker: `despensa-v19`.

# Dirección de arte — Resolución / Sector 01: Control

## Puesto de control, no simulación militar

El menú inicial y la arena parten de un azul-negro; el HUD conserva las superficies casi monocromas de Resolución. Los marcos de 1 px separan funciones sin ocupar espacio visual. Geist Mono organiza las etiquetas, los valores y la ficha de inspección; Geist Pixel se reserva para títulos y numerales de exhibición. La menta marca acciones y estados confirmados; en el mundo, el cian es luz de trabajo y el ámbar indica servicio o peligro ambiental. El [ADR 0002](adr/0002-visual-direction.md) es un antecedente de paleta, no un inventario de los tokens actuales.

El juego en arena conserva la jerarquía de un panel técnico. Fuera de la partida, el menú, la carga, el briefing y el resultado toman ese mismo lenguaje a un registro cinematográfico: informe del sector, estado de la red y registro final sobre la escena. El sistema de navegación y el texto no dependen de que arranque WebGL. La [spec de interfaz](../tests/e2e/premium.spec.ts) comprueba el contraste de las etiquetas secundarias del menú sobre la arena y sobre blanco, el briefing sin animación bajo movimiento reducido y la disposición del HUD en escritorio y retrato; no equivale a una auditoría completa.

## La ficción se escribe como un procedimiento

SEBITA es el consorcio que opera el complejo. **BREACH PROTOCOL** es su procedimiento de purga de personal; **ARGOS** es el supervisor que ejecuta una orden para reducir el costo del turno, no una máquina rebelde. El jugador es el operador de contención 07: debe devolver presión al sistema antes de que la purga interrumpa el soporte de las nueve personas en criopreservación. Cada terminal reactivado deja constancia de su firma.

Control, Criopreservación y Archivo tienen briefing y debrief propios. El registro de ARGOS usa la voz de un procedimiento (estados, costos y firmas, no amenazas); el de Archivo identifica a la Dirección de Operaciones como autora de la orden. La [copia en español neutro y su espejo en inglés](../src/i18n/catalog.ts) sostienen ese punto de vista en vez de explicar la historia desde fuera.

## Materiales y luces

| Superficie | Repetición | Color sRGB | Normal lineal | ARM lineal |
|---|---:|---|---|---|
| Piso y guías | 4 m | `floor_diff.webp` | `floor_nor.webp` | `floor_arm.webp` |
| Pilares y perímetro | 3 m | `wall_diff.webp` | `wall_nor.webp` | `wall_arm.webp` |
| Cajas, perfiles y servicios | 1,5 m | `metal_diff.webp` | `metal_nor.webp` | `metal_arm.webp` |

ARM: el piso usa solo la oclusión de R; las paredes y el metal usan G para rugosidad y B para metalicidad. Los materiales se comparten entre sectores. El mapa Industrial Pipe & Valve 02 se carga después del arranque visual y se convierte con PMREM: ilumina, pero nunca se muestra como fondo. El piso usa rugosidad 0,86 e IBL 0,24. Las luminarias conservan sus reflejos aproximados en bandas estrechas; no es un espejo de la geometría.

## Luz horneada

La luz que no se mueve se calcula en Blender y se guarda en una grilla de sondas por sector: qué llega de las luminarias, qué rebota en el piso y las paredes, y qué queda en penumbra detrás de un mueble. Es lo que separa un rack con su costado en sombra de una caja pintada. En vivo quedan el sol con sus sombras, las bombillas de Control, el fogonazo y la activación de un terminal. Decisión y alternativas en el [ADR 0006](adr/0006-blender-models-and-baked-light.md); cómo rehornear, en [`art/blender`](../art/blender/README.md).

Los tres sectores conservan su clima: Control es cian con ámbar de servicio, Criopreservación es azul frío y Archivo es cálido y bajo. Archivo se hornea con más exposición que los otros dos porque sus lámparas son la mitad de grandes; sin eso, los robots se perdían contra los racks.

## Pintura gastada

Franjas, flechas y letras toman su forma de un atlas, pero el desgaste lo hace el material con ruido en coordenadas del mundo: picaduras de uno a ocho centímetros, bordes irregulares y manchas anchas donde más se pisa. El atlas anterior borraba rectángulos de la imagen y al acercarse se veían como píxeles. Las piezas metálicas estampadas (rejillas, drenajes, anclajes) no se pican. Los rótulos usan Geist Mono, la misma del HUD.

## Pase premium — esclusa de servicio 07

En SECTOR_01, la esclusa sellada del muro norte se ve a la derecha del núcleo desde el punto de aparición. La secuencia de lectura va de caja y bolardos a ocho hojas de puerta escalonadas, dos cilindros hidráulicos y el pórtico alto; al fondo, el haz de cables, revestimiento y ménsulas conectan el conjunto con el resto de la pared. La pasarela lleva barandas, escalera, piso nervado y desgaste de contacto. Tres manómetros, dos balizas ámbar, un rótulo `07 // PRESSURE LOCK` y franjas en el umbral marcan la función. La escalera y la esclusa son solo escenografía, no rutas jugables. Cadena suspendida al oeste, drenaje en el carril de salida y cajas de empalme alejadas repiten el vocabulario. La geometría entra en los lotes estáticos y proyecta sombras en medio/alto; bajo conserva las manchas de contacto.

| Acabado | Papel y color guía sRGB | Rugosidad / metalicidad base | Mapas |
|---|---|---:|---|
| Polímero | Carcasas, teclas, cachas; `#222932` grafito | 0,83 / 0,06 | Ninguno efectivo |
| Acero pintado | Puerta, cajas, pedestal; `#526977` azul petróleo, óxido `#BE6739` para servicio | 0,79 / 0,24 | `metal_diff/nor/arm`, contribución atenuada |
| Acero expuesto | Rieles, pistones, cantos gastados, armas; `#85969F` | 0,49 / 0,54 | `metal_diff/nor/arm`; menos relieve en piezas mecanizadas |
| Caucho | Sellos, mangueras, topes, empuñaduras; `#182228` | 0,98 / 0 | Ninguno efectivo |
| Vidrio | Manómetros y fondo del monitor `#447782`; lente del AR-04 | 0,21 / 0,08 (inserto opaco); lente sin PBR | Ninguno; lente tintada sin transmisión |
| Emisivo | Ámbar `#FFAE60` para servicio; menta `#5CE08B` para acción/objetivos | — | Sin mapas de acabado; pantalla conserva su atlas existente |

Los acabados del mundo se eligen por cara en el mismo lote metálico, no por material nuevo en cada objeto. No se agregan texturas descargadas: el rótulo reutiliza el atlas de estarcidos, y aceite y huellas estrechas son tarjetas procedurales en el lote de atmósfera. Los cantos de carga y los puntos de agarre muestran acero descubierto; no se aplica una pátina uniforme a toda la escena.

| Evento de snapshot | Lectura visual | Tope |
|---|---|---:|
| `wallHit` + `shot` | Picadura orientada a la cara de la colisión, con separación y sesgo de profundidad; se omiten bordes dudosos. Chispas en trazos que siguen su velocidad | 40, FIFO por sobrescritura |
| `shot` | Casquillo de 5 cm desde el puerto, con giro y un rebote visual; humo y ondulación alfa solo con calor acumulado; luz sobre la sala y el arma, sostenida en ráfaga para no destellar | 16 casquillos / 4 puffs / 1 luz |
| `shot` sin impacto | La trazadora sale igual hacia donde apunta la mira: el techo no es sólido para el núcleo | 1 por disparo |
| `enemyDied` | Chispas cálidas breves encima de las capas de muerte existentes | 10 por baja, dentro del lote compartido de 128/512/1024 partículas |
| `nodeActivated` | Anillo de piso menta y pico de luz breve sin sombras; sin estos movimientos con `reduceMotion` | 3 anillos / 1 luz |

Los efectos del mundo comparten una malla instanciada de tarjetas y una de casquillos. Bajo/medio comparten además el destello enemigo y 1 trazadora en ese lote; alto conserva el destello enemigo y 64 trazadoras. El destello del jugador viaja con el arma en su propio pase. Medio usa un nivel de bloom y alto tres. No se agregan estados de simulación; se usa el orden real del ABI (`wallHit`/`enemyHit` antes de `shot`). Las tarjetas visuales no tienen su propia colisión ni emiten eventos.

El humo ondula sin refracción de pantalla; los casquillos no chocan con cada elemento de escenografía.
## Contacto con el suelo y escenografía industrial

Las tarjetas de sombra de contacto atenúan el borde de apoyo de cajas, pilares, carga y elementos de servicio. Siguen disponibles en bajo y con la niebla decorativa desactivada. Las huellas de los robots se actualizan con su posición y se desvanecen al caer. Tanto las tarjetas fijas como las móviles comparten el lote de atmósfera: no hay una llamada de dibujo por objeto ni oclusión ambiental en espacio de pantalla.

Las jardineras tropicales se retiraron de Control. En su lugar hay cilindros sujetos con bandas, palés con una caja, una bobina y un tope de servicio junto al muro. Las cargas varían en altura y giro sobre la cobertura existente. Los biseles dibujan bordes de luz; ni las cargas ni las tarjetas cambian los límites de colisión. El núcleo lleva el rótulo frontal `SECTOR 01`; la otra marca está en el muro de entrada, detrás del punto de aparición, en vez de repetir el texto en dos paneles contiguos.

## Grade y opciones de calidad

El grade de la arena opera en HDR lineal después del bloom opcional. En medio y alto ese mismo pase hace el mapeo de tonos y la conversión a sRGB, y dibuja a pantalla: con bloom la cadena termina en el grade, `RenderPass` → `UnrealBloomPass` → `CinematicGrade` (en alto el bloom es `BloomTexturePass`, tres niveles). `OutputPass` queda solo si se fuerza bloom en bajo, porque no hay grade donde plegarlo. Bajo en auto sigue directo al canvas, sin compositor. El HUD en DOM y el pase directo del arma quedan fuera del grade.

| Preset | Grade | Bloom por defecto |
|---|---|---|
| Bajo | Ninguno; render directo salvo bloom forzado, que termina en `OutputPass` | No |
| Medio | Levanta los negros hacia el azul-negro de la escena y aplica una viñeta suave | Un nivel |
| Alto | Añade separación de tonos en sombras neutras y grano monocromo en medios tonos | Tres niveles |

Con movimiento reducido el grano de alto conserva una fase fija. Apagar bloom en medio o alto no quita el grade ni el MSAA 4× del target de escena. En el frame de combate de medio el conteo de draws del compositor se quedó en el techo documentado de 30, porque se quitó un pase de pantalla completa en vez de sumar uno. El grade no reserva un target adicional. El [informe de performance](PERFORMANCE_REPORT.md#grade-con-output-plegado-s3s6) documenta ese techo; el [costo del frame](PERFORMANCE_REPORT.md#grade-cinematográfico-t4-antes-y-después) es del cuadro completo, no el tiempo GPU aislado del shader.

## Capturas y alcance de la revisión

`PREM_CAPTURE=1 bunx playwright test tests/e2e/premium.spec.ts --project=chromium` sirve `dist/` y escribe `/tmp/prem-*.png`. Las [capturas del README](../README.md#más-capturas) vienen de esa ruta; la de resultados representa un final controlado del simulador, no una partida ganada. La spec comprueba menú, instrucciones, HUD, pausa y resultados a 1280×720, 1024×768, 390×844 y 320×640 en Chromium headless táctil. La prueba del renderer dispara contra colisiones de Control y compara el primer cuadro y un cuadro estable con los techos de 20, 30 y 60 draws para bajo, medio y alto.

## Consolas de red (Rewards/interactables: 1 → 2)

La silueta de 2,70 m separa pedestal, teclado inclinado, monitor hundido y baliza. Desde el carril a 20 m se reconoce como consola sin tarjeta de objetivo; no se lee aún el estado fino. El teclado de 18 teclas, la palanca, el mazo de tres cables con placa de piso, el estarcido y los tornillos dan escala y función. No cambia ningún AABB.

| Estado | Lectura sin color | Luz y respuesta |
|---|---|---|
| Espera | ◇, pantalla estática, barra vacía | Un segmento ámbar tenue |
| Canalizando | ◈, anillo, registro en movimiento y porcentaje en ascenso | Columna menta que se llena, pulso suave; el anillo de la mira refleja el mismo progreso que el HUD |
| Activa | ◆ con candado, `LINK LOCKED`, 100 % y confirmación del HUD | Destello con barrido, aceleración de la baliza y columna fija; se conserva el sonido original |

Con movimiento reducido no hay giro, pulso, destello ni desplazamiento del registro. El metal/hormigón se incorporan a los lotes PBR existentes; un solo draw instanciado comparte los tres estados y un atlas canvas. El atlas repinta a un máximo de 10 Hz si cambia un monitor visible o rastreado. No se suma otro borde emisivo al objetivo.

`TERM_CAPTURE=1 bunx playwright test tests/e2e/terminal-console.spec.ts` captura desde `dist/` en Chromium táctil (`/tmp/term-{20m,8m,close,channel,flash,active,mobile}.png`, más las tres tomas en gris). En la revisión de consolas, anterior al pase de contacto y grade, los cuadros estables del sector en alto registraron **22–24 draws, 31.250–31.666 triángulos**. La comparación con el lote dinámico oculto midió **+1 draw total**; la vista de 8 m previa al cambio registró 21 draws y 23.198 triángulos. No basta para un 3: el monitor se pierde de perfil y no se verificó lectura durante un giro rápido o bajo combate.

## Viewmodels (Hero/player: 1,5 → 2)

| Arma | Silueta y detalles | Triángulos / draws activos (bajo, medio y alto) |
|---|---|---:|
| PB-01 | Corredera facetada con estrías, cañón expuesto, punto de mira y alza abierta, base de cargador saliente y una tira de estado. | 924 / 6 |
| AR-04 | Riel mecanizado, guardamanos calado, cargador inclinado con orificios, culata abierta en corredera, empuñadura independiente, puerto de expulsión con manija, freno de boca, miras abatibles, visor con lente y punto menta, anilla y dos cables con anclajes. | 3.386 / 8 |
| SG-08 | Cuerpo corto y ancho, guardamanos de bombeo estriado, cañón y tubo en paralelo, choque escalonado, culata maciza y marcas ámbar de servicio. | 1.872 / 6 |

Las armas se modelan en Blender y llevan un atlas propio con tornillería, juntas, desgaste en los cantos, códigos y números de serie; la geometría guarda la silueta y el atlas, el detalle. Las sostienen dos manos enguantadas de unos 2.270 triángulos cada una, no contadas en la tabla. El punto del AR-04 se intensifica en ADS. Los eventos `shot` mueven la corredera/cerrojo y calientan brevemente la boca; ni esa animación ni las envolventes locales de contacto de empuñadura/guardamanos cambian la colisión simulada. El destello y la trazadora parten del ánima abierta. El encuadre de cadera se verifica en `assets-review.spec.ts`: la pistola ocupa entre 20 y 28 % del ancho y las armas largas entre 28 y 40 %, como en los juegos del género. Un pase anterior había descartado los guantes porque sus dedos eran piezas sueltas; modelados como un solo volumen dan la escala que le faltaba al arma.

El juego no solicita GLB por defecto. Para comparar con Kenney, abrir `/?viewmodel=kenney` (`Renderer.Hooks.authoredViewmodel: false` para un consumidor del renderizador). Si falla la carga, queda el modelo procedural. La procedencia de los GLB, los atlas y sus licencias está en [los créditos](../THIRD_PARTY_NOTICES.md#assets-del-juego).

La cámara de arena usa 75° verticales. Después se limpia solo profundidad y se dibuja el arma a 70°, con plano cercano a 0,025 m: la lente más estrecha conserva las proporciones del primer plano. El arma tiene luces propias de hemisferio, clave, relleno y cámara, y usa el mismo PMREM. Su pase directo mantiene ACES pero no recibe bloom, grade ni MSAA del compositor (lo suaviza el antialias del canvas); el destello lleva un halo suave en su propia textura. Trazadoras, humo, picaduras, chispas y casquillos siguen usando profundidad de la arena.

Una consulta visual del rayo de mira contra los AABB del sector empieza a recoger el arma a 1,35 m y llega al máximo a 0,42 m. Acerca el arma hasta 12 cm, baja el anclaje 5 cm e inclina el cañón unos 6°; vuelve a su posición algo más despacio que al recogerse. No cambia la mira, la colisión ni el disparo simulado. Es un rayo central, no un volumen del arma: las aristas laterales no activan por sí solas el gesto.

`ART_CAPTURE=1 bunx playwright test tests/e2e/assets-review.spec.ts` sirve `dist/` y captura Chromium táctil en `/tmp/vm-{wall,ads-wall,play,mobile}.png`, además de las fichas `/tmp/hero-{sidearm,rifle,scatter,play,ads,mobile}.png` y sus primeros planos en gris. La prueba empuja al jugador contra el pilar del sector y compara la máscara del arma del cuadro real con la del arma aislada; sin limpiar profundidad, la silueta desaparece en bajo. El presupuesto anterior mide el modelo sin destello. La revisión de armas, anterior al pase de contacto y grade, registró estos contadores para un disparo con el AR-04 a 1280×720 sin reconstrucción de sombras:

| Preset | Mundo (incluye post) | Arma + destello | Total |
|---|---:|---:|---:|
| Bajo | 12 draws / 39.522 tris | 9 / 3.924 | 21 / 43.446 |
| Medio | 18 / 39.552 | 9 / 3.924 | 27 / 43.476 |
| Alto | 23 / 39.580 | 9 / 3.924 | 32 / 43.504 |

# Presupuesto de performance

Este documento separa lo que se **quiere** (objetivo) de lo que se **midió**
(medido). Ninguna cifra de esta tabla es aspiracional disfrazada: cada número
"medido" indica el entorno y build que se observaron, no una garantía para
el código posterior. Si cambia el código, se vuelve a medir.

## Payload

`bun run build`, tamaños de archivo en KiB (1 KiB = 1024 B), raw y gzip nivel 9.
El antes se midió en el árbol de trabajo existente, sin `git stash`.

| Artefacto | Antes raw | Antes gzip | Después raw | Después gzip |
| --- | ---: | ---: | ---: | ---: |
| `index.html` | 37.5 | 8.3 | 38.6 | 8.6 |
| `index-*.css` | 48.4 | 9.7 | 48.4 | 9.7 |
| `index-*.js` (antes app completa; ahora solo shell) | 256.2 | 83.4 | 8.3 | 3.3 |
| `game-*.js` (entrada dinámica) | — | — | 78.0 | 25.4 |
| `renderer-*.js` (renderer y addons usados) | — | — | 172.7 | 56.7 |
| `three-*.js` (núcleo de Three.js) | 573.4 | 149.3 | 573.3 | 149.3 |
| `bp_core.wasm` (núcleo de simulación) | 85.1 | 36.3 | 85.1 | 36.3 |

`dist/` pasó de **8 095 137 a 4 233 349 bytes** de archivos (−47.7%; `du -sh`:
**8.5M → 4.8M** de espacio asignado). Los `.map` bajaron de 3 865 689 bytes a
cero. Los sourcemaps son **solo para profiling local**: `BP_SOURCEMAPS=1 bun run build`.
Volvé a ejecutar `bun run build` sin esa variable antes de publicar.

Los addons se importan por archivo (postprocesado, HDRLoader, GLTFLoader y
RoundedBoxGeometry), no desde un barril general. Se probó `optimizeDeps.include`
y `manualChunks` con `onlyExplicitManualChunks`, aislando el build de Three.js:
ambas configuraciones de producción dieron 587 102 B raw / 152 844 B gzip para
`three`. Se descartó el ajuste (0 B de ahorro, `optimizeDeps` solo afecta dev).
El WASM sigue usando `libm` y no usa wasm-bindgen. El total de `dist/` incluye los
assets de arte y los modelos de respaldo Kenney, que no son preloads.

## Waterfall de arranque

Reproducir con `bun run build` y `bun scripts/measure-boot.mjs dist 7`. Medianas
independientes de siete navegaciones en contextos nuevos de Chromium headless
(macOS arm64, 1280×800 táctil, localhost sin throttling, SwiftShader), con el
flag de tutorial visto para comparar la ruta directa a Jugar. El servidor de
medición aplica gzip nivel 9 a HTML, CSS, JS y WASM; sirve el arte sin comprimir.

| Métrica (desde inicio de navegación) | Antes | Después |
| --- | ---: | ---: |
| Primer paint (`first-paint`) | 52 ms | 36 ms |
| Transferencia hasta primer paint | 251.9 KiB | 84.9 KiB |
| Solo JS hasta primer paint | 233.3 KiB | 29.3 KiB |
| Menú interactivo (Jugar visible y listener listo) | 575 ms | 19 ms |
| Primera partida jugable (HUD visible, tick > 0 y draw calls > 0) | 15 802 ms | 3 399 ms |
| Transferencia hasta primera partida jugable | 3 273.6 KiB | 3 276.5 KiB |
| Solicitudes con transferencia hasta primera partida jugable (incl. HTML) | 15 | 17 |
| Primera solicitud de arte | 775 ms | 327 ms |

`transferSize` incluye cabeceras de respuesta; se suma por recurso completado
antes de cada hito (no intenta estimar bytes en vuelo). La herramienta toca
Jugar en cuanto el menú acepta el input. El hito de menú puede preceder al
`first-paint` registrado por Chromium. En 3/7 corridas nuevas ese toque temprano
hizo que renderer y Three.js terminaran de descargarse antes del timestamp de
paint: el menor peso antes de paint es una mediana, no un límite. El paint no
depende de esos módulos: `boot.spec.ts` bloquea sus respuestas, comprueba el
paint y toca Jugar para verificar que hay progreso visible y que la partida
arranca al liberar la carga. La ruta idle verifica que la órbita aparece sin
reemplazar el menú por la pantalla de arranque.

Se anticipa solo el WASM y el módulo de entrada del juego, sin precargar su
renderer ni Three.js. HDRI y texturas se piden después de habilitar el menú,
al dibujar la primera escena. El total jugable no baja: el arte aún llega
pronto y la división añade dos solicitudes. El tiempo jugable es indicativo
(SwiftShader y compilación de shaders), no un benchmark de hardware ni una
medición aislada de WASM.

## Render

| Métrica | Objetivo | Medido |
| --- | --- | --- |
| Draw calls, medium | ≤ 30 con hasta 4 robots, halo y mira | (Medición anterior a los robots instanciados; hoy es un draw por tipo, ver `PERFORMANCE_REPORT.md`.) 18 + 2 × robots visibles: 20 / 22 / 24 con 1 / 2 / 3 robots, 26 con 4 (844×390). El halo (+1) y la mira (+1) mientras haya telegrafía son derivados del código; no aparecieron en las muestras |
| Draw calls, high | igual que medium | 20 / 22 con 1 / 2 robots |
| Draw calls, low | sin bloom | 11–15 con 2–4 robots vivos |
| Triángulos en escena, medium | del orden de miles | 5.0k control · 7.4k cryo · 11.2k archive (1 robot) |
| Sombras | off en low | low: off · medium: on (mapa 1024², solo proyecta el lote lit) · high: on (mapa 2048²) |
| Frame rate | 60 fps estable | no medido en este pase: SwiftShader no da fps representativos. Última medición del build anterior: 48 fps headless |
| Ticks descartados | 0 en hardware normal | no re-medido en este pase |
| Boot (carga wasm) | < 1 s | En el waterfall se mide descarga y partida jugable, no la compilación WASM aislada. |

**Método de conteo (cambió en el pase de arte).** `renderer.info.render.calls` se
resetea una vez por frame y se lee después de todos los pases, así que cuenta la
sombra, el RenderPass, el bloom, el grade y el output. El build anterior reseteaba en cada
`render()` y excluía la pasada de sombras: su cifra de 19 no es comparable. Con el
mismo método, ese build marcaba 15–24 en medium (máximo 24 en el mapa 0, con 4
enemigos vivos).

**Medición.** Playwright sobre `vite preview`, con el preset forzado en
`bp.settings` (modo manual, sin el controlador automático), muestreando
`renderer.calls` durante 3–8 s por sector y guardando pares `(calls, robots)` por
muestra. Los robots son meshes de la escena con visor y flag `visible`, sin
filtrar por frustum: es una cota superior de los robots en pantalla.

Condiciones de la medición (declaro el entorno, no lo oculto): Chromium
headless con SwiftShader (sin GPU), viewports 1600×900 y 844×390, `hasTouch:
true`. La headless reporta `devicePixelRatio` 1, así que el DPR de `medium` (1.5)
y `high` (2) se topa en 1 en estas capturas. Los draw calls, triángulos y los
tamaños de payload son cifras exactas de este build; el FPS y los ticks
descartados son indicativos, no benchmarks de hardware. El Engineering Mode
(`F3`) reporta estos números en vivo con datos reales del frame loop y de la
simulación; no hay métricas falsas.

### Grade cinematográfico (T4)

Sin cambios a los presupuestos: `low` no ejecuta grade; `medium` y `high` agregan un draw cada uno,
reutilizan los buffers del composer y conservan el 4× MSAA de escena. Medido en este Apple M3 con
Chromium 141.0.7390.37 con ventana (ANGLE/Metal), a 1600×900 CSS, DPR de dispositivo 2,
20 s por preset tras 3 s de calentamiento. Antes → después:

| Preset | rAF p50 / p95 / p99 (ms) | fps | Target composer est. (MiB) |
| --- | --- | --- | --- |
| low | 16.7 / 17.7 / 17.7 → 16.7 / 17.7 / 17.7 | 60.0 → 60.0 | 0 → 0 |
| medium | 16.7 / 17.7 / 17.7 → 16.7 / 17.7 / 17.7 | 60.0 → 60.0 | 14.28 → 14.28 |
| high | 16.7 / 49.7 / 67.1 → 16.7 / 33.8 / 34.4 | 45.7 → 47.7 | 68.74 → 71.07 |

El séptimo quad (grade + `OutputPass` separados) se plegó después: el grade aplica el tone map y
el sRGB de `OutputShader` y dibuja a pantalla. El techo de 30 draws no se subió. El frame de combate
de `medium` con 4 robots, halo y mira mide 30/30. Ver
[grade con output plegado](PERFORMANCE_REPORT.md#grade-con-output-plegado-s3s6).

`high` sigue por debajo del objetivo de 60 fps en esa corrida de T4. Los MiB estiman un solo target de escena, no VRAM total;
la diferencia en `high` refleja el tamaño final del buffer con resolución adaptativa. Ver el
[informe de la corrida](PERFORMANCE_REPORT.md#grade-cinematográfico-t4-antes-y-después) para los tiempos de CPU,
el guion y las limitaciones; no se midió tiempo GPU del pase de forma aislada.

### Control de escritorio a 60 Hz (T2/S6)

Objetivo: `high` ≥ 59.6 fps, rAF p95 ≤ 18.0 ms y p99 ≤ 18.5 ms; `low` y `medium` a 60.0 fps.
Apple M3, Chromium con ventana, 1600×900 CSS, DPR de dispositivo 2, 20 s tras 3 s de calentamiento.
Dos corridas `high-final`: 60.0 fps en los tres presets; `high` p95 de 17.4 y 17.2 ms, p99 de 17.6 ms
ambas veces. Ver [diagnóstico, barrido y cifras](PERFORMANCE_REPORT.md#high-a-60-hz-verificación-de-la-cola-p99).

Se conserva **1.26 MP** en `high` (1496×841 a ese tamaño CSS): 1.8 MP falló las dos confirmaciones
sin sonda y 2.4 MP falló el barrido. El target de escena 4× MSAA resuelve solo color; conserva profundidad
para rasterizar. Bloom conserva tres mips y se suma en el grade, que no necesita profundidad.
El target de escena final se estimó en **57.68 MiB**, no VRAM total. Se mantienen el shadow map
2048², el grade completo, la paleta, el HUD y los tamaños táctiles. Los techos de `low` y `medium`
no cambian (154 k y 540 k píxeles).

## Render en móvil emulado

Presupuesto para el perfil reproducible `--mobile`: Chromium con ventana sobre Apple M3 (ANGLE/Metal),
390×844 y 844×390 CSS, DPR de dispositivo 3, CPU 4× por CDP. Los valores de la tabla corresponden a la corrida
experimental sin MSAA de `medium` táctil en práctica (20 s después de 3 s de calentamiento), no a teléfonos físicos.
Ver el [antes y después por preset](PERFORMANCE_REPORT.md#móvil-emulado-antes-y-después-de-quitar-msaa-en-medium-táctil).

| Métrica de `medium` táctil | Objetivo | Medido vertical | Medido horizontal |
| --- | --- | --- | --- |
| Frame rate / rAF p95 | 60 fps nominales; p95 ≤ 18.5 ms a 60 Hz | 60.0 fps / 17.6 ms | 59.7 fps / 17.6 ms |
| rAF p50 / p95 / p99 | — | 16.7 / 17.6 / 17.7 ms | 16.7 / 17.6 / 17.7 ms |
| CPU `renderGame` p50 / p95 / p99 | p95 ≤ 6 ms en este perfil | 3.4 / 5.3 / 6.2 ms | 2.5 / 4.7 / 5.9 ms |
| Draw calls / triángulos | ≤ 30 draws y ≤ 50 000 triángulos en esta escena de práctica | 22 / 47 792 | 21 / 47 678 |
| Canvas / target de HalfFloat | ≤ 540 000 píxeles de canvas; ≤ 4 MiB estimados por target (sin MSAA) | 499×1081 / 3.57 MiB | 1081×499 / 3.57 MiB |

`medium` conserva 4× MSAA también en móvil: se rechazó el ahorro de memoria para preservar la calidad de
los bordes, ya que el p95 de rAF fue de 17.6 ms con y sin MSAA en ambas orientaciones. El objetivo de ≤ 4 MiB
por target era del experimento sin MSAA y no aplica al preset restaurado; con 4× MSAA, la corrida «Antes»
estimó 14.28 MiB por target en ambas orientaciones.

Draw calls, triángulos y dimensiones son del último frame. El presupuesto de memoria cubre un solo target
(color + profundidad), no la VRAM total. Los 60 fps son un objetivo para navegador sin plugins, no una garantía
en móviles reales ni durante combates más pesados.

### Gama baja emulada (CPU 6×)

Piso de este perfil, no de un teléfono: **≥ 30 fps** y rAF p95 **≤ 33 ms** en `low` y `medium`, vertical y
horizontal. Medido el 24-11-2026 con `bun run bench:frames --label low-end-6x --presets low,medium --low-end`
en Chromium 141.0.7390.37 con ventana sobre Apple M3. GPU del anfitrión:
`ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)`. Viewports 390×844 y 844×390 CSS, DPR de
dispositivo 3, puntero táctil, CPU **6×** por CDP solo durante los 20 s de muestra. **No se midió ningún
teléfono.** La ralentización no cambia la GPU del anfitrión. Detalle en el
[informe](PERFORMANCE_REPORT.md#gama-baja-emulada).

| Perfil emulado | Preset | fps | rAF p50 / p95 / p99 (ms) | CPU `renderGame` p50 / p95 / p99 (ms) | Canvas | Target est. (MiB) |
| --- | --- | ---: | --- | --- | --- | ---: |
| Vertical, CPU 6× | low | 59.5 | 16.7 / 17.6 / 17.7 | 3.6 / 5.3 / 6.8 | 266×577 | 0 |
| Vertical, CPU 6× | medium | 59.5 | 16.7 / 17.6 / 17.7 | 4.2 / 7.0 / 9.0 | 499×1081 | 14.28 |
| Horizontal, CPU 6× | low | 59.7 | 16.7 / 17.6 / 17.7 | 2.9 / 4.1 / 4.6 | 577×266 | 0 |
| Horizontal, CPU 6× | medium | 59.5 | 16.7 / 17.6 / 17.7 | 5.4 / 7.5 / 8.9 | 1081×499 | 14.28 |

El piso se sostiene en las cuatro filas (p95 17.6 ms). No hizo falta abaratar `low` ni `medium`: el
presupuesto de píxeles sigue en 154 k y 540 k, las partículas no cambiaron, y bloom y grade siguen como
estaban. `high` de escritorio y su techo de 1.26 MP no se tocaron. En este anfitrión la CPU a 6× no suelta
el vsync; eso no prueba un teléfono de gama baja.

Misma build, escritorio sin throttling (`bun run bench:frames --label desktop-still-60 --presets low,medium,high`,
1600×900 CSS, DPR 2, CPU 1×, GPU del mismo Apple M3):

| Preset | fps | rAF p50 / p95 / p99 (ms) | Canvas |
| --- | ---: | --- | --- |
| low | 60.0 | 16.7 / 17.7 / 17.7 | 523×294 |
| medium | 59.4 | 16.7 / 17.7 / 17.8 | 979×551 |
| high | 59.8 | 16.7 / 17.7 / 17.8 | 1496×841 |

Los tres sostienen el vsync de 60 Hz (p95 17.7 ms). 59.4 y 59.8 son el conteo de la ventana de 20 s, no un
cambio de ruta.

## Simulación

| Métrica | Presupuesto | Cómo se garantiza |
| --- | --- | --- |
| Paso fijo | 1/60 s exactos | acumulador en `src/core/loop.ts`, testeado |
| Clamping de frames largos | máx. 100 ms por frame | `MAX_FRAME_DT`, evita la espiral de la muerte |
| Ticks por frame | máx. 5 | `MAX_STEPS`; el excedente se cuenta y se reporta |
| Determinismo | misma semilla + input = mismo mundo | RNG con semilla en `core/src/rng.rs`, sin tiempo de pared en la simulación |

## Estado de verificación

| Prueba | Estado | Cómo se midió o mediría |
|---|---|---|
| Draw calls, triángulos y payload del pase de arte | `medido` | Chromium con SwiftShader a DPR 1 y tamaños de `dist/`, como se detalla arriba. |
| Overflow nativo hasta oleada 30 | `medido` | Carga sintética en release; ver [resultados](benchmark-results.md). |
| FPS con GPU real | `medido en Apple M3` | Práctica en sector 1 con Chromium con ventana; ver el [informe](PERFORMANCE_REPORT.md). No cubre combates por sector. |
| Móvil emulado | `medido` | Perfil táctil vertical y horizontal, DPR 3 y CPU 4×; GPU del anfitrión. |
| Gama baja emulada | `medido` | Mismos viewports y DPR 3, CPU 6× (`--low-end`); GPU del anfitrión Apple M3. No es un teléfono. |
| Móvil físico | `no medido` | Probar sesiones táctiles en iOS y Android y registrar modelo, navegador, frame time y ticks descartados. Ninguna fila de CPU 6× sustituye esta prueba. |
| DPR 1.5–2 | `no medido` | Verificar el DPR efectivo del canvas y medir frame time en medium a 1.5 y high a 2. |
| Playtest humano de los tres sectores | `no medido` | Observar a jugadores completar cada sector y anotar derrotas, tiempos y problemas de lectura. |
| Playtest humano del Interceptor | `no medido` | Observar si se reconoce la telegrafía, se esquiva la embestida y se entiende la respuesta. |
| Playtest humano de Overflow | `no medido` | Observar sesiones prolongadas y registrar oleada alcanzada, dificultad y motivo del fin. |

## Qué vigilar cuando el código crezca

- Draw calls: el presupuesto se sostiene por batches fundidos
  (`src/render/arena.ts`, `src/render/geometry.ts`) y por un draw por tipo de robot
  (skinning rígido instanciado, `src/render/robot-rig.ts`).
  Agregar geometría como mallas individuales, o un pase de postprocesado más,
  rompe el objetivo primero (ver `docs/adr/0004-bloom-postprocessing.md`).
- El chunk de Three.js: si crece, revisar imports de `three/examples` antes de
  culpar al núcleo.
- El wasm: medir el efecto de cualquier crate añadido al núcleo (hoy usa `libm`).

# Auditoría del juego (rama `fix/game-audit-pass`)

Auditoría de ingeniería de SEBITA: BREACH PROTOCOL sobre `main@6da652a`, seguida de las
correcciones por prioridad: jugabilidad, estabilidad, compatibilidad, accesibilidad,
performance y mantenibilidad. No hubo reescritura ni arquitectura nueva.

Este documento separa **lo corregido**, **lo probado** y **lo pendiente**. Una fila marcada
`corregido` significa que el cambio está en la rama y que el comando de validación de la
fila se corrió y pasó. Nada de lo que no se corrió aparece como probado.

## Línea base

Corrida antes de tocar código, sobre `main@6da652a`, en un Apple M3 con Bun 1.4.4:

| Comando | Resultado |
| --- | --- |
| `bun run typecheck` | sin errores |
| `bun run test:rust` | 144 pasan en la librería, 7 en `public_api` |
| `bun run test:unit` | 39 archivos, 299 tests pasan |
| `bun run test:e2e` | 49 pasan (9.6 min, un worker) |
| `cargo test --workspace --locked` | todo verde |
| `cargo clippy --workspace -- -D warnings` | sin avisos |
| `cargo fmt --check` | limpio |

## Cómo leer las severidades

| Nivel | Criterio |
| --- | --- |
| P0 | El juego no arranca o pierde datos |
| P1 | Rompe una promesa de jugabilidad, o deja una plataforma sin poder jugar bien |
| P2 | Degrada la experiencia, la accesibilidad o la confianza en las pruebas |
| P3 | Higiene y deuda con costo bajo |

## Hallazgos

### P0

| # | Hallazgo | Archivo | Reproducción | Impacto | Corrección | Validación | Estado |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A-01 | El juego no arrancaba con el almacenamiento bloqueado: el parámetro por defecto `= globalThis.localStorage` se evalúa fuera de `try` y el getter lanza `SecurityError` | `src/core/settings.ts`, `src/core/scores.ts` | `addInitScript` que hace lanzar a `localStorage`; sin el arreglo el menú nunca aparece (30 s de timeout) | Pantalla en blanco con datos de sitio bloqueados, modo privado estricto o políticas corporativas | `safeStorage()` en `src/core/storage.ts`, usado por ajustes, puntajes y progreso | `tests/unit/storage.test.ts`; e2e `the game reaches the menu when the browser blocks localStorage`, que falla sin el arreglo y pasa con él | corregido |

### P1

| # | Hallazgo | Archivo | Reproducción | Impacto | Corrección | Validación | Estado |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A-02 | La mira no seguía al mouse 1:1: `look()` sumaba el 45 % de cada giro al retroceso (sobrepaso de 1.45× y rebote de ~0.2 s) y el pitch efectivo no tenía tope | `core/src/player.rs` | Con retroceso cero, un giro más un tick daba `aim_dir` distinto del yaw/pitch guardado | Apuntar impreciso y con "resorte" en cada flick | El giro mueve la mira exactamente lo girado; solo se descuenta retroceso cuando va en contra y sin cruzar cero; pitch efectivo acotado | `look_without_recoil_is_one_to_one`, `look_against_recoil_moves_the_aim_exactly_the_flick`, `look_never_pushes_recoil_past_zero`, `effective_pitch_is_clamped` | corregido |
| A-03 | Táctil: `.tbtn{58px}` pisaba a `.tbtn--fire{76px}`; con ≤430 px de alto desaparecían cambio de arma y ADS; en pantallas angostas los botones se superponían con el stick | `src/styles/touch.css` | Spec `mobile-layout` en 915×412, 844×390, 667×375, 390×844, 360×640 y 320×568 | Mitad de los controles inutilizables en teléfonos | Cluster por variables de tamaño (`--f`, `--s`, `--g`, `--r0`, `--b0`); ningún breakpoint puede pisar a otro | `tests/e2e/mobile-layout.spec.ts` (proyectos `mobile-landscape` y `mobile-portrait`) y capturas inspeccionadas a ojo | corregido |
| A-04 | Puntuación y objetivo se ocultaban con ≤1100 px, es decir en todo teléfono y tablet | `src/styles/hud.css` | Mismo spec, aserción `score and objective stay visible` | El jugador móvil nunca veía su puntaje ni qué hacer | Variante compacta bajo la fila de terminales; sin pisar minimapa, sector, reloj, terminales, feed, munición ni vida | `HUD blocks do not overlap…` en 915×412, 844×390, 667×375, 1024×768, 390×844 y 360×640; con el tutorial visible, igual (el objetivo compacto y el feed se ocultan mientras el tutorial está activo) | corregido |
| A-05 | Tutorial sin adaptar al dispositivo ("WASD o joystick", Enter/Retroceso en táctil); el paso 3 no nombraba E/Ⓔ; Retroceso omitía todo sin confirmar; en táctil no había cómo continuar | `src/core/tutorial.ts`, `index.html` | Abrir el tutorial en el emulador táctil | Instrucciones incorrectas y un atajo destructivo de un solo toque | Copy por dispositivo, botón Continuar, confirmación de Retroceso en 2 s, cue y destello al completar un paso | `tests/unit/tutorial.test.ts`, `tests/e2e/mobile-tutorial.spec.ts`, e2e `Backspace skips…` | corregido |
| A-06 | Las teclas pulsadas en menús llegaban armadas al primer tick (por ejemplo Espacio al activar un botón) | `src/input/input.ts`, `src/input/keyboard.ts` | Mantener `W` en el menú y entrar a práctica: el jugador avanzó 3.84 m sin tocar nada | Saltos y disparos fantasma al empezar o reanudar | `KeyboardState.keyDown` ignora lo que llega fuera de partida; `input.reset()` al entrar a `playing` | `tests/unit/keyboard.test.ts`; e2e `keys pressed on a menu…`, que falla sin el arreglo | corregido |
| A-07 | Reanudar o iniciar con el contexto WebGL perdido corría la simulación detrás de un canvas congelado | `src/core/game.ts` | Pausar, perder el contexto y pulsar Continuar | Partida avanzando sin que el jugador la vea | `resume`, `startMatch` y `frame` respetan `renderer.isContextLost` y dejan la pausa con el aviso | e2e `Continuar does nothing while the WebGL context is lost…` (tick congelado en pausa; tras restaurar, Continuar reanuda) | corregido |
| A-08 | La precarga en reposo cambiaba el menú de aterrizaje por la hoja de calibración sin ninguna entrada del usuario | `src/core/game.ts`, `src/core/screens.ts` | Primera visita, esperar a que cargue | La pantalla cambia bajo el cursor | `routesToCalibration`: solo un Jugar explícito entra por calibración; Jugar desde el menú ofrece calibración una vez | `tests/unit/flow.test.ts`; e2e `an idle preload leaves…` | corregido |
| A-09 | El preset `high` no tenía tope de píxeles: 1600×900 a DPR 2 renderiza 3200×1800 con un composer HalfFloat 4× MSAA | `src/render/renderer.ts`, `src/render/presets.ts` | `bun run bench:frames` | 44.7 fps con p95 de 34.5 ms en un M3 | Presupuesto de 3.5 MP en `high` | `bench:frames`: 60 fps, p95 18.2 ms; `tests/unit/render-pixel-budget.test.ts`; comparación de capturas | corregido |

### P2

| # | Hallazgo | Archivo | Impacto | Corrección | Validación | Estado |
| --- | --- | --- | --- | --- | --- | --- |
| A-10 | Patrulla con temblor: el waypoint avanzaba a 12 Hz y orbitaba el origen del mundo | `core/src/enemy.rs` | Enemigos que no patrullaban, solo vibraban y convergían al centro | Lazo de 4 m alrededor del punto de aparición; avanza al llegar o a los 4 s | `patrol_walks_a_loop_around_its_spawn_without_jitter` | corregido |
| A-11 | La cadencia se redondeaba hacia arriba por tick: la carabina daba 600 rpm en vez de 660 | `core/src/player.rs` | Armas más lentas de lo que dice la tabla | `fire_cd` arrastra el resto (un tick como máximo) | `held_trigger_fires_at_the_spec_rate` para las tres armas; `idle_time_does_not_bank_shots` | corregido |
| A-12 | `RELOAD_END` no se emitía al terminar una recarga; el disparo en seco recargaba aunque la auto-recarga estuviera apagada | `core/src/sim.rs`, `src/core/events.ts`, `src/audio/audio.ts` | Sin cue de fin de recarga; ajuste ignorado | Evento con `b=1` al completar (`b=0` sigue siendo el cambio de arma); el seco respeta `FLAG_AUTO_RELOAD` | `completing_a_reload_emits_reload_end`, `dry_fire_reloads_only_with_auto_reload`, `tests/unit/events.test.ts` | corregido |
| A-13 | Una oleada podía quedar abierta para siempre | `core/src/sim.rs`, `core/src/enemy.rs` | La sonda `every_spawn_point_reaches_a_passive_player_on_every_map` **reprodujo** el problema: 37 combinaciones de mapa, tipo y punto de aparición no llegaban nunca a un jugador pasivo (quedaban patrullando sin línea de visión) | Tras 20 s de patrulla sin detectar al jugador, el enemigo sale a buscarlo | La misma sonda pasa en los tres mapas y los tres tipos | corregido |
| A-14 | Accesibilidad: destello de daño sin control, estados solo por color, objetivos de toque <44 px, `--subtle` con 3.93:1 sobre `surface-2`, pausa que no era diálogo, foco perdido, toast sin región viva | varios | Ver `ACCESSIBILITY_CHECKLIST.md` | Ver el checklist; `reduceFlashes`, marcadores de texto/forma, `role="dialog"`, 44 px, `--subtle` a 4.86:1 | `tests/unit/contrast.test.ts`, `tests/unit/hud-flash.test.ts`, `tests/e2e/a11y.spec.ts` | corregido (parcial, ver pendientes) |
| A-15 | El escritorio no tenía ADS (clic derecho), el táctil no tenía sprint y el deslizador de accesibilidad pisaba la sensibilidad táctil | `src/input/input.ts`, `src/ui/settings-form.ts` | Controles asimétricos entre dispositivos | Clic derecho mantenido = ADS; el stick cerca del borde corre; el deslizador escribe solo el dispositivo activo | `tests/unit/input-weapons.test.ts`, `tests/unit/settings.test.ts`, e2e `holding the right mouse button…` | corregido |
| A-16 | `auto` quedaba atascado en `medium`: un rAF atado a vsync nunca baja de 12 ms, el umbral para subir | `src/core/quality.ts` | `high` no se alcanzaba en ningún equipo de 60 Hz | Sube también si los frames sostienen el vsync y el costo de CPU del render deja margen; tras bajar de un preset no vuelve a él por esa vía durante la sesión | `tests/unit/quality.test.ts`; `bench:frames --presets auto`: antes `medium`, después `high` a 59.8 fps | corregido |
| A-17 | Pruebas: el e2e de jugabilidad inyecta estado y no había proyecto móvil. Documentos con números viejos (ADR 0001 tamaño del wasm, ADR 0004 bloom y DPR) | `playwright.config.ts`, `docs/adr/*` | Confianza inflada | Proyectos `mobile-landscape` y `mobile-portrait`; cifras de ADR corregidas | Ver `QA_TEST_PLAN.md` | corregido (con la salvedad de WebKit, ver pendientes) |

### P3

| # | Hallazgo | Estado | Nota |
| --- | --- | --- | --- |
| A-18 | Reiniciar en el mismo mapa conservaba decals y casquillos | corregido | `Renderer.resetFeedback()` en `startMatch`; e2e `restarting on the same map clears…` |
| A-19 | Un envío al tablero en vuelo pintaba el panel de la partida siguiente | corregido, sin prueba de regresión | `submitBoard` descarta el resultado si `pending` cambió. Falta una prueba que retenga la respuesta de `/api/runs` y empiece otra partida |
| A-20 | Vista nueva del buffer de entrada del wasm en cada tick | corregido | `Engine.tick` reutiliza la vista hasta que la memoria cambia de `ArrayBuffer` |
| A-21 | `node()` reserva un objeto por terminal por frame en `terminals.ts` | corregido | `Snapshot.node(index, out)` reutiliza un objeto; sin medición separada (ver `PERFORMANCE_REPORT.md`) |
| A-22 | `locale` y el tema claro son código muerto | diferido | Sin impacto; fuera de alcance |

## Cambios de comportamiento que el jugador nota

- Los giros del mouse son 1:1; el retroceso ya no "rebota".
- Las tres armas disparan a su cadencia de tabla (la carabina pasa de 600 a ~660 rpm).
- Las patrullas recorren un lazo alrededor de donde aparecen. A los 6 s sin detectarte salen a buscarte (20 s en la v4).
- `Retroceso` en el tutorial pide una segunda pulsación en 2 s.
- `Reiniciar` y `Salir al menú` desde la pausa piden confirmar con una segunda pulsación en 3 s.
- Jugar desde el menú por primera vez ofrece la calibración una vez.

## Cambio de versión de la simulación

`SCORE_VERSION` y `OVERFLOW_SCORE_VERSION` pasan de 3 a 4 y `LOG_VERSION` de 3 a 4, porque la
simulación cambió a propósito (A-02, A-10, A-11, A-12, A-13). El cliente y la API tienen que
desplegarse juntos: la API lee `LOG_VERSION` de `bp_core`. No hay datos de producción que invalidar
porque la API nunca se desplegó (`docs/deploy.md`).

Pines que cambiaron a propósito (la regla de pruebas, paso 4, quedó autorizada al aprobar el plan):

| Pin | Dónde | Qué sigue cubierto |
| --- | --- | --- |
| `GOLDEN_HASH` y `SCENARIO_PINS` | `core/src/replay.rs`, espejados en `tests/unit/determinism.test.ts` | Igualdad nativo/wasm y replay == vivo para las tres modalidades |
| Fixtures de `server/tests/common/mod.rs` | el guion de disparo ahora barre la mira | El orden de puntajes `fire > idle` del test de la API |
| Versión 4 en `core/tests/public_api.rs` y `tests/unit/determinism.test.ts` | contrato de versión | La ABI reporta la versión activa y los logs llevan `LOG_VERSION` |

## Pruebas que cambiaron de intención

| Prueba | Cambio | Motivo |
| --- | --- | --- |
| `gameplay`, `objective-marker`, `screens`: `screenIs('calibrate')` tras `goto` | Ahora `openCalibration()`: menú → Jugar → calibración | A-08: la precarga en reposo ya no salta a calibración |
| `resilience`, `smoke`: `startRun` | `playFromLanding()` | Mismo motivo |
| `Backspace skips…` | Dos pulsaciones y comprobación del aviso | A-05 |
| pausa → menú | `dblclick()` | Confirmación de Salir al menú |
| `objective-marker`: texto del paso 3 | Ahora nombra el botón Ⓔ | A-05 |
| `screens`: omitir el tutorial con Retroceso | Dos pulsaciones | A-05 |
| `gameplay`: rumbo del daño real, ventana de 1800 a 4000 ticks | La primera herida llega más tarde porque las patrullas esperan 20 s | A-13; la intención del test no cambió |

## Decisiones abiertas

- **Headshot a `0.78·h`** (`core/src/sim.rs`, `fire_ray`). `SPEC.md` no define la intención de diseño. No se tocó.
  Está registrado en `GAMEPLAY_SPEC.md` como decisión abierta.
- **Umbral de 6 s para que las patrullas salgan a buscar** (20 s en la v4) y **radio de 4 m del lazo**: valores razonados, sin
  playtest. Ajustar con jugadores reales.
- **Sprint táctil con el stick a >0.9**: el stick limita cada eje por separado, así que empujar fuerte hacia una
  diagonal también lo activa. Validar en un dispositivo real.

## Diferido a propósito

| Qué | Por qué |
| --- | --- |
| Reasignar teclas | Función nueva, no un defecto |
| Separación de enemigos contra paredes y ajuste de costuras (`sim.rs:742`, `arena.rs:183`) | Física riesgosa: necesita sus propias pruebas antes de tocarse |
| Pestañas con roving tabindex completo (ARIA tabs) | Cambia el modelo de teclado del menú; el foco y los roles actuales cubren el uso básico |
| Ajuste de tamaño de texto | Función nueva |
| Modos de daltonismo más allá de las señales no cromáticas | Función nueva |
| Subtítulos | No hay voz: no aplica |
| Ajuste de balance del headshot | Decisión de diseño, ver arriba |
| Cerrar `__BREACH__` y `debugRunToEnd` en el build de producción | Los e2e dependen de ellos en ese build |
| `Renderer.dispose` y compresión de HDR | Fuera de alcance |
| `locale` y tema claro | Código muerto sin impacto |

## Pendiente: necesita a una persona

Marcado `pending (human)`. No hay cifras inventadas.

- Pruebas en Android Chrome e iOS Safari físicos.
- FPS en móvil real (todas las filas móviles de `PERFORMANCE_REPORT.md` están vacías).
- Prueba de tutorial con una persona nueva, mirando dónde se traba.
- Firefox y Safari de escritorio, a mano.
- Red lenta.
- Pointer lock real de escritorio: Playwright headless no puede capturar el puntero.
- WebKit de Playwright: el runner pedido (`webkit-2215`) no está instalado en este equipo (hay `webkit-2388`, de otra
  versión), así que el proyecto `mobile-portrait` emula un iPhone 13 sobre Chromium. No es Safari.
- ~~A 360×640 y 320×568 en vertical el botón Ⓔ queda sobre la lectura de munición.~~ Cerrado el 24-12-2026: en teléfono
  la partida ya no corre en vertical ([ADR 0007](adr/0007-landscape-only-on-phones.md)).

## Desviaciones del plan aprobado

Cosas que el plan decía de una forma y se hicieron de otra, o no se hicieron:

| Plan | Qué pasó | Motivo |
| --- | --- | --- |
| Proyecto `mobile-portrait` en WebKit | Emulación de iPhone 13 sobre Chromium | Falta el runner `webkit-2215`; instalarlo es una descarga que no se pidió |
| Rotación: «usar `screen.orientation` cuando exista» | Hecho el 24-12-2026: pantalla completa y bloqueo al tocar Jugar; donde no existe, el aviso detiene la partida | [ADR 0007](adr/0007-landscape-only-on-phones.md) |
| Pista contextual de recarga en el paso 2 del tutorial | No se agregó | El HUD ya muestra «R para recargar» o «tocá recargar» con el cargador vacío |
| E2E táctil: «el tutorial se puede completar y omitir» | Solo se prueba continuar paso a paso y omitir | Completar exige llegar a un terminal y activarlo con toque; no se automatizó |
| Pruebas de HUD en 320×568 vertical | Excluidas (`HUD_MIN_PORTRAIT_HEIGHT = 640`) | A esa altura el bloque de munición, la vida y el objetivo no caben sin solaparse; es un límite conocido, no un arreglo |
| `--subtle` «≥4.5:1 sobre surface-2 (medido)» | 4.86:1 sobre `surface-2`; 4.05:1 sobre `surface-3` | Se midió sobre `bg`, `surface-1` y `surface-2`, que son las superficies donde hay texto |
| Auto-calidad «solo si el baseline muestra que se atasca» | Se cambió | El baseline lo mostró: `auto` quedó en `medium` para siempre |
| Título de los commits | Varios pasan de 50 caracteres | Ver el informe final; no se reescribió la historia sin permiso |

## Pase visual y de combate (rama `feat/visual-combat-pass`)

A pedido del dueño: que el juego se parezca a las maquetas (`SEBITA_ Breach Protocol UI Board.png` y
`Sebita_ Breach Protocol Design System.png`) y sea más difícil. Investigación de assets con fuentes en el plan:
los packs CC0 encontrados (Quaternius Sci-Fi Essentials, Animated Robot, RobotExpressive) no publican sus clips,
tienen estilo de caricatura y un `SkinnedMesh` por robot rompe el presupuesto de draw calls. Se decidió
construir los robots en código con skinning rígido instanciado.

| # | Cambio | Validación | Estado |
| --- | --- | --- | --- |
| V-01 | Robots humanoides articulados de 11 piezas (caminan, apuntan, golpean, embisten, caen), un draw por tipo, alturas iguales a los hitbox | `tests/unit/robot-rig.test.ts`, `render-enemies.test.ts`, presupuesto de e2e sin cambios, captura en partida | hecho |
| V-02 | Hallazgo: el scout medía 0.95 m en pantalla y 1.7 m en la simulación; el headshot (sobre 0.78·h = 1.33 m) caía por encima de su cabeza visible | La cabeza del rig queda sobre la línea de headshot (`robot-rig.test.ts`) | corregido |
| V-03 | Visor holográfico con punto rojo y franjas teal en la AR-04; arma ~26 % del ancho en 4:3–16:9 | `assets-review.spec.ts` (encuadre entero, bajo la mira, dentro del 95 %) | hecho |
| V-04 | HUD de la maqueta: tarjeta de objetivo con rombo, íconos de reloj y enemigos, vida `+` con barra de 10 tramos, silueta del arma junto a la munición, íconos SVG en los botones táctiles | `mobile-layout.spec.ts` (sin solapes), `screens`, `premium` | hecho |
| V-05 | Dificultad v5 con bot de referencia: el bot muere 10/10 en los tres sectores y antes (vida media 120/96/125 s contra 144/180/128 s en la v4); jugador quieto 21–28 s contra 38 s (ver `GAMEPLAY_SPEC.md`) | `difficulty_stays_in_the_agreed_band`, `separating_enemies_never_pushes_one_into_a_wall` | hecho |
| V-06 | Hallazgo: la separación entre enemigos los incrustaba en paredes; los patrullajes de esquina ponían waypoints dentro de muros; los interceptores orbitaban sin fin detrás de una pared | Mismas pruebas | corregido |
| V-07 | Atmósfera de la arena (niebla volumétrica, piso mojado) | — | **pendiente**: la luz cian/naranja actual ya sigue la maqueta; no se arriesgó el presupuesto de frame |

Performance tras el pase (M3, ventana, 1600×900 DPR 2): low/medium/high a 59–60 fps, p95 ≤17.4 ms, mismas
draw calls (17/23/25), ~48 k triángulos (antes ~41 k).

Pruebas que cambiaron en este pase: `gameplay` · rumbo del daño real ahora toma el golpe del tick ≥1070 (el primero
seguido de 54 ticks sin daño; con la IA v5 los golpes a un jugador quieto llegan de a pares); `assets-review` ·
rango del ancho del arma en apaisado 0.20–0.28 (antes 0.20–0.25); `render-enemies` · contrato del rig nuevo.

Pendiente humano: que el dueño mire si los robots "se ven bien"; playtest de la nueva dificultad; móviles reales.

## Pase de realismo (rama `feat/blender-models`)

A pedido del dueño: que se vea lo más realista posible, que deje de sentirse tosco y que no se juegue en vertical.

| # | Hallazgo o cambio | Validación | Estado |
| --- | --- | --- | --- |
| R-01 | Los robots caminaban **de espaldas** al jugador desde su primera versión: el núcleo mide el frente en -Z y el modelo mira a +Z | `enemy-motion.test.ts` corre el núcleo real y exige que muestren la cara | corregido |
| R-02 | La partida corría en vertical | `mobile-landscape-gate.spec.ts`, `landscape.test.ts` | corregido |
| R-03 | Los robots avanzaban a saltos de un tick a más de 60 Hz, y un cadáver desaparecía si su lugar se reutilizaba | `enemy-motion.test.ts` | corregido |
| R-04 | Un clic durante el enfriamiento de la PB-01 se perdía | `fire-buffer.test.ts` | corregido en el shell, el núcleo no cambia |
| R-05 | En Safari, con el terminal tras un muro, el rótulo del objetivo quedaba vacío y su texto aparecía sobre el minimapa | Visto y corregido en WebKit 27.2; `objective-label-layers.spec.ts` cuida la causa | corregido |
| R-06 | Modelos y luz horneados en Blender | [ADR 0006](adr/0006-blender-models-and-baked-light.md) | hecho |
| R-07 | Audio rehecho: variantes, espacio, reverberación por sala, pasos y ambiente | `synth.test.ts`, `foley.test.ts` | hecho; falta oírlo con audífonos |
| R-08 | El primer diseño del fogonazo pasaba el límite de destellos de WCAG 2.3.1 | Medido y rehecho antes de publicarse; `muzzle-light.test.ts` | corregido |
| R-09 | Con las cabeceras de `vercel.json`, piso, muros y metal nunca cargaban sus texturas en ningún navegador: la CSP bloquea el transcodificador KTX2 y el respaldo en WebP no se disparaba. En GitHub Pages no pasaba porque no manda CSP | `production-headers.spec.ts`; visto en Chromium, WebKit y Firefox | corregido sin aflojar la CSP |

Tres hallazgos cambiaban la simulación y esperaban decisión del dueño. Pidió investigarlos y corregirlos; el detalle, las
fuentes y las mediciones están en el [ADR 0008](adr/0008-fair-enemies.md):

| # | Hallazgo | Validación | Estado |
| --- | --- | --- | --- |
| R-10 | El centinela no fallaba a 11 m aunque el jugador corriera | `crossing_the_line_of_fire_beats_the_sentinel_at_every_range` | corregido |
| R-11 | La embestida del interceptor no se podía esquivar durante el aviso, y el aviso empezaba fuera de cuadro | `the_dash_can_be_dodged_after_its_warning`, `ignoring_the_dash_still_costs_health`, `dash-warning.test.ts` | corregido |
| R-12 | Todos los enemigos entraban por el mismo punto | `enemies_come_from_several_places_and_never_twice_in_a_row`, `enemies_do_not_appear_in_plain_sight` | corregido |
| R-13 | El trazo del disparo enemigo terminaba siempre en el jugador, también cuando la bala daba en una cobertura | `combat-readability.spec.ts`, `enemy-fire.test.ts` | corregido |
| R-14 | Ningún escenario con huella fija veía disparar a un centinela: la igualdad entre nativo y wasm no cubría esa ruta | Escenario 6 de `replay.rs` | corregido |
| R-15 | La puntuación del HUD mostraba decimales: 953 puntos se leían `952,632` | `combat-readability.spec.ts` | corregido |

Antes de publicar, el montaje se comparó con guías externas. Cumple lo esencial: simulación de paso fijo con
interpolación ([Fix Your Timestep](https://gafferongames.com/post/fix_your_timestep/)), 25 draw calls y 55 mil triángulos
en la calidad alta, y texturas comprimidas. Lo que faltaba:

| # | Hallazgo | Referencia | Estado |
| --- | --- | --- | --- |
| R-16 | El mouse pasaba por la aceleración del sistema | [web.dev](https://web.dev/articles/disable-mouse-acceleration): un FPS pide `unadjustedMovement` | corregido, `pointer-lock.test.ts`; falta sentirlo con un mouse real |
| R-17 | Los avisos de la partida y el subtítulo de la pausa salían en español para quien juega en inglés | Regla de `catalog.ts` | corregido, `match-locale.test.ts` |
| R-18 | `vercel.json` marcaba como inmutables texturas cuyo nombre no cambia con su contenido | [web.dev](https://web.dev/articles/http-cache): solo para URL versionadas | corregido; no probado en Vercel, nunca se desplegó ahí |
| R-19 | `vite` 7.3.7 permite ejecutar código a quien alcance el servidor de desarrollo si se abre con `--host` | [CVE-2026-140097](https://github.com/advisories/GHSA-p4f5-76q4-ffq7) | corregido, 7.3.8 |
| R-20 | La primera carga baja 8.9 MB | CrazyGames pide 20 MB o menos en teléfono; Poki recomienda 8 MB en total | **pendiente**: el HDRI y tres mapas de normales suman 5.3 MB |

`SCORE_VERSION`, `OVERFLOW_SCORE_VERSION` y `LOG_VERSION` pasan de 5 a 6. Pines que cambiaron por eso: `GOLDEN_HASH` y
`SCENARIO_PINS` en `core/src/replay.rs` con su espejo en `tests/unit/determinism.test.ts`, y la versión en
`core/tests/public_api.rs`. En `gameplay.spec.ts`, el rumbo del daño se mide ahora con el primer golpe (tick 803) y no
desde el 1070. Todos siguen verificando lo mismo.

Un informe del mismo pase describía robots trabados hasta 76 s sin línea de visión. No se reprodujo: ninguno se quedó más
de 10 s en el mismo lugar en 144 minutos simulados, con un jugador quieto y con uno en movimiento.

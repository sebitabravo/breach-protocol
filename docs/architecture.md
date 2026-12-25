# Arquitectura

SEBITA: BREACH PROTOCOL separa la simulación (Rust/WASM) del shell (TypeScript:
render Three.js, HUD en DOM, input, audio). El núcleo no conoce el navegador y
el shell no reimplementa reglas de simulación: solo reenvía input y lee un
snapshot. Este documento describe el mapa de módulos, el flujo de datos y los
puntos reales de extensión con sus rutas.

## Mapa de módulos

```
core/src/               Rust — núcleo de simulación (std y libm para matemática determinista)
  math.rs               vectores, AABB, raycasts, utilidades deterministas
  arena.rs              colisiones y líneas de visión sobre los sólidos del sector
  maps.rs               sectores 0-2: sólidos, terminales, puntos de aparición
  player.rs             controlador del jugador: movimiento, salto, colisión
  weapons.rs            PB-01, AR-04 y SG-08: hitscan, dispersión, recarga, caída de daño
  enemy.rs              FSMs deterministas (Scout, Sentinel, Interceptor); patrulla por llegada o a los 4 s
  waves.rs              composición de oleadas por sector, modo infinito y cola
  daily.rs              desafío diario: fecha UTC → mapa y mutador, solo enteros
  sim.rs                Game: modos (misión, overflow, diario, práctica), tick y snapshot
  replay.rs             registro BPL1, re-simulación y hashes de escenarios fijados
  fairness.rs           solo pruebas: qué puede hacer el jugador contra cada enemigo
  protocol.rs           contrato binario (offsets del snapshot y del input)
  rng.rs                RNG con semilla, determinista
  lib.rs                exportaciones C planas (sin wasm-bindgen)

src/
  pages/index.astro     página única: compone las pantallas y carga la entrada
  layouts/              documento HTML, metadatos, precargas y estilos
  components/screens/   una pantalla por archivo
  components/game/      HUD, controles táctiles, avisos y panel de ingeniería
  components/ui/        campos de ajustes y ficha de sector
  main.ts               composition root: instancia GameApp y arranca el boot
  core/game.ts          máquina de pantallas, loop, wiring de UI y eventos
  core/loop.ts          acumulador de paso fijo (1/60 s, clamping, ticks descartados)
  core/quality.ts       controlador adaptativo de calidad con histéresis
  core/settings.ts      ajustes versionados y tolerantes a basura (localStorage)
  core/scores.ts        récord local por modo e input
  core/landscape.ts     regla de «solo horizontal» en teléfono y bloqueo de orientación
  core/optics.ts        campo de visión, zoom al apuntar y sensibilidad que lo acompaña
  core/dash-warning.ts  embestidas que vienen de fuera de cuadro, para el aviso del HUD
  wasm/bridge.ts        carga del módulo, punteros, tick y lectura del snapshot
  wasm/protocol.ts      espejo TS del contrato binario (protocol.rs)
  render/renderer.ts    Three.js: escena, cámara, presets de calidad, draw calls
  render/arena.ts       geometría estática fusionada en lotes
  render/cladding.ts    módulos de Blender que visten racks y torres
  render/ink.ts         pintura y rótulos con desgaste en el shader
  render/light-volume.ts luz horneada por sector, muestreada por píxel
  render/models/        mallas incrustadas y carga de sus atlas; las escribe art/blender
  render/robot-rig.ts   robots humanoides articulados: piezas, proporciones y solver de poses
  render/enemies.ts     un InstancedMesh por tipo; la pose por pieza vive en una textura
  render/telegraph.ts   halos instanciados y miras agrupadas
  render/viewmodel.ts   modelo de arma en primera persona
  render/weapon-motion.ts inercia, paso y retroceso visual del arma
  render/muzzle-light.ts luz del fogonazo, con tope de destellos por segundo
  render/fx.ts          pool de efectos (impactos, fogonazos)
  input/input.ts        pointer lock, teclado, multitouch con pointerId
  input/fire-buffer.ts  guarda el clic hecho durante el enfriamiento del arma
  audio/synth.ts        síntesis de cada sonido y sus variantes (sin archivos)
  audio/audio.ts        mezcla: canales, espacio, reverberación por sala, limitador
  audio/foley.ts        pasos, saltos y etapas de la recarga: lo que suena sin un evento propio
  ui/landscape-gate.ts  aviso de girar el teléfono
  ui/hud.ts             actualización del HUD desde el snapshot
  ui/engineering.ts     Engineering Mode: métricas reales
  world/layout.ts       geometría visual; el núcleo provee sólidos y terminales por mapa
```

## Flujo de datos por frame

1. `requestAnimationFrame` dispara `GameApp.frame` (`src/core/game.ts`).
2. El delta real (puede ser 144 Hz, 60 Hz o un frame de 150 ms) entra al
   acumulador de `FixedStepLoop` (`src/core/loop.ts`).
3. El loop entrega de 0 a 5 pasos de exactamente 1/60 s; el tiempo sobrante se
   descarta y se cuenta (va a `droppedTicks` en el header del snapshot).
4. Por cada paso, `InputManager.writeTo` llena un `Float32Array` de 16 floats y
   `Engine.tick` lo copia a la memoria wasm y ejecuta un paso de `Game`.
5. Rust integra jugador, enemigos, armas, fases y puntaje; escribe el snapshot
   de 620 floats en su memoria lineal y encola eventos con secuencia.
6. TypeScript lee el snapshot con un `Float32Array` sobre la memoria wasm
   **sin copiar** (`src/wasm/bridge.ts`) y los eventos nuevos desde el head.
7. El renderer interpola posiciones con `alpha` (fracción del paso pendiente),
   dibuja la escena y el HUD se actualiza desde el mismo buffer.
8. El frame time real alimenta `QualityController`; si decide cambiar de
   preset, el renderer se reconfigura y redimensiona.

## Por qué no wasm-bindgen

El ABI usa memoria lineal y buffers de `f32` con offsets constantes para el
input y el snapshot (`core/src/protocol.rs`, `src/wasm/protocol.ts`). También
expone una tabla de mapa y bytes de replay. No usa `wasm-bindgen`.

- **Snapshot sin copia.** El bridge reutiliza una vista `Float32Array` sobre
  la memoria wasm y la crea de nuevo si cambia el buffer. Eso no garantiza
  cero asignaciones: `Engine.tick` crea vistas para copiar el input,
  los eventos nuevos se materializan en objetos JS y `EnemyPool` crea una
  malla al usar un slot por primera vez o cambiar su tipo. En el caso estable
  se reutilizan mallas y buffers auxiliares. Los robots no son instancias GPU;
  `InstancedMesh` se usa para los halos de telegrafía.
- **ABI C plano.** `core/src/lib.rs` exporta `bp_init`, `bp_start`,
  `bp_tick_fixed`, `bp_input_len`, `bp_snapshot_ptr`, `bp_snapshot_len`,
  `bp_map_data_ptr`, `bp_map_data_len`, `bp_load_map`, `bp_log_encode`,
  `bp_log_ptr`, `bp_log_truncated`, `bp_replay_hash`, `bp_daily_config`,
  `bp_golden_hash`, `bp_scenario_hash`, `bp_note_dropped`, `bp_alloc` y
  `bp_free`. El módulo wasm también exporta `memory`. Las reexportaciones
  Rust (`Game`, `decode`, `run`, `Outcome`, etc.) son la API nativa de
  `bp-core`, no nuevas funciones C.
- **El contrato es verificable.** `SNAPSHOT_LEN = 620` y los offsets están
  pineados por tests en ambos lados (`snapshot_layout_is_stable` en Rust y
  `tests/unit/protocol.test.ts` en TS); `assertProtocol` corta el boot si el
  binario y el shell no coinciden.

El costo es explícito: agregar un campo requiere editar el protocolo en los
dos lados y versionarlo. Ese roce es intencional — hace imposible el drift
silencioso entre núcleo y shell.

## El protocolo de snapshot

Un buffer de 620 `f32` en tres bloques contiguos:

| Bloque | Rango | Contenido |
| --- | --- | --- |
| Header | `[0, 64)` | versión, tiempo, fase, oleada, puntaje, salud, pose del jugador, arma, nodos, ticks, contadores de eventos, mutador del diario (slot 49) |
| Enemigos | `[64, 320)` | 32 × 8: `x y z yaw hp state kind anim` |
| Terminales | `[320, 332)` | 3 × 4: `x z progress active` |
| Eventos | `[332, 620)` | 48 × 6: `type a b c d seq` (cola circular con head/count en el header) |

El input es otro buffer de 16 `f32` (offsets en `protocol.rs::I_*`): movimiento,
look deltas, fire held/pressed, salto, interactuar, recargar, correr, cambiar
arma, ADS. Los eventos son efímeros (audio y feed del HUD); el shell consume
hasta el último `seq` visto por frame.

## Terminales y director de oleadas

Una terminal completada encola la siguiente composición detrás de los enemigos
pendientes, sin retirar a los vivos. La oleada sube en ese mismo tick y omite el
intermedio, con 60 ticks de gracia antes del siguiente spawn. Al tope, encola
un refuerzo de dos scouts y un especialista sin subir el número. Sin activaciones,
las oleadas siguen avanzando cuando se vacía la cola y no queda ningún enemigo vivo.
`WAVE_START` conserva el número en `a`; `b` distingue inicio normal (`0`),
aceleración (`1`) y refuerzo al tope (`2`).

Las tres terminales son de un solo uso, también en Overflow (500 puntos y 25 PV
por terminal, sin extracción). Misión y Diario conservan la extracción de 12 s;
el Simulador sigue en bucle y no termina por tiempo ni derrota.

## Registro de partidas y truncamiento de Overflow

Un registro `BPL1` guarda las entradas cuantizadas de cada tick que consumió la
simulación. Su techo es `MAX_TICKS` = 72 000 ticks (20 min a 60 Hz); `replay::MAX_TICKS`
y `bp_core::MAX_TICKS` son la misma constante. El host llama `enable_recording()` antes de
`start()`: sin registro armado, `encode_log` no graba nada (`bp_start` lo hace así).

- Overflow no tiene temporizador ni tope de oleadas: solo la muerte la termina. Por eso
  una partida puede superar el techo.
- Al tick 72 001, `Recorder::push` marca el registro como truncado y deja de grabar. La
  simulación sigue en vivo, pero lo que no quedó grabado no existe para el servidor.
- El encabezado no lleva ninguna marca de truncamiento. Un registro truncado es idéntico
  a una partida que terminó sola en 72 000 ticks con el jugador vivo. El servidor no ve
  `log_truncated`; solo ve el encabezado y el resultado de re-simularlo.
- El servidor re-simula los primeros 72 000 ticks de forma exacta. Lo que no puede
  verificar es la parte no grabada. Su señal es: `header.ticks == MAX_TICKS` y un
  resultado con `phase` = PLAYING (o EXTRACTION). Esa partida se puntúa como "termina al
  final del registro", según `docs/api-contract.md`.
- El cliente sí conoce el truncamiento. `Game::log_truncated()` y `bp_log_truncated()`
  devuelven `true` desde el tick 72 001. Conviene comprobarlo antes de enviar, y avisar
  al jugador de que el tiempo posterior a 20 minutos no cuenta.
- El núcleo no tiene un estado distinto para estas partidas. El criterio "tope
  alcanzado" lo aplica el servidor.
- Una partida que termina antes de 72 000 ticks no tiene este caso.

## El loop de paso fijo

`src/core/loop.ts`: acumulador clásico con tres salvaguardas.

- `MAX_FRAME_DT = 0.1`: un frame de 150 ms se procesa como 100 ms; el resto se
  descarta para evitar la espiral de la muerte.
- `MAX_STEPS = 5`: nunca más de 5 ticks por frame; el excedente se cuenta como
  ticks descartados y Engineering Mode lo reporta.
- `alpha ∈ [0, 1)`: el renderer interpola con la fracción de paso acumulada,
  así el movimiento es suave a cualquier tasa de refresco sin romper la
  determinismo de la simulación.

Pausa, `visibilitychange` y `blur` resetean el acumulador: al reanudar no se
simula tiempo acumulado.

## El controlador de calidad

`src/core/quality.ts` decide sobre percentiles reales de frame time, no sobre
un solo frame:

- Ventana de 45 frames; p95 > 22 ms cuenta como ventana mala, p95 < 12 ms como
  ventana con holgura.
- Dos ventanas malas bajan un peldaño; cinco ventanas buenas suben uno
  (asimetría deliberada: caer rápido, subir despacio).
- Histéresis: una mala seguida de una buena no sube; el contador bueno se
  resetea con cualquier ventana neutra.
- Cooldown de 4 s entre cambios; tiempos de frame inválidos (NaN, ≤ 0, > 250)
  se descartan.
- Un preset manual (`low/medium/high`) gana y congela las decisiones
  automáticas; `auto` arranca en `medium` y nunca baja de `low` ni sube de
  `high`.

El renderer traduce cada preset a DPR máximo, a un presupuesto de píxeles del
drawing buffer (`PLAY_PIXEL_BUDGET` en `src/render/presets.ts`: 154 k, 540 k y
3.5 M para low, medium y high) y a toggles de detalle
(`src/render/renderer.ts`).

## Cómo extender

**Agregar un arma** — editar `core/src/weapons.rs` (tabla de datos del arma:
daño, cadencia, cargador, reserva, dispersión, retroceso), registrarla en el
protocolo si introduce un id nuevo (`core/src/protocol.rs::WEAPON` ya tiene
sidearm=1 y carbine=2, espejo en `src/wasm/protocol.ts::WEAPON`), y darle
malla y sonido al shell: `art/blender/weapons.py` (modelo, ver
[`art/blender/README.md`](../art/blender/README.md)), `src/render/authored-weapon.ts` (viewmodel) y
`src/audio/synth.ts`. El selector por teclado ya existe en
`src/input/input.ts` (`Digit1` / `Digit2`).

**Agregar un enemigo** — nueva FSM en `core/src/enemy.rs` (decide y
se integra en cada paso fijo; la patrulla avanza de waypoint al llegar o a los 4 s), su `kind` en el protocolo (`ENEMY_KIND` en ambos
lados) y su entrada en la composición de oleadas (`core/src/waves.rs`). El
shell ya renderiza cualquier enemigo genérico desde el snapshot
(`src/render/robot-rig.ts`: articulaciones y proporciones en `RIGS`; la malla sale de `art/blender/robots.py`).

**Agregar una arena** — definir el mapa jugable (sólidos, terminales, spawns,
arranque y salida) en `core/src/maps.rs`. El shell lee la tabla de mapa con
`bp_map_data_ptr` / `bp_map_data_len`; `src/world/layout.ts` añade el detalle
visual y `src/render/arena.ts` fusiona la geometría estática por material.
Para cambios de dimensiones, revisar los límites en `core/src/arena.rs`. La luz
del sector se hornea después con `art/blender/light.py`; sin ese archivo la sala
usa solo las luces en vivo.

**Agregar un ajuste** — campo en `Settings` + default en `DEFAULT_SETTINGS`
(`src/core/settings.ts`), sanitizador en `sanitize()`; si cambia el shape,
subir `SETTINGS_VERSION` y escribir la migración en `migrate()`. El pipeline
de tests ya cubre migración y saneo (`tests/unit/settings.test.ts`).

**Cambiar el protocolo binario** — editar offsets en `core/src/protocol.rs` y
su espejo `src/wasm/protocol.ts`, actualizar `PROTOCOL_VERSION`, actualizar el
test de estabilidad en Rust y `tests/unit/protocol.test.ts`. Un mismatch
rompe el boot a propósito (pantalla de fallback, no página en blanco).

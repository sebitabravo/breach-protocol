# Plan de pruebas y resultados

Cada fila trae el comando exacto y el resultado de la **última corrida completa de esta rama**
(`fix/game-audit-pass`, Apple M3, Bun 1.4.4, Rust del proyecto). Lo que no se corrió dice `no corrido`.
Un verde de CI o de esta tabla es evidencia, no garantía.

## Compuertas automáticas

| Compuerta | Comando | Resultado |
| --- | --- | --- |
| Tipos | `bun run typecheck` | sin errores |
| Núcleo Rust | `bun run test:rust` | 155 pasan (librería) y 7 (`public_api`) |
| Unitarias del shell y del wasm | `bun run test:unit` | 43 archivos, 348 tests pasan |
| E2E, los tres proyectos Chromium | `bun run test:e2e` | 73 pasan, 1 se omite a propósito (el aviso de rotación solo existe en vertical), 0 fallan; 13.8 min con un worker. Esa cifra no incluye `safari-mobile`; este pase no reejecutó la compuerta completa |
| Build | `bun run build` | compila |
| Workspace de Rust | `cargo test --workspace --locked` | sin fallos |
| Clippy | `cargo clippy --workspace --all-targets -- -D warnings` | sin avisos |
| Formato | `cargo fmt --check` | limpio |

El e2e corrió completo dos veces durante la auditoría. La primera dejó 6 fallos, todos consecuencia de cambios
intencionales o de un test nuevo mal planteado, y se resolvieron así:

| Fallo | Causa | Resolución |
| --- | --- | --- |
| `objective-marker` (2) | Esperaba el texto viejo del paso 3 | El texto ahora nombra el botón Ⓔ; se actualizó la expectativa |
| `screens` · omitir tutorial | Retroceso ahora pide dos pulsaciones | Se actualizó el test |
| `gameplay` · rumbo del daño | La primera herida llegaba antes de los 30 s; con la v4 los enemigos patrullaban 20 s; con la v5 los golpes llegan de a pares y la prueba toma el primer golpe aislado desde el tick 1070 | La ventana de búsqueda subió de 1800 a 4000 ticks. La intención del test (verificar el rumbo del primer daño real) no cambió |
| `premium` · 320×640 | Los enlaces del pie del menú se partían en dos líneas con el mínimo de 44 px (regresión real de la auditoría) | Corregido en `touch.css` |
| `resilience` · Continuar con contexto perdido | El aviso de contexto perdido cubre el botón; el click de Playwright esperaba para siempre | El test invoca el botón con `dispatchEvent` |

## Qué cubre cada capa

| Capa | Qué verifica | Dónde |
| --- | --- | --- |
| Rust | Reglas, determinismo, replays, pines de hash, sonda de oleadas | `core/src/**`, `core/tests` |
| Servidor y API | Replays, fixtures, orden de puntajes, API HTTP | `server/tests`, `api/tests` |
| Vitest | Contratos puros: flujo, ajustes, tutorial, calidad, contraste, presupuesto de píxeles, eventos, entrada | `tests/unit` |
| Playwright `chromium` | Arranque, jugabilidad con estado inyectado, higiene de entrada, accesibilidad, resiliencia, pantallas | `tests/e2e/*.spec.ts` |
| Playwright `mobile-landscape` | Pixel 7 apaisado: cluster táctil, HUD sin solapes, tutorial táctil | `tests/e2e/mobile-*.spec.ts` |
| Playwright `mobile-portrait` | iPhone 13 **emulado sobre Chromium**: lo mismo en vertical | idem |
| Playwright `safari-mobile` | iPhone 13 sobre WebKit de Playwright en macOS. No es Safari de iOS | `mobile-*.spec.ts`, `smoke`, `boot`, `a11y`, `premium` |
| `bun run bench:frames` | Costo de frame por preset en GPU real, soak de 10 min | `scripts/measure-frames.mjs`, `PERFORMANCE_REPORT.md` |

Limitación: el e2e de jugabilidad inyecta estado y avanza ticks del wasm directamente; no hay un e2e que juegue
una partida completa con entrada humana simulada, porque Playwright headless no captura el puntero. WebKit de
Playwright tampoco puede inyectar dos toques a la vez ni `touchCancel` (ver la sección de abajo).

## Matriz de dispositivos y navegadores

| Entorno | Estado |
| --- | --- |
| Chromium de Playwright, escritorio 1280×800 | corrido (proyecto `chromium`) |
| Chromium emulando Pixel 7 apaisado, 915×412 y menores | corrido (proyecto `mobile-landscape`) |
| Chromium emulando iPhone 13 vertical, 390×844 y menores | corrido (proyecto `mobile-portrait`). **No es Safari** |
| Chrome con ventana en el M3 (frame bench) | corrido |
| WebKit de Playwright, iPhone 13 (`safari-mobile`) | corrido en macOS. **No es Safari de iOS ni Safari de escritorio.** Runner `webkit-2215` (WebKit 26), Playwright 1.56.1. Resultados abajo |
| Firefox escritorio | no corrido |
| Safari escritorio | no corrido |
| Android Chrome físico | no corrido |
| iOS Safari físico | no corrido |
| Red lenta | no corrido |
| Pointer lock real de escritorio | no corrido (headless no puede capturar el puntero) |

## WebKit de Playwright (`safari-mobile`)

Proyecto aditivo. Perfil `devices['iPhone 13']` con `browserName: 'webkit'`. Es el runner
`webkit-2215` (WebKit 26) en macOS, no Safari de iOS y no Safari de escritorio. `mobile-portrait`
sigue emulando el iPhone 13 sobre Chromium. Los comandos fueron
`bunx playwright test tests/e2e/<spec> --project=safari-mobile`, un navegador a la vez.

| Spec | Resultado |
| --- | --- |
| `mobile-layout` | 8 pasan, incluido el aviso de rotación (antes solo corría en `mobile-portrait`) |
| `mobile-tutorial` | 1 pasa |
| `mobile-touch-multipointer` | 3 se omiten. Ver el límite de abajo |
| `smoke` | 1 pasa |
| `boot` | 2 pasan |
| `a11y` | 5 pasan |
| `premium` | 12 pasan, 1 se omite. La primera corrida dejó 4 rojos en «mission screens and HUD fit»; tras corregir la medición, esos 4 pasan. No se repitió el spec entero |

`bunx playwright test tests/e2e/premium.spec.ts --project=chromium` después del cambio de config: 13 pasan.
El caso de pausa con CDP sigue entero en Chromium.

### Qué se corrigió

- **Supuesto de test, solo Chromium** (`tests/e2e/boot.spec.ts:55`). WebKit 26 no emite `first-paint`; emite `first-contentful-paint`. En WebKit la prueba exige exactamente una entrada `first-contentful-paint`. En Chromium sigue exigiendo exactamente una `first-paint`.
- **Supuesto de test, solo Chromium** (`tests/e2e/premium.spec.ts`, `checkBuffClearance`). Con `zoom: 0.8`, WebKit devuelve los descendientes de `#hud` en píxeles de layout previos al zoom (una sonda de 100px mide 100) y el stick, fuera del HUD, en píxeles de viewport. Compararlos daba un solape falso `0.8: joystick` en los cuatro viewports. La captura del mismo layout muestra el hueco de 12px. La prueba convierte solo ese caso; la aserción de no solape no se relajó. Chromium ya medía en viewport y sus 13 casos siguen en verde.

### Límite del runner, no del producto

Playwright WebKit no tiene `browserContext.newCDPSession` (`CDP session is only available in Chromium`) y su protocolo solo expone `Input.dispatchTapEvent` (un punto, sin `touchCancel`). Despachar `PointerEvent` desde la página no crea un puntero activo, así que `setPointerCapture` falla y la prueba dejaría de demostrar el contrato de `src/input/input.ts`. No se tapa con eventos sintéticos.

- `tests/e2e/mobile-touch-multipointer.spec.ts:47` y `:117`: dos toques simultáneos, soltar uno, salto y pausa con el stick agarrado. Omitidos en WebKit (`:30`), con el motivo en el `test.skip`. Siguen corriendo en Chromium.
- `tests/e2e/premium.spec.ts:270`: dedo abajo y `touchCancel` no activan la pausa; solo el `touchEnd`. Omitido en WebKit (`:257`). Un toque completo sí pausa en los cuatro casos de «mission screens», que pasan en WebKit. El caso CDP sigue entero en Chromium.

## Casos manuales pendientes

Todos `no corrido` y necesitan a una persona.

| Caso | Qué mirar |
| --- | --- |
| Primera visita en un teléfono real | Que el tutorial se entienda sin teclado; dónde se traba la persona; si Continuar y Omitir se alcanzan con el pulgar |
| Sprint táctil | Si empujar el stick a fondo corre sin querer al caminar (hallazgo D-3 en `GAMEPLAY_SPEC.md`) |
| Giro de 1:1 con el mouse real y pointer lock | Que se sienta natural al disparar en ráfaga con la carabina |
| Calidad automática en un portátil con gráficos integrados | Que `auto` no suba y baje con un tirón (la vía de subida por CPU no está validada en GPU limitada) |
| Lector de pantalla (VoiceOver, NVDA) | Que el toast y el panel del tablero se anuncien |
| Rotar el teléfono durante una partida | Que la partida siga y el aviso desaparezca |
| Tableta 1024×768 real | Que el HUD compacto quede legible |
| 320×568 vertical | Límite conocido: el HUD se solapa (ver `GAME_AUDIT.md`) |

## Regresiones que cada prueba nueva atrapa

Verificado quitando el arreglo y viendo la prueba fallar: A-01 (almacenamiento bloqueado) y A-06 (teclas del menú
que llegan armadas). Para el resto de los defectos de la simulación, las pruebas de Rust se escribieron antes del
arreglo y fallaron primero (`look_*`, `held_trigger_fires_at_the_spec_rate`, `patrol_walks_*`,
`completing_a_reload_emits_reload_end`, `dry_fire_reloads_only_with_auto_reload`, la sonda de oleadas). Las demás
pruebas nuevas (HUD, tutorial, accesibilidad, calidad) se escribieron junto al cambio y **no** se verificó
una a una que fallen sin él.

# SEBITA · Breach Protocol

Eres el operador de contención 07. Reactiva los terminales antes de que ARGOS complete la purga.
Las personas que siguen en criopreservación dependen de ti.

**[Jugar en el navegador](https://sebitabravo.github.io/breach-protocol/)** · [Ejecutar en local](#cómo-ejecutarlo) · [Rendimiento](docs/PERFORMANCE_REPORT.md)

FPS para un jugador. Astro genera la página, Three.js y WebGL 2 dibujan el escenario, el HUD usa HTML y CSS y la simulación
en Rust y WebAssembly avanza a **60 pasos por segundo**. La partida local funciona sin clasificación.

![Vista de la arena con el HUD, el primer terminal señalado y la PB-01 en primer plano](docs/captures/sector-01-gameplay.webp)

*Sector 01, inicio del simulador a 1280×720: se ven la ruta central, la cobertura y el marcador del primer terminal; el proyecto de prueba tiene entrada táctil habilitada.*

## Por qué se ve así

**Resolución** trata el juego como un puesto de control industrial, no como un simulador militar. El azul-negro del escenario deja sitio para la lectura del HUD; la menta señala acción y confirmación, no decora cada superficie. Los marcos de 1 px, las fichas de inspección en Geist Mono y los títulos en Geist Pixel comparten la misma gramática entre el menú y el registro final. Es más defendible que imitar a Call of Duty: la jerarquía responde a lo que el jugador necesita leer y a la ficción del complejo, no al parecido con otro juego. [Dirección de arte](docs/art-direction.md).

La [spec de interfaz](tests/e2e/premium.spec.ts), ejecutada en Apple M3 con macOS y Chromium headless, toma muestras de píxeles para comprobar el umbral WCAG AA de **4,5:1** en las etiquetas secundarias del menú sobre la arena y sobre blanco. También comprueba el briefing sin animación antes de que cargue WebGL con movimiento reducido y mide los límites de pantallas y controles en escritorio y teléfono. No es una auditoría de accesibilidad completa.

Los robots, las armas y los racks se modelan con [scripts de Blender](art/blender/README.md), y la luz de cada sector se hornea ahí mismo con sus rebotes. La geometría viaja dentro del JavaScript: el juego no pide modelos por red. [Por qué así](docs/adr/0006-blender-models-and-baked-light.md).

## Qué resuelve la ingeniería

- **Clasificación verificada por replay.** El cliente manda un registro de entradas, no un puntaje. El servidor vuelve a ejecutar el registro con el mismo crate de Rust y calcula el resultado. Los [tests de determinismo](tests/unit/determinism.test.ts) comparan el estado nativo y WASM. El replay impide aceptar un puntaje declarado por el cliente; no distingue a un bot de una persona. [Decisión y límites](docs/adr/0003-replay-verified-leaderboard.md).
- **Resolución adaptativa.** El render cambia su escala sin cambiar el paso de simulación. La calidad automática usa percentiles de intervalo entre frames e histéresis. `/?dev=1` abre el panel de ingeniería para inspeccionar tiempos, resolución y draw calls. [Arquitectura](docs/architecture.md).
- **Arranque y presupuesto de dibujo.** Los shaders se calientan bajo la pantalla de carga. [La prueba de arranque](tests/e2e/boot.spec.ts) intercepta `linkProgram` en Chromium headless y exige **0 enlaces nuevos** en el primer cuadro de arena. La [spec visual](tests/e2e/premium.spec.ts) lee los contadores del renderer a 1280×720 en el primer cuadro y en uno estable de práctica. En el Apple M3 con macOS y Chromium headless, esa comprobación pasó con los techos de **20 / 30 / 60 draws** en bajo / medio / alto. Son criterios de prueba, no mediciones de FPS.

## Qué se midió

| Escenario | Equipo y método | Resultado documentado |
| --- | --- | --- |
| Escritorio | Apple M3, macOS, Chromium con ventana, GPU del equipo (ANGLE/Metal), pantalla a 60 Hz; 1600×900 CSS, DPR 2, 20 s de práctica con semilla fija tras 3 s de calentamiento | Bajo, medio y alto: **60 fps**, rAF p99 **18,7 ms** |
| **Móvil emulado** | El mismo equipo y la misma GPU; `bench:frames --mobile`, táctil, 844×390 CSS, DPR 3, CPU ralentizada 4× durante los 20 s de muestra | Bajo, medio y alto: **60 fps**, rAF p99 **18,7 ms** |

[Informe de performance y comandos de reproducción](docs/PERFORMANCE_REPORT.md). El intervalo de `requestAnimationFrame` no mide tiempo de GPU. El perfil móvil no mide hardware de teléfono.
[Verificación en un teléfono físico](docs/device-verification.md).

## Cómo ejecutarlo

Con Bun **1.4.4**, Node **24** y Rust instalado mediante `rustup`:

```sh
rustup target add wasm32-unknown-unknown
bun install --frozen-lockfile
bun run build:wasm
bun run dev
```

Abre la URL que imprime Astro y elige **Jugar**, o **Cómo jugar → práctica**. En teléfono se juega en horizontal. En escritorio: `WASD`, ratón, clic para disparar, `E` para interactuar y `Esc` para pausar. La partida local no necesita el servicio de clasificación. Para generar `dist/`, usa `bun run build`.

```sh
bunx playwright install chromium
bun run typecheck
bun run test:rust                    # simulación y replays
bun run test:unit                    # incluye el cruce nativo/WASM
cargo test --workspace --locked      # API y servidor de clasificación
bunx playwright test tests/e2e/premium.spec.ts --project=chromium
bun run test:e2e                     # suite de navegador
```

## Más capturas

![Menú con navegación, informe del sector y estado de la red sobre la arena](docs/captures/landing-menu.webp)

*Menú inicial: el informe de Control y el estado de la red se superponen a la arena renderizada.*

![Pantalla de resultados del simulador con el registro de partida y sin entrada al tablero](docs/captures/results-screen.webp)

*Resultados: el test activa un final controlado del simulador para mostrar el registro; no es una victoria jugada ni un puntaje publicado.*

![HUD de teléfono en horizontal con minimapa, stick y botones táctiles](docs/captures/mobile-landscape-gameplay.webp)

*Teléfono en horizontal a 844×390 en Chromium con entrada táctil emulada: muestra la distribución del HUD, no el rendimiento de un teléfono. De pie, la partida espera a que se gire.*

Las cuatro imágenes salen de `PREM_CAPTURE=1 bunx playwright test tests/e2e/premium.spec.ts --project=chromium` sobre el build de producción; solo se redimensionaron y convirtieron a WebP.

## Qué falta

- Medir en Android e iOS físicos y en una GPU integrada; medir el tiempo de GPU por pase. Los 60 fps de escritorio no son una garantía para todos los presets ni equipos.
- Verificar el despliegue de la clasificación de punta a punta en [Vercel/Upstash](docs/deploy.md). El flujo local no depende de ese despliegue.

[Licencia MIT](LICENSE) · [Créditos de fuentes y recursos](THIRD_PARTY_NOTICES.md)

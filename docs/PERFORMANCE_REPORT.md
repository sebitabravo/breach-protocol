# Informe de performance

Resultados de la auditoría `fix/game-audit-pass`. Reemplaza la lectura dispersa de
[`performance-budget.md`](performance-budget.md) (payload, arranque, presupuestos) y de
[`benchmark-results.md`](benchmark-results.md) (simulación nativa y en wasm): esos dos siguen siendo la fuente de
sus mediciones y no se repiten acá. Este documento agrega mediciones de frame con la GPU del equipo anfitrión.
Las cifras del pase móvil corresponden a un **perfil emulado**, no a teléfonos físicos.

## Cómo se midió

| Dato | Valor |
| --- | --- |
| Equipo | Apple M3, macOS, Chromium de Playwright **con ventana** (no headless) |
| Comando | `bun run build && bun run bench:frames --label <nombre> [--presets low,medium,high] [--seconds 20] [--soak 600] [--mobile]` |
| Escena | Práctica, sector 1, semilla fija (`Math.random` sembrado), movimiento en zigzag con W + A/D y disparo sostenido |
| Ventana | 1600×900 px CSS con `deviceScaleFactor` 2 |
| Muestra | 20 s tras 3 s de calentamiento (≈1200 frames por preset; 2400 en la corrida de `auto`, de 40 s) |
| Qué mide | Intervalo entre `requestAnimationFrame` (p50, p95, p99), tiempo de CPU de `renderGame` (envío del frame a la GPU), draw calls, triángulos, `renderer.info.memory` y programas |
| Qué **no** mide | El tiempo de GPU. El costo de GPU solo se infiere de que el intervalo de frame se mantenga o no |

**La pantalla de prueba refresca a 60 Hz** (p50 de 16.7 ms en todos los presets). Está atada a vsync: «60 fps» en
las tablas significa que el equipo **sostiene el vsync**, no que le sobre margen. Un intervalo de frame no puede
bajar de 16.7 ms en este monitor aunque la GPU esté ociosa. Por eso un p95 de 18 ms es el mejor resultado posible
acá, y un número peor es la señal de alarma.

Las tablas históricas estimaban el composer con el tamaño del canvas × 12 B × muestras. Las tablas del pase móvil
usan las dimensiones del **target** (menor al canvas en `medium`) × 12 B × `max(1, muestras)` y expresan el
resultado en MiB. Es una estimación de color HalfFloat (8 B) y profundidad (4 B) de **un target**, no del total de
VRAM: no suma el resolve de MSAA, el otro buffer ni los mips de bloom. **No es una lectura de la GPU.**

## Antes y después en el M3

### Presets (después de la rama, salvo la fila de `high` sin tope)

| Preset | Drawing buffer | DPR efectivo | fps | Intervalo p50 / p95 / p99 (ms) | CPU de `renderGame` p50 / p95 (ms) | Draw calls | Triángulos | Composer estimado |
| --- | --- | ---: | ---: | --- | --- | ---: | ---: | ---: |
| low | 523×294 | 0.33 | 60.0 | 16.7 / 18.1 / 18.5 | 0.8 / 1.3 | 16 | 41 090 | sin composer |
| medium | 979×551 | 0.61 | 59.8 | 16.7 / 18.0 / 18.5 | 0.8 / 1.6 | 22 | 40 984 | 25 MB |
| **high, antes (sin tope)** | **3200×1800** | **2.00** | **44.7** | **17.2 / 34.5 / 35.3** | 1.1 / 1.9 | 26 | 41 100 | **264 MB** |
| **high, después (3.5 MP)** | **2494×1403** | **1.56** | **60.0** | **16.7 / 18.2 / 18.6** | 0.9 / 1.6 | 25 | 40 986 | **160 MB** |

Lo que dice:

- `high` sin tope no sostenía 60 Hz en un M3: perdía frames (p95 de 34.5 ms, es decir, algunos frames duraban dos
  vsync). La causa es el relleno de píxeles del composer HalfFloat con 4× MSAA a 5.76 MP.
- Con el presupuesto de 3.5 MP (`PLAY_PIXEL_BUDGET.high` en `src/render/presets.ts`) sostiene el vsync y la
  estimación de memoria baja un 39 %.
- La CPU no cambió de forma apreciable (0.8–1.1 ms p50): el problema era de relleno de GPU, no de CPU. Draw calls y
  triángulos son los mismos entre presets salvo los pases del composer.
- La comparación de capturas de `high` antes y después (recorte de 600×340 px del mismo cuadro) no mostró
  diferencia visible a esa escala. Es una comparación a ojo de un cuadro, no una métrica.
- MSAA 4→2 se consideró como alternativa y **no se probó**: el tope de píxeles solo ya alcanzó el vsync.

**Observación sin cambiar:** `low` y `medium` renderizan a 0.33 y 0.61 de DPR en una ventana de 1600×900
(presupuestos de 154 k y 540 k píxeles). Son valores pensados para móviles; en un monitor de escritorio se ven
blandos. No se tocó porque `auto` ya sube a `high` en equipos con margen y el ajuste es de diseño.

### Calidad automática (`auto`)

| Corrida | Preset aplicado a los 40 s | fps | Intervalo p50 / p95 / p99 (ms) |
| --- | --- | ---: | --- |
| Antes | `medium` (no sube nunca) | 60.0 | 16.7 / 18.2 / 18.5 |
| Después | `high` | 59.8 | 16.7 / 18.2 / 18.5 |

Antes, el controlador subía solo si el p95 del intervalo de frame bajaba de 12 ms. En una pantalla de 60 Hz ese
umbral es inalcanzable, así que `auto` quedaba en `medium` en cualquier equipo de 60 Hz, por potente que fuera.
Ahora también sube cuando los frames sostienen el vsync (p95 ≤ 18.5 ms) y el costo de CPU del render deja margen
(p95 ≤ 4 ms), y tras bajar de un preset no vuelve a él por margen de CPU durante toda la sesión.

**Esa vía de subida no está validada en hardware limitado por GPU.** El tiempo de CPU no ve a la GPU: en un
equipo cuya GPU no sostenga `high`, el controlador puede subir una vez y bajar de nuevo (un tirón), y el techo
de sesión evita que repita el ciclo. Falta probar en un portátil con gráficos integrados y en un móvil.

### Fuga de memoria (10 minutos)

`bun run bench:frames --label soak --presets high --seconds 10 --soak 600`, con el tope de píxeles aplicado,
sobre el mismo guion:

| Muestra | Geometrías | Texturas | Programas | Heap JS (MB) |
| --- | ---: | ---: | ---: | --- |
| 20 muestras, una cada 30 s | 21 (constante) | 26 (constante) | 37 (constante) | 19.3–20.7, sin tendencia |

Intervalo del tramo medido: p50 16.7, p95 18.3, p99 18.6 ms; 0 errores de consola o de página. No hubo crecimiento
de recursos de GPU ni del heap en esa ventana. Es una sesión de práctica de 10 minutos, no una partida de
Overflow larga.

## Otros cambios de costo

| Cambio | Efecto medido |
| --- | --- |
| Vista del buffer de entrada del wasm reutilizada entre ticks (`Engine.tick`) | No se midió por separado: es una reserva menos por tick |
| `Snapshot.node(index, out)` con objeto reutilizado en `terminals.ts` | No se midió por separado: tres objetos menos por frame. `renderGame` ya estaba en 0.9 ms p50 |
| `Renderer.resetFeedback()` al iniciar una partida | Coste constante; vacía decals y casquillos |

## Después del pase visual y de combate

`bun run bench:frames --label visual-pass`, mismo equipo y guion, con los robots articulados y el HUD nuevo:

| Preset | Drawing buffer | fps | Intervalo p50 / p95 / p99 (ms) | CPU de `renderGame` p50 / p95 (ms) | Draw calls | Triángulos |
| --- | --- | ---: | --- | --- | ---: | ---: |
| low | 523×294 | 59 | 16.7 / 17.3 / 17.6 | 0.8 / 1.5 | 17 | 47 956 |
| medium | 979×551 | 60 | 16.7 / 17.2 / 17.6 | 0.7 / 1.7 | 23 | 47 962 |
| high | 2494×1403 | 60 | 16.7 / 17.4 / 17.6 | 1.2 / 1.7 | 25 | 47 850 |

Los robots siguen en un draw por tipo; la pose se sube como una textura RGBA32F de `11 × 4` texeles por robot.
La CPU de `renderGame` en `high` sube de 0.9 a 1.2 ms p50 (solver de poses de hasta 32 robots).

## Móvil emulado: antes y después de quitar MSAA en `medium` táctil

Medido el 24-11-2026 en Apple M3, macOS, Chromium 141.0.7390.37 con ventana, GPU del anfitrión
(ANGLE/Metal) y pantalla de 60 Hz. Para reproducir en cada build:

```sh
bun run build && bun run bench:frames --label <nombre> --presets low,medium,high --mobile
```

`--mobile` ejecuta vertical (390×844 CSS) y horizontal (844×390 CSS) a DPR de dispositivo **3**, con puntero táctil.
CDP (`Emulation.setCPUThrottlingRate`) aplica **4×** solo a los 20 s de muestra, después de 3 s de calentamiento.
En ambos perfiles, práctica en sector 1 con semilla fija, zigzag W + A/D y disparo sostenido (botón táctil en móvil).
Los draw calls, triángulos y tamaños son del último frame, no percentiles; actores y efectos en ese frame pueden variar.
La resolución adaptativa sigue activa, incluso con preset manual. Los JSON se escriben en `test-results/frames-<nombre>.json`.

| Perfil emulado | Preset | Corrida | Drawing buffer | fps | rAF p50 / p95 / p99 (ms) | CPU `renderGame` p50 / p95 / p99 (ms) | Draw calls | Triángulos | Target composer est. (MiB) |
| --- | --- | --- | --- | ---: | --- | --- | ---: | ---: | ---: |
| Vertical | low | Antes | 266×577 | 60.0 | 16.7 / 17.6 / 17.7 | 2.5 / 4.0 / 4.7 | 17 | 47 790 | 0 |
| Vertical | low | Después | 266×577 | 59.4 | 16.7 / 17.6 / 17.7 | 3.0 / 4.3 / 5.2 | 17 | 47 696 | 0 |
| Vertical | medium | Antes | 499×1081 | 58.1 | 16.7 / 17.6 / 17.7 | 3.7 / 5.6 / 7.2 | 22 | 47 792 | 14.28 |
| Vertical | medium | Después | 499×1081 | 60.0 | 16.7 / 17.6 / 17.7 | 3.4 / 5.3 / 6.2 | 22 | 47 792 | 3.57 |
| Vertical | high | Antes | 682×1477 | 58.9 | 16.7 / 17.6 / 18.1 | 5.6 / 10.0 / 12.3 | 25 | 47 682 | 46.14 |
| Vertical | high | Después | 682×1477 | 59.8 | 16.7 / 17.6 / 17.7 | 2.1 / 4.7 / 9.5 | 26 | 47 686 | 46.14 |
| Horizontal | low | Antes | 577×266 | 59.7 | 16.7 / 17.6 / 17.7 | 2.6 / 3.9 / 4.8 | 16 | 47 674 | 0 |
| Horizontal | low | Después | 577×266 | 59.9 | 16.7 / 17.6 / 17.7 | 1.9 / 3.2 / 4.3 | 16 | 47 676 | 0 |
| Horizontal | medium | Antes | 1081×499 | 59.8 | 16.7 / 17.6 / 17.7 | 3.1 / 5.3 / 8.3 | 22 | 47 680 | 14.28 |
| Horizontal | medium | Después | 1081×499 | 59.7 | 16.7 / 17.6 / 17.7 | 2.5 / 4.7 / 5.9 | 21 | 47 678 | 3.57 |
| Horizontal | high | Antes | 1477×682 | 58.6 | 16.7 / 17.6 / 33.4 | 5.7 / 11.2 / 14.7 | 25 | 47 682 | 46.14 |
| Horizontal | high | Después | 1477×682 | 59.4 | 16.7 / 17.6 / 17.7 | 6.7 / 10.3 / 12.4 | 25 | 47 682 | 46.14 |

### Control de escritorio del mismo pase

Mismo guion y duración, ventana de 1600×900 CSS, DPR de dispositivo 2 y sin throttling; mismo comando sin `--mobile`.

| Preset | Corrida | Drawing buffer | fps | rAF p50 / p95 / p99 (ms) | CPU `renderGame` p50 / p95 / p99 (ms) | Draw calls | Triángulos | Target composer est. (MiB) |
| --- | --- | --- | ---: | --- | --- | ---: | ---: | ---: |
| low | Antes | 523×294 | 60.0 | 16.7 / 17.7 / 17.7 | 0.8 / 1.1 / 1.5 | 16 | 47 676 | 0 |
| low | Después | 523×294 | 60.0 | 16.7 / 17.7 / 17.8 | 0.7 / 1.1 / 1.3 | 15 | 47 672 | 0 |
| medium | Antes | 979×551 | 59.9 | 16.7 / 17.7 / 17.7 | 1.1 / 1.8 / 2.7 | 21 | 47 574 | 14.28 |
| medium | Después | 979×551 | 60.0 | 16.7 / 17.7 / 17.8 | 0.9 / 1.6 / 1.8 | 23 | 47 750 | 14.28 |
| high | Antes | 1581×889 | 50.6 | 16.7 / 33.7 / 49.9 | 2.1 / 3.6 / 19.0 | 23 | 47 478 | 64.40 |
| high | Después | 1581×889 | 48.2 | 16.7 / 33.9 / 66.9 | 2.2 / 4.2 / 51.3 | 27 | 47 754 | 64.40 |

### Decisión y límites

- Dentro del costo modificable de `medium` móvil, el MSAA dominaba la estimación del target: 4 muestras en
  ≈0.312 MP, con prácticamente los mismos triángulos que `low`. El mapa de sombras no se actualiza cada frame
  y `medium` ya usa un solo mip de bloom. Esto justifica atacar el almacenamiento y resolve multisample, no
  demuestra que sean el cuello de botella de GPU (el benchmark no cronometra los pases).
- En la corrida «Después», el experimento quitó el MSAA de `medium` con puntero primario grueso
  (`pointer: coarse`) sin cambiar el composer HalfFloat ni sus pases. El target estimado bajó
  **14.28 → 3.57 MiB (−75%)** en ambas orientaciones. El p95 de CPU observado bajó 0.3 ms en vertical
  y 0.6 ms en horizontal, pero también varió en los controles sin cambios. Los percentiles rAF de `medium`
  no cambiaron; no se demostró una mejora de fps sostenida.
- `medium` y `high` conservan 4× MSAA sin depender del tipo de puntero; `low` sigue sin MSAA y renderiza
  directo con los ajustes por defecto. Se rechazó el ahorro de memoria para preservar la calidad de los
  bordes: el p95 de rAF se mantuvo en 17.6 ms en ambas orientaciones y el tipo de puntero no indica la
  capacidad de la GPU. No se cambió la resolución del mundo, sombras, mips, legibilidad del HUD ni tamaños
  táctiles. El `high` de escritorio perdió vsync en ambas corridas y su cola empeoró pese a usar la misma
  ruta; no se atribuye esa diferencia al cambio móvil.
- La emulación ralentiza la CPU de Chromium, no reproduce GPU, drivers, Safari, temperatura ni batería de un
  teléfono. Falta validar en Android e iOS físicos, incluida la calidad de bordes y una sesión sostenida.

## Grade cinematográfico (T4): antes y después

Medido el 24-11-2026 en este Apple M3, Chromium 141.0.7390.37 con ventana,
ANGLE/Metal, 1600×900 CSS a DPR de dispositivo 2. `bun run bench:frames --label grade-before --presets low,medium,high`
y `bun run bench:frames --label grade --presets low,medium,high`, cada uno con su build de producción:
práctica en sector 1 con semilla fija, 20 s de muestra tras 3 s de calentamiento. Cero errores de consola o página.

| Preset | Corrida | Drawing buffer final | fps | rAF p50 / p95 / p99 (ms) | CPU `renderGame` p50 / p95 / p99 (ms) | Draws finales | Target composer est. (MiB) |
| --- | --- | --- | ---: | --- | --- | ---: | ---: |
| low | Antes | 523×294 | 60.0 | 16.7 / 17.7 / 17.7 | 0.9 / 1.9 / 2.2 | 15 | 0 |
| low | Después | 523×294 | 60.0 | 16.7 / 17.7 / 17.7 | 0.5 / 1.3 / 1.4 | 17 | 0 |
| medium | Antes | 979×551 | 60.0 | 16.7 / 17.7 / 17.7 | 1.4 / 2.1 / 2.4 | 21 | 14.28 |
| medium | Después | 979×551 | 60.0 | 16.7 / 17.7 / 17.7 | 0.9 / 1.8 / 2.0 | 24 | 14.28 |
| high | Antes | 1633×919 | 45.7 | 16.7 / 49.7 / 67.1 | 1.3 / 2.2 / 41.0 | 22 | 68.74 |
| high | Después | 1661×934 | 47.7 | 16.7 / 33.8 / 34.4 | 1.2 / 2.3 / 3.9 | 25 | 71.07 |

El grade agrega un draw en `medium` y `high`, ninguno en `low`. No crea texturas ni targets:
reusa el segundo buffer del composer sin MSAA para el fullscreen; el target de escena mantiene 4×.
La columna MiB es la estimación del benchmark para **un target de escena** al terminar la muestra,
no VRAM total. En `high` pasó de 68.74 a 71.07 MiB porque terminó a mayor resolución adaptativa,
no porque el pase agregue memoria a resolución fija. Los draws finales incluyen actores y FX que
varían entre corridas (incluso en `low`, sin grade).

`low` y `medium` mantuvieron 60 fps; `high` ya perdía vsync antes y **no alcanza 60 fps** después.
La diferencia observada en `high` (p95 −15.9 ms, CPU p95 +0.1 ms) no aísla el costo del shader:
el benchmark mide el frame completo, no tiempo GPU por pase, y la escala adaptativa siguió activa.

## Pendiente

- Medir a 120 Hz: el criterio de subida de `auto` cambia (los frames de 8.3 ms ya cumplen el umbral viejo de 12 ms).
- Medir `high` con 4× MSAA en una GPU integrada.
- Una partida de Overflow larga en el soak (más enemigos, más partículas).
- Tiempo de GPU real con `EXT_disjoint_timer_query_webgl2` si el navegador lo expone.

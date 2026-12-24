# Informe de performance

Resultados de la auditoría `fix/game-audit-pass`. Reemplaza la lectura dispersa de
[`performance-budget.md`](performance-budget.md) (payload, arranque, presupuestos) y de
[`benchmark-results.md`](benchmark-results.md) (simulación nativa y en wasm): esos dos siguen siendo la fuente de
sus mediciones y no se repiten acá. Este documento agrega mediciones de frame con la GPU del equipo anfitrión.
Las cifras del pase móvil corresponden a un **perfil emulado**, no a teléfonos físicos.
El perfil `--low-end` (CPU 6×) también es emulado: usa la GPU del anfitrión y no mide un teléfono.

## Cómo se midió

| Dato | Valor |
| --- | --- |
| Equipo | Apple M3, macOS, Chromium de Playwright **con ventana** (no headless) |
| Comando | `bun run build && bun run bench:frames --label <nombre> [--presets low,medium,high] [--seconds 20] [--soak 600] [--mobile] [--low-end]` |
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

`--mobile` ejecutaba vertical (390×844 CSS) y horizontal (844×390 CSS) a DPR de dispositivo **3**, con puntero táctil.
Desde el 24-12-2026 mide solo horizontal: en vertical la partida no corre ([ADR 0007](adr/0007-landscape-only-on-phones.md)).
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

## High a 60 Hz (T2/S6): diagnóstico y corrección

Chromium con ventana sobre Apple M3 (ANGLE/Metal), 1600×900 CSS, DPR de dispositivo 2,
20 s tras 3 s de calentamiento, mismo guion de práctica. Los comandos de navegador se corrieron
uno a la vez; el navegador de MCP permaneció abierto e inactivo en `about:blank`, sin WebGL.
`high60-before` midió `high` sin cambios; `high60-before-controls` midió `low,medium` en ese mismo build.
`high60-after` midió los tres presets con el build final. No se cambió el benchmark.

| Preset | FPS antes → después | rAF p50 / p95 / p99 antes (ms) | rAF p50 / p95 / p99 después (ms) | Canvas final antes → después |
| --- | --- | --- | --- | --- |
| low | 60.0 → 60.0 | 16.7 / 17.7 / 17.7 | 16.7 / 17.7 / 17.7 | 523×294 → 523×294 |
| medium | 60.0 → 60.0 | 16.7 / 17.7 / 17.7 | 16.7 / 17.7 / 17.7 | 979×551 → 979×551 |
| high | 49.1 → 60.0 | 16.7 / 33.7 / 50.5 | 16.7 / 17.7 / 17.7 | 1608×905 → 1496×841 |

**Diagnóstico antes de editar.** Una sonda de cliente registró, por `renderGame`, el cambio de escala,
el tiempo CPU de `applyAdaptiveScale`, los draws dentro de `shadowMap.render` y llamadas WebGL de
asignación multisample, resolve y enlace. En 984 frames hubo **0 reconstrucciones de sombras**
(0 draws y, por tanto, ningún costo de reconstrucción en la muestra), **0 enlaces de shader** y una
revisión de programas constante. Hubo uploads recurrentes en todos los frames, no una ráfaga coincidente
con los stalls. Cada frame tuvo dos `blitFramebuffer`: uno después de dibujar la escena y otro después
que bloom escribiera de nuevo sobre el target multisample.

- **18 cambios de escala**, con reasignación multisample en los 18; el frame de resize tomó **71.3 ms
  mediana CPU**, hasta **201.1 ms**. De 149 intervalos mayores de 25 ms entre entradas a `renderGame`,
  14 siguieron justo a un resize y **135** no. La reasignación explica los peores tirones, no la
  pérdida sostenida de vsync a mayor tamaño.
- Con escala fija de **0.60 (1.26 MP)** en el build original y todos los efectos, la sonda obtuvo
  **59.9 fps / 17.5 ms p95**. A **3.5 MP** fijos, aun omitiendo solo la suma final de bloom y su
  segundo resolve para el control, obtuvo **26.9 fps / 50.6 ms p95**. Estas pruebas aíslan el
  tamaño y el costo de los resolves mejor que un p95 de dos vsync por sí solo; no asignan un tiempo
  GPU limpio a cada shader. Las consultas GPU de la sonda incluyeron latencia en cola y no se usan
  como costo aislado de los pases.
- Poner solo el tope de 1.26 MP, con resolución adaptativa activa, no resultó robusto: una corrida
  de los tres presets todavía dio **50.4 fps / 33.8 ms p95** en `high`. El build final suma el mismo
  bloom (tres mips) dentro del grade, usando la textura ya resuelta y evitando un draw de pantalla
  completa y el segundo resolve. Conserva el grade completo, 4× MSAA de escena, el mapa de sombras
  2048² y la paleta. El costo visual aceptado es menor resolución en pantallas que exceden 1.26 MP;
  no cambia el HUD ni los controles táctiles, y la escala adaptativa sigue disponible.

**Repetibilidad.** `high60-after` cumplió los tres objetivos en la misma corrida. Las dos ejecuciones
adicionales del comando exacto `bun run bench:frames --label high60 --presets low,medium,high`
dieron **59.7 y 60.0 fps / 17.7 ms p95** en `high`, **60.0** en `low` y **59.7 y 59.5** en `medium`.
Por tanto, el umbral de `high` se reprodujo; no se demostró 60.0 exactos de `medium` en todas las
repeticiones. Su ruta y su presupuesto no cambiaron. Cero errores de consola o página en esas corridas.

## High a 60 Hz: verificación de la cola p99

Mismo Apple M3, Chromium con ventana, 1600×900 CSS, DPR 2, 20 s tras 3 s de calentamiento,
un benchmark activo a la vez; el navegador MCP quedó inactivo en `about:blank` sin WebGL.
`high-p99-a` (sin sonda, build anterior a este ajuste) dio **55.7 fps / 33.0 ms p95 / 34.3 ms p99**.
Con `test-results/high-tail-probe.mjs` se anotó cada intervalo del propio rAF del benchmark con
la escala y los eventos WebGL del frame anterior. Se contó como pérdida un intervalo > 25 ms.

| Muestra instrumentada en 1.26 MP | Intervalos rAF | Cambios de escala | Frames con reasignación MSAA | Intervalos > 25 ms | Justo después de resize | FPS / p95 / p99 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Build anterior (`high-p99-probe`) | 1202 | 0 | 0 | 12 | 0 | 59.4 / 17.7 / 18.3 |
| Solo resolve de color, control en el build anterior | 1221 | 0 | 0 | 5 | 0 | 59.8 / 17.7 / 17.7 |
| Resolve de color y grade sin adjunto de profundidad (`high-p99-sweep-126`) | 1197 | 0 | 0 | 2 | 0 | 59.9 / 17.6 / 17.7 |

Los 12 intervalos largos sin cambios de escala ni reasignaciones refutan que el resize explique esta cola.
Tampoco hubo draws de sombras ni enlaces de shaders dentro de esas muestras. La corrección elimina
la copia de profundidad que bloom y grade nunca leen y deja el target de grade sin profundidad.
El mundo sigue haciendo tests de profundidad con 4× MSAA; se mantienen el grade completo, los tres
mips de bloom, las sombras 2048² y la paleta. A tope de 1.26 MP, CPU `renderGame` p95/p99 pasó de
4.7/7.2 a 2.0/2.8 ms entre muestras instrumentadas. Es tiempo del frame completo, no costo GPU aislado.
No se cambió la ruta de resize: no hubo un frame de cambio de escala cuyo costo medir a 1.26 MP.

### Barrido de nitidez con el nuevo resolve

La sonda fijó el techo candidato antes del calentamiento, sin desactivar la escala adaptativa.
Los resultados de confirmación se midieron sin sonda, con el techo compilado en cada build.

| Techo | Canvas final | FPS | rAF p50 / p95 / p99 (ms) | Resizes / intervalos > 25 ms / justo después de resize | Decisión |
| --- | --- | ---: | --- | --- | --- |
| 1.26 MP | 1496×841 | 59.9 | 16.7 / 17.6 / 17.7 | 0 / 2 / 0 | Confirmó dos veces sin sonda |
| 1.8 MP | 1788×1006 | 60.0 | 16.7 / 17.7 / 17.7 | 0 / 0 / 0 | No confirmó: 55.7 y 58.2 fps, p99 34.4 y 33.5 ms |
| 2.4 MP | 2065×1161 | 51.0 | 16.7 / 33.6 / 49.0 | 16 / 162 / 10 | Falló antes de confirmar; 152 intervalos largos sin resize inmediatamente anterior |

Se conserva **1.26 MP**: el mayor techo que pasó también las dos corridas completas de
`bun run bench:frames --label high-final --presets low,medium,high` sin sonda.

| Preset | Corrida 1: FPS · p50 / p95 / p99 (ms) | Corrida 2: FPS · p50 / p95 / p99 (ms) |
| --- | --- | --- |
| low | 60.0 · 16.7 / 17.4 / 17.6 | 60.0 · 16.7 / 17.4 / 17.6 |
| medium | 60.0 · 16.7 / 17.2 / 17.6 | 60.0 · 16.7 / 17.4 / 17.6 |
| high | 60.0 · 16.7 / 17.4 / 17.6 | 60.0 · 16.7 / 17.2 / 17.6 |

Sin errores de consola ni página. Se cumple el límite p99 de 18.5 ms; un percentil por sí solo no
cuenta todos los frames perdidos. Los conteos de pérdidas de la sonda se reportan por separado.

## Detalle de superficies en Control (T3/S3, S6)

`surface-detail.spec.ts` proyecta al píxel las mismas regiones en metros en Chromium (1280×720,
`high`, sin HUD ni arma en las capturas de medición). Las diferencias de luma están en códigos
sRGB de 8 bits; la varianza está en códigos². Dos corridas previas a la implementación y la
corrida final dieron:

| Sonda | Antes | Después | Umbral |
| --- | ---: | ---: | ---: |
| Varianza del recorte de piso | 198.23–226.17 | 867.45 | > 350 |
| Varianza dentro del pasillo | 11.05–13.36 | 1408.00 | > 70 |
| Bordes de pintura del pasillo (salto ≥ 9) | 0.02–0.04% | 28.29% | > 6% |
| Contraste medio en la rejilla, transversal a las barras / paralelo | 1.07–1.19 / 0.66–0.67 | 15.05 / 1.23 | > 4 transversal y > 1.7× paralelo |
| Luma de los hombros menos el canal | 0.17–0.20 | 56.80 | > 4.5 |
| Bordes dentro del pilar (salto ≥ 9) | 11.55% | 25.94% | > 16% |
| Zonas detectadas (pasillo, rejilla, drenaje) | 0/3 | 3/3 | 3/3 |

Las pruebas de piso y pilar fallaron antes y pasaron después; los controles de draws y
`premium.spec.ts` pasaron en ambos builds. El piso se pinta con el atlas de decals existente
(1024×512, sin texturas adicionales) y las manchas usan la atmósfera existente. La chapa, el
registro, los conductos y el LED del pilar van a los lotes PBR/emisivo existentes. El costo neto
en el mismo encuadre de la prueba fue **0 draws, +172 triángulos en régimen** y **+312** en el
primer frame con sombras de `medium`/`high`. Los draws iniciales/en régimen no cambiaron:
`low` 15/15 (límite 20), `medium` 25/22 (30), `high` 28/25 (60).

`bun run bench:frames --label surface-detail --presets low,medium,high`, Apple M3 con ANGLE/Metal,
Chromium con ventana, 1600×900 CSS a DPR 2, 20 s por preset tras calentar; cero errores de consola
o página. Draws y triángulos corresponden al último frame del guion, no al encuadre fijo de arriba.

| Preset | Canvas final | FPS | rAF p50 / p95 / p99 (ms) | CPU render p50 / p95 / p99 (ms) | Draws | Triángulos |
| --- | --- | ---: | --- | --- | ---: | ---: |
| low | 523×294 | 60.0 | 16.7 / 18.2 / 18.6 | 1.0 / 1.4 / 1.6 | 16 | 50 252 |
| medium | 979×551 | 60.0 | 16.7 / 18.0 / 18.6 | 0.4 / 1.6 / 1.8 | 22 | 50 255 |
| high | 1496×841 | 60.0 | 16.7 / 18.1 / 18.5 | 0.4 / 1.6 / 1.7 | 25 | 50 146 |

`high` pasó el límite de 59.6 fps y quedó justo en el máximo de 18.5 ms p99. No se reprodujeron
los 17.6 ms p99 de la medición histórica; esta corrida no aísla el tiempo GPU de los detalles.
No se tocaron presets, resolución adaptativa ni postprocesado.

## Gama baja emulada

Medido el 24-11-2026 en Apple M3, macOS, Chromium 141.0.7390.37 con ventana y pantalla de 60 Hz.
GPU del anfitrión: `ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)`.
**No se midió ningún teléfono.** `--low-end` reutiliza el camino de `--mobile`: vertical 390×844 CSS y
horizontal 844×390 CSS, DPR de dispositivo 3, puntero táctil, práctica en sector 1 con semilla fija,
zigzag W + A/D y disparo sostenido. CDP (`Emulation.setCPUThrottlingRate`) aplica **6×** solo a los 20 s
de muestra, después de 3 s de calentamiento. La ralentización es de CPU de Chromium; la GPU, el driver,
Safari, la temperatura y la batería siguen siendo los del anfitrión.

```sh
bun run bench:frames --label low-end-6x --presets low,medium --low-end
```

Piso declarado para este perfil emulado, en `low` y en `medium`, en las dos orientaciones: **al menos
30 fps** y rAF p95 **≤ 33 ms**. Las cuatro filas lo superan (59.5–59.7 fps, p95 17.6 ms). No se bajó el
presupuesto de píxeles, el conteo de partículas, el bloom ni el grade, y no se tocó la ruta de escritorio
`high` ni su techo de 1.26 MP. El JSON está en `test-results/frames-low-end-6x.json`.

| Perfil emulado | Preset | Drawing buffer | fps | rAF p50 / p95 / p99 (ms) | CPU `renderGame` p50 / p95 / p99 (ms) | Draw calls | Triángulos | Target composer est. (MiB) |
| --- | --- | --- | ---: | --- | --- | ---: | ---: | ---: |
| Vertical, CPU 6× | low | 266×577 | 59.5 | 16.7 / 17.6 / 17.7 | 3.6 / 5.3 / 6.8 | 14 | 50 134 | 0 |
| Vertical, CPU 6× | medium | 499×1081 | 59.5 | 16.7 / 17.6 / 17.7 | 4.2 / 7.0 / 9.0 | 22 | 50 145 | 14.28 |
| Horizontal, CPU 6× | low | 577×266 | 59.7 | 16.7 / 17.6 / 17.7 | 2.9 / 4.1 / 4.6 | 15 | 50 136 | 0 |
| Horizontal, CPU 6× | medium | 1081×499 | 59.5 | 16.7 / 17.6 / 17.7 | 5.4 / 7.5 / 8.9 | 21 | 50 141 | 14.28 |

Cero errores de consola o página. Draws, triángulos y tamaños son del último frame, no percentiles.
La columna MiB estima un target de escena (color HalfFloat + profundidad × muestras), no la VRAM total.
`medium` conserva 4× MSAA; `low` no usa composer. Estas cifras no son de hardware móvil: en este
anfitrión la CPU de `renderGame` a 6× sigue muy por debajo de un frame de 16.7 ms, así que el vsync no
se suelta. Eso defiende el piso en el perfil emulado; no dice que un teléfono flojo lo sostenga.

### Escritorio, mismo build, sin throttling

Confirmación de que la ruta de escritorio no se movió. Mismo equipo, Chromium con ventana, 1600×900 CSS,
DPR de dispositivo 2, CPU 1×, 20 s tras 3 s de calentamiento. No hubo cambios de renderer ni de
presupuestos entre las dos corridas.

```sh
bun run bench:frames --label desktop-still-60 --presets low,medium,high
```

| Preset | Drawing buffer | fps | rAF p50 / p95 / p99 (ms) | CPU `renderGame` p50 / p95 / p99 (ms) | Draw calls | Triángulos | Target composer est. (MiB) |
| --- | --- | ---: | --- | --- | ---: | ---: | ---: |
| low | 523×294 | 60.0 | 16.7 / 17.7 / 17.7 | 0.5 / 1.7 / 2.0 | 15 | 50 248 | 0 |
| medium | 979×551 | 59.4 | 16.7 / 17.7 / 17.8 | 0.6 / 1.1 / 1.9 | 21 | 50 045 | 14.28 |
| high | 1496×841 | 59.8 | 16.7 / 17.7 / 17.8 | 1.8 / 2.7 / 3.7 | 24 | 50 144 | 57.68 |

Los tres sostienen el vsync de 60 Hz: p50 16.7 ms y p95 17.7 ms. El fps de `medium` (59.4) y `high`
(59.8) no es 60.0 exacto; es el conteo de callbacks en la ventana de 20 s, del mismo orden que las
repeticiones históricas de `medium` (59.5–60.0). No se atribuye a un cambio de ruta: esta corrida no
editó presets, presupuesto de píxeles ni postprocesado. Cero errores de consola o página. JSON:
`test-results/frames-desktop-still-60.json`.

## Grade con output plegado (S3/S6)

El grade había sumado un quad de pantalla completa sobre los seis previos, y el frame de combate
de `medium` (4 robots, halo y mira, refresco de sombras) medía 31 draws contra un techo de 30.
No se subió el presupuesto. `CinematicGrade` aplica el grade en HDR lineal y, en el mismo shader,
la cola de `OutputShader` (tone map ACES y transferencia sRGB). El pase termina en pantalla
(`renderToScreen`) y no intercambia buffers, así que la escena sigue en el target 4× MSAA.
`low` en auto sigue directo al canvas, sin grade y sin composer. Bloom forzado en `low` conserva
`OutputPass` porque no hay grade donde plegarlo.

Cadena: `low` auto, ninguna. `medium` con bloom: `RenderPass → UnrealBloomPass (1 mip) → CinematicGrade`.
`high`: `RenderPass → BloomTexturePass (3 mips) → CinematicGrade`.

Equivalencia medida en el mismo encuadre plano de `grade.spec.ts`, antes y después, Chromium headless.
Centro 16×16, luminancia lineal. `medium`, `low` y el lift de negro coinciden al código sRGB.
El centro de `high` (con grano) se movió 0.000033 de luminancia lineal, 0.012 códigos en la media
del parche: el intermedio HalfFloat desaparece y el grano cuantiza distinto. La varianza del parche
plano de `medium` sigue en 0; no apareció banding. El split-tone y los tokens de estado no se
movieron (shift 0). `premium.spec.ts` (13) pasó, incluida la puerta de paleta.

`bun run bench:frames --label fold-output --presets low,medium,high`, Apple M3, Chromium con ventana,
ANGLE/Metal, 1600×900 CSS, DPR 2, 20 s tras 3 s de calentamiento. Cero errores. JSON:
`test-results/frames-fold-output.json`.

| Preset | Canvas | fps | rAF p50 / p95 / p99 (ms) | CPU `renderGame` p50 / p95 / p99 (ms) | Draws | Triángulos | Target est. (MiB) |
| --- | --- | ---: | --- | --- | ---: | ---: | ---: |
| low | 523×294 | 60 | 16.7 / 17.5 / 17.6 | 0.4 / 1.2 / 1.3 | 14 | 50 134 | 0 |
| medium | 979×551 | 60 | 16.7 / 17.4 / 17.7 | 0.8 / 1.5 / 1.6 | 21 | 50 142 | 14.28 |
| high | 1496×841 | 60 | 16.7 / 17.4 / 17.7 | 0.7 / 1.6 / 1.7 | 24 | 50 257 | 57.68 |

Los tres quedan bajo p99 18.5 ms. Los draws de esa tabla son el último frame del guion de práctica,
no el frame de 4 robots. Ese frame, en `grounding.spec.ts`, pasó de 31 a 30/30 (frío y caliente).

## Modelos horneados y luz por sector (24-12-2026)

Rama `feat/blender-models`. Mismo guion de práctica, Apple M3, Chromium 158 **con ventana**, 20 s tras 3 s de
calentamiento. Cero errores.

| Perfil | Preset | Canvas | fps | rAF p50 / p95 / p99 (ms) | CPU `renderGame` p50 / p95 / p99 (ms) | Draws | Triángulos |
| --- | --- | --- | ---: | --- | --- | ---: | ---: |
| Escritorio 1600×900, DPR 2, **antes** | low | 523×294 | 60 | 16.7 / 18.6 / 18.7 | 1.0 / 1.2 / 1.3 | 16 | 50 250 |
| Escritorio 1600×900, DPR 2, **antes** | medium | 979×551 | 60 | 16.7 / 18.6 / 18.7 | 1.3 / 1.6 / 1.7 | 19 | 50 042 |
| Escritorio 1600×900, DPR 2, **antes** | high | 1577×887 | 60 | 16.7 / 18.6 / 18.7 | 1.4 / 1.6 / 1.7 | 22 | 50 045 |
| Escritorio 1600×900, DPR 2 | low | 523×294 | 60 | 16.7 / 18.6 / 18.7 | 1.1 / 1.3 / 1.5 | 15 | 55 322 |
| Escritorio 1600×900, DPR 2 | medium | 979×551 | 60 | 16.7 / 18.6 / 18.7 | 1.3 / 1.6 / 1.7 | 20 | 55 214 |
| Escritorio 1600×900, DPR 2 | high | 1577×887 | 60 | 16.7 / 18.6 / 18.7 | 1.3 / 1.6 / 1.7 | 22 | 55 119 |
| Móvil emulado 844×390, DPR 3, CPU 4× | low | 577×266 | 60 | 16.7 / 18.5 / 18.7 | 0.5 / 1.2 / 1.5 | 14 | 55 208 |
| Móvil emulado 844×390, DPR 3, CPU 4× | medium | 1081×499 | 60 | 16.7 / 18.5 / 18.7 | 0.8 / 1.4 / 1.8 | 20 | 55 214 |
| Móvil emulado 844×390, DPR 3, CPU 4× | high | 1477×682 | 60 | 16.7 / 18.6 / 18.7 | 0.9 / 1.4 / 2.1 | 23 | 55 217 |

El p95 y el p99 pasan por unas décimas el objetivo del presupuesto (18.0 y 18.5 ms) **también en la versión anterior**,
medida el mismo día: es la variación de esta versión de Chromium y macOS, no del render.

El vsync esconde el costo, así que se midió aparte el cuadro completo esperando a la GPU con `readPixels`: el mínimo de
12 tandas de 30 cuadros, con las dos versiones intercaladas varias veces. Un cuadro cuesta más que antes:

| Preset | Antes (ms) | Ahora (ms) | Draws | Triángulos con 6 robots |
| --- | --- | --- | --- | --- |
| low | 0.7 a 1.0 | 1.1 a 1.4 | 18 → 18-19 | 49-57 k → 62-95 k |
| medium | 1.9 a 2.2 | 2.5 a 2.9 | 24 → 24-25 | igual |
| high | 3.0 a 3.8 | 4.5 a 5.1 | 27 → 27-28 | igual |

Los rangos son por sector y toman el menor valor visto entre todas las rondas. En este equipo el reloj de la GPU mueve la
mediana hasta tres veces entre corridas idénticas, y alguna ronda completa salió alta (hasta 9 ms en `high`): sirven para
comparar las dos versiones, no como garantía de tiempo por cuadro. La luz del fogonazo cuesta 0,13 ms en `high`.

**Descarga.** El chunk del renderer pasa de 57 a 341 kB con gzip porque lleva la geometría. Se suman 2,2 MB de atlas y unos
100 kB de luz por sector, que se piden después de que el menú responde. En teléfonos los atlas se achican a 1024 al cargarlos:
las tres familias bajan de unos 120 MB de memoria de video a 40.

**No se midió ningún teléfono ni una GPU integrada.** El margen que queda en un M3 no dice cuánto queda en un equipo modesto;
ahí decide la calidad automática.

## Pendiente

- Medir a 120 Hz: el criterio de subida de `auto` cambia (los frames de 8.3 ms ya cumplen el umbral viejo de 12 ms).
- Medir `high` con 4× MSAA en una GPU integrada.
- Una partida de Overflow larga en el soak (más enemigos, más partículas).
- Tiempo de GPU real con `EXT_disjoint_timer_query_webgl2` si el navegador lo expone.

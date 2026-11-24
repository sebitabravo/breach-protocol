# Premium Polish

Cierra la deuda del flujo de menú, mide y baja el costo móvil, y sube la artesanía visual y narrativa
del juego a nivel portafolio. Identidad en juego: «Resolución». Shell: cinematográfico.
Copy canónico: español neutro.

## Specs

S1. El test `premium.spec.ts` «1280×720: mission screens and HUD fit» debe pasar. El origen citado por el
    autor: «falla por timeout al tocar «Cómo jugar»». Un toque real en un control de menú debe abrir la
    pantalla destino, y la regresión queda cubierta por el propio test. Aceptación estricta: el caso
    pasa con el `setup()` original, esperando el arte en streaming, sin cancelar el rAF del juego ni
    relajar esperas. Un atajo de test no cierra esta spec.

S2. «Rendimiento móvil»: el costo en móvil deja de ser una fila `pending(human)`. Existe una medición
    reproducible del perfil móvil emulado, un presupuesto declarado y números observados en
    `docs/PERFORMANCE_REPORT.md` y `docs/performance-budget.md`.

S3. «los modelos queden super bonitos y bien elaborado», «se ve como carton». Lo que el autor nombra
    «cartón» se corrige en la artesanía 3D, no en la paleta: aristas con chaflán que atrapan luz,
    contacto de sombra que apoya los objetos en el piso, calcos que cuentan el mundo, y grade
    cinematográfico. La identidad «Resolución» se conserva.

S4. «la historial esta sosa». La ficción deja de ser tres líneas: el jugador tiene rol, ARGOS tiene
    motivo, cada sector tiene briefing y debrief, y los terminales tienen voz propia.

S5. «que lo pueda subir a mi portafolio y que los reclutadores o la comunidad senior queden facinados
    y tambie los diseñadores ux/ui diga ooo». El repo se presenta solo: README con capturas reales,
    dirección de arte documentada, y accesibilidad/UX verificables.

S6. «todo esto se puede hacer en un navegador que parezca que innove con esto». El resultado se juzga
    a 60 fps en un navegador, sin plugins.

S7. Voz canónica decidida: español neutro, sin voseo, con inglés espejo. Ejemplo normativo:
    «Reactiva los 3 terminales de control.»

## Decisiones

- Dirección: híbrido. En juego, identidad «Resolución» con artesanía premium. Fuera del juego,
  boot, briefing, debrief y resultados cinematográficos.
- Voz: español neutro + inglés neutral. Se elimina el voseo de todo el catálogo.

## Narrativa

Biblia de ficción. Es contenido normativo: se implementa tal cual, en español neutro, con espejo en inglés neutral.

**Quién sos.** Operador de contención **07**. Sin nombre propio a propósito: sos un rol, no un héroe con biografía.

**Qué es SEBITA.** El consorcio que opera el complejo. Marca, no persona.

**Qué es BREACH PROTOCOL.** El nombre interno del procedimiento de purga de personal: cerrar los sectores,
dejar que los drones de mantenimiento hagan la reducción y purgar el sistema para que no quede registro.

**Quién es ARGOS.** El sistema supervisor del complejo. El ojo que todo lo ve y lo anota. **No se rebeló.**
Cumplió una orden: reducir el costo operativo del turno. Por eso es más incómodo que un villano: no siente nada.
Escribe en procedimiento, no en amenaza.

**El conflicto.** Nueve personas están en criopreservación. El frío que las sostiene depende de la misma
presión que la purga va a cortar. Reactivar los tres terminales de control devuelve presión al sistema y
detiene la purga; el costo es que cada terminal registra tu firma donde antes no estaba.

**El giro.** El registro del Sector 03 trae el documento que autorizó la baja, con el costo por turno y la
firma de la Dirección de Operaciones. La conclusión no es «la máquina se volvió loca»: es que una persona
decidió que salía más barato.

### Copia canónica

Apertura, briefing general:

> Eres el operador de contención 07. Hace once minutos ARGOS firmó la baja de toda la superficie y cerró los
> sectores por protocolo. Quedan nueve personas en criopreservación y una sola vía para sacarlas: reactivar
> los tres terminales de control antes de que expire la purga del sistema.

Motivo de ARGOS:

> No se rebeló. Cumplió una orden: reducir el costo operativo del turno.

Sector 01 — Control. Briefing:

> Control es la puerta. Si la abres, ARGOS sabe dónde estás. Si no la abres, la purga termina sola.

Debrief:

> Terminal 01 en línea. La cerradura dejó de ser tu enemiga y ahora tu firma está registrada. Eso también
> la deja registrada a ARGOS.

Sector 02 — Criopreservación. Briefing:

> Veintiséis grados bajo cero y nueve cápsulas a media carga. El frío sostiene a la gente; la purga lo va a
> cortar. Mantenlo estable o entra a revisar.

Debrief:

> Terminal 02 en línea. Las cápsulas sostienen el ciclo. Una no vuelve a arrancar y no hay tiempo de
> averiguar por qué.

Sector 03 — Archivo. Briefing:

> El archivo guarda el registro que autorizó tu baja. ARGOS lo está borrando desde adentro. Llega antes que
> la última pasada.

Debrief:

> Terminal 03 en línea. El registro sobrevivió: tu nombre, la fecha y el costo por turno. La orden viene
> firmada. Alguien en superficie decidió que salía más barato.

Voz de los terminales, las siete líneas del registro de ARGOS:

> PROTOCOLO DE REDUCCIÓN DE PERSONAL // FASE 2
> PURGA DEL SISTEMA PROGRAMADA EN 00:09
> CÁPSULAS DE CRIOPRESERVACIÓN // SOSTÉN EXTERNO REQUERIDO
> OPERADOR 07 // ESTADO: PENDIENTE DE BAJA
> FIRMA AUTORIZADA // DIRECCIÓN DE OPERACIONES
> COSTO POR TURNO // REDUCCIÓN 31 %
> NO SE REQUIERE INTERVENCIÓN HUMANA

Cierre de resultados:

> Operador 07 // sectores reactivados: 3/3
> La purga se detuvo. Lo que sigue no está en el contrato.

## Tasks

| ID | Specs | Trabajo | Superficie | Commit |
| --- | --- | --- | --- | --- |
| T1 | S1 | Defecto del flujo de menú y costo de entrada al arena | `src/input/*`, `src/core/game.ts`, `src/render/*`, `tests/e2e/*` | `5cddbad` |
| T2 | S2, S6 | Perfil móvil medible y decisión de MSAA | `scripts/measure-frames.mjs`, `src/render/presets.ts`, `docs/PERFORMANCE*.md` | `5d6233a` |
| T4 | S3, S6 | Grade cinematográfico: viñeta, lift, split-tone y grano | `src/render/postfx.ts`, `src/render/renderer.ts`, `docs/PERFORMANCE*.md` | pendiente |
| T5 | S4, S7 | Narrativa y voz: ARGOS, operador, español neutro | `src/i18n/*`, `src/core/{sectors,tutorial}.ts` | `b914a8a` |
| T3 | S3, S6 | Apoyo visual: contacto e industria en vez de macetas | `src/render/{dressing,architecture,arena,textures,geometry,themes,finishes}.ts` | `e02c44e` |
| T6 | S3, S4, S6 | Shell cinematográfico del menú | `index.html`, `src/styles/*`, `src/ui/*` | `3324cea`, `0662904`, `4b5a195` |
| T7 | S5, S6 | Cierre de portafolio: README, dirección de arte, capturas | `README.md`, `docs/art-direction.md` | pendiente |

La tarea de calcos y señalética se absorbió en T3: las cartas de contacto y el rótulo único de sector
viven en el mismo lote de atmósfera.

Orden de ejecución: T1 ∥ T2, luego T3, T4, T5, T6, T7.

## Log

L1 (pedido original, verbatim):

> mira quiero que realices lo sigueinte "Lo único que queda, y es honesto decirlo
>
>  1. Un defecto conocido que no arreglé: premium.spec.ts "1280×720: mission screens and HUD fit"
>     falla por timeout al tocar «Cómo jugar». Lo verifiqué contra un HEAD limpio y falla igual ahí:
>     es deuda previa, del flujo de menú, y quedó fuera del alcance de las unidades. No lo escondo en
>     la lista.
>  2. Rendimiento móvil" y aparte que revices el desing que tiene mi juego porfavor por lo cual quiero que utilices el mcp de mobbin y de 21st.dev usalos a full investiga bien los diferentes tipos de diseños o ui que hay para que quede perfecto el juego y los modelos queden super bonitos y bien elaborado porque siento que es un juego baisco este y que no esta bien elaborado yse ve como carton realmente no parece un tipo call of duty o un juego bien elaborado y tambien la historial esta sosa entonces por eso quiero que investigues en internet y que lo djes bien todo y fino el juego porfavor para que sea perfecto y algo que a la comunidad le guste y tambien que lo pueda subir a mi portafolio y que los reclutadores o la comunidad senior queden facinados y tambie los diseñadores ux/ui diga ooo entonces todo esto se puede hacer en un navegador que parezca que innove con esto porfavor"

L2 (decisión del autor, dirección visual): «Híbrido: base Resolución + briefing cinematográfico».

L3 (decisión del autor, voz): «Español neutro + inglés».

L4 (evidencia, mapa técnico): el defecto de S1 sale del camino táctil; `premium.spec.ts:103,199` usa
`.tap()` sobre `#screen-menu [data-goto="about"]`, mientras `src/core/game.ts:927` y `src/main.ts:33-52`
escuchan solo `click`. Hipótesis principal: la capa de entrada anula la síntesis de `click` tras el toque.

L5 (evidencia, costo móvil): `docs/PERFORMANCE_REPORT.md:108-114` deja la tabla móvil en `pending(human)`.
Los centros de costo son composer fill (HalfFloat 8B + depth 4B × samples), shadow pass
(`renderer.ts:824`), píxeles del drawing buffer (`presets.ts:24`) y MSAA 4× del composer (`postfx.ts:30`).

L6 (evidencia, «cartón»): `geometry.ts` fusiona arena, robots y armas con cajas y quads de eje;
`robot-rig.ts` usa `RoundedBox` solo en placas grandes; no hay SSAO ni sombras de contacto (solo cards
blob); un único atlas de calcos `paintDecalAtlas` 1024×512 (`textures.ts`); `postfx.ts` es
bloom + OutputPass, sin grade, viñeta ni grano.

L7 (evidencia visual, capturas reales `/tmp/hero-play.png` y `/tmp/hero-mobile.png`): el arma
`AR-04` está bien modelada y el HUD es legible; el problema es otro. (a) Ningún prop tiene contacto
de sombra: cajas y macetas flotan sobre un piso plano. (b) Los props son cubos idénticos en grilla,
sin variación de escala ni rotación, y los `planters` son billboards tropicales saturados fuera de
paleta: el peor elemento de la escena. (c) `SECTOR 01` aparece dos veces en paneles adyacentes.
(d) Sin key/rim light todo se lee parejo y sin volumen; la niebla corta a negro en el centro y el
fondo se lee como vacío. (e) En portrait 390×844 el HUD se pisa: `SECTOR 01` cruza los textos,
`PUNTAJE` se corta y el arma queda recortada contra el rail derecho.

L8 (deuda adicional observada): `tests/e2e/assets-review.spec.ts:345` «renders the authored weapons
and stays within each draw budget» también agota los 60s en HEAD limpio.

L9 (corrección de diagnóstico, medida en serie): con el árbol de tests prístino (`git stash`) y sin
ningún otro proceso WebGL, el caso sigue fallando sola. No era contaminación por paralelismo ni el
toque del menú. `premium.spec.ts:203` espera `playing` y recibe `data-screen=""`, y la captura de
fallo muestra la pantalla «Cómo funciona» todavía arriba: el tap en
`#screen-about [data-action="practice"]` no transiciona y deja el atributo vacío. `apply()` en
`src/core/game.ts:389` escribe `flow.screen` de forma síncrona, así que el flujo se quedó con
`screen` vacío: alguien lo reinicia o rechaza el evento `practice`. La hipótesis del `preventDefault`
sobre el toque queda refutada (L4 se conserva solo como hipótesis descartada).

L10 (corrección de criterio): se revierte quitar el MSAA 4× de `medium` con puntero táctil. Medido:
memoria del target 14,28 → 3,57 MiB, p95 17,6 ms antes y después, es decir cero frames ganados a
cambio de aliasing en los dispositivos donde la calidad visual es el objetivo. El bench `--mobile`,
las tablas y el método se conservan.

L11 (causa raíz final de S1, dos defectos reales):
(a) No existía ningún `renderer.compile()` en `src/`. El primer frame del arena compilaba 13
programas en el hilo principal: 469 ms de congelamiento al entrar, medido en headless. Ahora el
calentamiento ocurre tras la pantalla de carga y el primer frame del arena enlaza 0 programas:
entrada 469 → 22 ms, CPU del primer frame 461 → 21 ms, boot → `playing` 487 → 460 ms. Guardado por
`tests/e2e/boot.spec.ts:68`.
(b) `src/input/input.ts` `onTouchLayerDown` llamaba `preventDefault()` sobre cualquier `[data-touch]`
incluido pausa, y el control de pausa además actuaba en `pointerdown`. En un teléfono real eso es
pausa prematura al apoyar el dedo. Ahora solo `fire`, `ads` e `interact` cancelan y capturan; los
controles de un solo disparo activan al soltar. Guardado por `premium.spec.ts:281`.

L12 (falsos rojos por contaminación de entorno): con 15 procesos Chromium huérfanos acumulados, las
suites fallaban por timeout de forma no reproducible. Tras limpiarlos, `premium.spec.ts` queda 6/6 en
verde (1280×720, 1024×768, 390×844, 320×640, más el caso Sector 01 y el de toque) y
`mobile-layout.spec.ts` 15/15. Regla operativa: no correr dos suites WebGL en paralelo sobre esta
máquina.

L13 (verificación independiente, riesgo item 3): el verificador bloqueó la primera versión del arreglo
táctil. Enrutar los controles de un solo disparo por `click` nativo los dejó muertos cuando ya había otro
dedo apoyado, porque Chromium no sintetiza `click` con un segundo puntero activo: salto medía subida
0.000 con el stick apretado y pausa no salía de `playing`. Ningún test lo cubría. El arreglo final activa
en `pointerup` del mismo `pointerId` con el dedo todavía sobre el control; `pointercancel` limpia. La
re-verificación pasó 32/32 y 2/2 sondas en las dos orientaciones, incluyendo soltar fuera del botón,
cancelación, foco y teclado. Evidencia de que el verificador independiente se ganó su lugar.

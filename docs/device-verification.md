# Verificación en un teléfono físico

Una persona, un teléfono, unos minutos de juego. El paso 8 es el único que pide una computadora ya conectada.

## Barra

El repo ya mide dos números. Esta prueba usa los dos, sin mezclarlos.

- Tiers de escritorio: objetivo **60 fps**. Eso ya está medido en una GPU de escritorio. No es la barra de este teléfono.
- Piso de esta prueba, el mismo que el perfil de gama baja a CPU **6×**: **≥ 30 fps** y rAF p95 **≤ 33 ms**.

Pasa solo si el panel sostiene ese piso durante el checklist y los ocho pasos terminan jugables: sin entrada trabada (al soltar, el jugador no sigue moviéndose ni disparando) y sin pantalla trabada (ningún aviso a pantalla completa se queda; si hay pausa, **Continuar ▸** vuelve al juego). Un teléfono bajo 60 fps pasa si sostiene el piso. Anota el fps real igual.

## Los números commiteados no son mediciones de un dispositivo

Los números de 4× y de 6× que están en el repo son emulación: Chromium con ventana sobre una GPU de escritorio (Apple M3, ANGLE/Metal) con la CPU ralentizada por CDP. No se midió ningún teléfono. La ralentización no cambia la GPU del anfitrión. No copies esas filas en la tabla de abajo. Viven en [el informe](PERFORMANCE_REPORT.md) (perfil `--mobile` y sección «Gama baja emulada») y en [el presupuesto](performance-budget.md).

## Abrir

En la computadora, con el repo ya construido (`bun install`, `bun run build:wasm`):

```sh
bun run dev -- --host
```

El teléfono en la misma red Wi-Fi. Abre la URL de red que imprime Astro, con la query exacta `/?dev=1`. Ejemplo: `http://192.168.1.20:5173/?dev=1`.

Toca **Jugar**. Tiene que verse el panel **ENGINEERING MODE**. Si no está, la query no es `dev=1`.

## Qué leer del panel

Léelo durante el checklist, no en el arranque.

| Qué anotar | Dónde |
| --- | --- |
| fps suavizado | `#eng-fps` |
| percentil de frametime (rAF p95, en ms) | `#eng-p95` |
| draw calls | `#eng-calls` |
| preset | `#eng-quality` |
| dpr | `#eng-dpr` |

La resolución de render no es el tamaño CSS del teléfono ni el rótulo `dpr`. Es el drawing buffer del canvas `#gl`: sus atributos `width` y `height`. El panel no imprime esos píxeles. No los calcules multiplicando el viewport por el dpr: el presupuesto de píxeles puede dejar el buffer por debajo. Con el inspector del paso 8 ya abierto, pega esto una vez a mitad del checklist y anota la línea:

```js
const canvas = document.querySelector('#gl');
const text = (id) => document.querySelector(id)?.textContent;
console.log({
  render: `${canvas.width}×${canvas.height}`,
  fps: text('#eng-fps'),
  p95: text('#eng-p95'),
  draws: text('#eng-calls'),
  quality: text('#eng-quality'),
  dpr: text('#eng-dpr'),
});
```

Sin inspector, lee fps, p95 y draws en el panel del teléfono. La resolución espera al paso 8. No la inventes.

## Térmico, antes y después

Antes de tocar **Jugar**, y otra vez al cerrar el checklist, antes de que el teléfono se enfríe:

1. Porcentaje de batería del status bar, y si está cargando.
2. Dorso, centro, dos segundos. Una sola palabra: `frío`, `tibio` o `caliente`.
3. Si el sistema muestra un aviso de temperatura o de rendimiento limitado, anota `limitado` y el texto del aviso, en vez de la palabra.
4. iOS: Ajustes → Batería. Anota si Ahorro de batería está activo. No lo cambies durante la prueba.
5. Android, solo si el cable del paso 8 ya está conectado:

```sh
adb shell dumpsys thermalservice
```

Anota `mThermalStatus`: 0 none, 1 light, 2 moderate, 3 severe, 4 critical, 5 emergency, 6 shutdown. Si no hay adb, bastan los pasos 1 a 3.

## Checklist

Al soltar, el jugador queda quieto y sin disparar. La partida sigue en juego, o en pausa y **Continuar ▸** vuelve a juego.

1. **Dos dedos: mover y disparar.** Pulgar izquierdo en el stick, pulgar derecho en **Disparar**, dos segundos. Suelta los dos.
2. **Mover y saltar.** Stick presionado, toca **Saltar**. Hay salto, y el movimiento dura solo mientras el stick sigue presionado. Suelta el stick.
3. **Pausa mientras te mueves.** Stick presionado, toca **Pausa**. La simulación se detiene. **Continuar ▸**. El jugador no sigue deslizándose.
4. **Cambiar de arma mientras te mueves.** Stick presionado, toca **Cambiar arma**. El HUD pasa de PB-01 a AR-04. Suelta el stick: el movimiento para y el arma no vuelve sola.
5. **Recargar mientras te mueves.** Stick presionado, toca **Recargar**. La recarga empieza. Suelta el stick: el movimiento para. La recarga puede terminar sola.
6. **Girar a mitad de partida.** Con el stick presionado, gira el teléfono. Al soltar no queda movimiento ni disparo pegado, y el canvas ocupa la orientación nueva.
7. **Fondo y primer plano.** Con el stick presionado, cambia de app o bloquea un segundo y vuelve. Esperado: pausa. No una pantalla en blanco ni «Gráficos interrumpidos». **Continuar ▸**. Quieto, sin disparar.
8. **Pérdida de contexto forzada.** Pide la computadora del paso de lectura. Android: Chrome de la computadora → `chrome://inspect` → la pestaña del teléfono → consola. iOS: en el teléfono, Ajustes → Safari → Avanzado → Inspector web; en la Mac, Safari → Desarrollo → el teléfono → la página → consola. Pega:

```js
const canvas = document.querySelector('#gl');
const gl = canvas.getContext('webgl2');
const ext = gl.getExtension('WEBGL_lose_context');
ext.loseContext();
setTimeout(() => ext.restoreContext(), 1200);
```

Esperado: «Gráficos interrumpidos», pausa, el aviso se va al restaurar, sigues en pausa, **Continuar ▸** vuelve a juego, sin movimiento ni disparo pegado. Sin este paso la verificación no está completa.

## Tabla

Una pantalla. No pegues aquí los números del informe.

| Campo | Valor |
| --- | --- |
| Dispositivo | |
| OS | |
| Navegador | |
| Preset (`#eng-quality`) | |
| Resolución de render (`#gl` width×height) | |
| fps (`#eng-fps`) | |
| rAF p95 ms (`#eng-p95`) | |
| Draw calls (`#eng-calls`) | |
| Térmico antes | |
| Térmico después | |
| Batería antes → después | |
| Entrada trabada | no |
| Pantalla trabada | no |
| Veredicto | pasa / no pasa |

**Pasa** si fps ≥ 30, p95 ≤ 33 ms, los ocho pasos terminan jugables y la resolución es la del canvas. **No pasa** si falta el piso, falta un paso, o queda entrada o pantalla trabada.

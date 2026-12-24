# ADR 0009 — Astro y Vite+ para el frontend

- Estado: aceptado
- Fecha: 2026-12-24

## Contexto

El shell era un `index.html` de 723 líneas compilado con Vite 7. El sitio principal, `sebita.dev`, ya usa Astro 7.
Se decidió usar Astro, Bun y Vite+ en el frontend del juego y dejar Rust en la simulación y el backend.

## Decisión

- **Astro genera la página.** `src/pages/index.astro` reemplaza a `index.html`. La salida es estática, sin adaptador ni
  islas: Astro no agrega JavaScript propio al navegador.
- **El marcado vive en componentes.** Cada pantalla está en `src/components/screens/`, las capas de la partida en
  `src/components/game/` y los campos reutilizables en `src/components/ui/`. El texto sale del catálogo de i18n con
  `t()`: antes estaba copiado en el HTML y 13 de 216 textos ya no coincidían.
- **La lógica sigue en `.ts`.** Un `.astro` se ejecuta al compilar y produce HTML. El renderer, la entrada, el audio y
  el HUD corren en cada cuadro dentro del navegador, y los tests los importan como módulos.
- **Vite+ aporta el toolchain.** `vite` apunta a `@voidzero-dev/vite-plus-core` con `overrides`, y Vitest usa la versión
  que trae `vite-plus`. Los tests corren con `vp test`.
- **Astro se ejecuta con `vp exec astro`.** `vp dev` y `vp build` arrancan Vite, no Astro. `vp dev` queda solo para el
  laboratorio de render (`bun run lab`).
- **Bun** sigue como gestor de paquetes y ejecutor de scripts.
- **El juego no cambia.** Three.js, el HUD en DOM y el núcleo Rust/WASM son los mismos.

## Restricciones que fija `astro.config.mjs`

| Ajuste | Motivo |
| --- | --- |
| `assetsInlineLimit: 0`, `inlineStylesheets: 'never'` | La CSP de `vercel.json` no admite scripts en línea y Astro incrusta los pequeños |
| `build.assets: 'assets'` | Las reglas de caché de `vercel.json` apuntan a `/assets/`, no a `/_astro/` |
| `compressHTML: false` | El valor por defecto de Astro 7 quita espacios visibles |
| `preloadGame()` | Astro no ejecuta `transformIndexHtml`; el build falla si no encuentra la entrada del juego |

## Consecuencias

- El build necesita Node 24 además de Bun: los ejecutables de Astro y Vite+ corren sobre Node.
- Al subir `vite-plus` hay que actualizar también los `overrides` de `vite` y `vitest`. `vp toolchain` muestra las versiones.
- Astro cambia la página y el build. No mejora los FPS ni la calidad automática.
- No se adoptaron `vp fmt` ni `vp lint`: reformatear el repositorio va en un cambio aparte.

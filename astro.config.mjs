// @ts-check
import { readFile, writeFile } from 'node:fs/promises';
import { defineConfig } from 'astro/config';

/** `/` en local y en CI. GitHub Pages del repo usa `/breach-protocol/`. */
function siteBase() {
  const raw = process.env.BASE_PATH ?? '/';
  if (!raw.startsWith('/') || !raw.endsWith('/')) {
    throw new Error(`BASE_PATH debe empezar y terminar en / (recibí ${raw})`);
  }
  return raw;
}

const base = siteBase();

/**
 * Precarga solo la entrada dinámica del juego; el renderer y Three.js quedan fuera del camino del menú.
 * Astro no ejecuta `transformIndexHtml` de Vite, por eso el enlace se escribe sobre el HTML ya generado.
 * @returns {import('astro').AstroIntegration}
 */
function preloadGame() {
  /** @type {string | undefined} */
  let game;
  /** @type {import('vite').Plugin} */
  const findGameEntry = {
    name: 'find-game-entry',
    apply: 'build',
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        if (chunk.moduleIds.some((id) => id.endsWith('/src/core/game.ts'))) game = chunk.fileName;
      }
    },
  };
  return {
    name: 'preload-game-entry',
    hooks: {
      'astro:config:setup': ({ updateConfig }) => {
        updateConfig({ vite: { plugins: [findGameEntry] } });
      },
      'astro:build:done': async ({ dir }) => {
        if (!game) throw new Error('No se encontró la entrada del juego entre los chunks del build');
        const page = new URL('index.html', dir);
        const html = await readFile(page, 'utf8');
        const link = `<link rel="modulepreload" media="(orientation: landscape)" href="${base}${game}" crossorigin>`;
        const linked = html.replace('</head>', () => `${link}</head>`);
        if (linked === html) throw new Error('index.html no tiene </head> donde enlazar la entrada del juego');
        await writeFile(page, linked);
      },
    },
  };
}

export default defineConfig({
  base,
  output: 'static',
  // El valor por defecto de Astro 7 quita espacios que en el menú y el HUD se ven.
  compressHTML: false,
  devToolbar: { enabled: false },
  integrations: [preloadGame()],
  // `assets` y no `_astro`: las reglas de caché de vercel.json apuntan a esa carpeta.
  build: { assets: 'assets', inlineStylesheets: 'never' },
  server: { port: 5173 },
  vite: {
    build: {
      target: 'es2022',
      sourcemap: process.env.BP_SOURCEMAPS === '1',
      // La CSP de producción no admite scripts en línea y Astro incrusta los que quedan bajo este límite.
      assetsInlineLimit: 0,
    },
    environments: {
      client: {
        build: {
          rolldownOptions: {
            output: {
              chunkFileNames: 'assets/[name]-[hash].js',
              codeSplitting: { groups: [{ name: 'three', test: /node_modules[\\/]three[\\/]/ }] },
            },
          },
        },
      },
    },
  },
});

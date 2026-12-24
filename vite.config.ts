import { defineConfig } from 'vite-plus';

// El sitio se compila con astro.config.ts. Esto solo sirve el laboratorio de render: `bun run lab`.
export default defineConfig({
  server: { port: 5174 },
});

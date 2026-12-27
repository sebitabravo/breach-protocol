import { defineConfig, devices } from '@playwright/test';

// Puerto configurable para poder correr varias suites en paralelo (worktrees).
const port = Number(process.env.PW_PORT ?? 4173);

// En macOS, headless usa SwiftShader aunque haya GPU: un frame en calidad alta tarda ~600 ms y los specs
// pesados mueren por timeout. Con Metal tardan segundos. Sin GPU se declara el WebGL por software, que
// Chromium si no activa solo y avisa por consola, y varios specs exigen una consola sin mensajes.
const webgl = {
  args: process.platform === 'darwin' ? ['--use-angle=metal', '--ignore-gpu-blocklist'] : ['--enable-unsafe-swiftshader'],
};

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: false,
  // Cada spec levanta un contexto WebGL headless; en paralelo compiten por la GPU
  // emulada y el arranque se vuelve lento e inestable. Un worker lo hace determinista.
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  projects: [
    {
      name: 'chromium',
      testIgnore: /mobile-.*\.spec\.ts/,
      use: {
        browserName: 'chromium',
        launchOptions: webgl,
        baseURL: `http://localhost:${port}`,
        // Pointer lock is unavailable headless; touch is a first-class path.
        hasTouch: true,
        viewport: { width: 1280, height: 800 },
        // Artefactos baratos: solo cuando algo falla.
        screenshot: 'only-on-failure',
        trace: 'retain-on-failure',
      },
    },
    {
      name: 'mobile-landscape',
      testMatch: /mobile-.*\.spec\.ts/,
      use: {
        ...devices['Pixel 7 landscape'],
        launchOptions: webgl,
        baseURL: `http://localhost:${port}`,
        screenshot: 'only-on-failure',
      },
    },
    {
      name: 'mobile-portrait',
      testMatch: /mobile-.*\.spec\.ts/,
      use: {
        // Abre de pie, como llega la mayoría; los specs giran la pantalla antes de jugar (turnSideways).
        // WebKit del runner (webkit-2215) no está instalado en este equipo: se emula el iPhone 13
        // sobre Chromium. Safari real queda como pendiente humano (ver docs/QA_TEST_PLAN.md).
        ...devices['iPhone 13'],
        browserName: 'chromium',
        defaultBrowserType: 'chromium',
        launchOptions: webgl,
        baseURL: `http://localhost:${port}`,
        screenshot: 'only-on-failure',
      },
    },
    {
      name: 'safari-mobile',
      // Mismo conjunto móvil que landscape/portrait, más los specs de núcleo que este perfil
      // tiene que poder ejecutar: el testMatch del proyecto se intersecta con el archivo del CLI.
      testMatch: /(?:mobile-.*|smoke|boot|a11y|premium)\.spec\.ts/,
      use: {
        // iPhone 13 sobre el runner WebKit instalado (webkit-2215). Es WebKit de Playwright
        // en macOS, no Safari de iOS. Los proyectos Chromium no cambian.
        ...devices['iPhone 13 landscape'],
        browserName: 'webkit',
        baseURL: `http://localhost:${port}`,
        screenshot: 'only-on-failure',
      },
    },
  ],
  webServer: {
    // Regenera dist/ antes de servirlo, incluso si ya existe. `--ignore-lock`: Astro admite un solo preview por
    // proyecto y, si otro sigue abierto, termina sin servir nada.
    command: `bun run build:wasm && bunx vp exec astro build && bunx vp exec astro preview --port ${port} --ignore-lock`,
    url: `http://localhost:${port}`,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});

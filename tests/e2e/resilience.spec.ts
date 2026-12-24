import { expect, test, type Page } from '@playwright/test';
import { playFromLanding, screenIs } from './support';

async function startRun(page: Page): Promise<void> {
  await page.goto('/');
  await playFromLanding(page);
}

test('losing the WebGL context pauses the match and restoring it recovers', async ({ page }) => {
  await startRun(page);
  const app = page.locator('#app');

  await page.evaluate(() => {
    const gl = (document.getElementById('gl') as HTMLCanvasElement).getContext('webgl2');
    (window as unknown as { __loseCtx: WEBGL_lose_context }).__loseCtx = gl!.getExtension('WEBGL_lose_context')!;
    (window as unknown as { __loseCtx: WEBGL_lose_context }).__loseCtx.loseContext();
  });
  await expect(app).toHaveAttribute('data-ctx', 'lost');
  await expect(app).toHaveAttribute('data-screen', 'pause');
  await expect(page.locator('#context-lost')).toBeVisible();

  await page.evaluate(() => (window as unknown as { __loseCtx: WEBGL_lose_context }).__loseCtx.restoreContext());
  await expect(app).toHaveAttribute('data-ctx', 'ok');
  await expect(page.locator('#context-lost')).toBeHidden();
});

test('a pointerlockerror does not pause the match', async ({ page }) => {
  await startRun(page);
  await page.evaluate(() => document.dispatchEvent(new Event('pointerlockerror')));
  await page.waitForTimeout(150);
  await expect(page.locator('#app')).toHaveAttribute('data-screen', 'playing');
});

test('escape from settings opened on the menu returns to the menu', async ({ page }) => {
  await page.goto('/');
  const app = page.locator('#app');
  // P4: sin gate de calibración; el boot completo aterriza en el menú.
  await expect(app).toHaveAttribute('data-screen', 'menu', { timeout: 30_000 });
  await page.locator('#screen-menu [data-action="settings"]').click();
  await expect(app).toHaveAttribute('data-screen', 'pause');
  await page.keyboard.press('Escape');
  await expect(app).toHaveAttribute('data-screen', 'menu');
});

test('the calibration sheet can be scrolled to its last control at 320x640', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  const app = page.locator('#app');
  // P4: la calibración vive en Ajustes/pausa; se abre desde ahí.
  await screenIs(page, 'menu');
  await page.locator('#screen-menu [data-action="settings"]').click();
  await screenIs(page, 'pause');
  await page.locator('#screen-pause [data-tab="access"]').click();
  await page.locator('#screen-pause [data-goto="calibrate"]').click();
  await screenIs(page, 'calibrate');
  // P4: la calibración ya no arranca la partida (no hay START); el último control
  // de la hoja es "Volver". La intención se conserva: la hoja debe ser scrollable
  // hasta el final a 320x640.
  const start = page.locator('#screen-calibrate [data-goto="menu"]');
  const scrollable = await page.evaluate(() => {
    let node = document.querySelector('#screen-calibrate [data-goto="menu"]')!.parentElement;
    while (node && node !== document.documentElement) {
      const overflow = getComputedStyle(node).overflowY;
      if ((overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight) return true;
      node = node.parentElement;
    }
    return false;
  });
  expect(scrollable, 'a real user must be able to scroll to the end of the sheet').toBe(true);
  await start.scrollIntoViewIfNeeded();
  await expect(start).toBeInViewport();
});

test('the game reaches the menu when the browser blocks localStorage', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });
  });
  await page.goto('/');
  await expect(page.locator('#app')).toHaveAttribute('data-screen', /calibrate|menu/, { timeout: 30_000 });
  expect(errors).toEqual([]);
});

test('Continuar does nothing while the WebGL context is lost and works after it is restored', async ({ page }) => {
  await startRun(page);
  const app = page.locator('#app');
  await page.keyboard.press('Escape');
  await expect(app).toHaveAttribute('data-screen', 'pause');
  await page.evaluate(() => {
    const gl = (document.getElementById('gl') as HTMLCanvasElement).getContext('webgl2')!;
    const ext = gl.getExtension('WEBGL_lose_context')!;
    (window as unknown as { __loseCtx: WEBGL_lose_context }).__loseCtx = ext;
    ext.loseContext();
  });
  await expect(app).toHaveAttribute('data-ctx', 'lost');

  const tick = () => page.evaluate(() => (window.__BREACH__ as unknown as { engine: { state: { tick: number } } }).engine.state.tick);
  const before = await tick();
  // El aviso de contexto perdido cubre la pantalla: se invoca el botón directamente.
  await page.locator('#screen-pause [data-action="resume"]').dispatchEvent('click');
  await page.waitForTimeout(400);
  await expect(app).toHaveAttribute('data-screen', 'pause');
  expect(await tick()).toBe(before);

  await page.evaluate(() => (window as unknown as { __loseCtx: WEBGL_lose_context }).__loseCtx.restoreContext());
  await expect(app).toHaveAttribute('data-ctx', 'ok');
  await page.locator('#screen-pause [data-action="resume"]').click();
  await expect(app).toHaveAttribute('data-screen', 'playing');
});

interface Live {
  screen: string;
  tick: number;
  shots: number;
  calls: number;
  contextLost: boolean;
  canvasW: number;
  canvasH: number;
  clientW: number;
  clientH: number;
  moveX: number;
  moveZ: number;
  fire: number;
}

/** Estado público de la partida: pantalla, simulación, buffer de entrada y drawing buffer. */
async function live(page: Page): Promise<Live> {
  return page.evaluate(() => {
    const breach = window.__BREACH__ as {
      engine: { state: { tick: number; shots: number } };
      input: { buffer: Float32Array };
      renderer: { calls: number; isContextLost: boolean };
    };
    const canvas = document.getElementById('gl') as HTMLCanvasElement;
    const buffer = breach.input.buffer;
    return {
      screen: document.getElementById('app')?.dataset.screen ?? '',
      tick: breach.engine.state.tick,
      shots: breach.engine.state.shots,
      calls: breach.renderer.calls,
      contextLost: breach.renderer.isContextLost,
      canvasW: canvas.width,
      canvasH: canvas.height,
      clientW: canvas.clientWidth,
      clientH: canvas.clientHeight,
      moveX: buffer[0],
      moveZ: buffer[1],
      fire: buffer[4],
    };
  });
}

/**
 * Keydown y pointerdown sintéticos: el teclado de Playwright repite la tecla y
 * volvería a armar el movimiento después de un reset. Estos eventos no se repiten.
 */
async function holdMoveAndFire(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW', bubbles: true }));
    document.getElementById('gl')!.dispatchEvent(new PointerEvent('pointerdown', {
      pointerId: 1,
      button: 0,
      buttons: 1,
      pointerType: 'mouse',
      clientX: 400,
      clientY: 300,
      bubbles: true,
      cancelable: true,
    }));
  });
  await expect.poll(async () => {
    const state = await live(page);
    return state.moveZ === 1 && state.fire === 1;
  }).toBe(true);
}

function expectBufferTracks(state: Live, viewport: { width: number; height: number }): void {
  expect(state.clientW).toBe(viewport.width);
  expect(state.clientH).toBe(viewport.height);
  expect(state.canvasW).toBeGreaterThan(0);
  expect(state.canvasH).toBeGreaterThan(0);
  expect(state.canvasW / state.canvasH).toBeCloseTo(viewport.width / viewport.height, 1);
}

/** Partida en juego, sin overlay, con el loop y el renderer vivos y la entrada en cero. */
async function expectPlayableCleared(page: Page, viewport?: { width: number; height: number }): Promise<Live> {
  const app = page.locator('#app');
  await expect(app).toHaveAttribute('data-screen', 'playing');
  await expect(app).not.toHaveAttribute('data-screen', '');
  await expect(page.locator('#context-lost')).toBeHidden();
  await expect(page.locator('#screen-pause')).toBeHidden();
  await expect.poll(async () => {
    const state = await live(page);
    return state.tick > 0 && state.calls > 0 && !state.contextLost && state.moveX === 0 && state.moveZ === 0 && state.fire === 0;
  }).toBe(true);
  const state = await live(page);
  if (viewport) expectBufferTracks(state, viewport);
  return state;
}

/** Una tecla nueva mueve; soltarla deja el buffer en cero. La partida sigue aceptando entrada. */
async function expectFreshInput(page: Page): Promise<void> {
  const before = await live(page);
  await page.keyboard.down('w');
  await expect.poll(async () => (await live(page)).moveZ).toBe(1);
  await expect.poll(async () => (await live(page)).tick).toBeGreaterThan(before.tick);
  await page.keyboard.up('w');
  await expect.poll(async () => (await live(page)).moveZ).toBe(0);
  const shots = (await live(page)).shots;
  const box = page.viewportSize();
  await page.mouse.click((box?.width ?? 1280) / 2, (box?.height ?? 800) / 2);
  await expect.poll(async () => (await live(page)).shots).toBeGreaterThan(shots);
  await expect.poll(async () => (await live(page)).fire).toBe(0);
  await expect(page.locator('#app')).toHaveAttribute('data-screen', 'playing');
}

async function setPageHidden(page: Page, hidden: boolean): Promise<void> {
  await page.evaluate((value) => {
    const state = value ? 'hidden' : 'visible';
    Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get: () => value });
    Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => state });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

test('orientation change mid-match ends playable with no stuck input or screen', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await startRun(page);
  await holdMoveAndFire(page);

  // En teléfono la partida es solo en horizontal: de pie queda en pausa y tapada, sin avanzar.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.dispatchEvent(new Event('orientationchange')));
  await screenIs(page, 'pause');
  await expect(page.locator('#rotate-gate')).toBeVisible();
  const { tick } = await live(page);
  // El resize de orientación espera 220 ms a que el viewport asiente.
  await page.waitForTimeout(400);
  expect((await live(page)).tick).toBe(tick);

  const rotated = { width: 844, height: 390 };
  await page.setViewportSize(rotated);
  await page.evaluate(() => window.dispatchEvent(new Event('orientationchange')));
  await page.waitForTimeout(400);
  await expect(page.locator('#rotate-gate')).toBeHidden();
  await page.locator('#screen-pause [data-action="resume"]').click();

  await expectPlayableCleared(page, rotated);
  await expectFreshInput(page);
  expect(errors).toEqual([]);
});

test('resizing to a much smaller viewport and back ends playable with no stuck input or screen', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await startRun(page);
  await holdMoveAndFire(page);
  const before = await live(page);

  const small = { width: 320, height: 240 };
  await page.setViewportSize(small);
  await expect.poll(async () => {
    const state = await live(page);
    // El buffer se ajusta un frame después que el layout: se espera a los dos.
    return state.screen === 'playing' && state.clientW === small.width && state.clientH === small.height
      && state.canvasW !== before.canvasW;
  }).toBe(true);
  const shrunk = await live(page);
  expectBufferTracks(shrunk, small);
  expect(shrunk.canvasW).not.toBe(before.canvasW);
  // Un resize no es un reset: la tecla que sigue abajo tiene que seguir contando.
  expect(shrunk.moveZ).toBe(1);
  expect(shrunk.fire).toBe(1);

  const restored = { width: 1280, height: 800 };
  await page.setViewportSize(restored);
  await expect.poll(async () => {
    const state = await live(page);
    return state.clientW === restored.width && state.clientH === restored.height && state.canvasW !== shrunk.canvasW;
  }).toBe(true);
  expectBufferTracks(await live(page), restored);

  await page.evaluate(() => {
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW', bubbles: true }));
    window.dispatchEvent(new PointerEvent('pointerup', {
      pointerId: 1,
      button: 0,
      buttons: 0,
      pointerType: 'mouse',
      clientX: 640,
      clientY: 400,
      bubbles: true,
    }));
  });
  await expectPlayableCleared(page, restored);
  await expectFreshInput(page);
  expect(errors).toEqual([]);
});

test('visibilitychange to hidden and back ends playable with no stuck input or screen', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await startRun(page);
  await holdMoveAndFire(page);

  await setPageHidden(page, true);
  await expect(page.locator('#app')).toHaveAttribute('data-screen', 'pause');
  await expect(page.locator('#context-lost')).toBeHidden();
  await expect(page.locator('#screen-pause [data-action="resume"]')).toBeVisible();
  const frozen = (await live(page)).tick;
  await page.waitForTimeout(300);
  expect(await live(page)).toMatchObject({ tick: frozen, screen: 'pause', moveZ: 0, fire: 0 });

  await setPageHidden(page, false);
  await expect(page.locator('#app')).toHaveAttribute('data-screen', 'pause');
  await expect(page.locator('#context-lost')).toBeHidden();
  await expect(page.locator('#screen-pause [data-action="resume"]')).toBeVisible();
  await page.keyboard.press('Escape');

  await expectPlayableCleared(page, { width: 1280, height: 800 });
  await expect.poll(async () => (await live(page)).tick).toBeGreaterThan(frozen);
  await expectFreshInput(page);
  expect(errors).toEqual([]);
});

test('webglcontextlost then webglcontextrestored mid-match ends playable with no stuck input or screen', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await startRun(page);
  await holdMoveAndFire(page);
  const app = page.locator('#app');

  await page.evaluate(() => {
    const gl = (document.getElementById('gl') as HTMLCanvasElement).getContext('webgl2')!;
    const ext = gl.getExtension('WEBGL_lose_context')!;
    (window as unknown as { __loseCtx: WEBGL_lose_context }).__loseCtx = ext;
    ext.loseContext();
  });
  await expect(app).toHaveAttribute('data-ctx', 'lost');
  await expect(app).toHaveAttribute('data-screen', 'pause');
  await expect(page.locator('#context-lost')).toBeVisible();
  const frozen = (await live(page)).tick;
  await page.waitForTimeout(300);
  expect(await live(page)).toMatchObject({ tick: frozen, screen: 'pause', moveZ: 0, fire: 0 });

  await page.evaluate(() => (window as unknown as { __loseCtx: WEBGL_lose_context }).__loseCtx.restoreContext());
  await expect(app).toHaveAttribute('data-ctx', 'ok');
  await expect(page.locator('#context-lost')).toBeHidden();
  await expect(app).toHaveAttribute('data-screen', 'pause');
  await expect(page.locator('#screen-pause [data-action="resume"]')).toBeVisible();
  await page.locator('#screen-pause [data-action="resume"]').click();

  await expectPlayableCleared(page, { width: 1280, height: 800 });
  await expect.poll(async () => (await live(page)).tick).toBeGreaterThan(frozen);
  await expectFreshInput(page);
  expect(errors).toEqual([]);
});

test('restarting on the same map clears the casings and impact marks of the previous match', async ({ page }) => {
  await startRun(page);
  const fx = () => page.evaluate(() => {
    const feedback = (window.__BREACH__ as unknown as {
      renderer: { feedback: { caseCursor: number; impactCursor: number } };
    }).renderer.feedback;
    return feedback.caseCursor + feedback.impactCursor;
  });
  await page.mouse.move(640, 400);
  await page.mouse.down();
  await page.waitForTimeout(900);
  await page.mouse.up();
  expect(await fx()).toBeGreaterThan(0);

  await page.keyboard.press('Escape');
  const restart = page.locator('#screen-pause [data-action="restart"]');
  await restart.dblclick();
  await expect(page.locator('#app')).toHaveAttribute('data-screen', 'playing');
  expect(await fx()).toBe(0);
});

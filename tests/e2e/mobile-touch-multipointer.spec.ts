/**
 * Prueba e2e de dos punteros táctiles simultáneos (móvil landscape).
 *
 * Playwright no puede entregar dos toques independientes con la API pública
 * (`page.touchscreen` es de un solo punto), así que se usa el canal CDP
 * `Input.dispatchTouchEvent`: cada `touchPoint` lleva su `id` y Chromium le
 * asigna un `pointerId` propio, que es exactamente el contrato que
 * `src/input/input.ts` exige (cada control es dueño de su puntero).
 *
 * WebKit de Playwright no tiene ese canal: `newCDPSession` lanza
 * "CDP session is only available in Chromium" y su protocolo solo expone
 * `Input.dispatchTapEvent` (un punto, sin touchCancel). Despachar
 * PointerEvents desde la página no crea un puntero activo, así que
 * `setPointerCapture` falla y la prueba dejaría de demostrar el contrato.
 * Es un límite del runner, no un fallo del producto (docs/QA_TEST_PLAN.md).
 *
 * El escenario es el caso normal de un teléfono: mover (stick) y disparar
 * (botón de fuego) al mismo tiempo. Se cubre:
 * - touchStart con DOS puntos a la vez: fuego dispara mientras el stick está
 *   agarrado.
 * - touchMove del punto del stick con ambos dedos aún abajo: el jugador se
 *   mueve SIN cancelar el disparo.
 * - touchEnd de solo el punto de fuego: el movimiento sigue.
 * - touchEnd del punto del stick: ninguna deriva trabada.
 */
import { expect, test, type Page } from '@playwright/test';
import type { Engine } from '../../src/wasm/bridge';
import { seedStorage, screenIs, visibleBox } from './support';

test.skip(({ browserName }) => browserName !== 'chromium', 'Playwright WebKit cannot inject two simultaneous touches or touchCancel; CDP Input.dispatchTouchEvent is Chromium-only and WebKit only exposes Input.dispatchTapEvent. See docs/QA_TEST_PLAN.md.');

async function startOverflow(page: Page): Promise<void> {
  await seedStorage(page, { tutorialSeen: true });
  await page.goto('/');
  await screenIs(page, 'menu');
  await page.evaluate(() => window.__BREACH__!.startMatch('overflow', 0));
  await screenIs(page, 'playing');
}

test('two simultaneous touch pointers drive move + fire; lifting either pointer leaves no stuck state', async ({ page }) => {
  await startOverflow(page);
  const stick = (await visibleBox(page, '#touch-stick'))!;
  const fire = (await visibleBox(page, '[data-touch="fire"]'))!;
  const stickAt = { x: stick.x + stick.w / 2, y: stick.y + stick.h / 2 };
  const fireAt = { x: fire.x + fire.w / 2, y: fire.y + fire.h / 2 };

  const touch = await page.context().newCDPSession(page);
  const shots = () =>
    page.evaluate(
      () => (window.__BREACH__ as unknown as { engine: Engine }).engine.state.shots,
    );
  const pos = () =>
    page.evaluate(() => {
      const s = (window.__BREACH__ as unknown as { engine: Engine }).engine.state;
      return { px: s.px, pz: s.pz };
    });

  // Ambos dedos bajan en la MISMA touchStart: dos pointerId independientes.
  await touch.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ ...stickAt, id: 11 }, { ...fireAt, id: 22 }],
  });
  // El disparo sale con el stick ya agarrado: fuego y movimiento conviven.
  await expect.poll(shots, { timeout: 5000 }).toBeGreaterThan(0);

  const beforeMove = await shots();
  const start = await pos();
  // Arrastrar el punto del stick con el dedo de fuego todavía abajo.
  await touch.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x: stickAt.x + 90, y: stickAt.y, id: 11 }, { ...fireAt, id: 22 }],
  });
  await expect.poll(
    async () => {
      const now = await pos();
      return Math.hypot(now.px - start.px, now.pz - start.pz);
    },
    { timeout: 5000 },
  ).toBeGreaterThan(0.3);
  // El disparo no se canceló durante el movimiento (sigue held; el conteo no baja).
  expect(await shots()).toBeGreaterThanOrEqual(beforeMove);

  // Levantar SOLO el dedo de fuego: el movimiento continúa intacto.
  await touch.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [{ ...fireAt, id: 22 }],
  });
  const anchor = await pos();
  await expect.poll(
    async () => {
      const now = await pos();
      return Math.hypot(now.px - anchor.px, now.pz - anchor.pz);
    },
    { timeout: 4000 },
  ).toBeGreaterThan(0.15);
  expect(await shots()).toBeGreaterThanOrEqual(beforeMove); // sin respawn de fuego

  // Levantar el dedo del stick: ninguna deriva trabada.
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const settled = await pos();
  await page.waitForTimeout(450);
  const after = await pos();
  expect(Math.hypot(after.px - settled.px, after.pz - settled.pz)).toBeLessThan(0.02);
});

for (const action of ['jump', 'pause'] as const) {
  test(`${action} activates on release while the stick is held`, async ({ page }) => {
    await startOverflow(page);
    const button = page.locator(`[data-touch="${action}"]`);
    const centre = async (selector: string, id: number) => {
      const box = await visibleBox(page, selector);
      if (!box) throw new Error(`${selector} is not visible`);
      return { x: box.x + box.w / 2, y: box.y + box.h / 2, id };
    };
    const stick = await centre('#touch-stick', 11);
    const tap = await centre(`[data-touch="${action}"]`, 22);
    const touch = await page.context().newCDPSession(page);
    const height = () => page.evaluate(() => (window.__BREACH__ as unknown as { engine: Engine }).engine.state.py);
    const app = page.locator('#app');
    const floor = await height();
    try {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [stick] });
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [stick, tap] });
      await expect(app, 'touch down must not pause').toHaveAttribute('data-screen', 'playing');
      expect(await height(), 'touch down must not jump').toBe(floor);
      // CDP ends only the explicitly named contact, leaving the stick held.
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [tap] });
      if (action === 'jump') {
        await expect.poll(height, { message: 'jump while the stick is held must lift the player' }).toBeGreaterThan(floor + 0.3);
      } else {
        await expect(app, 'pause while the stick is held').toHaveAttribute('data-screen', 'pause');
      }
      await expect(button).not.toBeFocused();
    } finally {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await touch.detach();
    }
    if (action === 'pause') {
      const resume = page.locator('#screen-pause [data-action="resume"]');
      for (const key of ['Space', 'Enter']) {
        await resume.tap();
        await screenIs(page, 'playing');
        await button.focus();
        await expect(button).toBeFocused();
        await page.keyboard.press(key);
        await screenIs(page, 'pause');
      }
    }
  });
}

import { expect, test, type Page } from '@playwright/test';
import type { Engine } from '../../src/wasm/bridge';
import { screenIs, seedStorage } from './support';

const UPRIGHT = { width: 390, height: 844 };
const SIDEWAYS = { width: 844, height: 390 };

const tick = (page: Page) => page.evaluate(
  () => (window.__BREACH__ as unknown as { engine: Engine }).engine.state.tick);
const gate = (page: Page) => page.getByRole('alertdialog', { name: 'Gira el teléfono' });

async function openMenu(page: Page, viewport: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(viewport);
  await seedStorage(page, { tutorialSeen: true });
  await page.goto('/');
  await screenIs(page, 'menu');
}

async function play(page: Page): Promise<void> {
  await page.locator('#screen-menu [data-action="play"]').tap();
  await screenIs(page, 'playing');
}

test('menus work upright, and the match waits at tick 0 until the phone is turned', async ({ page }) => {
  await openMenu(page, UPRIGHT);
  await expect(gate(page)).toBeHidden();
  await play(page);
  await expect(gate(page)).toBeVisible();
  await page.waitForTimeout(400);
  expect(await tick(page), 'nothing is simulated behind the notice').toBe(0);
  const covered = await page.evaluate(() => {
    const box = document.querySelector('[data-touch="fire"]')!.getBoundingClientRect();
    return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest('#rotate-gate') !== null;
  });
  expect(covered, 'touch controls are out of reach').toBe(true);

  await page.setViewportSize(SIDEWAYS);
  await expect(gate(page)).toBeHidden();
  await expect(page.locator('#gl')).toBeFocused();
  await expect.poll(() => tick(page)).toBeGreaterThan(0);
  await screenIs(page, 'playing');
});

test('turning upright mid-match pauses it, and it cannot be resumed until it is sideways again', async ({ page }) => {
  await openMenu(page, SIDEWAYS);
  await play(page);
  await expect.poll(() => tick(page)).toBeGreaterThan(5);

  await page.setViewportSize(UPRIGHT);
  await screenIs(page, 'pause');
  await expect(gate(page)).toBeVisible();
  const frozen = await tick(page);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await screenIs(page, 'pause');
  expect(await tick(page)).toBe(frozen);

  await page.setViewportSize(SIDEWAYS);
  await expect(gate(page)).toBeHidden();
  await screenIs(page, 'pause');
  await page.locator('#screen-pause [data-action="resume"]').tap();
  await screenIs(page, 'playing');
  await expect.poll(() => tick(page)).toBeGreaterThan(frozen);
});

test('the notice traps focus and leads back to the menu', async ({ page }) => {
  await openMenu(page, UPRIGHT);
  await play(page);
  const back = gate(page).getByRole('button', { name: 'Volver al menú' });
  await expect(back).toBeFocused();
  expect((await back.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.keyboard.press('Tab');
  await expect(back).toBeFocused();
  await back.tap();
  await screenIs(page, 'menu');
  await expect(gate(page)).toBeHidden();
});

test('leaving a match in progress from the notice asks for confirmation', async ({ page }) => {
  await openMenu(page, SIDEWAYS);
  await play(page);
  await expect.poll(() => tick(page)).toBeGreaterThan(5);
  await page.setViewportSize(UPRIGHT);
  const back = page.locator('#rotate-gate [data-action="gate-menu"]');
  await back.tap();
  await screenIs(page, 'pause');
  await expect(back).toHaveText('¿Seguro? Toca de nuevo');
  await back.tap();
  await screenIs(page, 'menu');
});

test('a tablet plays upright', async ({ page }) => {
  await openMenu(page, { width: 768, height: 1024 });
  await play(page);
  await expect(gate(page)).toBeHidden();
  await expect.poll(() => tick(page)).toBeGreaterThan(0);
});

// En pantalla completa, Safari usa Escape para salir de ella y la partida no se pausa: solo la pide el teléfono,
// que la necesita para fijar la orientación.
for (const [device, viewport, asks] of [['phone', SIDEWAYS, 1], ['tablet', { width: 1024, height: 768 }, 0]] as const) {
  test(`a ${device} ${asks ? 'asks' : 'does not ask'} for fullscreen`, async ({ page }) => {
    await openMenu(page, viewport);
    // En el elemento y no en el prototipo: Playwright le quita esta API a WebKit cuando emula un iPhone.
    await page.locator('#app').evaluate((app) => {
      Reflect.set(window, 'fullscreenAsked', 0);
      app.requestFullscreen = () => {
        Reflect.set(window, 'fullscreenAsked', Reflect.get(window, 'fullscreenAsked') + 1);
        return Promise.reject(new Error('refused'));
      };
    });
    await play(page);
    expect(await page.evaluate(() => Reflect.get(window, 'fullscreenAsked'))).toBe(asks);
  });
}

test('a portrait menu defers arena programs and draws the orbit after rotation', async ({ page }) => {
  await openMenu(page, UPRIGHT);
  const renderer = () => page.evaluate(() => {
    const view = Reflect.get(window.__BREACH__!, 'renderer');
    return { ready: view.arenaProgramsReady, calls: view.calls };
  });
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  expect(await renderer()).toEqual({ ready: false, calls: 0 });
  await page.setViewportSize(SIDEWAYS);
  await expect.poll(async () => (await renderer()).calls).toBeGreaterThan(0);
  await play(page);
  await expect(gate(page)).toBeHidden();
  await expect.poll(() => tick(page)).toBeGreaterThan(0);
});

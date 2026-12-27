import { expect, test, type Page } from '@playwright/test';
import type { Engine } from '../../src/wasm/bridge';
import { screenIs, seedStorage, startPractice } from './support';

const tick = (page: Page) => page.evaluate(() => (window.__BREACH__ as unknown as { engine: Engine }).engine.state.tick);
const pz = (page: Page) => page.evaluate(() => (window.__BREACH__ as unknown as { engine: Engine }).engine.state.pz);

async function gameReady(page: Page): Promise<void> {
  await page.waitForFunction(() => Boolean((window.__BREACH__ as unknown as { engine?: unknown } | undefined)?.engine), undefined, {
    timeout: 30_000,
  });
}

test('an idle preload leaves a first-time visitor on the landing menu', async ({ page }) => {
  await seedStorage(page, { tutorialSeen: false });
  await page.goto('/');
  await gameReady(page);
  await page.waitForTimeout(800);
  await expect(page.locator('#app')).toHaveAttribute('data-screen', 'menu');
});

test('keys pressed on a menu do not move the player on the first tick', async ({ page }) => {
  await seedStorage(page, { tutorialSeen: true });
  await page.goto('/');
  await screenIs(page, 'menu');
  await page.keyboard.down('KeyW');
  await page.keyboard.down('Space');
  await startPractice(page);
  const start = await pz(page);
  await page.waitForTimeout(600);
  await page.keyboard.up('KeyW');
  await page.keyboard.up('Space');
  expect(await tick(page)).toBeGreaterThan(10);
  expect(Math.abs((await pz(page)) - start)).toBeLessThan(0.3);
});

test('pausing stops the simulation and restarting begins from a clean tick', async ({ page }) => {
  await seedStorage(page, { tutorialSeen: true });
  await page.goto('/');
  await screenIs(page, 'menu');
  await startPractice(page);
  await expect.poll(() => tick(page)).toBeGreaterThan(60);

  await page.keyboard.press('Escape');
  await screenIs(page, 'pause');
  const frozen = await tick(page);
  await page.waitForTimeout(400);
  expect(await tick(page)).toBe(frozen);

  const restart = page.locator('#screen-pause [data-action="restart"]');
  await restart.click();
  await expect(restart).toHaveText('¿Seguro? Toca de nuevo');
  await screenIs(page, 'pause');
  await restart.click();
  await screenIs(page, 'playing');
  expect(await tick(page)).toBeLessThan(frozen);
});

test('holding the right mouse button aims down sights and releasing it stops', async ({ page }) => {
  await seedStorage(page, { tutorialSeen: true });
  await page.goto('/');
  await screenIs(page, 'menu');
  await startPractice(page);
  const ads = () => page.evaluate(() => (window.__BREACH__ as unknown as { engine: Engine }).engine.state.ads);
  await page.mouse.move(640, 400);
  await page.mouse.down({ button: 'right' });
  await expect.poll(ads).toBeGreaterThan(0.8);
  await page.mouse.up({ button: 'right' });
  await expect.poll(ads).toBeLessThan(0.2);
});

test('right held lets every left click fire once without leaving sights', async ({ page }) => {
  await seedStorage(page, { tutorialSeen: true });
  await page.goto('/');
  await screenIs(page, 'menu');
  await startPractice(page);
  const read = () => page.evaluate(() => {
    const { ads, ammo, shots } = (window.__BREACH__ as unknown as { engine: Engine }).engine.state;
    return { aiming: ads > 0.8, ammo, shots };
  });
  await page.mouse.move(640, 400);
  const before = await read();
  await page.mouse.down({ button: 'right' });
  await expect.poll(read).toEqual({ ...before, aiming: true });
  for (let n = 1; n <= 2; n++) {
    const start = await tick(page);
    await page.mouse.down({ button: 'left' });
    await page.mouse.up({ button: 'left' });
    await expect.poll(read).toEqual({ aiming: true, ammo: before.ammo - n, shots: before.shots + n });
    await expect.poll(() => tick(page)).toBeGreaterThan(start + 18);
  }
  await page.mouse.up({ button: 'right' });
  await expect.poll(read).toEqual({ aiming: false, ammo: before.ammo - 2, shots: before.shots + 2 });
});

test('releasing aim first does not lose a held trigger or repeat a semi-auto shot', async ({ page }) => {
  await seedStorage(page, { tutorialSeen: true });
  await page.goto('/');
  await screenIs(page, 'menu');
  await startPractice(page);
  const read = () => page.evaluate(() => {
    const game = window.__BREACH__ as unknown as { engine: Engine; input: { fireHeld: boolean } };
    return { aiming: game.engine.state.ads > 0.8, shots: game.engine.state.shots, held: game.input.fireHeld };
  });
  await page.mouse.move(640, 400);
  await page.mouse.down({ button: 'left' });
  await expect.poll(read).toEqual({ aiming: false, shots: 1, held: true });
  await page.mouse.down({ button: 'right' });
  await expect.poll(read).toEqual({ aiming: true, shots: 1, held: true });
  await page.mouse.up({ button: 'right' });
  await expect.poll(read).toEqual({ aiming: false, shots: 1, held: true });
  await page.mouse.up({ button: 'left' });
  await expect.poll(read).toEqual({ aiming: false, shots: 1, held: false });
});

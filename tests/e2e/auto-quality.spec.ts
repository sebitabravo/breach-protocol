import { expect, test } from '@playwright/test';
import { startPractice } from './support';

interface Harness {
  quality: { preset: string; sample(frameMs: number, now: number): unknown };
  renderer: { preset: { name: string } };
  pause(origin: 'game'): void;
  goToMenu(): void;
}

test('the level auto reached in one match is where the next one starts', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('bp.settings', JSON.stringify({
    version: 3, quality: 'auto', tutorialSeen: true,
  })));
  await page.goto('/');
  await startPractice(page);

  // Frames holgados con un reloj adelantado: sube a alto y el enfriamiento deja fuera la velocidad real del equipo.
  const reached = await page.evaluate(() => {
    const game = window.__BREACH__ as unknown as Harness;
    let now = performance.now() + 120_000;
    for (let i = 0; i < 45 * 8; i += 1) game.quality.sample(8, now += 8);
    const preset = game.quality.preset;
    game.pause('game');
    game.goToMenu();
    return preset;
  });
  expect(reached).toBe('high');

  await startPractice(page);
  expect(await page.evaluate(() => {
    const game = window.__BREACH__ as unknown as Harness;
    return { quality: game.quality.preset, renderer: game.renderer.preset.name };
  })).toEqual({ quality: 'high', renderer: 'high' });
});

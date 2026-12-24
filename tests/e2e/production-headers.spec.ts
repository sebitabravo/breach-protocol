import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { seedStorage, startPractice } from './support';

interface HeaderRule { source: string; headers: { key: string; value: string }[] }
interface Harness { renderer: { surfaces: { materials: { map: unknown }[] }; modelMaps: unknown[]; light: { amount: number } } }

const rules = (JSON.parse(readFileSync('vercel.json', 'utf8')) as { headers: HeaderRule[] }).headers;
const site = Object.fromEntries(rules.find((rule) => rule.source === '/(.*)')!.headers.map(({ key, value }) => [key, value]));

/**
 * `vite preview` no manda las cabeceras de producción. Con la CSP de Vercel el transcodificador KTX2 no puede correr:
 * su worker moría sin avisar, la carga no terminaba nunca y la arena quedaba sin texturas.
 */
test('the arena is fully dressed under the headers of vercel.json', async ({ page }) => {
  expect(site['Content-Security-Policy']).toContain("script-src 'self'");
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.route((url) => url.pathname === '/', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), ...site } });
  });
  await seedStorage(page, { tutorialSeen: true });
  await page.goto('/');
  await startPractice(page);
  await expect.poll(() => page.evaluate(() => {
    const { surfaces, modelMaps, light } = (window.__BREACH__ as unknown as Harness).renderer;
    return { surfaces: surfaces.materials.slice(0, 3).map((m) => m.map !== null), models: modelMaps.length > 1, light: light.amount };
  }), { timeout: 20_000 }).toEqual({ surfaces: [true, true, true], models: true, light: 1 });
  expect(errors).toEqual([]);
});

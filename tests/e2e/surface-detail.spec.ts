import { expect, test, type Page, type TestInfo } from '@playwright/test';
import type { PerspectiveCamera, Scene } from 'three';
import type { Renderer } from '../../src/render/renderer';
import type { Engine } from '../../src/wasm/bridge';
import { mockApi, screenIs, seedStorage } from './support';

test.use({ viewport: { width: 1280, height: 720 }, reducedMotion: 'reduce' });

const BUDGET = { high: 60, medium: 30, low: 20 } as const; // Same cold/live limits as premium.spec.ts.
const POSES = {
  floor: { px: 0, py: 1.35, pz: 13, yaw: 0, pitch: -0.37 },
  pillar: { px: 1.9, py: 0, pz: 10.8, yaw: 0.21, pitch: 0.14 },
};

test.beforeEach(async ({ page }) => {
  await seedStorage(page, { quality: 'high', tutorialSeen: true, audioEnabled: false });
  await mockApi(page, {});
  await page.goto('/');
  await screenIs(page, 'menu');
  await page.waitForFunction(() => {
    const { renderer } = window.__BREACH__ as unknown as { renderer: Renderer };
    return Reflect.get(renderer, 'scene').environment && Reflect.get(renderer, 'surfaces').materials.slice(0, 3).every((m: { map: unknown }) => m.map);
  });
  await page.locator('#screen-menu [data-goto="about"]').tap();
  await page.locator('#screen-about [data-action="practice"]').tap();
  await screenIs(page, 'playing');
});

async function captureSurface(page: Page, info: TestInfo, surface: keyof typeof POSES) {
  const matrix = await page.evaluate((pose) => {
    const { renderer, engine, rafId } = window.__BREACH__ as unknown as { renderer: Renderer; engine: Engine; rafId: number };
    cancelAnimationFrame(rafId);
    const view = new Proxy(engine.state, {
      get(target, field) {
        if (typeof field === 'string' && Object.hasOwn(pose, field)) return pose[field as keyof typeof pose];
        const value = Reflect.get(target, field);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    // Isolate the actual scene pixels, not HUD/weapon art. Leave lighting, grade and PBR alone.
    (Reflect.get(renderer, 'viewScene') as Scene).visible = false;
    Reflect.get(renderer, 'interp').reset();
    renderer.renderGame(view, 1, 0, []);
    const camera = Reflect.get(renderer, 'camera') as PerspectiveCamera;
    return camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse).toArray();
  }, POSES[surface]);
  const path = info.outputPath(`${surface}.png`);
  const png = await page.screenshot({ path, scale: 'css', style: '#hud, #touch-layer { visibility: hidden !important; }' });
  await info.attach(surface, { path, contentType: 'image/png' });
  return page.evaluate(async ({ url, matrix: m, surface }) => {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, image.width, image.height).data;
    // Sample the same physical patches on the perspective-projected floor/face.
    // Use 8-bit sRGB luma so thresholds are expressed in visible code values.
    const luma = (x: number, y: number, z: number) => {
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      const sx = Math.floor((0.5 + 0.5 * (m[0] * x + m[4] * y + m[8] * z + m[12]) / w) * image.width);
      const sy = Math.floor((0.5 - 0.5 * (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) * image.height);
      if (w <= 0 || sx < 0 || sx >= image.width || sy < 0 || sy >= image.height) throw new Error(`Probe off screen: ${[x, y, z]}`);
      const i = (sy * image.width + sx) * 4;
      return (54 * pixels[i] + 183 * pixels[i + 1] + 19 * pixels[i + 2]) / 256;
    };
    const stats = (x0: number, x1: number, v0: number, v1: number, step: number) => {
      const at = (x: number, v: number) => surface === 'floor' ? luma(x, 0, v) : luma(x, v, 2.2);
      let n = 0, sum = 0, sq = 0, dx = 0, dv = 0, edges = 0;
      for (let v = v0; v < v1 - step; v += step) for (let x = x0; x < x1 - step; x += step) {
        const a = at(x, v), sx = Math.abs(a - at(x + step, v)), sv = Math.abs(a - at(x, v + step));
        n++; sum += a; sq += a * a; dx += sx; dv += sv;
        if (Math.max(sx, sv) >= 9) edges++;
      }
      const mean = sum / n;
      return { mean, variance: sq / n - mean ** 2, dx: dx / n, dv: dv / n, edges: edges / n };
    };
    if (surface === 'pillar') return { pillar: stats(-1.8, 1.8, 0.38, 4.72, 0.042) };
    const floor = stats(-3.15, 4.7, 5.55, 9.45, 0.047);
    const walk = stats(-1.3, 1.3, 5.55, 9.45, 0.047);
    const grate = stats(3.22, 4.65, 5.72, 8.98, 0.047);
    const drain = stats(-2.66, -2.48, 5.72, 9.35, 0.047);
    const shoulders = (stats(-3.07, -2.94, 5.72, 9.35, 0.047).mean + stats(-2.22, -2.09, 5.72, 9.35, 0.047).mean) / 2;
    return { floor, walk, grate, drain, shoulders };
  }, { url: `data:image/png;base64,${png.toString('base64')}`, matrix, surface });
}

test('Sector 01 floor has varied luma and three distinct surface signatures', async ({ page }, info) => {
  const m = await captureSurface(page, info, 'floor');
  if (!m.floor) throw new Error('Missing floor metrics');
  console.log('[surface floor]', JSON.stringify(m));
  expect.soft(m.floor.variance, 'whole floor crop luma variance (code values squared)').toBeGreaterThan(350);
  expect.soft(m.walk.variance, 'main floor lane luma variance (code values squared)').toBeGreaterThan(70);
  const zones = [
    [m.walk.edges > 0.06, 'walkway markings'],
    [m.grate.dv > 4 && m.grate.dv > 1.7 * m.grate.dx, 'crosswise grate bars'],
    [m.shoulders - m.drain.mean > 4.5, 'recessed drain between brighter shoulders'],
  ] as const;
  const detected = zones.filter(([found]) => found).map(([, zone]) => zone);
  expect(detected).toEqual(zones.map(([, zone]) => zone));
});

test('Sector 01 pillar has high-frequency contrast inside its silhouette', async ({ page }, info) => {
  const m = await captureSurface(page, info, 'pillar');
  if (!m.pillar) throw new Error('Missing pillar metrics');
  console.log('[surface pillar]', JSON.stringify(m));
  expect(m.pillar.edges, 'fraction of interior samples with ≥9 codes of local contrast').toBeGreaterThan(0.16);
});

test('Sector 01 detail stays inside the cold and steady draw budgets', async ({ page }) => {
  const frames = await page.evaluate((presets) => {
    const { renderer, engine, rafId } = window.__BREACH__ as unknown as { renderer: Renderer; engine: Engine; rafId: number };
    cancelAnimationFrame(rafId);
    Reflect.get(renderer, 'interp').reset();
    const draw = () => {
      renderer.renderGame(engine.state, 1, 0, [], 1);
      return { draws: renderer.calls, triangles: renderer.triangles };
    };
    return presets.map((preset) => {
      renderer.setQuality(preset, 1);
      return { preset, cold: draw(), steady: draw() };
    });
  }, ['high', 'medium', 'low'] as const);
  console.log('[surface budget]', JSON.stringify(frames));
  for (const { preset, cold, steady } of frames) {
    expect.soft(cold.draws, `${preset} first frame`).toBeLessThanOrEqual(BUDGET[preset]);
    expect.soft(steady.draws, `${preset} steady frame`).toBeLessThanOrEqual(BUDGET[preset]);
  }
});

import { expect, test } from '@playwright/test';
import type { PerspectiveCamera } from 'three';
import type { Renderer } from '../../src/render/renderer';
import type { Engine } from '../../src/wasm/bridge';
import { E, ENEMY_BASE, ENEMY_KIND, ENEMY_STATE, ENEMY_STRIDE, I, INPUT_LEN, MAX_ENEMIES } from '../../src/wasm/protocol';
import { screenIs, startPractice } from './support';

const MEDIUM_DRAW_LIMIT = 30; // docs/performance-budget.md: up to four robots, halo and sight.

test('Control has grounded props, survey colours and a bounded combat frame', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.addInitScript(() => localStorage.setItem('bp.settings', JSON.stringify({
    version: 2, quality: 'medium', tutorialSeen: true, reduceMotion: true, audioEnabled: false,
  })));
  await page.goto('/');
  await screenIs(page, 'menu');
  await page.waitForFunction(() => {
    const renderer = Reflect.get(window.__BREACH__!, 'renderer') as Renderer;
    return Reflect.get(renderer, 'scene').environment
      && Reflect.get(renderer, 'surfaces').materials.slice(0, 3).every((m: { map: unknown }) => m.map);
  });
  await startPractice(page);

  const patches = await page.evaluate(() => {
    const { engine, renderer, rafId } = window.__BREACH__ as unknown as { engine: Engine; renderer: Renderer; rafId: number };
    cancelAnimationFrame(rafId);
    // Inspect the floor at the spawn-right cargo foot. Disable the directional
    // shadow map so an unrelated cast shadow cannot satisfy the contact test.
    renderer.setGfx({ gfxShadows: 'off' });
    const state = engine.state;
    const pose = { px: 5.05, pz: 13.90, yaw: 0.30, pitch: -0.33 };
    const view = new Proxy(state, { get: (target, key) => Reflect.has(pose, key) ? Reflect.get(pose, key) : Reflect.get(target, key) });
    Reflect.get(renderer, 'interp').reset();
    renderer.renderGame(view, 1, 0, []);
    const camera = Reflect.get(renderer, 'camera') as PerspectiveCamera;
    const p = camera.position.clone();
    return [11.39, 11.92].map((z) => {
      p.set(3.94, 0, z).project(camera);
      return { x: Math.round((0.5 + p.x / 2) * innerWidth), y: Math.round((0.5 - p.y / 2) * innerHeight) };
    });
  });
  // Same readback technique as premium.spec.ts: screenshot to an unscaled 2D canvas.
  const png = await page.screenshot({ scale: 'css', style: '#app > :not(canvas) { visibility: hidden !important; }' });
  const pixels = await page.evaluate(async ({ url, patches }) => {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    const linear = (n: number) => n <= 10 ? n / 3294.6 : ((n / 255 + 0.055) / 1.055) ** 2.4;
    const [base, floor] = patches.map(({ x, y }) => {
      const patch = ctx.getImageData(x - 4, y - 2, 9, 5).data;
      let luma = 0;
      for (let i = 0; i < patch.length; i += 4) {
        luma += 0.2126 * linear(patch[i]) + 0.7152 * linear(patch[i + 1]) + 0.0722 * linear(patch[i + 2]);
      }
      return luma / (patch.length / 4);
    });
    // Tropical yellow-green is 65°–112°, with G > R > B. Mint #5CE08B
    // is ~141° with G > B > R; even neutral bloom cannot reverse R/B.
    // Ignore near-neutral and very dim pixels, and tolerate isolated specks.
    const frame = ctx.getImageData(0, 0, image.width, image.height).data;
    let leafPixels = 0;
    for (let i = 0; i < frame.length; i += 4) {
      const r = frame[i], g = frame[i + 1], b = frame[i + 2];
      if (g < 45 || g <= r || r <= b || (g - b) / g < 0.22) continue;
      const hue = 120 - 60 * (r - b) / (g - b);
      if (hue >= 65 && hue <= 112) leafPixels++;
    }
    return { base, floor, leafPixels };
  }, { url: `data:image/png;base64,${png.toString('base64')}`, patches });

  const counts = await page.evaluate(({ E, ENEMY_BASE, ENEMY_KIND, ENEMY_STATE, ENEMY_STRIDE, I, INPUT_LEN, MAX_ENEMIES }) => {
    const { engine, renderer } = window.__BREACH__ as unknown as { engine: Engine; renderer: Renderer };
    renderer.setGfx({ gfxShadows: 'auto' });
    renderer.setQuality('medium', 1);
    const input = new Float32Array(INPUT_LEN);
    input[I.firePressed] = input[I.fireHeld] = 1;
    engine.tick(input);
    const { state } = engine;
    const events: Parameters<Renderer['renderGame']>[3][number][] = [];
    state.readEvents(0, events);
    // Feed only the renderer a repeatable four-robot frame: the sentinel is
    // aiming (halo + sight), the interceptor is charging, and a shot is live.
    const snapshot = state.float.slice();
    const robots = [ENEMY_KIND.scout, ENEMY_KIND.sentinel, ENEMY_KIND.interceptor, ENEMY_KIND.scout];
    for (let i = 0; i < MAX_ENEMIES; i++) {
      const at = ENEMY_BASE + i * ENEMY_STRIDE;
      if (i >= robots.length) {
        snapshot[at + E.state] = ENEMY_STATE.dead;
        continue;
      }
      snapshot.set([-3 + i * 1.8, 0, 7 + i * 0.7, Math.PI, 100,
        i === 1 ? ENEMY_STATE.aim : i === 2 ? ENEMY_STATE.charge : ENEMY_STATE.chase, robots[i], 0], at);
    }
    const view = new Proxy(state, { get: (target, key) => key === 'float' ? snapshot : Reflect.get(target, key) });
    Reflect.get(renderer, 'interp').reset();
    renderer.renderGame(view, 1, 0, events, 1);
    const cold = renderer.calls;
    renderer.renderGame(view, 1, 0, [], 1);
    return { cold, warm: renderer.calls };
  }, { E, ENEMY_BASE, ENEMY_KIND, ENEMY_STATE, ENEMY_STRIDE, I, INPUT_LEN, MAX_ENEMIES });

  console.log('Grounding frame:', JSON.stringify({ ...pixels, ...counts }));
  expect.soft((pixels.floor - pixels.base) / pixels.floor, 'cargo contact must lower linear luminance against adjacent floor').toBeGreaterThan(0.22);
  expect.soft(pixels.leafPixels, 'no significant tropical yellow-green cluster').toBeLessThan(180);
  expect.soft(Math.max(counts.cold, counts.warm), 'medium combat draw calls including shadow refresh').toBeLessThanOrEqual(MEDIUM_DRAW_LIMIT);
});

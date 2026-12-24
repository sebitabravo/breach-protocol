import { expect, test, type Page } from '@playwright/test';
import type { Vector3 } from 'three';
import type { Renderer } from '../../src/render/renderer';
import type { Engine } from '../../src/wasm/bridge';
import { EVT, H, WEAPON } from '../../src/wasm/protocol';
import { seedStorage, startPractice } from './support';

type Trace = (from: Vector3, to: Vector3, ...rest: unknown[]) => void;
interface Harness {
  engine: Engine;
  rafId: number;
  renderer: Renderer & {
    fx: { tracer: Trace };
    feedback: { trace: Trace };
    shotLight: { intensity: number };
    interp: { reset(): void };
  };
}

/** Un disparo sin impacto en el mismo tick, mirando hacia arriba: el techo no es sólido para el núcleo. */
async function shootTheCeiling(page: Page): Promise<{ lines: number[][]; light: number }> {
  return page.evaluate(({ EVT, H, WEAPON }) => {
    const { engine, renderer, rafId } = window.__BREACH__ as unknown as Harness;
    cancelAnimationFrame(rafId);
    const lines: number[][] = [];
    for (const [owner, name] of [[renderer.fx, 'tracer'], [renderer.feedback, 'trace']] as const) {
      const draw = (owner as unknown as Record<string, Trace>)[name].bind(owner);
      (owner as unknown as Record<string, Trace>)[name] = (from, to, ...rest) => {
        lines.push([from.y, to.y, from.distanceTo(to)]);
        draw(from, to, ...rest);
      };
    }
    const { state } = engine;
    state.float[H.pitch] = 0.7;
    renderer.interp.reset(); // El tick no avanza: sin esto seguiría mirando con la pose anterior.
    for (let i = 0; i < 10; i += 1) renderer.renderGame(state, 1, 1 / 60, []);
    renderer.renderGame(
      state, 1, 1 / 60, [{ type: EVT.shot, a: WEAPON.sidearm, b: state.px, c: 1.6, d: state.pz, seq: 0 }]);
    return { lines, light: renderer.shotLight.intensity };
  }, { EVT, H, WEAPON });
}

test('a shot that hits nothing still draws its tracer, and lights the room', async ({ page }) => {
  await seedStorage(page, { tutorialSeen: true });
  await page.goto('/');
  await startPractice(page);
  const { lines, light } = await shootTheCeiling(page);
  expect(lines).toHaveLength(1);
  const [[from, to, length]] = lines;
  expect(to - from, 'the tracer climbs with the sight').toBeGreaterThan(10);
  expect(length).toBeGreaterThan(20);
  expect(light).toBeGreaterThan(1);
});

test('reduce flashes keeps the room dark when firing', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('bp.settings', JSON.stringify({
    version: 3, quality: 'low', tutorialSeen: true, reduceMotion: false, reduceFlashes: true,
  })));
  await page.goto('/');
  await startPractice(page);
  const { lines, light } = await shootTheCeiling(page);
  expect(lines, 'the tracer is information, not a flash').toHaveLength(1);
  expect(light).toBe(0);
});

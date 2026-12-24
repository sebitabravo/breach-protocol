/**
 * Lo que el combate le cuenta al jugador: por dónde viene una embestida que no ve, dónde terminó una bala que
 * falló y cuántos puntos lleva.
 */
import { expect, test, type Page } from '@playwright/test';
import type { Vector3 } from 'three';
import type { Renderer } from '../../src/render/renderer';
import type { Hud } from '../../src/ui/hud';
import type { Engine } from '../../src/wasm/bridge';
import { E, ENEMY_BASE, ENEMY_KIND, ENEMY_STATE, EVT, H } from '../../src/wasm/protocol';
import { seedStorage, startPractice } from './support';

type Trace = (from: Vector3, to: Vector3, ...rest: unknown[]) => void;
interface Harness {
  engine: Engine;
  hud: Hud;
  rafId: number;
  renderer: Renderer & { fx: Record<'tracer', Trace>; feedback: Record<'trace', Trace> };
}

test.beforeEach(async ({ page }) => {
  await seedStorage(page, { tutorialSeen: true });
  await page.goto('/');
  await startPractice(page);
  await page.evaluate(() => cancelAnimationFrame((window.__BREACH__ as unknown as Harness).rafId));
});

/** Pone un interceptor a tres metros en la dirección dada y redibuja el HUD con el jugador mirando a -z. */
async function dashFrom(page: Page, x: number, z: number, state: number): Promise<void> {
  await page.evaluate(({ x, z, state, E, H, base, kind }) => {
    const { engine, hud } = window.__BREACH__ as unknown as Harness;
    const { float } = engine.state;
    float[H.yaw] = 0;
    float[base + E.kind] = kind;
    float[base + E.state] = state;
    float[base + E.x] = engine.state.px + x;
    float[base + E.z] = engine.state.pz + z;
    hud.update(engine.state, false);
  }, { x, z, state, E, H, base: ENEMY_BASE, kind: ENEMY_KIND.interceptor });
}

test('a dash from out of view points at the robot until it is over', async ({ page }) => {
  const arrows = page.locator('#hud-dashdir span:not([hidden])');
  await expect(arrows).toHaveCount(0);
  await dashFrom(page, 3, 0, ENEMY_STATE.charge);
  await expect(arrows).toHaveCount(1);
  await expect(arrows.first()).toHaveAttribute('style', /rotate\(90deg\)/);
  await dashFrom(page, 0, 3, ENEMY_STATE.charge);
  await expect(arrows.first()).toHaveAttribute('style', /rotate\(-?180deg\)/);
  await dashFrom(page, 0, -3, ENEMY_STATE.charge); // De frente ya se ve.
  await expect(arrows).toHaveCount(0);
  await dashFrom(page, 3, 0, ENEMY_STATE.recover);
  await expect(arrows).toHaveCount(0);
});

test('the tracer of a missed enemy shot ends where the bullet did, not at the player', async ({ page }) => {
  const ends = await page.evaluate(({ EVT }) => {
    const { engine, renderer } = window.__BREACH__ as unknown as Harness;
    const lines: number[][] = [];
    for (const [owner, name] of [[renderer.fx, 'tracer'], [renderer.feedback, 'trace']] as const) {
      const draw = (owner as Record<string, Trace>)[name].bind(owner);
      (owner as Record<string, Trace>)[name] = (from, to, ...rest) => {
        lines.push(to.toArray());
        draw(from, to, ...rest);
      };
    }
    const { state } = engine;
    const shot = { type: EVT.enemyShot, a: 0, b: 1.6, c: 5, d: 1, seq: 1 };
    const miss = { type: EVT.enemyMiss, a: 4, b: 1.2, c: 17, d: 1, seq: 2 };
    renderer.renderGame(state, 1, 1 / 60, [shot, miss]);
    renderer.renderGame(state, 1, 1 / 60, [shot]);
    return { lines, player: [state.px, state.pz] };
  }, { EVT });
  expect(ends.lines).toHaveLength(2);
  const [missed, landed] = ends.lines;
  missed.forEach((v, i) => expect(v).toBeCloseTo([4, 1.2, 17][i], 3));
  expect(Math.hypot(landed[0] - ends.player[0], landed[2] - ends.player[1])).toBeLessThan(1);
});

test('the score is a whole number', async ({ page }) => {
  await page.evaluate(({ score }) => {
    const { engine, hud } = window.__BREACH__ as unknown as Harness;
    engine.state.float[score] = 952.632;
    hud.update(engine.state, false);
  }, { score: H.score });
  await expect(page.locator('#hud-score')).toHaveText('953');
});

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { IN_SIGHT, unseenDashes } from '../../src/core/dash-warning';
import { CAMERA_FOV } from '../../src/core/optics';
import { Engine } from '../../src/wasm/bridge';
import {
  E, ENEMY_BASE, ENEMY_KIND, ENEMY_STATE, ENEMY_STRIDE, I, INPUT_LEN, MODE, SNAPSHOT_LEN,
} from '../../src/wasm/protocol';

const robot = (slot: number, x: number, z: number, state: number, kind: number = ENEMY_KIND.interceptor) =>
  ({ slot, x, z, state, kind });

/** Jugador en el origen mirando a -z. */
function scene(robots: ReturnType<typeof robot>[], yaw = 0) {
  const float = new Float32Array(SNAPSHOT_LEN);
  for (const r of robots) {
    const base = ENEMY_BASE + r.slot * ENEMY_STRIDE;
    float[base + E.x] = r.x;
    float[base + E.z] = r.z;
    float[base + E.state] = r.state;
    float[base + E.kind] = r.kind;
  }
  return { float, yaw, px: 0, pz: 0 };
}

describe('dash warning', () => {
  it('points at an interceptor that charges from the side or from behind', () => {
    const out = new Float32Array(3);
    expect(unseenDashes(scene([robot(0, 3, 0, ENEMY_STATE.charge)]), out)).toBe(1);
    expect(out[0]).toBeCloseTo(Math.PI / 2, 5);
    expect(unseenDashes(scene([robot(4, 0, 3, ENEMY_STATE.charge)]), out)).toBe(1);
    expect(Math.abs(out[0])).toBeCloseTo(Math.PI, 5);
  });

  it('stays quiet when the robot is already on screen, is not charging, or is another kind', () => {
    const out = new Float32Array(3);
    expect(unseenDashes(scene([robot(0, 0, -3, ENEMY_STATE.charge)]), out)).toBe(0);
    expect(unseenDashes(scene([robot(0, 3, 0, ENEMY_STATE.flank)]), out)).toBe(0);
    expect(unseenDashes(scene([robot(0, 3, 0, ENEMY_STATE.charge, ENEMY_KIND.scout)]), out)).toBe(0);
  });

  it('covers simultaneous dashes up to the arrows that exist', () => {
    const all = [[3, 0], [-3, 0], [0, 3], [2, 2]].map(([x, z], i) => robot(i, x, z, ENEMY_STATE.charge));
    expect(unseenDashes(scene(all), new Float32Array(3))).toBe(3);
  });

  it('starts before the robot leaves the narrowest landscape view', () => {
    const half = Math.atan(Math.tan((CAMERA_FOV * Math.PI) / 360) * (4 / 3));
    expect(IN_SIGHT).toBeLessThanOrEqual(half);
  });

  it('covers every dash the real core makes at a player who does not turn', async () => {
    const engine = await Engine.fromBytes(readFileSync(new URL('../../public/bp_core.wasm', import.meta.url)));
    engine.start({ mode: MODE.practice, map: 1, seed: 5, aimAssist: true, autoReload: true });
    const input = new Float32Array(INPUT_LEN), out = new Float32Array(3);
    let charging = 0, warned = 0;
    for (let t = 0; t < 60 * 600 && charging < 200; t += 1) {
      // Dispara girando hasta que aparece un interceptor y después se queda quieto.
      const near = Array.from({ length: 32 }, (_, i) => engine.state.enemy(i)).some(
        (e) => e.kind === ENEMY_KIND.interceptor && e.state !== ENEMY_STATE.dead);
      input[I.lookDx] = near ? 0 : 0.03;
      input[I.fireHeld] = near ? 0 : 1;
      input[I.firePressed] = !near && t % 12 === 0 ? 1 : 0;
      engine.tick(input);
      const charges = Array.from({ length: 32 }, (_, i) => engine.state.enemy(i)).filter(
        (e) => e.kind === ENEMY_KIND.interceptor && e.state === ENEMY_STATE.charge).length;
      charging += charges;
      warned += unseenDashes(engine.state, out);
    }
    expect(charging).toBeGreaterThan(30);
    expect(warned / charging).toBeGreaterThan(0.9);
  });
});

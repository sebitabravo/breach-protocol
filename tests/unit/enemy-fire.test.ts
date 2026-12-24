import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { soundPlace } from '../../src/core/event-feedback';
import { effectsOf } from '../../src/core/events';
import { Engine, type WorldEvent } from '../../src/wasm/bridge';
import { ENEMY_KIND, EVT, I, INPUT_LEN, MODE } from '../../src/wasm/protocol';

/** Mismo valor que `SENTINEL_DRILL_HASH` en core/src/fairness.rs. */
const SENTINEL_DRILL_HASH = 8278978469710358511n;

const bytes = readFileSync(new URL('../../public/bp_core.wasm', import.meta.url));

const event = (type: number, d = 0): WorldEvent => ({ type, a: 1, b: 2, c: 3, d, seq: 7 });

describe('shots that sentinels miss', () => {
  it('come right after the shot they belong to, so the tracer can end where the bullet did', async () => {
    const engine = await Engine.fromBytes(bytes);
    // El simulador no termina: gira y dispara hasta llegar a las oleadas con centinelas.
    engine.start({ mode: MODE.practice, map: 0, seed: 11, aimAssist: true, autoReload: true });
    const input = new Float32Array(INPUT_LEN);
    const events: WorldEvent[] = [];
    let seen = 0, shots = 0, misses = 0;
    for (let t = 0; t < 60 * 240; t += 1) {
      input[I.moveX] = t % 144 < 72 ? 1 : -1;
      input[I.lookDx] = 0.03;
      input[I.fireHeld] = 1;
      input[I.firePressed] = t % 12 === 0 ? 1 : 0;
      engine.tick(input);
      engine.state.readEvents(seen, events);
      events.forEach((e, i) => {
        seen = e.seq;
        if (e.type === EVT.enemyShot) {
          shots += 1;
          expect(e.d).toBe(ENEMY_KIND.sentinel);
        }
        if (e.type !== EVT.enemyMiss) return;
        misses += 1;
        expect(events[i - 1].type).toBe(EVT.enemyShot);
        expect(events[i - 1].seq).toBe(e.seq - 1);
      });
    }
    expect(shots).toBeGreaterThan(20);
    expect(misses).toBeGreaterThan(5);
    expect(misses).toBeLessThan(shots);
  });

  it('are heard at the wall they hit, and not at all when they hit nothing', () => {
    expect(effectsOf(event(EVT.enemyMiss, 1)).sounds).toEqual(['impact']);
    expect(effectsOf(event(EVT.enemyMiss, 0)).sounds).toEqual([]);
    expect(soundPlace(event(EVT.enemyMiss, 1))).toEqual({ x: 1, y: 2, z: 3 });
  });

  it('are simulated bit for bit the same by the wasm and by the native core', async () => {
    const { instance } = await WebAssembly.instantiate(bytes as BufferSource, {});
    const scenarioHash = instance.exports.bp_scenario_hash as (id: number, ticks: number) => bigint;
    expect(BigInt.asUintN(64, scenarioHash(6, 4000))).toBe(SENTINEL_DRILL_HASH);
  });
});

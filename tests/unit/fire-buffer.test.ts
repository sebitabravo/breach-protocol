import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { FIRE_BUFFER_TICKS, FireBuffer } from '../../src/input/fire-buffer';
import { Engine, hashSnapshot } from '../../src/wasm/bridge';
import { H, I, INPUT_LEN, MODE, WEAPON } from '../../src/wasm/protocol';

let engine: Engine;

beforeAll(async () => {
  engine = await Engine.fromBytes(readFileSync(new URL('../../public/bp_core.wasm', import.meta.url)));
});

/** Ticks en los que salió un disparo de la PB-01 para una lista de clics; con o sin el búfer de entrada. */
function shotsFor(clicks: readonly number[], ticks: number, buffered: boolean): number[] {
  engine.start({ mode: MODE.practice, map: 0, seed: 7, aimAssist: false, autoReload: true });
  const input = new Float32Array(INPUT_LEN);
  const buffer = new FireBuffer();
  const shots: number[] = [];
  if (engine.state.weapon !== WEAPON.sidearm) {
    input[I.switch] = WEAPON.sidearm;
    engine.tick(input);
    input[I.switch] = 0;
  }
  for (let i = 0; i < 30; i += 1) engine.tick(input);
  let before = engine.state.shots;
  for (let tick = 0; tick < ticks; tick += 1) {
    const clicked = clicks.includes(tick);
    if (clicked) buffer.press();
    const ready = engine.state.at(H.fireCooldown) <= 0 && !engine.state.reloading;
    input[I.firePressed] = (buffered ? buffer.take(ready) : clicked) ? 1 : 0;
    engine.tick(input);
    if (engine.state.shots > before) shots.push(tick);
    before = engine.state.shots;
  }
  return shots;
}

describe('semi-automatic fire buffer', () => {
  it('documents the loss it fixes: the core alone drops a click made during the cooldown', () => {
    expect(shotsFor([0, 5], 30, false)).toEqual([0]);
  });

  it('fires a click made 5 ticks after a shot on the first tick the weapon is ready', () => {
    const [first, second] = shotsFor([0, 5], 30, true);
    expect(first).toBe(0);
    expect(second).toBeGreaterThanOrEqual(11);
    expect(second).toBeLessThanOrEqual(12);
  });

  it('forgets a click that came too early instead of firing late', () => {
    expect(FIRE_BUFFER_TICKS).toBe(8);
    expect(shotsFor([0, 1], 40, true)).toEqual([0]);
  });

  it('never fires twice for one click', () => {
    expect(shotsFor([0], 60, true)).toEqual([0]);
  });

  it('recovers clicks from fast tapping that the core used to discard', () => {
    const taps = [0, 5, 9, 13, 20, 26];
    expect(shotsFor(taps, 60, true).length).toBeGreaterThan(shotsFor(taps, 60, false).length);
  });

  it('records exactly what the simulation consumed, so the replay still matches', () => {
    shotsFor([0, 5, 9, 13, 20, 26], 120, true);
    const live = hashSnapshot(engine.state.float);
    expect(engine.replayHash(engine.encodeLog())).toBe(live);
  });

  it('clears a pending click on pause or blur', () => {
    const buffer = new FireBuffer();
    buffer.press();
    buffer.clear();
    expect(buffer.take(true)).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import type { PlayOptions, SoundName } from '../../src/audio/audio';
import { Foley } from '../../src/audio/foley';
import { soundPlace } from '../../src/core/event-feedback';
import { effectsOf } from '../../src/core/events';
import { HEADSHOT_DAMAGE } from '../../src/core/constants';
import type { Snapshot } from '../../src/wasm/bridge';
import {
  E, ENEMY_BASE, ENEMY_KIND, ENEMY_STATE, ENEMY_STRIDE, EVT, MAX_ENEMIES, SNAPSHOT_LEN, WEAPON,
} from '../../src/wasm/protocol';

interface World {
  tick: number;
  py: number;
  grounded: boolean;
  speed: number;
  weapon: number;
  reloading: boolean;
  reloadProgress: number;
  robotX: number;
  robot: number;
}

function run() {
  const heard: [SoundName, PlayOptions | undefined][] = [];
  const foley = new Foley((name, options) => heard.push([name, options]));
  const world: World = {
    tick: 0, py: 0, grounded: true, speed: 0, weapon: WEAPON.carbine, reloading: false, reloadProgress: 0, robotX: 6,
    robot: ENEMY_STATE.dead,
  };
  const step = (change: Partial<World> = {}, stride = 0): void => {
    Object.assign(world, change, { tick: world.tick + 1 });
    const f = new Float32Array(SNAPSHOT_LEN);
    for (let i = 0; i < MAX_ENEMIES; i += 1) f[ENEMY_BASE + i * ENEMY_STRIDE + E.state] = ENEMY_STATE.dead;
    f.set([world.robotX, 0, 0, 0, 50, world.robot, ENEMY_KIND.sentinel, 0], ENEMY_BASE);
    foley.update({ ...world, float: f, px: 0, pz: 0 } as unknown as Snapshot, stride);
  };
  return { heard, step, names: () => heard.map(([name]) => name) };
}

describe('player foley', () => {
  it('plants one foot per camera step while walking, none standing or in the air', () => {
    const { step, names } = run();
    step();
    for (let i = 1; i <= 100; i += 1) step({ speed: 5 }, i * 0.2);
    expect(names().filter((name) => name === 'footstep')).toHaveLength(3);
    for (let i = 101; i <= 200; i += 1) step({ speed: 0 }, i * 0.2);
    for (let i = 201; i <= 300; i += 1) step({ speed: 5, grounded: false }, i * 0.2);
    expect(names().filter((name) => name === 'footstep')).toHaveLength(3);
  });

  it('hears the jump and a landing as loud as the fall', () => {
    const { step, heard, names } = run();
    step();
    step({ grounded: false, py: 0.09 });
    step({ py: 0.4 });
    step({ py: 0.28 });
    step({ py: 0.2, grounded: false });
    step({ py: 0.2, grounded: true });
    expect(names()).toEqual(['jump', 'land']);
    expect(heard[1][1]!.gain).toBeGreaterThan(0.5);
  });

  it('plays each reload stage once, in order, and starts over if the reload was cut', () => {
    const { step, names } = run();
    step();
    for (let p = 0; p <= 0.5; p += 0.02) step({ reloading: true, reloadProgress: p });
    step({ reloading: false, reloadProgress: 0 });
    expect(names()).toEqual(['magOut']);
    for (let p = 0; p < 1; p += 0.02) step({ reloading: true, reloadProgress: p });
    expect(names().slice(1)).toEqual(['magOut', 'magIn', 'boltBack', 'boltForward']);
  });

  it('feeds shells one by one into the shotgun', () => {
    const { step, names } = run();
    step({ weapon: WEAPON.shotgun });
    for (let p = 0; p < 1; p += 0.02) step({ reloading: true, reloadProgress: p });
    expect(names()).toEqual(['shell', 'shell', 'shell', 'boltBack', 'boltForward']);
  });

  it('hears a weapon change but not the weapon the match starts with', () => {
    const { step, names } = run();
    step();
    step({ weapon: WEAPON.sidearm });
    step();
    expect(names()).toEqual(['equip']);
  });
});

describe('robot footsteps', () => {
  it('places them where the robot is, only while it walks nearby and alive', () => {
    const { step, heard } = run();
    step({ robot: ENEMY_STATE.chase });
    for (let i = 0; i < 40; i += 1) step({ robotX: 6 - i * 0.04 });
    expect(heard.length).toBe(2);
    expect(heard[0][0]).toBe('robotStep');
    expect(heard[0][1]!.at!.x).toBeLessThan(6);
    const before = heard.length;
    for (let i = 0; i < 40; i += 1) step({ robotX: 40 - i * 0.04 });
    for (let i = 0; i < 40; i += 1) step({ robotX: 4 - i * 0.04, robot: ENEMY_STATE.dead });
    expect(heard.length).toBe(before);
  });
});

describe('event sounds', () => {
  const event = (type: number, values = {}) => ({ type, a: 1, b: 2, c: 3, d: 0, seq: 1, ...values });

  it('rings differently for a headshot', () => {
    expect(effectsOf(event(EVT.enemyHit, { d: HEADSHOT_DAMAGE })).sounds).toEqual(['headshot']);
    expect(effectsOf(event(EVT.enemyHit, { d: HEADSHOT_DAMAGE - 1 })).sounds).toEqual(['hit']);
  });

  it('puts world sounds in the world and confirmations in the centre', () => {
    for (const type of [EVT.wallHit, EVT.enemyDied, EVT.enemyShot, EVT.enemyWindup]) expect(
      soundPlace(event(type))).toEqual({ x: 1, y: 2, z: 3 });
    for (const type of [EVT.shot, EVT.enemyHit, EVT.reloadStart]) expect(soundPlace(event(type))).toBeUndefined();
  });

  it('ricochets one wall hit in four', () => {
    const sounds = [1, 2, 3, 4, 5, 6, 7, 8].map((seq) => effectsOf(event(EVT.wallHit, { seq })).sounds);
    expect(sounds.every((s) => s[0] === 'impact')).toBe(true);
    expect(sounds.filter((s) => s.includes('ricochet'))).toHaveLength(2);
  });
});

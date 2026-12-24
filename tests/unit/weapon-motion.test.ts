import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RAISE_TIME, reloadPose, Spring, WeaponMotion, type ViewMotion } from '../../src/render/weapon-motion';

const still: ViewMotion = { yaw: 0, pitch: 0, stride: 0, pace: 0, landing: 0, sprinting: false, reduced: false };
const KICK = { back: 0.02, pitch: 0.05, roll: 0.01 };
const settle = (motion: WeaponMotion, view: ViewMotion = still, seconds = 3) => {
  let out = motion.update(1 / 60, 0, false, view);
  for (let t = 0; t < seconds; t += 1 / 60) out = motion.update(1 / 60, 0, false, view);
  return { ...out };
};

describe('Spring', () => {
  it('lands on its target at any frame rate', () => {
    for (const fps of [20, 60, 144]) {
      const spring = new Spring(20, 0.7);
      spring.push(1);
      for (let t = 0; t < 2; t += 1 / fps) spring.step(0.3, 1 / fps);
      expect(spring.value, `${fps} fps`).toBeCloseTo(0.3, 4);
    }
  });

  it('kicks the same at 30 and 120 frames per second', () => {
    const peak = (fps: number): number => {
      const spring = new Spring(24, 0.7);
      spring.push(1);
      let top = 0;
      for (let t = 0; t < 0.4; t += 1 / fps) top = Math.max(top, spring.step(0, 1 / fps));
      return top;
    };
    expect(peak(30) / peak(120)).toBeGreaterThan(0.8);
  });
});

describe('WeaponMotion', () => {
  it('kicks back on a shot and returns to rest', () => {
    const motion = new WeaponMotion();
    motion.fire(KICK);
    let back = 0, pitch = 0;
    for (let i = 0; i < 12; i += 1) {
      const out = motion.update(1 / 60, 0, true);
      back = Math.max(back, out.z);
      pitch = Math.max(pitch, out.pitch);
    }
    expect(back).toBeGreaterThan(KICK.back * 0.6);
    expect(back).toBeLessThan(KICK.back * 1.6);
    expect(pitch).toBeGreaterThan(KICK.pitch * 0.6);
    for (const value of Object.values(motion.update(1, 0, false))) expect(value).toBeCloseTo(0, 9);
  });

  it('raises a new weapon in the time the core blocks fire', () => {
    const rust = readFileSync(new URL('../../core/src/player.rs', import.meta.url), 'utf8');
    expect(rust).toMatch(new RegExp(`fire_cd = (?:self\\.fire_cd\\.max\\()?${RAISE_TIME}`));
    const motion = new WeaponMotion();
    motion.equip();
    expect(motion.update(0.001, 0, false).y).toBeLessThan(-0.15);
    motion.update(RAISE_TIME, 0, false);
    expect(motion.offset.y).toBeCloseTo(0, 6);
  });

  it('trails behind a fast turn, barely when aiming', () => {
    const lag = (ads: number): number => {
      const motion = new WeaponMotion();
      motion.update(1 / 60, ads, false, still);
      let top = 0;
      for (let i = 1; i < 15; i += 1) top = Math.max(
        top, Math.abs(motion.update(1 / 60, ads, false, { ...still, yaw: i * 0.08 }).yaw));
      return top;
    };
    expect(lag(0)).toBeGreaterThan(0.02);
    expect(lag(1)).toBeLessThan(lag(0) * 0.3);
  });

  it('lowers the weapon while sprinting and brings it back to fire', () => {
    const motion = new WeaponMotion(), running = settle(motion, { ...still, sprinting: true });
    expect(running.yaw).toBeGreaterThan(0.4);
    motion.fire(KICK);
    let out = motion.update(1 / 60, 0, true, { ...still, sprinting: true });
    for (let i = 0; i < 12; i += 1) out = motion.update(1 / 60, 0, true, { ...still, sprinting: true });
    expect(out.yaw).toBeLessThan(0.05);
  });

  it('keeps still for reduced motion', () => {
    const motion = new WeaponMotion(), out = settle(motion, { ...still, reduced: true, pace: 1, stride: 2, yaw: 1 });
    for (const value of [out.x, out.y, out.yaw, out.roll]) expect(value).toBeCloseTo(0, 9);
  });
});

describe('reloadPose', () => {
  it('starts and ends exactly at rest', () => {
    for (const pump of [false, true]) for (const p of [0, 1]) {
      expect(reloadPose(p, pump)).toEqual({ tilt: 0, mag: 0, hand: 0, rack: 0, jolt: 0 });
    }
  });

  it('drops the magazine, brings it back and only then racks', () => {
    const at = (p: number) => reloadPose(p, false);
    expect(at(0.35).mag).toBeCloseTo(1, 2);
    expect(at(0.72).mag).toBeCloseTo(0, 2);
    expect(at(0.35).rack).toBe(0);
    expect(at(0.82).rack).toBeCloseTo(1, 2);
  });

  it('keeps the shotgun tube on the gun', () => {
    for (let p = 0; p <= 1; p += 0.05) expect(reloadPose(p, true).mag).toBe(0);
  });
});

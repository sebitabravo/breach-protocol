import { describe, expect, it } from 'vitest';
import {
  Biquad, RECIPES, render, renderBed, roomImpulse, SOUND_NAMES, type SoundName,
} from '../../src/audio/synth';

const RATE = 48_000;
const energy = (
  x: Float32Array, from = 0, to = x.length): number => x.subarray(from, to).reduce((sum, v) => sum + v * v, 0);
/** Energía por encima de una frecuencia, como fracción del total. */
function above(x: Float32Array, frequency: number): number {
  const filter = new Biquad('high', frequency, 0.7, RATE);
  return energy(x.map((v) => filter.step(v))) / energy(x);
}

describe('sound recipes', () => {
  it.each(SOUND_NAMES)('%s renders clean samples at its level, starts and ends without a click', (name) => {
    const x = render(RECIPES[name], RATE, 5), peak = x.reduce((top, v) => Math.max(top, Math.abs(v)), 0);
    expect(x.every(Number.isFinite)).toBe(true);
    expect(peak).toBeLessThanOrEqual(RECIPES[name].level + 1e-6);
    expect(peak).toBeGreaterThan(RECIPES[name].level * 0.8);
    expect(Math.abs(x[x.length - 1])).toBeLessThan(1e-6);
    expect(x.length / RATE).toBeLessThan(1.6);
  });

  it('is deterministic, and another seed is another take of the same sound', () => {
    const [a, b, c] = [1, 1, 2].map((seed) => render(RECIPES.shotCarbine, RATE, seed));
    expect(b).toEqual(a);
    expect(c).not.toEqual(a);
    expect(Math.abs(c.length - a.length) / a.length).toBeLessThan(0.05);
  });

  it('gives every shot an instant attack and a tail that dies away', () => {
    for (const name of ['shotSidearm', 'shotCarbine', 'shotShotgun'] satisfies SoundName[]) {
      const x = render(RECIPES[name], RATE, 9), ms = RATE / 1000;
      expect(energy(x, 0, 3 * ms), name).toBeGreaterThan(energy(x) * 0.02);
      expect(energy(x, Math.floor(x.length * 0.6)), name).toBeLessThan(energy(x) * 0.05);
    }
  });

  it('makes the shotgun the heaviest shot and the pistol the snappiest', () => {
    const [pistol, rifle, shotgun] = (
      ['shotSidearm', 'shotCarbine', 'shotShotgun'] as const).map((name) => render(RECIPES[name], RATE, 4));
    expect(energy(shotgun)).toBeGreaterThan(energy(rifle) * 1.5);
    expect(energy(rifle)).toBeGreaterThan(energy(pistol));
    expect(above(pistol, 1000)).toBeGreaterThan(above(shotgun, 1000));
  });

  it('tells a headshot from a body hit by ear: brighter and longer', () => {
    const body = render(RECIPES.hit, RATE, 4), head = render(RECIPES.headshot, RATE, 4);
    expect(above(head, 1500)).toBeGreaterThan(above(body, 1500) * 1.5);
    expect(head.length).toBeGreaterThan(body.length * 2);
  });
});

describe('room', () => {
  it('decays over its length and keeps both ears different', () => {
    const [left, right] = roomImpulse(RATE, 1.2, 5000, 3);
    expect(left).not.toEqual(right);
    expect(energy(left, Math.floor(left.length * 0.7))).toBeLessThan(energy(left) * 0.01);
  });

  it('loops its ambience without a jump at the seam', () => {
    const x = renderBed({ hum: [50, 100], humGain: 0.3, air: [400, 0.5], airGain: 0.4, rumble: 0.4 }, RATE, 3, 8);
    const steps = Array.from({ length: 4000 }, (_, i) => Math.abs(x[i + 1] - x[i])).sort((a, b) => a - b);
    expect(Math.abs(x[0] - x[x.length - 1])).toBeLessThanOrEqual(steps[steps.length - 1] * 1.5);
    expect(x.every((v) => Math.abs(v) <= 0.7 + 1e-6)).toBe(true);
  });
});

it('renders the same sound for the same seed', () => {
  expect(render(RECIPES.hit, RATE, 12)).toEqual(render(RECIPES.hit, RATE, 12));
  expect(render(RECIPES.hit, RATE, 12)).not.toEqual(render(RECIPES.hit, RATE, 13));
});

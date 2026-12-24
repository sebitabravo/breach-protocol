import { describe, expect, it } from 'vitest';
import { LookDrag, lookGain, STICK_DEAD_ZONE, STICK_RADIUS, stickVector } from '../../src/input/touch-feel';

describe('stickVector', () => {
  it('ignores a resting thumb and leaves the dead zone without a jump', () => {
    const edge = STICK_RADIUS * STICK_DEAD_ZONE;
    expect(stickVector(edge * 0.9, 0)).toMatchObject({ x: 0, y: 0 });
    expect(stickVector(edge * 1.05, 0).x).toBeGreaterThan(0);
    expect(stickVector(edge * 1.05, 0).x).toBeLessThan(0.02);
  });

  it('never exceeds length 1, not even on a diagonal, and keeps the knob on the ring', () => {
    for (const [dx, dy] of [[500, 0], [300, 300], [-80, 90], [0, -400]]) {
      const { x, y, knobX, knobY } = stickVector(dx, dy);
      expect(Math.hypot(x, y)).toBeCloseTo(1, 6);
      expect(Math.hypot(knobX, knobY)).toBeCloseTo(STICK_RADIUS, 6);
    }
  });

  it('pushes forward when the thumb goes up the screen', () => {
    expect(stickVector(0, -STICK_RADIUS)).toMatchObject({ x: 0, y: 1 });
    expect(stickVector(0, 0)).toEqual({ x: 0, y: 0, knobX: 0, knobY: 0 });
  });
});

describe('look curve', () => {
  it('is finer than 1:1 when slow, faster on a flick, and never goes down with speed', () => {
    expect(lookGain(0)).toBeLessThan(1);
    expect(lookGain(5000)).toBeGreaterThan(1.5);
    for (let v = 0; v < 2000; v += 50) expect(lookGain(v + 50)).toBeGreaterThanOrEqual(lookGain(v));
  });

  it('turns further with the same swipe done faster', () => {
    const swipe = (step: number): number => {
      const drag = new LookDrag(0, 0, 0);
      let total = 0;
      for (let i = 1; i <= 20; i += 1) total += drag.move(i * 10, 0, i * step).dx;
      return total;
    };
    expect(swipe(8)).toBeGreaterThan(swipe(100) * 1.5);
    expect(swipe(100)).toBeCloseTo(200 * lookGain(100), 0);
  });

  it('passes raw pixels through when the event has no timestamp', () => {
    expect(new LookDrag(5, 5, NaN).move(15, 1, NaN)).toEqual({ dx: 10, dy: -4 });
  });
});

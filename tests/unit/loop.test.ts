import { describe, expect, it } from 'vitest';
import { FIXED_DT, FRAME_RATES, FramePacer, FixedStepLoop, MAX_FRAME_DT, MAX_STEPS, frameIntervalMs } from '../../src/core/loop';

describe('FixedStepLoop', () => {
  it('uses the 60 Hz defaults', () => {
    expect(FIXED_DT).toBeCloseTo(1 / 60, 12);
    expect(MAX_FRAME_DT).toBe(0.1);
    expect(MAX_STEPS).toBe(5);
  });

  it('a 1/60 s frame produces exactly one step and alpha 0', () => {
    const loop = new FixedStepLoop();
    const result = loop.advance(1 / 60);
    expect(result.steps).toBe(1);
    expect(result.alpha).toBe(0);
    expect(result.dropped).toBe(0);
    expect(loop.pending).toBeCloseTo(0, 12);
  });

  it('sixty 1/60 s frames produce exactly sixty steps (no drift)', () => {
    const loop = new FixedStepLoop();
    let steps = 0;
    for (let i = 0; i < 60; i += 1) steps += loop.advance(1 / 60).steps;
    expect(steps).toBe(60);
    expect(loop.pending).toBeLessThan(1e-9);
  });

  it('a 150 ms frame is clamped to MAX_FRAME_DT and drops surplus ticks', () => {
    const loop = new FixedStepLoop();
    const result = loop.advance(0.15); // 0.15 s clamped to 0.1 s = 6 ticks, capped at 5
    expect(result.steps).toBe(MAX_STEPS);
    expect(result.dropped).toBe(1);
    expect(result.alpha).toBe(0);
    expect(loop.pending).toBe(0);
  });

  it('maxSteps caps the step count and reports dropped ticks', () => {
    const loop = new FixedStepLoop(1 / 60, 2, 0.1);
    const result = loop.advance(0.1); // 6 ticks wanted, only 2 allowed
    expect(result.steps).toBe(2);
    expect(result.dropped).toBe(4);
  });

  it('alpha stays in [0, 1) and the accumulator never goes negative', () => {
    const loop = new FixedStepLoop();
    for (const frame of [1 / 240, 1 / 90, 1 / 60, 1 / 45, 1 / 30]) {
      const result = loop.advance(frame);
      expect(result.alpha).toBeGreaterThanOrEqual(0);
      expect(result.alpha).toBeLessThan(1);
      expect(loop.pending).toBeGreaterThanOrEqual(0);
    }
  });

  it('fractional accumulation interpolates: leftover time surfaces as alpha', () => {
    const loop = new FixedStepLoop();
    // Two 120 Hz frames: half a tick each; the second completes one step.
    const first = loop.advance(1 / 120);
    expect(first.steps).toBe(0);
    expect(first.alpha).toBeCloseTo(0.5, 10);
    const second = loop.advance(1 / 120);
    expect(second.steps).toBe(1);
    expect(second.alpha).toBeCloseTo(0, 10);
  });

  it('negative frame times are treated as zero', () => {
    const loop = new FixedStepLoop();
    const result = loop.advance(-1);
    expect(result).toEqual({ steps: 0, alpha: 0, dropped: 0 });
  });

  it('a 60 Hz cap draws every 16.7 ms frame and a 30 Hz cap draws every other one', () => {
    const pacer = new FramePacer();
    const frame = 1000 / 60;
    let drawn = 0;
    for (let i = 0; i < 60; i += 1) if (pacer.present(frame, '60')) drawn += 1;
    expect(drawn).toBe(60);

    const half = new FramePacer();
    drawn = 0;
    for (let i = 0; i < 60; i += 1) if (half.present(frame, '30')) drawn += 1;
    expect(drawn).toBe(30);
  });

  it('a 120 Hz monitor with a 60 cap draws one frame and skips the next', () => {
    const pacer = new FramePacer();
    const frame = 1000 / 120;
    const draws = [pacer.present(frame, '60'), pacer.present(frame, '60'), pacer.present(frame, '60'), pacer.present(frame, '60')];
    expect(draws).toEqual([true, false, true, false]);
  });

  it('unlimited draws every callback, and a hostile gap does not burst extra draws', () => {
    const pacer = new FramePacer();
    expect(pacer.present(1, 'unlimited')).toBe(true);
    expect(pacer.present(1, 'unlimited')).toBe(true);
    expect(frameIntervalMs('unlimited')).toBe(0);
    expect(FRAME_RATES).toEqual(['30', '60', '120', 'unlimited']);
    const capped = new FramePacer();
    expect(capped.present(100, '60')).toBe(true);
    expect(capped.present(1, '60')).toBe(false);
  });

  it('a frame without a measurable interval still draws, and does not spend the cap', () => {
    const pacer = new FramePacer();
    expect(pacer.present(0, '60')).toBe(true);
    expect(pacer.present(1000 / 120, '60')).toBe(true);
    // Al reanudar, el primer rAF puede traer una marca anterior al reloj guardado.
    expect(pacer.present(-3, '60')).toBe(true);
    expect(pacer.present(1000 / 120, '60')).toBe(false);
    expect(pacer.present(1000 / 120, '60')).toBe(true);
  });

  it('reset clears pending time', () => {
    const loop = new FixedStepLoop();
    loop.advance(1 / 120);
    expect(loop.pending).toBeGreaterThan(0);
    loop.reset();
    expect(loop.pending).toBe(0);
    expect(loop.advance(0.001).steps).toBe(0);
  });
});

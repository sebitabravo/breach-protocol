import { describe, expect, it } from 'vitest';
import { PLAY_PIXEL_BUDGET, PRESETS, playPixelRatio } from '../../src/render/presets';

const pixels = (dpr: number, w: number, h: number) => dpr * dpr * w * h;

describe('playPixelRatio', () => {
  it('keeps high at 1.26 MP because 1.8 MP missed the 4× MSAA frame tail on confirmation', () => {
    const dpr = playPixelRatio(PRESETS.high, 1600, 900, Infinity, 2);
    expect(pixels(dpr, 1600, 900)).toBeCloseTo(1_260_000);
  });

  it('does not touch a small screen that already fits the budget', () => {
    expect(playPixelRatio(PRESETS.high, 800, 390, Infinity, 2)).toBe(2);
  });

  it('keeps low and medium inside their own, tighter budgets', () => {
    for (const name of ['low', 'medium'] as const) {
      const dpr = playPixelRatio(PRESETS[name], 1600, 900, Infinity, 2);
      expect(pixels(dpr, 1600, 900)).toBeLessThanOrEqual(PLAY_PIXEL_BUDGET[name] + 1);
    }
  });

  it('respects the device cap and the real device pixel ratio', () => {
    expect(playPixelRatio(PRESETS.high, 400, 300, 1.75, 3)).toBe(1.75);
    expect(playPixelRatio(PRESETS.high, 400, 300, Infinity, 1)).toBe(1);
  });
});

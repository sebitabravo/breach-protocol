import { expect, it } from 'vitest';
import { nextAdsHeld } from '../../src/input/input';

it('hold mode follows the button down and up', () => {
  expect(nextAdsHeld(false, false, true)).toBe(true);
  expect(nextAdsHeld(true, false, false)).toBe(false);
});

it('toggle mode flips on press and ignores release', () => {
  expect(nextAdsHeld(false, true, true)).toBe(true);
  expect(nextAdsHeld(true, true, false)).toBe(true);
  expect(nextAdsHeld(true, true, true)).toBe(false);
});

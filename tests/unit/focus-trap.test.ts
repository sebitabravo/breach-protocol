import { expect, it } from 'vitest';
import { trapEdge } from '../../src/ui/focus-trap';

it('wraps Tab from the last control back to the first', () => {
  expect(trapEdge(4, 3, false)).toBe(0);
  expect(trapEdge(4, 1, false)).toBeNull();
});

it('wraps Shift+Tab from the first control back to the last', () => {
  expect(trapEdge(4, 0, true)).toBe(3);
  expect(trapEdge(4, 2, true)).toBeNull();
});

it('pulls focus that escaped the dialog back inside', () => {
  expect(trapEdge(4, -1, false)).toBe(0);
  expect(trapEdge(4, -1, true)).toBe(3);
});

it('does nothing when the dialog has no controls', () => {
  expect(trapEdge(0, -1, false)).toBeNull();
});

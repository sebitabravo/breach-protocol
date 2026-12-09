import { expect, it } from 'vitest';
import { DEFAULT_BINDS, rebind, sanitizeBinds } from '../../src/input/bindings';

it('keeps the shipped keys when nothing was stored', () => {
  expect(sanitizeBinds(undefined)).toEqual(DEFAULT_BINDS);
});

it('keeps a saved swap of two keys', () => {
  const swapped = sanitizeBinds({ ...DEFAULT_BINDS, reload: 'KeyE', interact: 'KeyR' });
  expect(swapped.reload).toBe('KeyE');
  expect(swapped.interact).toBe('KeyR');
});

it('drops a duplicated key and Escape', () => {
  const clean = sanitizeBinds({ ...DEFAULT_BINDS, reload: 'KeyE', interact: 'KeyE' });
  expect(clean.reload).toBe('KeyR');
  expect(clean.interact).toBe('KeyE');
  expect(sanitizeBinds({ reload: 'Escape' }).reload).toBe('KeyR');
});

it('swaps the previous owner when a key moves', () => {
  const next = rebind(DEFAULT_BINDS, 'reload', 'KeyE');
  expect(next.reload).toBe('KeyE');
  expect(next.interact).toBe('KeyR');
});

import { afterEach, describe, expect, it } from 'vitest';
import { effectsOf } from '../../src/core/events';
import { pauseSubtitle } from '../../src/core/screens';
import { ES } from '../../src/i18n/catalog';
import { setLocale } from '../../src/i18n/runtime';
import { EVT, WAVE_START_REASON } from '../../src/wasm/protocol';

afterEach(() => setLocale('es'));

const feed = (type: number, values = {}) =>
  effectsOf({ type, a: 0, b: 0, c: 0, d: 0, seq: 1, ...values }).feed.map((line) => line.text);

describe('what a match says while it runs', () => {
  it('speaks the language of the player', () => {
    setLocale('en');
    expect(feed(EVT.waveStart, { a: 3, b: WAVE_START_REASON.accelerated })).toEqual(['wave 3 · accelerated']);
    expect(feed(EVT.enemyDied, { d: 1 })).toEqual(['sentinel down']);
    expect(pauseSubtitle('run', 2)).toBe('Sector 03 · protocol under way');
  });

  it('leaves no notice in Spanish for a player who chose English', () => {
    const spanish = new Set<string>(Object.values(ES));
    setLocale('en');
    for (const type of Object.values(EVT)) for (const b of [0, 1, 2]) {
      for (const text of feed(type, { a: 1, b })) expect(spanish.has(text), text).toBe(false);
    }
  });
});

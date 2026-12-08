import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../../src/styles/tokens.css', import.meta.url), 'utf8');

function token(name: string): string {
  const match = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(css);
  if (!match) throw new Error(`token --${name} not found`);
  return match[1];
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const value = parseInt(hex.slice(i, i + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe('color-vision HUD pairs stay at 4.5:1', () => {
  const pairs = [
    ['#ffce6b', '#000000'],
    ['#8ec5ff', '#000000'],
    ['#ff5b6b', '#000000'],
    ['#d7a2ff', '#000000'],
    ['#8a5200', '#ffffff'],
    ['#0b3f91', '#ffffff'],
    ['#c92f3f', '#ffffff'],
    ['#5a2d82', '#ffffff'],
  ] as const;
  for (const [ink, paper] of pairs) {
    it(`${ink} on ${paper}`, () => {
      expect(contrast(ink, paper)).toBeGreaterThanOrEqual(4.5);
    });
  }
});

describe('text tokens meet WCAG 1.4.3 (4.5:1) on the surfaces they sit on', () => {
  const surfaces = ['bg', 'surface-1', 'surface-2'];
  for (const text of ['text', 'muted', 'subtle', 'primary', 'danger']) {
    for (const surface of surfaces) {
      it(`--${text} on --${surface}`, () => {
        expect(contrast(token(text), token(surface))).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});

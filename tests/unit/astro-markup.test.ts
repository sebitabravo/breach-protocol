/**
 * El marcado vive en componentes `.astro` y su texto sale del catálogo. TypeScript no revisa esos archivos:
 * una clave mal escrita se vería como texto en pantalla.
 */
import { describe, expect, it } from 'vitest';
import { ES } from '../../src/i18n/catalog';

const sources = import.meta.glob<string>('../../src/**/*.astro', { query: '?raw', import: 'default', eager: true });
const files = Object.entries(sources);

/** Literales con forma de clave: `seccion.nombre`. */
const KEY = /['"]([a-z][A-Za-z]+\.[a-z][A-Za-z0-9]+)['"]/g;

describe('astro markup', () => {
  it('finds the page, the layout and its components', () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it.each(files)('%s only names keys that the catalog has', (_file, source) => {
    const unknown = [...source.matchAll(KEY)].map(([, key]) => key).filter((key) => !(key in ES));
    expect(unknown).toEqual([]);
  });

  it.each(files)('%s shows the same key it hands to the locale switch', (_file, source) => {
    const pairs = [
      ...source.matchAll(/data-i18n="([^"]+)"[^>]*>\{t\('([^']+)'\)\}/g),
      ...source.matchAll(/aria-label=\{t\('([^']+)'\)\}[^>]*data-i18n-aria="([^"]+)"/g),
    ];
    expect(pairs.filter(([, a, b]) => a !== b).map(([match]) => match)).toEqual([]);
  });
});

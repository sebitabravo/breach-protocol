import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

interface Manifest {
  start_url: string;
  scope: string;
  display: string;
  orientation: string;
  icons: { src: string; sizes: string; type: string }[];
}

const root = new URL('../../', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('public/manifest.webmanifest', root), 'utf8')) as Manifest;
const html = readFileSync(new URL('src/layouts/BaseLayout.astro', root), 'utf8');

/** Ancho y alto del encabezado de un PNG. */
function pngSize(path: string): string {
  const bytes = readFileSync(new URL(`public/${path}`, root));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(String.fromCharCode(...bytes.subarray(1, 4))).toBe('PNG');
  return `${view.getUint32(16)}x${view.getUint32(20)}`;
}

describe('web app manifest', () => {
  it('opens full screen and sideways, from whatever path the site is published on', () => {
    expect([manifest.display, manifest.orientation]).toEqual(['fullscreen', 'landscape']);
    expect([manifest.start_url, manifest.scope]).toEqual(['.', '.']);
  });

  it('ships every icon it names, at the size it says', () => {
    expect(manifest.icons.length).toBeGreaterThan(2);
    for (const { src, sizes } of manifest.icons) {
      expect(src.startsWith('/')).toBe(false);
      expect(pngSize(src), src).toBe(sizes);
    }
    const touch = /rel="apple-touch-icon" href=\{`\$\{base\}([^`]+)`\}/.exec(html)?.[1];
    expect(pngSize(touch!)).toBe('180x180');
  });

  it('keeps them out of a folder called icons, which the usual macOS gitignore drops', () => {
    for (const { src } of manifest.icons) expect(src).not.toMatch(/^icons\//i);
  });
});

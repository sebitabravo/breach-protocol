import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import atlas from '../../src/render/models/atlas.json';
import light from '../../src/render/models/light.json';

const read = (path: string): Uint8Array => readFileSync(new URL(`../../public/assets/${path}`, import.meta.url));
const text = (bytes: Uint8Array): string => String.fromCharCode(...bytes);

/** CRC-32 encadenable, el mismo de zlib: art/blender estampa con él la versión de cada archivo. */
function crc32(bytes: Uint8Array, seed = 0): number {
  let code = ~seed;
  for (const byte of bytes) {
    code ^= byte;
    for (let bit = 0; bit < 8; bit += 1) code = (code >>> 1) ^ (0xedb88320 & -(code & 1));
  }
  return ~code >>> 0;
}
const hex = (code: number): string => code.toString(16).padStart(8, '0');

describe('baked assets', () => {
  // /assets/ se sirve con caché de un año: con la versión vieja en la URL, el jugador vería el horneado anterior.
  it.each(Object.entries(atlas))('the %s atlas carries the version of the files on disk', (family, version) => {
    const files = ['color', 'orm', 'normal'].map((kind) => read(`textures/models/${family}_${kind}.webp`));
    expect(hex(files.reduce((code, bytes) => crc32(bytes, code), 0))).toBe(version);
  });

  it.each(light.map((sector, id) => [id, sector.version] as const))('the light of sector %i carries its version', (id, version) => {
    expect(hex(crc32(read(`light/sector-${id}.lv`)))).toBe(version);
  });

  it('ships real WebP within the download budget', () => {
    let total = 0;
    for (const family of Object.keys(atlas)) {
      for (const kind of ['color', 'normal', 'orm']) {
        const bytes = read(`textures/models/${family}_${kind}.webp`);
        // Blender guarda un PNG con extensión .webp si la imagen no está en memoria: pesa diez veces más.
        expect(text(bytes.subarray(0, 4)) + text(bytes.subarray(8, 12)), `${family}_${kind}`).toBe('RIFFWEBP');
        total += bytes.length;
      }
    }
    expect(total).toBeLessThan(2.5 * 1024 * 1024);
  });
});

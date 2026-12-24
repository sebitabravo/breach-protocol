import { describe, expect, it } from 'vitest';
import { controlFloor } from '../../src/render/architecture';
import { MeshBuilder } from '../../src/render/geometry';
import { controlDecalUV } from '../../src/render/textures';

type Tile = Parameters<typeof controlDecalUV>[0];

/** Hacia dónde crece V y U en el piso para cada estampa de un tipo: signo de z y de x. */
function orientation(tile: Tile): { up: number; right: number }[] {
  const decals = new MeshBuilder();
  controlFloor(decals, new MeshBuilder(), 12.35);
  const geometry = decals.build();
  const position = geometry.getAttribute('position'), uv = geometry.getAttribute('uv');
  const [u0, v0, u1, v1] = controlDecalUV(tile);
  const inside = (i: number): boolean => uv.getX(i) >= u0 - 1e-6 && uv.getX(i) <= u1 + 1e-6
    && uv.getY(i) >= v0 - 1e-6 && uv.getY(i) <= v1 + 1e-6;
  const out: { up: number; right: number }[] = [];
  for (let quad = 0; quad < position.count; quad += 4) {
    const corners = [0, 1, 2, 3].map((i) => quad + i);
    if (!corners.every(inside)) continue;
    const mean = (pick: (i: number) => boolean, axis: 'getX' | 'getZ'): number => {
      const chosen = corners.filter(pick);
      return chosen.reduce((sum, i) => sum + position[axis](i), 0) / chosen.length;
    };
    const top = (i: number): boolean => uv.getY(i) > (v0 + v1) / 2;
    const east = (i: number): boolean => uv.getX(i) > (u0 + u1) / 2;
    out.push({
      up: Math.sign(mean(top, 'getZ') - mean((i) => !top(i), 'getZ')),
      right: Math.sign(mean(east, 'getX') - mean((i) => !east(i), 'getX')),
    });
  }
  return out;
}

describe('Sector 01 floor stencils', () => {
  it('reads the S-01 CONTROL code the right way round for a player walking in from the spawn (towards -Z)', () => {
    const codes = orientation('code');
    expect(codes).toHaveLength(3);
    // Letra derecha: la parte de arriba queda más lejos (-Z) y el texto avanza hacia +X.
    for (const code of codes) expect(code).toEqual({ up: -1, right: 1 });
  });

  it('keeps the chevrons pointing at the core', () => {
    const chevrons = orientation('chevrons');
    expect(chevrons).toHaveLength(5);
    for (const chevron of chevrons) expect(chevron.up).toBe(1);
  });
});

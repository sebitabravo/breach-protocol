import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ArenaBuild } from '../../src/render/arena';
import { INK_ORDER, inkMaterial } from '../../src/render/ink';
import {
  controlDecalUV, CONTROL_DECAL_SCALE, METAL_ALPHA, paintDecalAtlas, type Canvas2D, type CanvasSurface,
} from '../../src/render/textures';
import { lookFor } from '../../src/render/themes';
import { arenaBoxes } from '../../src/world/layout';
import type { MapData } from '../../src/world/map';

interface Op { name: string; args: number[]; mode: string; fill: string }

/** Lienzo que anota cada llamada con el modo de mezcla y el color vigentes. */
function recorder(): { ops: Op[]; sizes: number[][]; factory: (w: number, h: number) => CanvasSurface } {
  const ops: Op[] = [], sizes: number[][] = [];
  const state: Record<string, unknown> = { globalCompositeOperation: 'source-over', fillStyle: '' };
  const ctx = new Proxy(state, {
    get: (target, name: string) => target[name] ?? ((...args: number[]) => {
      ops.push({ name, args, mode: String(target.globalCompositeOperation), fill: String(target.fillStyle) });
    }),
  }) as unknown as Canvas2D;
  const factory = (width: number, height: number): CanvasSurface => {
    sizes.push([width, height]);
    return { width, height, getContext: () => ctx };
  };
  return { ops, sizes, factory };
}

describe('worn paint', () => {
  it('patches every shader hook it relies on, so a three.js upgrade cannot drop the wear silently', () => {
    const { vertexShader, fragmentShader } = THREE.ShaderLib.physical;
    const shader = {
      vertexShader, fragmentShader, uniforms: {},
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    inkMaterial(null).onBeforeCompile(shader, null as unknown as THREE.WebGLRenderer);
    expect(shader.fragmentShader).toContain('float inkNoise(vec3 p)');
    expect(shader.fragmentShader).toContain('float worn =');
    expect(shader.fragmentShader).toContain(`smoothstep(${METAL_ALPHA.toFixed(2)} + 0.03`);
    expect(shader.fragmentShader).toContain('bakedIrradiance(vec3 world');
    expect(shader.fragmentShader).toContain('vViewPosition');
  });

  it('blends over the floor and is drawn before the contact shadows, which must darken it too', () => {
    const map: MapData = { id: 1, solids: [], nodes: [], spawns: [], halfX: 29, halfZ: 15 } as unknown as MapData;
    const arena = new ArenaBuild(map, arenaBoxes(map), lookFor('cryo'));
    try {
      const meshes = arena.group.children as THREE.Mesh<THREE.BufferGeometry, THREE.Material>[];
      const ink = meshes.find((mesh) => mesh.renderOrder === INK_ORDER)!;
      expect(ink.material.transparent).toBe(true);
      expect(ink.material.depthWrite).toBe(false);
      for (const other of meshes) if (other !== ink) expect(other.renderOrder).toBeGreaterThan(INK_ORDER);
    } finally {
      arena.dispose();
    }
  });
});

describe('decal atlas', () => {
  it('marks stamped metal with a lower alpha so it is never chipped like paint', () => {
    const { ops, factory } = recorder();
    paintDecalAtlas(factory, 'SECTOR 01', true);
    const marked = ops.filter((op) => op.mode === 'destination-out');
    expect(marked).toHaveLength(3);
    for (const [i, tile] of (['socket', 'grille', 'drain'] as const).entries()) {
      const [u0] = controlDecalUV(tile);
      expect(marked[i].args[0]).toBeCloseTo(u0 * CONTROL_DECAL_SCALE * 1024, 5);
      expect(marked[i].fill).toBe(`rgba(0,0,0,${(1 - METAL_ALPHA).toFixed(2)})`);
    }
  });

  it('doubles its pixels without moving a single stamp', () => {
    const plain = recorder(), dense = recorder();
    paintDecalAtlas(plain.factory, 'SECTOR 01', true);
    paintDecalAtlas(dense.factory, 'SECTOR 01', true, 2);
    expect([plain.sizes, dense.sizes]).toEqual([[[1024, 512]], [[2048, 1024]]]);
    expect(dense.ops[0]).toMatchObject({ name: 'scale', args: [2, 2] });
    expect(dense.ops.slice(1)).toEqual(plain.ops);
  });
});

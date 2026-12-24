import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LightVolume, receiveBakedLight, SIDE } from '../../src/render/light-volume';
import index from '../../src/render/models/light.json';
import { arenaBoxes } from '../../src/world/layout';
import { Engine } from '../../src/wasm/bridge';

const path = (sector: number) => new URL(`../../public/assets/light/sector-${sector}.lv`, import.meta.url);
const packed = (sector: number) => new Response(new Uint8Array(readFileSync(path(sector))));
const serve = (url: string) => Promise.resolve(packed(Number(/sector-(\d)/.exec(url)![1])));
const unpackedSize = async (sector: number) =>
  (await new Response(packed(sector).body!.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()).byteLength;
const green = (out: Float32Array, side: number): number => out[side * 3 + 1];

async function loaded(sector: number): Promise<LightVolume> {
  const volume = new LightVolume();
  volume.setSector(sector, serve);
  await vi.waitFor(() => expect(volume.sample(new THREE.Vector3(), new Float32Array(18))).toBe(true));
  return volume;
}

afterEach(() => vi.restoreAllMocks());

describe('baked light files', () => {
  it('ship one volume per sector, with the size and extent the index promises', async () => {
    const engine = await Engine.fromBytes(readFileSync(new URL('../../public/bp_core.wasm', import.meta.url)));
    for (const sector of [0, 1, 2]) {
      const map = engine.loadMap(sector), { cells: [w, h, d], min, cell, version } = index[sector];
      expect(await unpackedSize(sector)).toBe(w * h * d * 18);
      expect(version).toMatch(/^[0-9a-f]{8}$/);
      expect([min[0], min[2]]).toEqual([-map.halfX + 1, -map.halfZ + 1]);
      expect([w * cell, d * cell]).toEqual([2 * map.halfX - 2, 2 * map.halfZ - 2]);
      expect(arenaBoxes(map).some((box) => box.material === 'glow')).toBe(true);
    }
  });
});

describe('LightVolume', () => {
  it('lights floors from the lamps above, more than ceilings from below', async () => {
    for (const sector of [0, 1, 2]) {
      const volume = await loaded(sector), out = new Float32Array(18);
      volume.sample(new THREE.Vector3(6, 1.6, 12), out);
      expect(green(out, SIDE.posY), `sector ${sector}`).toBeGreaterThan(green(out, SIDE.negY) * 1.5);
      expect(out.every((v) => v >= 0 && Number.isFinite(v))).toBe(true);
      volume.dispose();
    }
  });

  it('is darker behind the perimeter partition than in the open hall', async () => {
    const volume = await loaded(0), open = new Float32Array(18), tucked = new Float32Array(18);
    volume.sample(new THREE.Vector3(-6, 0.6, 0), open);
    volume.sample(new THREE.Vector3(-15.5, 0.6, -13), tucked);
    expect(green(tucked, SIDE.posY)).toBeLessThan(green(open, SIDE.posY) * 0.7);
    volume.dispose();
  });

  it('fades in, and starts over in another sector', async () => {
    const volume = await loaded(0);
    expect(volume.amount).toBe(0);
    volume.update(0.4);
    expect(volume.amount).toBeCloseTo(0.5, 5);
    volume.update(5);
    expect(volume.amount).toBe(1);
    volume.setSector(1);
    expect(volume.amount).toBe(0);
    expect(volume.sample(new THREE.Vector3(), new Float32Array(18))).toBe(false);
    volume.dispose();
  });

  it('asks for each file once and survives a missing one', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const fetchFile = vi.fn(() => Promise.resolve(new Response('', { status: 404 })));
    const volume = new LightVolume();
    volume.setSector(2, fetchFile);
    volume.setSector(2, fetchFile);
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    expect(fetchFile).toHaveBeenCalledTimes(1);
    volume.update(1);
    expect(volume.amount).toBe(0);
    volume.dispose();
  });

  it('keeps the shader anchors it depends on in this version of three', () => {
    const shader = { uniforms: {}, vertexShader: '', fragmentShader: THREE.ShaderLib.physical.fragmentShader };
    receiveBakedLight(shader as never);
    expect(shader.fragmentShader).toContain('vec3 bakedIrradiance(');
    expect(shader.fragmentShader).toContain('irradiance += bakedIrradiance(');
    expect(shader.uniforms).toHaveProperty('uLight');
  });
});

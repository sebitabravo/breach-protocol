import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { ArenaBuild } from '../../src/render/arena';
import { rackLeds, rackModules, TOWER_HEIGHT, TOWER_ROWS, towerModules, type Module } from '../../src/render/cladding';
import { MeshBuilder } from '../../src/render/geometry';
import { ModelPack } from '../../src/render/models/model-pack';
import propsIndex from '../../src/render/models/props.json';
import { lookFor } from '../../src/render/themes';
import { arenaBoxes } from '../../src/world/layout';
import { SOLID_KIND, type MapData, type Solid } from '../../src/world/map';
import { Engine } from '../../src/wasm/bridge';

const bytes = readFileSync(new URL('../../src/render/models/props.bin', import.meta.url));
const source = `data:,${btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))}`;
const pack = new ModelPack(source, propsIndex);
let maps: MapData[];
beforeAll(async () => {
  const engine = await Engine.fromBytes(readFileSync(new URL('../../public/bp_core.wasm', import.meta.url)));
  maps = [0, 1, 2].map((id) => engine.loadMap(id));
});

/** Caja que ocupan los módulos ya puestos en el sector. */
function extent(modules: readonly Module[]): THREE.Box3 {
  const box = new THREE.Box3(), p = new THREE.Vector3();
  for (const { mesh, place } of modules) {
    const { position } = pack.mesh(mesh);
    for (let i = 0; i < position.length; i += 3) box.expandByPoint(p.fromArray(position, i).applyMatrix4(place));
  }
  return box;
}
const of = (map: MapData, kind: number): Solid[] => map.solids.filter((s) => s.kind === kind);

describe('cladding over the collision boxes', () => {
  it('covers every rack face edge to edge and never sticks out more than 3 cm where bullets land', () => {
    for (const [i, rack] of of(maps[2], SOLID_KIND.rack).entries()) {
      const box = extent(rackModules(rack, i + 1).filter((m) => m.mesh !== 'roof'));
      for (const axis of [0, 2]) {
        const [lo, hi] = [box.min.getComponent(axis), box.max.getComponent(axis)];
        expect(rack.min[axis] - lo).toBeGreaterThanOrEqual(-0.001);
        expect(rack.min[axis] - lo).toBeLessThan(0.03);
        expect(hi - rack.max[axis]).toBeLessThan(0.03);
      }
      expect(box.min.y).toBeCloseTo(rack.min[1], 2);
      expect(box.max.y).toBeCloseTo(rack.max[1], 2);
    }
  });

  it('dresses the cooling towers between their bands', () => {
    for (const [i, tower] of of(maps[1], SOLID_KIND.pillar).entries()) {
      const modules = towerModules(tower, i + 1), box = extent(modules);
      expect(modules).toHaveLength(16);
      expect(box.min.y).toBeCloseTo(TOWER_ROWS[0], 2);
      expect(box.max.y).toBeCloseTo(TOWER_ROWS[1] + TOWER_HEIGHT, 2);
      expect(box.max.x - tower.max[0]).toBeLessThan(0.03);
      // Servicio y tomas de aire a la altura del jugador; ventiladores arriba.
      expect(modules.some((m) => m.mesh === 'tower.service' && m.place.elements[13] < 1)).toBe(true);
      expect(modules.filter((m) => m.mesh === 'tower.fan').every((m) => m.place.elements[13] > 3)).toBe(true);
    }
  });

  it('faces every module outwards', () => {
    const rack = of(maps[2], SOLID_KIND.rack)[0], cx = (
      rack.min[0] + rack.max[0]) / 2, cz = (rack.min[2] + rack.max[2]) / 2;
    for (const { mesh, place } of rackModules(rack, 1)) {
      const at = new THREE.Vector3().setFromMatrixPosition(place);
      const out = new THREE.Vector3(0, 0, 1).transformDirection(place);
      if (mesh === 'roof') expect(out.y).toBeCloseTo(1, 6);
      else expect(out.x * (at.x - cx) + out.z * (at.z - cz)).toBeGreaterThan(1);
    }
  });

  it('never repeats the same rack twice in a row, and always builds the same room', () => {
    const rack = of(maps[2], SOLID_KIND.rack)[3], modules = rackModules(rack, 4);
    const fronts = modules.filter((m) => m.mesh.startsWith('rack.')).map((m) => m.mesh);
    fronts.slice(1).forEach((mesh, i) => { if ((i + 1) % 16 !== 0) expect(mesh).not.toBe(fronts[i]); });
    expect(new Set(fronts).size).toBe(4);
    expect(rackModules(rack, 4).map((m) => m.mesh)).toEqual(modules.map((m) => m.mesh));
  });

  it('puts the status lights on the front of the equipment', () => {
    const rack = of(maps[2], SOLID_KIND.rack)[0];
    for (const { position, blink } of rackLeds(rackModules(rack, 1), 1)) {
      const gap = Math.min(Math.abs(position.x - rack.min[0]), Math.abs(position.x - rack.max[0]));
      expect(gap).toBeLessThan(0.04);
      expect(blink).toBeGreaterThan(0);
      expect(blink).toBeLessThan(1);
    }
  });

  it('adds one draw to sectors 02 and 03 and none to sector 01', () => {
    const groups = maps.map((map) => {
      const arena = new ArenaBuild(map, arenaBoxes(map), lookFor(map.theme));
      const caster = arena.group.children.find((c) => (c as THREE.Mesh).castShadow) as THREE.Mesh;
      const found = caster.geometry.groups.map((group) => group.materialIndex);
      const triangles = caster.geometry.getIndex()!.count / 3;
      arena.dispose();
      return { found, triangles };
    });
    expect(groups.map((g) => g.found)).toEqual([[0, 1, 2], [0, 1, 2, 4], [0, 1, 2, 4]]);
    for (const { triangles } of groups) expect(triangles).toBeLessThan(75_000);
  });
});

it('writes a placed model with unit normals and its own surface', () => {
  const builder = new MeshBuilder(), mesh = pack.mesh('rack.a');
  builder.addModel(
    mesh, new THREE.Matrix4().makeRotationY(0.7).scale(new THREE.Vector3(1.1, 1, 1)).setPosition(3, 0, -2), 12);
  const geometry = builder.build(), normal = geometry.getAttribute('normal');
  expect(geometry.getIndex()!.count).toBe(mesh.index.length);
  for (let i = 0; i < normal.count; i += 1) expect(
    Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i))).toBeCloseTo(1, 5);
  expect(new Set(geometry.getAttribute('aSurface').array)).toEqual(new Set([12]));
});

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { Snapshot } from '../../src/wasm/bridge';
import { VIEW_FOV, VIEW_NEAR, Viewmodel } from '../../src/render/viewmodel';
import { WEAPON } from '../../src/wasm/protocol';

const TAN = Math.tan(THREE.MathUtils.degToRad(VIEW_FOV / 2));
const pose = (weapon: number, ads: number, reload = 0, recoilPitch = 0) =>
  ({ weapon, ads, recoilPitch, reloading: reload > 0, reloadProgress: reload } as unknown as Snapshot);

/** Triángulos del arma (sin manos) en espacio de cámara, con el arma ya asentada en su pose. */
function triangles(state: Snapshot, tuck: number, aspect: number): THREE.Vector3[][] {
  const camera = new THREE.Object3D();
  const vm = new Viewmodel(camera);
  vm.setAspect(aspect);
  vm.update(state, 2, 0, tuck);
  vm.update(state, 2, 0, tuck);
  const root = camera.children.find((child) => child.visible)!;
  const out: THREE.Vector3[][] = [];
  for (const mesh of root.children as THREE.Mesh[]) {
    if (!mesh.geometry || mesh.name.startsWith('hand')) continue;
    mesh.updateWorldMatrix(true, false);
    const position = mesh.geometry.getAttribute('position'), index = mesh.geometry.getIndex()!;
    for (let i = 0; i < index.count; i += 3) {
      out.push(
        [0, 1, 2].map(
          (k) => new THREE.Vector3().fromBufferAttribute(position, index.getX(i + k)).applyMatrix4(mesh.matrixWorld)));
    }
  }
  vm.dispose();
  return out;
}

/** Puntos donde una arista cruza el plano cercano y ese cruce cae dentro del cuadro: se vería el interior del arma. */
function visibleCuts(tris: THREE.Vector3[][], aspect: number): number {
  let cuts = 0;
  for (const tri of tris) for (let k = 0; k < 3; k += 1) {
    const a = tri[k], b = tri[(k + 1) % 3], da = -a.z - VIEW_NEAR, db = -b.z - VIEW_NEAR;
    if (da * db >= 0) continue;
    const p = a.clone().lerp(b, da / (da - db));
    if (Math.abs(p.y) < VIEW_NEAR * TAN && Math.abs(p.x) < VIEW_NEAR * TAN * aspect) cuts += 1;
  }
  return cuts;
}

describe('weapon against the near plane', () => {
  const cases = Object.entries(WEAPON).flatMap(
    ([name, id]) => [16 / 9, 844 / 390, 21 / 9].map((aspect) => [name, id as number, aspect] as const));

  it.each(cases)('never shows the inside of the %s (%i) while aiming, at aspect %f', (_name, id, aspect) => {
    for (const recoil of [0, 0.1]) for (const tuck of [0, 1]) for (const ads of [0.25, 0.5, 0.75, 1]) {
      expect(
        visibleCuts(triangles(pose(id, ads, 0, recoil), tuck, aspect), aspect),
        `ads ${ads} recoil ${recoil} tuck ${tuck}`).toBe(0);
    }
  });

  const armed = Object.entries(WEAPON);
  it.each(armed)('takes the %s off the sight line to reload, so the magazine swap is on screen', (_name, id) => {
    const nearest = (state: Snapshot) => Math.min(...triangles(state, 0, 16 / 9).flat().map((v) => -v.z));
    expect(nearest(pose(id as number, 1, 0.5))).toBeCloseTo(nearest(pose(id as number, 0, 0.5)), 6);
  });
});

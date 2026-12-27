/**
 * Armas y manos modeladas en Blender (`art/blender/weapons.py` y `hands.py`). Cada arma se parte en
 * zonas rígidas que el viewmodel anima: cuerpo, corredera, boca, cargador y las dos manos.
 */
import * as THREE from 'three';
import { WEAPON } from '../wasm/protocol';
import { FINISH } from './finishes';
import { applyModelMaps, patchModelShader, type ModelMaps } from './models/model-material';
import { ModelPack, type ModelMesh } from './models/model-pack';
import weaponsIndex from './models/weapons.json';
import weaponsUrl from './models/weapons.bin?url&inline';

const MODELS = new ModelPack(weaponsUrl, weaponsIndex);
const ZONES = ['body', 'action', 'heat', 'mag'] as const;
const RETICLE = 0xff3b4a;

export type Vec3 = readonly [number, number, number];
type WeaponName = keyof typeof weaponsIndex.mounts;

interface WeaponSpec {
  name: WeaponName;
  /** Un pelo más allá de la corona: el destello nace fuera del ánima. */
  muzzle: Vec3;
  /** Recorrido de la corredera o el cerrojo al disparar. */
  travel: number;
  /** Alza y punto de mira; juntos definen la línea que el ADS pone en el centro de la pantalla. */
  sight: { rear: Vec3; front: Vec3 };
  /** Distancia del ojo al alza al apuntar, en metros. */
  eyeRelief: number;
  /** La mano izquierda viaja con la corredera (bombeo). */
  pump: boolean;
}

const SPECS: Record<number, WeaponSpec> = {
  [WEAPON.sidearm]: {
    name: 'PB-01', muzzle: [0, 0.059, -0.357], travel: 0.039, pump: false,
    sight: { rear: [0, 0.1205, 0.108], front: [0, 0.1235, -0.19] }, eyeRelief: 0.42,
  },
  [WEAPON.carbine]: {
    name: 'AR-04', muzzle: [0, 0.050, -0.652], travel: 0.057, pump: false,
    sight: { rear: [0, 0.1505, -0.137], front: [0, 0.1505, -0.5] }, eyeRelief: 0.30,
  },
  [WEAPON.shotgun]: {
    name: 'SG-08', muzzle: [0, 0.054, -0.564], travel: 0.049, pump: true,
    sight: { rear: [0, 0.1135, 0.024], front: [0, 0.0895, -0.484] }, eyeRelief: 0.26,
  },
};

export interface AuthoredWeapon {
  spec: WeaponSpec;
  action: THREE.Mesh;
  heat: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  mag: THREE.Mesh;
  left: THREE.Mesh;
  right: THREE.Mesh;
  /** Pose de reposo de la mano izquierda; la recarga y el bombeo se suman encima. */
  leftRest: THREE.Vector3;
  dot?: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  glass?: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  actionTime: number;
  temperature: number;
  muzzle: THREE.Object3D;
}

function litMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true });
  material.onBeforeCompile = patchModelShader;
  material.customProgramCacheKey = () => 'bp-model';
  return material;
}

/** Un material para todas las piezas y manos; la boca tiene el suyo porque se calienta por arma. */
export class WeaponMaterials {
  readonly lit = litMaterial();
  readonly glass = new THREE.MeshBasicMaterial({
    color: FINISH.glass.color, transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide,
    forceSinglePass: true,
  });
  private readonly heats: THREE.MeshStandardMaterial[] = [];

  heat(): THREE.MeshStandardMaterial {
    const material = litMaterial();
    material.emissive.setHex(0xc66134);
    material.emissiveIntensity = 0;
    this.heats.push(material);
    return material;
  }

  setMaps(maps: ModelMaps): void {
    for (const material of [this.lit, ...this.heats]) applyModelMaps(material, maps);
  }

  get shared(): readonly THREE.Material[] {
    return [this.lit, this.glass];
  }
}

function geometryOf(mesh: ModelMesh, keep: (vertex: number) => boolean = () => true): THREE.BufferGeometry {
  const slot = new Int32Array(mesh.tag.length).fill(-1);
  const picked: number[] = [], index: number[] = [];
  for (const vertex of mesh.index) {
    if (!keep(vertex)) continue;
    if (slot[vertex] < 0) {
      slot[vertex] = picked.length;
      picked.push(vertex);
    }
    index.push(slot[vertex]);
  }
  const geometry = new THREE.BufferGeometry();
  const copy = (name: string, source: Float32Array, size: number): void => {
    const out = new Float32Array(picked.length * size);
    picked.forEach((vertex, i) => out.set(source.subarray(vertex * size, (vertex + 1) * size), i * size));
    geometry.setAttribute(name, new THREE.BufferAttribute(out, size));
  };
  copy('position', mesh.position, 3);
  copy('normal', mesh.normal, 3);
  copy('uv', mesh.uv, 2);
  copy('color', mesh.color, 3);
  copy('aFinish', mesh.finish, 2);
  copy('aShade', mesh.shade, 1);
  geometry.setIndex(index);
  return geometry;
}

/** Retícula holográfica: anillo y punto. Va detrás del vidrio, a la altura de la línea de mira. */
function reticle(): THREE.BufferGeometry {
  const ring = new THREE.RingGeometry(0.0088, 0.0098, 32);
  const dot = new THREE.CircleGeometry(0.0013, 12);
  const count = ring.getAttribute('position').count;
  const position = new Float32Array([...ring.getAttribute('position').array, ...dot.getAttribute('position').array]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geometry.setIndex([...ring.getIndex()!.array, ...Array.from(dot.getIndex()!.array, (i) => i + count)]);
  ring.dispose();
  dot.dispose();
  return geometry.translate(0, 0.1505, -0.1372);
}

/** Marcas del alza y del punto delantero del PB-01. Una sola malla sigue la
 * corredera en el retroceso y deja libre el centro de la muesca. */
function sightInlays(): THREE.Mesh {
  const vertices: number[] = [];
  const disc = (x: number, y: number, z: number, radius: number) => {
    const step = Math.PI * 2 / 12;
    for (let i = 0; i < 12; i++) {
      vertices.push(x, y, z);
      for (const angle of [i * step, (i + 1) * step]) {
        vertices.push(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius, z);
      }
    }
  };
  disc(-0.0135, 0.118, 0.1167, 0.0026);
  disc(0.0135, 0.118, 0.1167, 0.0026);
  disc(0, 0.120, -0.185, 0.003);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: 0x81ead6 }));
  mesh.name = 'sight-inlays';
  return mesh;
}

export function authorWeapon(root: THREE.Group, id: number, materials: WeaponMaterials): AuthoredWeapon {
  const spec = SPECS[id] ?? SPECS[WEAPON.sidearm];
  root.name = spec.name;
  const mesh = MODELS.mesh(spec.name);
  const zones = ZONES.map((name, zone) => {
    const part = new THREE.Mesh(
      geometryOf(mesh, (vertex) => mesh.tag[vertex] === zone), name === 'heat' ? materials.heat() : materials.lit);
    part.name = name;
    root.add(part);
    return part;
  });
  const mounts = weaponsIndex.mounts[spec.name];
  const hand = (side: 'left' | 'right'): THREE.Mesh => {
    const glove = new THREE.Mesh(geometryOf(MODELS.mesh(mounts[side].mesh)), materials.lit);
    glove.name = `hand-${side}`;
    new THREE.Matrix4().fromArray(mounts[side].matrix).decompose(glove.position, glove.quaternion, glove.scale);
    root.add(glove);
    return glove;
  };
  const right = hand('right'), left = hand('left');
  const weapon: AuthoredWeapon = {
    spec, action: zones[1], heat: zones[2] as AuthoredWeapon['heat'], mag: zones[3], left, right,
    leftRest: left.position.clone(), actionTime: 0, temperature: 0, muzzle: new THREE.Object3D(),
  };
  if (id === WEAPON.sidearm) weapon.action.add(sightInlays());
  if (id === WEAPON.carbine) {
    weapon.glass = new THREE.Mesh(new THREE.PlaneGeometry(0.056, 0.056).translate(0, 0.1525, -0.142), materials.glass);
    weapon.glass.name = 'glass';
    weapon.dot = new THREE.Mesh(reticle(), new THREE.MeshBasicMaterial({ color: RETICLE, side: THREE.DoubleSide }));
    weapon.dot.name = 'dot';
    root.add(weapon.dot, weapon.glass);
  }
  weapon.muzzle.name = 'muzzle';
  weapon.muzzle.position.set(...spec.muzzle);
  root.add(weapon.muzzle);
  return weapon;
}

/** Vértices del arma sin las manos: el encuadre se resuelve con el arma, los antebrazos salen del cuadro. */
export function isHand(object: THREE.Object3D): boolean {
  return object.name.startsWith('hand-');
}

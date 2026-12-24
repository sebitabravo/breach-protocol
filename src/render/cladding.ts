/**
 * Módulos de Blender (`art/blender/props.py`) que visten cajas de colisión: las filas de racks del archivo
 * y las torres de frío. La caja sigue mandando en la cobertura y los impactos; acá solo cambia lo que se ve
 * en sus caras. Todo entra al lote estático de la arena: un draw más, y solo en los sectores que los usan.
 */
import * as THREE from 'three';
import type { Solid } from '../world/map';
import type { MeshBuilder } from './geometry';
import { ModelPack, type ModelMesh } from './models/model-pack';
import propsIndex from './models/props.json';
import propsUrl from './models/props.bin?url&inline';
import { SURFACE } from './surfaces';

const pack = new ModelPack(propsUrl, propsIndex);
const decoded = new Map<string, ModelMesh>();
const { rack: RACK, side: SIDE, roof: ROOF, tower: TOWER } = propsIndex.sizes;
const LEDS = propsIndex.leds as Record<string, number[][]>;

export interface Module {
  mesh: string;
  /** Del espacio del módulo (origen abajo al centro, +Z hacia afuera) al del sector. */
  place: THREE.Matrix4;
}

export interface StatusLed {
  position: THREE.Vector3;
  /** Color alterno del tema en vez del acento. */
  strip: boolean;
  /** Fase de parpadeo en (0, 1). */
  blink: number;
}

/** Cara vertical de una caja: `at` es su plano, `dir` apunta hacia afuera. */
interface Face {
  axis: 'x' | 'z';
  at: number;
  dir: 1 | -1;
  centre: number;
  width: number;
}

/** Hash determinista [0,1): la misma sala siempre queda igual. */
export function hash01(a: number, b: number): number {
  const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return v - Math.floor(v);
}

function faces(s: Solid): Face[] {
  const [x0, , z0] = s.min, [x1, , z1] = s.max;
  return [
    { axis: 'x', at: x0, dir: -1, centre: (z0 + z1) / 2, width: z1 - z0 },
    { axis: 'x', at: x1, dir: 1, centre: (z0 + z1) / 2, width: z1 - z0 },
    { axis: 'z', at: z0, dir: -1, centre: (x0 + x1) / 2, width: x1 - x0 },
    { axis: 'z', at: z1, dir: 1, centre: (x0 + x1) / 2, width: x1 - x0 },
  ];
}

/** Columna `i` de `n` sobre una cara, de izquierda a derecha mirándola desde afuera. */
function onFace(f: Face, i: number, n: number, y: number, size: readonly number[]): THREE.Matrix4 {
  const yaw = f.axis === 'x' ? f.dir * Math.PI / 2 : f.dir > 0 ? 0 : Math.PI;
  const step = f.width / n, along = (i + 0.5) * step - f.width / 2;
  // El largo de una fila no siempre es múltiplo del módulo: se estira a lo ancho, nunca queda un hueco.
  const m = new THREE.Matrix4().makeRotationY(yaw).scale(new THREE.Vector3(step / size[0], 1, 1));
  const across = f.centre + (f.axis === 'x' ? -f.dir : f.dir) * along;
  return f.axis === 'x' ? m.setPosition(f.at, y, across) : m.setPosition(across, y, f.at);
}

const RACK_MIX = [['rack.a', 0.36], ['rack.b', 0.28], ['rack.c', 0.20], ['rack.d', 0.16]] as const;

function pickRack(roll: number, previous: string): string {
  let left = roll;
  for (const [name, share] of RACK_MIX) {
    left -= share;
    if (left >= 0) continue;
    if (name !== previous) return name;
    const next = (RACK_MIX.findIndex(([n]) => n === name) + 1) % RACK_MIX.length;
    return RACK_MIX[next][0];
  }
  return RACK_MIX[0][0];
}

/** Frentes en las dos caras largas de una fila, costados en las puntas y techo. */
export function rackModules(s: Solid, seed: number): Module[] {
  const out: Module[] = [];
  const all = faces(s), longest = Math.max(...all.map((f) => f.width));
  all.forEach((f, k) => {
    const long = f.width === longest;
    const size = long ? RACK : SIDE;
    const n = Math.max(1, Math.round(f.width / size[0]));
    let previous = '';
    for (let i = 0; i < n; i += 1) {
      const mesh = long ? pickRack(
        hash01(seed * 7 + k * 31, i + 1), previous) : (i + seed + k) % 2 ? 'side.a' : 'side.b';
      out.push({ mesh, place: onFace(f, i, n, s.min[1], size) });
      previous = mesh;
    }
  });
  const alongZ = s.max[2] - s.min[2] > s.max[0] - s.min[0];
  const length = alongZ ? s.max[2] - s.min[2] : s.max[0] - s.min[0];
  const n = Math.max(1, Math.round(length / ROOF[1]));
  for (let i = 0; i < n; i += 1) {
    const at = (alongZ ? s.min[2] : s.min[0]) + (i + 0.5) * length / n;
    const flat = new THREE.Matrix4().makeRotationY(alongZ ? 0 : Math.PI / 2)
      .multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2))
      .scale(
        new THREE.Vector3((alongZ ? s.max[0] - s.min[0] : s.max[2] - s.min[2]) / ROOF[0], length / n / ROOF[1], 1));
    out.push({ mesh: 'roof', place: flat.setPosition(alongZ ? (s.min[0] + s.max[0]) / 2 : at, s.max[1] + ROOF_LIFT,
      alongZ ? at : (s.min[2] + s.max[2]) / 2) });
  }
  return out;
}
/** Sobre la tapa que `genericDecor` pone en cada fila. */
const ROOF_LIFT = 0.085;

/** Alturas donde arranca cada fila de módulos de una torre; entre medio van las bandas de `towerRings`. */
export const TOWER_ROWS = [0.40, 3.55] as const;

/** Tomas de aire y servicio a la altura del jugador; ventiladores y aislación arriba. */
export function towerModules(s: Solid, seed: number): Module[] {
  return faces(s).flatMap((f, k) => {
    const n = Math.max(1, Math.round(f.width / TOWER[0]));
    return TOWER_ROWS.flatMap((y, row) => Array.from({ length: n }, (_, i): Module => {
      const flip = (i + (hash01(seed * 5 + k, row + 3) < 0.5 ? 1 : 0)) % 2 === 0;
      const mesh = row === 0 ? (flip ? 'tower.louver' : 'tower.service') : flip ? 'tower.fan' : 'tower.panel';
      return { mesh, place: onFace(f, i, n, y, TOWER) };
    }));
  });
}

/** Alto que cubren los módulos de torre desde cada arranque. */
export const TOWER_HEIGHT = TOWER[1];

/** Luces de estado donde las tiene cada equipo; algunas quedan apagadas. */
export function rackLeds(modules: readonly Module[], seed: number): StatusLed[] {
  return modules.flatMap(({ mesh, place }, m) => (LEDS[mesh] ?? []).flatMap(([x, y, z, strip], i) =>
    hash01(seed + m * 17, i * 3 + 1) < 0.22 ? [] : [{
      position: new THREE.Vector3(x, y, z).applyMatrix4(place),
      strip: strip === 1,
      blink: 0.01 + hash01(seed + m * 13, i * 7 + 5) * 0.98,
    }]));
}

export function addModules(lit: MeshBuilder, modules: readonly Module[]): void {
  for (const { mesh, place } of modules) {
    let model = decoded.get(mesh);
    if (!model) decoded.set(mesh, model = pack.mesh(mesh));
    lit.addModel(model, place, SURFACE.panel);
  }
}

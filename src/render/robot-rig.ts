/**
 * Robots humanoides articulados con "skinning" rígido: cada vértice pertenece a una pieza (`aPart`) y cada
 * pieza tiene una matriz por instancia. Las mallas se modelan en Blender (`art/blender/robots.py`) en el
 * espacio local de su articulación, así que una pose es solo una rotación por articulación. Sin huesos ni
 * SkinnedMesh: un draw por tipo de robot.
 *
 * Convenciones: el robot mira a +Z, Y arriba, origen en los pies. Rotar una pierna con X negativo la lleva
 * hacia delante; inclinar el torso con X positivo lo lleva hacia delante.
 */
import * as THREE from 'three';
import { ROBOT_STRIDE } from '../core/gait';
import { ENEMY_KIND, ENEMY_STATE } from '../wasm/protocol';
import { ModelPack } from './models/model-pack';
import robotsUrl from './models/robots.bin?url&inline';
import robotsIndex from './models/robots.json';
import pieces from './models/robots.pieces.json';

export const PART = {
  pelvis: 0,
  torso: 1,
  head: 2,
  upperArmL: 3,
  foreArmL: 4,
  upperArmR: 5,
  foreArmR: 6,
  thighL: 7,
  shinL: 8,
  thighR: 9,
  shinR: 10,
} as const;
export const PART_COUNT = 11;
/** Brazo, antebrazo y lado (-1 izquierda). */
const ARMS = [[PART.upperArmL, PART.foreArmL, -1], [PART.upperArmR, PART.foreArmR, 1]] as const;

/** Proporciones de un tipo. Las alturas coinciden con `core/src/enemy.rs` (scout 1.7, sentinel 1.95, interceptor 1.75). */
export interface RigSpec {
  height: number;
  hipY: number;
  hipX: number;
  thighLen: number;
  shinLen: number;
  torsoLen: number;
  shoulderX: number;
  upperArmLen: number;
  foreArmLen: number;
  /** Velocidad a la que el ciclo de caminata llega a amplitud completa (m/s). */
  fullStride: number;
  /** Metros recorridos por ciclo completo de pasos. */
  strideLength: number;
}

export const RIGS: Record<number, RigSpec> = {
  [ENEMY_KIND.scout]: {
    height: 1.7, hipY: 0.88, hipX: 0.11, thighLen: 0.42, shinLen: 0.42, torsoLen: 0.46,
    shoulderX: 0.25, upperArmLen: 0.3, foreArmLen: 0.3, fullStride: 3.5, strideLength: ROBOT_STRIDE[ENEMY_KIND.scout],
  },
  [ENEMY_KIND.sentinel]: {
    height: 1.95, hipY: 0.96, hipX: 0.15, thighLen: 0.46, shinLen: 0.46, torsoLen: 0.56,
    shoulderX: 0.36, upperArmLen: 0.34, foreArmLen: 0.32, fullStride: 2.0,
    strideLength: ROBOT_STRIDE[ENEMY_KIND.sentinel],
  },
  [ENEMY_KIND.interceptor]: {
    height: 1.75, hipY: 0.92, hipX: 0.11, thighLen: 0.45, shinLen: 0.45, torsoLen: 0.5,
    shoulderX: 0.24, upperArmLen: 0.34, foreArmLen: 0.36, fullStride: 5.5,
    strideLength: ROBOT_STRIDE[ENEMY_KIND.interceptor],
  },
};

export function rigFor(kind: number): RigSpec {
  return RIGS[kind] ?? RIGS[ENEMY_KIND.scout];
}

/** Padre de cada pieza (-1 = raíz). */
export const PARENT: readonly number[] = [-1, 0, 1, 1, 3, 1, 5, 0, 7, 0, 9];

/** Pivote de cada articulación en el espacio de su padre. */
export function pivotsFor(rig: RigSpec, out = new Float32Array(PART_COUNT * 3)): Float32Array {
  const set = (part: number, x: number, y: number, z: number) => {
    out[part * 3] = x;
    out[part * 3 + 1] = y;
    out[part * 3 + 2] = z;
  };
  set(PART.pelvis, 0, rig.hipY, 0);
  set(PART.torso, 0, 0.08, 0);
  set(PART.head, 0, rig.torsoLen + 0.02, 0.01);
  set(PART.upperArmL, -rig.shoulderX, rig.torsoLen - 0.08, 0);
  set(PART.foreArmL, 0, -rig.upperArmLen, 0);
  set(PART.upperArmR, rig.shoulderX, rig.torsoLen - 0.08, 0);
  set(PART.foreArmR, 0, -rig.upperArmLen, 0);
  set(PART.thighL, -rig.hipX, -0.02, 0);
  set(PART.shinL, 0, -rig.thighLen, 0);
  set(PART.thighR, rig.hipX, -0.02, 0);
  set(PART.shinR, 0, -rig.thighLen, 0);
  return out;
}

// ------------------------------------------------------------------ geometry

/** Rojo hostil de visor y núcleos. Un test lo compara con las piezas horneadas. */
export const ROBOT_COLORS = { eye: 0xff3b4a } as const;

const MODEL_NAME: Record<number, keyof typeof pieces.pieces> = {
  [ENEMY_KIND.scout]: 'scout',
  [ENEMY_KIND.sentinel]: 'sentinel',
  [ENEMY_KIND.interceptor]: 'interceptor',
};
const MODELS = new ModelPack(robotsUrl, robotsIndex);

/** Caja envolvente de una pieza modelada, en el espacio de su articulación. */
export interface RobotBox {
  part: number;
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  color: number;
  /** Emisivo (visor, núcleo): lo consume el material con el atributo `aBlink`. */
  glow: boolean;
}

/** Medidas de las piezas tal como salieron de Blender; las usa el contrato de silueta de los tests. */
export function robotBoxesFor(kind: number): readonly RobotBox[] {
  return pieces.pieces[MODEL_NAME[kind] ?? 'scout'].map(({ part, center, size, color, glow }) => ({
    part, x: center[0], y: center[1], z: center[2], sx: size[0], sy: size[1], sz: size[2], color, glow,
  }));
}

/** Geometría de un tipo: posiciones en el espacio local de cada pieza, con `aPart` y `aBlink` por vértice. El resto
 * de los atributos los consume `models/model-material.ts`. */
export function buildRobotGeometry(kind: number): THREE.BufferGeometry {
  const mesh = MODELS.mesh(MODEL_NAME[kind] ?? 'scout');
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(mesh.position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(mesh.normal, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(mesh.color, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(mesh.uv, 2));
  geometry.setAttribute('aFinish', new THREE.BufferAttribute(mesh.finish, 2));
  geometry.setAttribute('aShade', new THREE.BufferAttribute(mesh.shade, 1));
  geometry.setAttribute('aPart', new THREE.BufferAttribute(Float32Array.from(mesh.tag), 1));
  geometry.setAttribute('aBlink', new THREE.BufferAttribute(Float32Array.from(mesh.glow), 1));
  geometry.setIndex(new THREE.BufferAttribute(mesh.index, 1));
  return geometry;
}

// ------------------------------------------------------------------ poses

/** Entrada de la pose: estado de la FSM, ciclo de pasos y tiempos de animación. */
export interface PoseInput {
  kind: number;
  state: number;
  /** Fase del ciclo de pasos en radianes. */
  phase: number;
  /** Velocidad horizontal medida (m/s). */
  speed: number;
  /** Tiempo libre (s) para respiración y pulsos. */
  time: number;
  /** Progreso de la caída al morir, 0..1. */
  death: number;
  /** Sacudida por un impacto reciente, 0..1, y hacia qué lado gira el torso (-1 o 1). */
  flinch?: number;
  flinchSide?: number;
  /** Cómo cae al morir. */
  fall?: number;
  /** Giro de la cadera hacia donde camina, respecto del frente del robot. */
  hips?: number;
  /** Giro del torso hacia el jugador, respecto del frente del robot. */
  aim?: number;
}

/** Tres caídas: que una oleada entera no se desplome igual. */
export const FALL = { forward: 0, back: 1, side: 2 } as const;

/** Rotaciones locales (rad) por pieza y desplazamiento vertical de la pelvis. */
export interface PoseAngles {
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  pelvisDrop: number;
}

export function newPoseAngles(): PoseAngles {
  return { x: new Float32Array(PART_COUNT), y: new Float32Array(PART_COUNT), z: new Float32Array(PART_COUNT), pelvisDrop: 0 };
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const ease = (t: number) => 1 - (1 - t) * (1 - t);

/** Ángulos de la pose para un estado. Función pura: no reserva memoria. */
export function poseAnglesInto(input: PoseInput, out: PoseAngles): PoseAngles {
  const rig = rigFor(input.kind);
  out.x.fill(0);
  out.y.fill(0);
  out.z.fill(0);
  out.pelvisDrop = 0;
  const walk = clamp01(input.speed / rig.fullStride);
  const s = Math.sin(input.phase);
  const c = Math.cos(input.phase);
  const swing = 0.55 * walk;

  // Base: caminata (o quieto) con cadera y torso en contrafase y una respiración leve.
  out.y[PART.pelvis] = 0.09 * walk * s;
  out.z[PART.pelvis] = 0.035 * walk * c;
  out.x[PART.thighL] = -swing * s;
  out.x[PART.thighR] = swing * s;
  out.x[PART.shinL] = 0.9 * walk * Math.max(0, -c) + 0.06;
  out.x[PART.shinR] = 0.9 * walk * Math.max(0, c) + 0.06;
  out.x[PART.upperArmL] = 0.45 * walk * s + 0.05;
  out.x[PART.upperArmR] = -0.45 * walk * s + 0.05;
  out.x[PART.foreArmL] = -0.35;
  out.x[PART.foreArmR] = -0.35;
  out.z[PART.upperArmL] = -0.08;
  out.z[PART.upperArmR] = 0.08;
  out.x[PART.torso] = 0.1 * walk + 0.02 * Math.sin(input.time * 2.1);
  out.y[PART.torso] = -0.15 * walk * s;
  out.pelvisDrop = 0.035 * walk * Math.abs(c);

  const kind = input.kind;
  carry(kind, walk, s, out);
  // La cabeza compensa el torso para no perder de vista al jugador; quieto, barre el sector.
  out.x[PART.head] = -0.6 * out.x[PART.torso];
  out.y[PART.head] = 0.10 * walk * s + (1 - walk) * 0.30 * Math.sin(input.time * 0.7);
  switch (input.state) {
    case ENEMY_STATE.aim:
      if (kind === ENEMY_KIND.sentinel) {
        // Rifle al frente a la altura del hombro; el brazo izquierdo sostiene.
        out.x[PART.upperArmR] = -Math.PI / 2;
        out.x[PART.foreArmR] = 0;
        out.z[PART.upperArmR] = 0;
        out.x[PART.upperArmL] = -1.1;
        out.x[PART.foreArmL] = -0.6;
        out.y[PART.upperArmL] = -0.5;
        out.x[PART.torso] = 0.04;
      } else {
        // Agazapado antes del golpe.
        out.x[PART.thighL] = -0.5;
        out.x[PART.thighR] = -0.5;
        out.x[PART.shinL] = 0.9;
        out.x[PART.shinR] = 0.9;
        out.pelvisDrop = 0.12;
        out.x[PART.torso] = 0.4;
        out.x[PART.upperArmL] = 0.6;
        out.x[PART.upperArmR] = 0.6;
      }
      break;
    case ENEMY_STATE.strike:
      if (kind === ENEMY_KIND.sentinel) {
        out.x[PART.upperArmR] = -Math.PI / 2 + 0.08 * Math.sin(input.time * 40);
        out.x[PART.foreArmR] = 0;
        out.z[PART.upperArmR] = 0;
        out.x[PART.upperArmL] = -1.1;
        out.x[PART.foreArmL] = -0.6;
        out.x[PART.torso] = -0.04;
      } else {
        // Golpe: brazos al frente y torso volcado.
        out.x[PART.upperArmL] = -1.5;
        out.x[PART.upperArmR] = -1.5;
        out.x[PART.foreArmL] = -0.1;
        out.x[PART.foreArmR] = -0.1;
        out.x[PART.torso] = 0.35;
        out.x[PART.thighL] = -0.6;
        out.x[PART.shinL] = 0.5;
        out.x[PART.thighR] = 0.4;
      }
      break;
    case ENEMY_STATE.flank:
      out.x[PART.torso] += 0.3;
      break;
    case ENEMY_STATE.charge:
      // Embestida: cuerpo muy inclinado, brazos atrás con las cuchillas hacia delante.
      out.x[PART.torso] = 0.65;
      out.x[PART.upperArmL] = 1.0;
      out.x[PART.upperArmR] = 1.0;
      out.x[PART.foreArmL] = -2.2;
      out.x[PART.foreArmR] = -2.2;
      out.pelvisDrop = 0.1;
      break;
    case ENEMY_STATE.recover:
      out.x[PART.torso] = -0.12;
      break;
    default:
      break;
  }

  // Piernas hacia donde va y torso hacia el blanco: sin esto camina de costado, como si resbalara.
  const hips = (input.hips ?? 0) * walk;
  out.y[PART.pelvis] += hips;
  out.y[PART.torso] += (input.aim ?? 0) - hips;

  const flinch = input.flinch ?? 0;
  if (flinch > 0) {
    const side = input.flinchSide ?? 1;
    out.x[PART.torso] -= 0.34 * flinch;
    out.y[PART.torso] += 0.30 * side * flinch;
    out.z[PART.torso] += 0.10 * side * flinch;
    out.x[PART.head] -= 0.30 * flinch;
    out.y[PART.head] += 0.22 * side * flinch;
    out.z[PART.upperArmL] -= 0.35 * flinch;
    out.z[PART.upperArmR] += 0.35 * flinch;
    out.pelvisDrop += 0.05 * flinch;
  }

  if (input.death > 0 && (input.fall ?? FALL.forward) !== FALL.forward) {
    topple(rig, input.fall!, ease(clamp01(input.death)), input.flinchSide ?? 1, out);
  } else if (input.death > 0) {
    // Se desploma: rodillas al suelo y torso hacia delante.
    const d = ease(clamp01(input.death));
    out.pelvisDrop = Math.max(out.pelvisDrop, d * (rig.hipY - 0.2));
    out.x[PART.thighL] = -1.3 * d;
    out.x[PART.thighR] = -1.2 * d;
    out.x[PART.shinL] = 2.1 * d;
    out.x[PART.shinR] = 2.0 * d;
    out.x[PART.torso] = 1.3 * d;
    out.x[PART.head] = 0.5 * d;
    out.x[PART.upperArmL] = 0.2 * d;
    out.x[PART.upperArmR] = 0.2 * d;
    out.x[PART.foreArmL] = -0.2;
    out.x[PART.foreArmR] = -0.2;
  }
  return out;
}

/** Porte de cada clase al desplazarse: qué lleva en las manos cambia cómo camina. */
function carry(kind: number, walk: number, s: number, out: PoseAngles): void {
  if (kind === ENEMY_KIND.sentinel) {
    // Rifle listo y escudo al frente; el arma no bracea.
    out.x[PART.upperArmR] = -0.38 + 0.05 * walk * s;
    out.x[PART.foreArmR] = -0.84;
    out.x[PART.upperArmL] = -0.52 - 0.06 * walk * s;
    out.x[PART.foreArmL] = -0.95;
    out.y[PART.upperArmL] = -0.28;
    out.x[PART.torso] += 0.05 * walk;
  } else if (kind === ENEMY_KIND.interceptor) {
    // Corre volcado hacia delante con las cuchillas atrás.
    out.x[PART.torso] += 0.30 * walk;
    for (const [upper, fore, side] of ARMS) {
      out.x[upper] = 0.05 + 0.80 * walk - side * 0.16 * walk * s;
      out.x[fore] = -0.35 - 0.20 * walk;
      out.z[upper] = side * (0.08 + 0.24 * walk);
    }
  } else {
    out.x[PART.foreArmL] = out.x[PART.foreArmR] = -0.35 - 0.75 * walk;
  }
}

/** Caída de espaldas o de costado: el cuerpo entero gira desde la pelvis y los miembros quedan sueltos. */
function topple(rig: RigSpec, fall: number, d: number, side: number, out: PoseAngles): void {
  const back = fall === FALL.back;
  out.pelvisDrop = Math.max(out.pelvisDrop, d * (rig.hipY - 0.2));
  if (back) out.x[PART.pelvis] = -1.42 * d;
  else {
    out.z[PART.pelvis] = 1.36 * side * d;
    out.y[PART.pelvis] = 0.7 * side * d;
  }
  out.x[PART.torso] = (back ? -0.18 : 0.25) * d;
  out.x[PART.head] = (back ? -0.35 : 0.2) * d;
  out.x[PART.thighL] = (back ? -0.55 : -0.7) * d;
  out.x[PART.thighR] = (back ? -0.15 : 0.1) * d;
  out.x[PART.shinL] = 0.95 * d;
  out.x[PART.shinR] = 0.35 * d;
  out.x[PART.upperArmL] = (back ? 0.6 : -0.9) * d;
  out.x[PART.upperArmR] = (back ? 0.3 : -0.4) * d;
  out.z[PART.upperArmL] = -0.95 * d;
  out.z[PART.upperArmR] = 0.80 * d;
  out.x[PART.foreArmL] = -0.5 * d;
  out.x[PART.foreArmR] = -0.3 * d;
}

/** Calcula las matrices de pieza en el espacio del modelo. Escribe `PART_COUNT * 16` floats en `out` desde `offset`. */
export class RigSolver {
  private readonly pivots: Float32Array;
  private readonly world = Array.from({ length: PART_COUNT }, () => new THREE.Matrix4());
  private readonly local = new THREE.Matrix4();
  private readonly euler = new THREE.Euler();
  private readonly angles = newPoseAngles();

  constructor(readonly kind: number) {
    this.pivots = pivotsFor(rigFor(kind));
  }

  solve(input: PoseInput, out: Float32Array, offset = 0): Float32Array {
    const angles = poseAnglesInto(input, this.angles);
    for (let part = 0; part < PART_COUNT; part += 1) {
      this.euler.set(angles.x[part], angles.y[part], angles.z[part], 'YXZ');
      this.local.makeRotationFromEuler(this.euler);
      const px = this.pivots[part * 3];
      const py = this.pivots[part * 3 + 1] - (part === PART.pelvis ? angles.pelvisDrop : 0);
      const pz = this.pivots[part * 3 + 2];
      this.local.setPosition(px, py, pz);
      const parent = PARENT[part];
      if (parent < 0) this.world[part].copy(this.local);
      else this.world[part].multiplyMatrices(this.world[parent], this.local);
      this.world[part].toArray(out, offset + part * 16);
    }
    return out;
  }

  /** Matriz del modelo de una pieza tras el último `solve`. */
  partMatrix(part: number): THREE.Matrix4 {
    return this.world[part];
  }
}

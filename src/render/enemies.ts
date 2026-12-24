/**
 * Robots enemigos: un InstancedMesh por tipo con "skinning" rígido (ver robot-rig.ts). Cada instancia lee
 * de una textura de poses una matriz por pieza, así que caminan, apuntan, golpean y caen con un solo draw
 * por tipo. El snapshot solo trae posición, yaw, estado y vida: la velocidad y el ciclo de pasos se miden
 * acá, en el render, sin tocar la simulación.
 */
import * as THREE from 'three';
import type { Snapshot } from '../wasm/bridge';
import { MAX_ENEMIES } from '../wasm/bridge';
import { E, ENEMY_BASE, ENEMY_KIND, ENEMY_STATE, ENEMY_STRIDE } from '../wasm/protocol';
import { applyModelMaps, patchModelShader, type ModelMaps } from './models/model-material';
import { receiveBakedLight } from './light-volume';
import { buildRobotGeometry, FALL, PART, PART_COUNT, rigFor, RigSolver, type PoseInput } from './robot-rig';
import { Telegraph } from './telegraph';

const EYE_HEX = 0xff5b6b;
/** Telegrama de embestida: rojo intenso, no blanco, para no quemar el halo. */
const HOT_HEX = 0xff9aa3;
const PLAYER_CHEST_OFFSET = 1.1;
/** Segundos que un robot muerto sigue visible: caída, un momento en el suelo y se hunde. */
const DEATH_TIME = 1.35;
const DEATH_FALL = 0.55;
const DEATH_SINK = 0.3;
/** Preparación de cada ataque, en segundos (`telegraph` en core/src/enemy.rs): el halo se cierra a ese ritmo. */
export const WINDUP: Record<number, number> = {
  [ENEMY_KIND.scout]: 0.36, [ENEMY_KIND.sentinel]: 0.62, [ENEMY_KIND.interceptor]: 0.45,
};
/** Cuánto más ancho arranca el halo de aviso. */
const HALO_OPEN = 0.8;
const MAX_TWIST = 1.1;
const MAX_HIPS = 0.95;
/** Un impacto sacude al robot unos 180 ms. */
const FLINCH_DECAY = 5.5;
/** Un salto mayor entre dos frames es un slot reutilizado, no un paso. */
const TELEPORT = 2;
const FLOATS_PER_ROBOT = PART_COUNT * 16;
const wrap = (angle: number): number => Math.atan2(Math.sin(angle), Math.cos(angle));
const clamp = (v: number, limit: number): number => Math.max(-limit, Math.min(limit, v));

/** Un robot caído. Vive aparte de su slot: el núcleo lo reusa a los pocos cuadros. */
interface Corpse {
  kind: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  fall: number;
  side: number;
  age: number;
  slot: number;
}

/** Lo que el pool necesita para dibujar el telegrama de un robot en un estado dado. */
export interface RobotLook {
  /** Inclinación hacia delante (rad). La pose articulada ya la incluye; se conserva para la lectura de estados. */
  lean: number;
  /** Escala vertical: aplastado al apuntar, estirado al golpear. Solo describe el estado. */
  squash: number;
  /** Intensidad del halo; 0 = sin telegrafía. */
  glow: number;
  hex: number;
  /** Altura del halo sobre los pies. */
  headY: number;
  haloRadius: number;
  /** Línea de mira (solo sentinel apuntando). */
  laser: boolean;
}

const HEAD_Y: Record<number, number> = { [ENEMY_KIND.scout]: 1.6, [ENEMY_KIND.sentinel]: 1.82, [ENEMY_KIND.interceptor]: 1.62 };
const HALO_R: Record<number, number> = { [ENEMY_KIND.scout]: 0.45, [ENEMY_KIND.sentinel]: 0.55, [ENEMY_KIND.interceptor]: 0.6 };

/**
 * Traduce la FSM del snapshot a un aspecto, escribiendo en `look` (sin allocations).
 * - scout: windup (aim) brilla; strike destella fuerte.
 * - sentinel: aim dibuja la línea de mira; strike destella.
 * - interceptor: flank tenue; charge es el telegrama brillante.
 */
export function robotLookInto(kind: number, state: number, look: RobotLook): RobotLook {
  const interceptor = kind === ENEMY_KIND.interceptor;
  look.lean = interceptor ? 0.16 : kind === ENEMY_KIND.scout ? 0.08 : 0;
  look.squash = 1;
  look.glow = 0;
  look.hex = EYE_HEX;
  look.headY = HEAD_Y[kind] ?? HEAD_Y[ENEMY_KIND.scout];
  look.haloRadius = HALO_R[kind] ?? HALO_R[ENEMY_KIND.scout];
  look.laser = false;
  switch (state) {
    case ENEMY_STATE.aim:
      look.squash = 0.92;
      look.glow = kind === ENEMY_KIND.sentinel ? 0.9 : 0.6;
      look.laser = kind === ENEMY_KIND.sentinel;
      break;
    case ENEMY_STATE.strike:
      look.squash = 1.06;
      look.glow = 1.8;
      break;
    case ENEMY_STATE.flank:
      if (interceptor) look.glow = 0.3;
      break;
    case ENEMY_STATE.charge:
      if (interceptor) {
        look.lean += 0.3;
        look.glow = 2.2;
        look.hex = HOT_HEX;
      }
      break;
    default:
      break;
  }
  return look;
}

/** Versión cómoda para tests y lectura; el pool usa `robotLookInto` con un scratch. */
export function robotLook(kind: number, state: number): RobotLook {
  return robotLookInto(kind, state, newLook());
}

function newLook(): RobotLook {
  return { lean: 0, squash: 1, glow: 0, hex: EYE_HEX, headY: 0, haloRadius: 0, laser: false };
}

/** Punta del cañón del sentinel en la pose de apuntar, medida sobre el propio rig (no un número a mano). */
function sentinelMuzzleOffset(): THREE.Vector3 {
  const solver = new RigSolver(ENEMY_KIND.sentinel);
  const scratch = new Float32Array(FLOATS_PER_ROBOT);
  solver.solve({ kind: ENEMY_KIND.sentinel, state: ENEMY_STATE.aim, phase: 0, speed: 0, time: 0, death: 0 }, scratch);
  const fore = rigFor(ENEMY_KIND.sentinel).foreArmLen;
  return new THREE.Vector3(0, -fore - 0.36, 0.1).applyMatrix4(solver.partMatrix(PART.foreArmR));
}

export const SENTINEL_MUZZLE = sentinelMuzzleOffset();

/** Punta del cañón del sentinel en mundo, según su yaw (rotación Y, como en el mesh). Escribe en `out`. */
export function sentinelMuzzle(x: number, y: number, z: number, yaw: number, out = new Float64Array(3)): Float64Array {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const m = SENTINEL_MUZZLE;
  out[0] = x + m.x * c + m.z * s;
  out[1] = y + m.y;
  out[2] = z - m.x * s + m.z * c;
  return out;
}

const VERTEX_PRELUDE = /* glsl */ `
uniform sampler2D uPose;
attribute float aPart;
attribute float aBlink;
attribute float aFlash;
flat varying float vVisor;
varying float vFlash;
`;

const VERTEX_PART = /* glsl */ `
int bpCol = int(aPart + 0.5) * 4;
int bpRow = gl_InstanceID;
mat4 bpPart = mat4(
  texelFetch(uPose, ivec2(bpCol, bpRow), 0),
  texelFetch(uPose, ivec2(bpCol + 1, bpRow), 0),
  texelFetch(uPose, ivec2(bpCol + 2, bpRow), 0),
  texelFetch(uPose, ivec2(bpCol + 3, bpRow), 0)
);
objectNormal = mat3(bpPart) * objectNormal;
`;

/** Material PBR con la pose por pieza en el vértice, ojos emisivos (`aBlink`) y destello de impacto (`aFlash`). */
function robotMaterial(pose: THREE.DataTexture): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ vertexColors: true });
  material.onBeforeCompile = (shader) => {
    patchModelShader(shader);
    receiveBakedLight(shader);
    shader.uniforms.uPose = { value: pose };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${VERTEX_PRELUDE}`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${VERTEX_PART}`)
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\ntransformed = (bpPart * vec4(transformed, 1.0)).xyz;\nvVisor = aBlink;\nvFlash = aFlash;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nflat varying float vVisor;\nvarying float vFlash;')
      .replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * vVisor * 4.5 + vec3(1.0, 0.82, 0.7) * vFlash * 0.85;',
      );
  };
  material.customProgramCacheKey = () => 'bp-rigid-robot';
  return material;
}

interface Batch {
  kind: number;
  mesh: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  pose: Float32Array;
  texture: THREE.DataTexture;
  flash: THREE.InstancedBufferAttribute;
  solver: RigSolver;
}

function buildBatch(kind: number): Batch {
  const pose = new Float32Array(MAX_ENEMIES * FLOATS_PER_ROBOT);
  const texture = new THREE.DataTexture(pose, PART_COUNT * 4, MAX_ENEMIES, THREE.RGBAFormat, THREE.FloatType);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  const geometry = buildRobotGeometry(kind);
  const flash = new THREE.InstancedBufferAttribute(new Float32Array(MAX_ENEMIES), 1);
  flash.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('aFlash', flash);
  const mesh = new THREE.InstancedMesh(geometry, robotMaterial(texture), MAX_ENEMIES);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.count = 0;
  mesh.visible = false;
  return { kind, mesh, pose, texture, flash, solver: new RigSolver(kind) };
}

export class EnemyPool {
  private readonly batches = [ENEMY_KIND.scout, ENEMY_KIND.sentinel, ENEMY_KIND.interceptor].map(buildBatch);
  private readonly telegraph: Telegraph;
  private readonly instance = new THREE.Object3D();
  private readonly look = newLook();
  private readonly muzzle = new Float64Array(3);
  private readonly target = new Float64Array(3);
  private readonly input: PoseInput = {
    kind: 0, state: 0, phase: 0, speed: 0, time: 0, death: 0, flinch: 0, flinchSide: 1, fall: 0, hips: 0, aim: 0,
  };
  private readonly robotPose = new Float32Array(FLOATS_PER_ROBOT);
  // Estado de render por slot: lo que el snapshot no trae.
  private readonly seen = new Uint8Array(MAX_ENEMIES);
  private readonly lastX = new Float32Array(MAX_ENEMIES);
  private readonly lastZ = new Float32Array(MAX_ENEMIES);
  private readonly lastHp = new Float32Array(MAX_ENEMIES);
  private readonly speed = new Float32Array(MAX_ENEMIES);
  private readonly phase = new Float32Array(MAX_ENEMIES);
  private readonly flash = new Float32Array(MAX_ENEMIES);
  /** Vida al aparecer: escala la sacudida, un golpe fuerte mueve más. */
  private readonly fullHp = new Float32Array(MAX_ENEMIES).fill(1);
  private readonly flinch = new Float32Array(MAX_ENEMIES);
  private readonly flinchSide = new Float32Array(MAX_ENEMIES).fill(1);
  private readonly corpses: Corpse[] = [];
  private falls = 0;
  // Extremos de interpolación (x, y, z, yaw): la simulación va a 60 Hz y la pantalla puede ir más rápido.
  private readonly from = new Float32Array(MAX_ENEMIES * 4);
  private readonly to = new Float32Array(MAX_ENEMIES * 4);
  private lastTick = -1;
  private readonly hips = new Float32Array(MAX_ENEMIES);
  private readonly twist = new Float32Array(MAX_ENEMIES);
  private readonly stateOf = new Int8Array(MAX_ENEMIES).fill(-1);
  private readonly stateAt = new Float32Array(MAX_ENEMIES);
  private readonly kindOf = new Uint8Array(MAX_ENEMIES);
  private readonly lastY = new Float32Array(MAX_ENEMIES);
  private readonly lastYaw = new Float32Array(MAX_ENEMIES);
  private lastTime = -1;

  constructor(scene: THREE.Scene) {
    this.telegraph = new Telegraph(scene);
    for (const batch of this.batches) scene.add(batch.mesh);
  }

  /** Atlas compartido por los tres tipos. El renderer es dueño de las texturas. */
  setMaps(maps: ModelMaps): void {
    for (const batch of this.batches) applyModelMaps(batch.mesh.material, maps);
  }

  /** Robots visibles de un tipo en el último frame (para pruebas y telemetría). */
  visibleCount(kind: number): number {
    const batch = this.batches[kind];
    return batch && batch.mesh.visible ? batch.mesh.count : 0;
  }

  hide(): void {
    this.corpses.length = 0;
    this.seen.fill(0);
    for (const batch of this.batches) batch.mesh.visible = false;
    this.telegraph.halo.visible = false;
    this.telegraph.laser.visible = false;
  }

  /**
   * Actualiza todos los slots desde el snapshot. `time` (s) alimenta pasos, caídas y el pulso de la mira;
   * `alpha` es la fracción de tick transcurrida, la misma que usa la cámara.
   */
  update(state: Snapshot, reducedMotion: boolean, camera: THREE.Camera, time: number, alpha = 1): void {
    const f = state.float;
    const dt = this.lastTime < 0 ? 0 : Math.min(0.1, Math.max(0, time - this.lastTime));
    this.lastTime = time;
    const ticked = state.tick !== this.lastTick;
    this.lastTick = state.tick ?? -1;
    this.telegraph.beginFrame();
    for (const batch of this.batches) batch.mesh.count = 0;

    for (let i = 0; i < MAX_ENEMIES; i += 1) {
      const base = ENEMY_BASE + i * ENEMY_STRIDE;
      const st = f[base + E.state];
      this.flash[i] = Math.max(0, this.flash[i] - dt * 6);
      this.flinch[i] = Math.max(0, this.flinch[i] - dt * FLINCH_DECAY);

      if (st === ENEMY_STATE.dead) {
        if (this.seen[i]) this.drop(i);
        continue;
      }

      const kind = f[base + E.kind] | 0;
      const hp = f[base + E.hp];
      // El núcleo puede reusar el slot en el mismo tick en que murió: es otro robot en otro lugar.
      const jump = Math.hypot(f[base + E.x] - this.to[i * 4], f[base + E.z] - this.to[i * 4 + 2]) > TELEPORT;
      if (this.seen[i] && (jump || this.kindOf[i] !== kind)) this.drop(i);
      const fresh = !this.seen[i];
      const [x, y, z, yaw] = this.place(f, i, fresh, ticked, alpha);
      if (fresh) {
        this.speed[i] = this.phase[i] = this.hips[i] = this.twist[i] = 0;
        this.lastHp[i] = hp;
        this.fullHp[i] = Math.max(1, hp);
        this.flash[i] = this.flinch[i] = 0;
        this.stateOf[i] = -1;
      } else if (dt > 0) this.walk(i, kind, x - this.lastX[i], z - this.lastZ[i], yaw, dt);
      if (st !== this.stateOf[i]) {
        this.stateOf[i] = st;
        this.stateAt[i] = time;
      }
      if (hp < this.lastHp[i] - 0.01) {
        this.flash[i] = reducedMotion ? 0.5 : 1;
        this.flinch[i] = Math.min(1, this.flinch[i] * 0.4 + 0.35 + (this.lastHp[i] - hp) / this.fullHp[i]);
        this.flinchSide[i] = -this.flinchSide[i];
      }
      const toward = st === ENEMY_STATE.patrol ? 0 : clamp(
        wrap(Math.atan2(state.px - x, state.pz - z) - yaw), MAX_TWIST);
      this.twist[i] += ((Number.isFinite(toward) ? toward : 0) - this.twist[i]) * (1 - Math.exp(-dt * 9));
      this.lastHp[i] = hp;
      this.seen[i] = 1;
      this.kindOf[i] = kind;
      this.lastX[i] = x;
      this.lastY[i] = y;
      this.lastZ[i] = z;
      this.lastYaw[i] = yaw;

      const input = this.input;
      input.state = st;
      input.phase = this.phase[i];
      input.speed = this.speed[i];
      // Cada robot respira desfasado para que un grupo no se mueva en bloque.
      input.time = time + i * 0.37;
      input.death = 0;
      // Suavizado: entra de golpe y sale con curva.
      input.flinch = this.flinch[i] * this.flinch[i] * (3 - 2 * this.flinch[i]);
      input.flinchSide = this.flinchSide[i];
      input.hips = this.hips[i];
      input.aim = this.twist[i];
      this.draw(kind, x, y, z, yaw, this.flash[i]);
      this.warn(state, i, kind, st, time);
    }
    this.drawCorpses(dt, time);

    for (const batch of this.batches) {
      batch.mesh.visible = batch.mesh.count > 0;
      if (!batch.mesh.visible) continue;
      batch.mesh.instanceMatrix.needsUpdate = true;
      batch.flash.needsUpdate = true;
      batch.texture.needsUpdate = true;
    }
    this.telegraph.endFrame(camera);
  }

  /** Posición dibujada: entre el tick anterior y el actual, igual que la cámara. */
  private place(f: Float32Array, i: number, fresh: boolean, ticked: boolean, alpha: number): Float32Array {
    const { from, to, drawn } = this, base = ENEMY_BASE + i * ENEMY_STRIDE;
    if (ticked || fresh) for (let k = 0; k < 4; k += 1) {
      from[i * 4 + k] = fresh ? f[base + k] : to[i * 4 + k];
      to[i * 4 + k] = f[base + k];
    }
    for (let k = 0; k < 3; k += 1) drawn[k] = from[i * 4 + k] + (to[i * 4 + k] - from[i * 4 + k]) * alpha;
    // El núcleo mide el frente hacia -Z, como la cámara; los modelos miran a +Z.
    drawn[3] = wrap(from[i * 4 + 3] + wrap(to[i * 4 + 3] - from[i * 4 + 3]) * alpha + Math.PI);
    return drawn;
  }
  private readonly drawn = new Float32Array(4);

  /** Paso y giro de cadera a partir de lo que se movió en este cuadro. */
  private walk(i: number, kind: number, dx: number, dz: number, yaw: number, dt: number): void {
    const moved = Math.hypot(dx, dz);
    this.speed[i] += (moved / dt - this.speed[i]) * (1 - Math.exp(-dt * 10));
    let turn = moved > 1e-4 ? wrap(Math.atan2(dx, dz) - yaw) : this.hips[i];
    // Retroceder es caminar al revés, no dar vuelta la cadera.
    const back = Math.abs(turn) > 1.9;
    if (back) turn = wrap(turn + Math.PI);
    this.hips[i] += (clamp(turn, MAX_HIPS) - this.hips[i]) * (1 - Math.exp(-dt * 8));
    const step = (dt * this.speed[i] * Math.PI * 2) / rigFor(kind).strideLength;
    this.phase[i] = (this.phase[i] + (back ? -step : step) + Math.PI * 2) % (Math.PI * 2);
  }

  /** Aviso de ataque: el halo arranca ancho y se cierra justo cuando sale el golpe. */
  private warn(state: Snapshot, i: number, kind: number, st: number, time: number): void {
    const look = robotLookInto(kind, st, this.look);
    const x = this.lastX[i], y = this.lastY[i], z = this.lastZ[i];
    if (look.glow > 0) {
      const winding = st === ENEMY_STATE.aim || st === ENEMY_STATE.charge;
      const left = winding ? Math.max(0, 1 - (time - this.stateAt[i]) / (WINDUP[kind] ?? 0.4)) : 0;
      this.telegraph.addHalo(
        x, y + look.headY, z, look.haloRadius * (1 + HALO_OPEN * left), look.hex, look.glow * (1 - 0.35 * left));
    }
    if (!look.laser) return;
    sentinelMuzzle(x, y, z, this.lastYaw[i] + this.twist[i], this.muzzle);
    this.target[0] = state.px;
    this.target[1] = state.py + PLAYER_CHEST_OFFSET;
    this.target[2] = state.pz;
    this.telegraph.addLaser(this.muzzle, this.target, EYE_HEX, 0.8 + 0.2 * Math.sin(time * 12));
  }

  /** El robot del slot `i` deja de estar vivo: pasa a la lista de caídos. */
  private drop(i: number): void {
    this.seen[i] = 0;
    this.corpses.push({
      kind: this.kindOf[i], x: this.lastX[i], y: this.lastY[i], z: this.lastZ[i], yaw: this.lastYaw[i],
      fall: [FALL.forward, FALL.back, FALL.side][this.falls++ % 3], side: this.flinchSide[i], age: 0, slot: i,
    });
  }

  private drawCorpses(dt: number, time: number): void {
    const input = this.input;
    let kept = 0;
    for (const corpse of this.corpses) {
      corpse.age += dt;
      if (corpse.age >= DEATH_TIME) continue;
      this.corpses[kept++] = corpse;
      input.state = ENEMY_STATE.dead;
      input.phase = input.speed = input.flinch = input.hips = input.aim = 0;
      input.time = time + corpse.slot * 0.37;
      input.death = Math.min(1, Math.max(corpse.age, 1e-4) / DEATH_FALL);
      input.flinchSide = corpse.side;
      input.fall = corpse.fall;
      const sunk = Math.max(0, corpse.age - (DEATH_TIME - DEATH_SINK)) / DEATH_SINK;
      this.draw(corpse.kind, corpse.x, corpse.y - 0.6 * sunk * sunk, corpse.z, corpse.yaw, 0);
    }
    this.corpses.length = kept;
  }

  /** Agrega una instancia con la pose que haya en `input`. */
  private draw(kind: number, x: number, y: number, z: number, yaw: number, flash: number): void {
    const batch = this.batches[kind] ?? this.batches[0];
    if (batch.mesh.count >= MAX_ENEMIES) return;
    const index = batch.mesh.count++;
    this.instance.position.set(x, y, z);
    this.instance.rotation.set(0, yaw, 0);
    this.instance.updateMatrix();
    batch.mesh.setMatrixAt(index, this.instance.matrix);
    this.input.kind = batch.kind;
    batch.solver.solve(this.input, this.robotPose);
    batch.pose.set(this.robotPose, index * FLOATS_PER_ROBOT);
    (batch.flash.array as Float32Array)[index] = flash;
  }

  dispose(): void {
    for (const batch of this.batches) {
      batch.mesh.removeFromParent();
      batch.mesh.dispose();
      batch.mesh.geometry.dispose();
      batch.mesh.material.dispose();
      batch.texture.dispose();
    }
    this.telegraph.dispose();
  }
}

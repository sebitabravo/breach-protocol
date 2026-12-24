/**
 * Sonidos que no traen un evento propio: salen de comparar un cuadro con el anterior. Pasos, saltos y caídas
 * del jugador, pisadas de los robots, cambio de arma y cada etapa de la recarga, a la par de lo que se ve.
 */
import { FIXED_DT } from '../core/loop';
import { ROBOT_STRIDE } from '../core/gait';
import type { Snapshot } from '../wasm/bridge';
import { E, ENEMY_BASE, ENEMY_KIND, ENEMY_STATE, ENEMY_STRIDE, MAX_ENEMIES, WEAPON } from '../wasm/protocol';
import type { PlayOptions, SoundName } from './audio';

export type Emit = (name: SoundName, options?: PlayOptions) => void;

/** Fracción de la recarga en que ocurre cada etapa (`reloadPose` en render/weapon-motion.ts). */
const MAGAZINE: readonly (readonly [number, SoundName])[] = [
  [0.15, 'magOut'], [0.65, 'magIn'], [0.77, 'boltBack'], [0.86, 'boltForward'],
];
const SHELLS: readonly (readonly [number, SoundName])[] = [
  [0.22, 'shell'], [0.44, 'shell'], [0.66, 'shell'], [0.86, 'boltBack'], [0.95, 'boltForward'],
];

/** El pie apoya en el punto más bajo del cabeceo de la cámara: seno mínimo de `stride`. */
const PLANT = Math.PI * 1.5;
const STEP_MIN_SPEED = 1.4;
const ROBOT_EARSHOT = 20;
const ROBOT_GAIN: Record<number, number> = {
  [ENEMY_KIND.scout]: 0.75, [ENEMY_KIND.sentinel]: 1.25, [ENEMY_KIND.interceptor]: 0.6,
};
/** Más que esto en un tick es un slot reusado, no un paso. */
const TELEPORT = 1.5;

export class Foley {
  private tick = -1;
  private planted = 0;
  private grounded = true;
  private y = 0;
  private fall = 0;
  private weapon = 0;
  private progress = 0;
  private readonly walked = new Float32Array(MAX_ENEMIES);
  private readonly at = new Float32Array(MAX_ENEMIES * 2);

  constructor(private readonly emit: Emit) {}

  reset(): void {
    this.tick = -1;
  }

  /** `stride` es la fase de paso de la cámara: pisada e imagen quedan juntas. */
  update(state: Snapshot, stride: number): void {
    const f = state.float;
    if (this.tick < 0 || state.tick < this.tick) {
      this.planted = Math.floor((stride - PLANT) / (2 * Math.PI));
      this.grounded = state.grounded;
      this.y = state.py;
      this.fall = 0;
      this.weapon = state.weapon;
      this.progress = state.reloading ? state.reloadProgress : 0;
      this.tick = state.tick;
      this.placeRobots(f);
      return;
    }
    const dt = (state.tick - this.tick) * FIXED_DT;
    if (dt <= 0) return;
    this.tick = state.tick;
    this.body(state, stride, dt);
    this.reload(state);
    if (state.weapon !== this.weapon) {
      this.weapon = state.weapon;
      this.emit('equip');
    }
    this.robots(state);
  }

  private body(state: Snapshot, stride: number, dt: number): void {
    const vertical = (state.py - this.y) / dt;
    this.y = state.py;
    if (!state.grounded) this.fall = Math.min(this.fall, vertical);
    if (this.grounded && !state.grounded && vertical > 2) this.emit('jump');
    if (!this.grounded && state.grounded) {
      if (this.fall < -2) this.emit('land', { gain: Math.min(1, -this.fall / 8) });
      this.fall = 0;
    }
    this.grounded = state.grounded;
    const planted = Math.floor((stride - PLANT) / (2 * Math.PI));
    if (planted === this.planted) return;
    this.planted = planted;
    if (state.grounded && state.speed > STEP_MIN_SPEED) this.emit(
      'footstep', { gain: Math.min(1, 0.35 + state.speed / 11) });
  }

  private reload(state: Snapshot): void {
    const now = state.reloading ? state.reloadProgress : 0;
    // Una recarga nueva arranca desde cero aunque la anterior se haya cortado.
    const before = now < this.progress ? 0 : this.progress;
    this.progress = now;
    if (!state.reloading) return;
    for (const [at, name] of state.weapon === WEAPON.shotgun ? SHELLS : MAGAZINE) if (
      before < at && now >= at) this.emit(name);
  }

  private placeRobots(f: Float32Array): void {
    this.walked.fill(0);
    for (let i = 0; i < MAX_ENEMIES; i += 1) this.at.set(
      [f[ENEMY_BASE + i * ENEMY_STRIDE + E.x], f[ENEMY_BASE + i * ENEMY_STRIDE + E.z]], i * 2);
  }

  private robots(state: Snapshot): void {
    const f = state.float;
    for (let i = 0; i < MAX_ENEMIES; i += 1) {
      const base = ENEMY_BASE + i * ENEMY_STRIDE, x = f[base + E.x], z = f[base + E.z];
      const moved = Math.hypot(x - this.at[i * 2], z - this.at[i * 2 + 1]);
      this.at[i * 2] = x;
      this.at[i * 2 + 1] = z;
      if (f[base + E.state] === ENEMY_STATE.dead || moved > TELEPORT) {
        this.walked[i] = 0;
        continue;
      }
      const kind = f[base + E.kind] | 0, half = (ROBOT_STRIDE[kind] ?? 1.5) / 2;
      this.walked[i] += moved;
      if (this.walked[i] < half) continue;
      this.walked[i] %= half;
      if (Math.hypot(x - state.px, z - state.pz) > ROBOT_EARSHOT) continue;
      this.emit('robotStep', { at: { x, y: f[base + E.y] + 0.1, z }, gain: ROBOT_GAIN[kind] ?? 1 });
    }
  }
}

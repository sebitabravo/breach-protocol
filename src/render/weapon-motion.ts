/**
 * Movimiento del arma en primera persona. Todo es presentación: nada de esto vuelve a la simulación,
 * así que no cambia dónde pega un disparo ni una repetición.
 *
 * Cada efecto se suma sobre la pose de reposo y vuelve exactamente a cero.
 */

/** Resorte amortiguado con integración exacta por tramo corto: estable a cualquier tasa de cuadros. */
export class Spring {
  value = 0;
  private speed = 0;

  constructor(private readonly frequency: number, private readonly damping: number) {}

  push(impulse: number): void {
    this.speed += impulse;
  }

  step(target: number, dt: number): number {
    for (let left = Math.min(dt, 0.25); left > 0; left -= STEP) {
      const h = Math.min(left, STEP);
      this.speed += ((target - this.value) * this.frequency ** 2 - 2 * this.damping * this.frequency * this.speed) * h;
      this.value += this.speed * h;
    }
    // Un hueco largo (pausa, pestaña oculta) deja el resorte asentado, no a mitad de camino.
    if (dt > 0.25 || (Math.abs(target - this.value) < 1e-6 && Math.abs(this.speed) < 1e-5)) this.settle(target);
    return this.value;
  }

  settle(value = 0): void {
    this.value = value;
    this.speed = 0;
  }
}
const STEP = 1 / 240;

export const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
/** Tramo suave de 0 a 1 entre `from` y `to`. */
export function ramp(v: number, from: number, to: number): number {
  const t = clamp01((v - from) / (to - from));
  return t * t * (3 - 2 * t);
}

export interface Offset { x: number; y: number; z: number; pitch: number; yaw: number; roll: number }

export function zeroOffset(): Offset {
  return { x: 0, y: 0, z: 0, pitch: 0, yaw: 0, roll: 0 };
}

/** Golpe visual por disparo: retroceso en metros, cabeceo y ladeo en radianes. */
export interface KickSpec { back: number; pitch: number; roll: number }

/** Coreografía de la recarga, en fracción del tiempo que ya fija la simulación. */
export interface ReloadPose {
  /** Cuánto baja y se ladea el arma, 0..1. */
  tilt: number;
  /** Cargador: 0 puesto, 1 fuera del cuadro. */
  mag: number;
  /** Mano izquierda: 0 en su apoyo, 1 en el cargador. */
  hand: number;
  /** Corredera o cerrojo: 0 cerrado, 1 atrás del todo. */
  rack: number;
  /** Sacudida al calzar el cargador y al soltar el cerrojo. */
  jolt: number;
}

const bump = (p: number, at: number, width: number): number => Math.max(0, 1 - Math.abs(p - at) / width);

export function reloadPose(progress: number, pump: boolean): ReloadPose {
  const p = clamp01(progress);
  if (p === 0 || p === 1) return { tilt: 0, mag: 0, hand: 0, rack: 0, jolt: 0 };
  const tilt = ramp(p, 0, 0.14) * (1 - ramp(p, 0.84, 1));
  if (pump) {
    // Tres cartuchos y un bombeo: la mano va y viene del cajón, no cambia de cargador.
    const cycle = clamp01((p - 0.10) / 0.66) * 3;
    const inside = cycle > 0 && cycle < 3 ? Math.sin((cycle % 1) * Math.PI) : 0;
    const reach = ramp(p, 0.04, 0.14) * (1 - ramp(p, 0.74, 0.84));
    return { tilt, mag: 0, hand: reach * (0.72 + 0.28 * inside), rack: ramp(p, 0.85, 0.90) * (1 - ramp(p, 0.92, 0.97)),
      jolt: 0.45 * Math.max(bump(p, 0.23, 0.03), bump(p, 0.45, 0.03), bump(p, 0.67, 0.03)) + bump(p, 0.96, 0.03) };
  }
  const out = ramp(p, 0.14, 0.30), back = ramp(p, 0.46, 0.66);
  return {
    tilt, mag: out * (1 - back),
    hand: ramp(p, 0.03, 0.13) * (1 - ramp(p, 0.74, 0.92)),
    rack: ramp(p, 0.76, 0.81) * (1 - ramp(p, 0.84, 0.87)),
    jolt: bump(p, 0.67, 0.035) + 0.8 * bump(p, 0.87, 0.03),
  };
}

/** Señales de la cámara para inercia y balanceo; sin ellas el arma queda en su pose exacta. */
export interface ViewMotion {
  yaw: number;
  pitch: number;
  /** Fase de paso y amplitud (0..1) que ya usa la cámara. */
  stride: number;
  pace: number;
  /** Hundimiento al caer, en metros. */
  landing: number;
  sprinting: boolean;
  reduced: boolean;
}

const wrap = (angle: number): number => Math.atan2(Math.sin(angle), Math.cos(angle));

export class WeaponMotion {
  readonly offset = zeroOffset();
  private readonly back = new Spring(26, 0.82);
  private readonly pitch = new Spring(24, 0.70);
  private readonly roll = new Spring(19, 0.62);
  private readonly lagYaw = new Spring(13, 0.78);
  private readonly lagPitch = new Spring(13, 0.78);
  private raise = 0;
  private sprint = 0;
  private lastYaw = 0;
  private lastPitch = 0;
  private primed = false;
  private side = 1;
  private clock = 0;

  fire(kick: KickSpec): void {
    // Los impulsos se escalan para que el pico del resorte sea el valor de la ficha.
    this.back.push(kick.back * 26 * 2.2);
    this.pitch.push(kick.pitch * 24 * 2.0);
    this.side = -this.side;
    this.roll.push(kick.roll * 19 * 1.9 * this.side);
    this.sprint = 0;
  }

  /** El arma recién equipada entra desde abajo mientras la simulación aún no deja disparar. */
  equip(): void {
    this.raise = 1;
  }

  reset(): void {
    for (const spring of [this.back, this.pitch, this.roll, this.lagYaw, this.lagPitch]) spring.settle();
    this.raise = this.sprint = 0;
    this.primed = false;
  }

  update(dt: number, ads: number, busy: boolean, view?: ViewMotion): Offset {
    const out = this.offset;
    const steady = 1 - 0.82 * ads;
    out.x = out.yaw = 0;
    out.z = this.back.step(0, dt);
    out.pitch = this.pitch.step(0, dt);
    out.roll = this.roll.step(0, dt);
    this.raise = Math.max(0, this.raise - dt / RAISE_TIME);
    const lift = this.raise ** 2 * (3 - 2 * this.raise);
    out.y = -0.20 * lift;
    out.pitch -= 0.62 * lift;
    out.roll += 0.16 * lift;
    if (!view) return out;

    if (!this.primed) {
      this.lastYaw = view.yaw;
      this.lastPitch = view.pitch;
      this.primed = true;
    }
    const rate = dt > 0 ? 1 / dt : 0;
    const turn = Math.max(-7, Math.min(7, wrap(view.yaw - this.lastYaw) * rate));
    const nod = Math.max(-5, Math.min(5, (view.pitch - this.lastPitch) * rate));
    this.lastYaw = view.yaw;
    this.lastPitch = view.pitch;
    this.sprint += ((view.sprinting && !busy ? 1 : 0) - this.sprint) * (
      1 - Math.exp(-dt * (busy || !view.sprinting ? 22 : 9)));
    if (this.sprint < 1e-4) this.sprint = 0;
    if (view.reduced) {
      out.y -= 0.045 * this.sprint;
      return out;
    }
    this.clock += dt;

    // Inercia: el arma llega tarde al giro. En ADS casi no se nota para no mover la mira.
    const yaw = this.lagYaw.step(-turn * 0.0125, dt) * steady;
    const pitch = this.lagPitch.step(-nod * 0.0110, dt) * steady;
    out.yaw += yaw;
    out.pitch += pitch;
    out.x += yaw * 0.16;
    out.y -= pitch * 0.12;
    out.roll += yaw * 0.55;

    // Paso en ocho: el lateral va a la mitad de la frecuencia del vertical.
    const walk = view.pace * steady;
    out.x += Math.cos(view.stride * 0.5) * 0.0085 * walk;
    out.y += -Math.abs(Math.sin(view.stride * 0.5)) * 0.0075 * walk;
    out.roll += Math.cos(view.stride * 0.5) * 0.014 * walk;

    // Respiración en reposo.
    const calm = (1 - view.pace) * (1 - 0.9 * ads);
    out.y += Math.sin(this.clock * 1.7) * 0.0016 * calm;
    out.pitch += Math.sin(this.clock * 1.7 + 0.7) * 0.0022 * calm;
    out.x += Math.sin(this.clock * 0.9) * 0.0011 * calm;

    out.y -= view.landing * 0.9;
    out.pitch -= view.landing * 1.6;

    // Carrera: arma cruzada y baja; cede al instante si dispara, apunta o recarga.
    const run = this.sprint * (1 - ads);
    out.x -= 0.050 * run;
    out.y -= 0.035 * run - Math.sin(view.stride) * 0.010 * run;
    out.z += 0.035 * run;
    out.yaw += 0.62 * run;
    out.pitch -= 0.20 * run;
    out.roll += (0.30 + Math.cos(view.stride * 0.5) * 0.05) * run;
    return out;
  }
}

/** Coincide con el bloqueo de disparo al equipar (0,2 s, `core/src/player.rs`). */
export const RAISE_TIME = 0.2;

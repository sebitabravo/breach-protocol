/**
 * Fixed-step accumulator.
 *
 * The renderer may run at any refresh rate; the simulation always advances in
 * whole 1/60 s steps. When the machine cannot keep up, surplus time is dropped
 * on purpose and counted so Engineering Mode can report it honestly instead of
 * falling into a spiral of death.
 */
export const FIXED_DT = 1 / 60;
export const MAX_FRAME_DT = 0.1;
export const MAX_STEPS = 5;

/** Tope de presentación. La simulación no lo lee: sigue en `FIXED_DT`. */
export const FRAME_RATES = ['30', '60', '120', 'unlimited'] as const;
export type FrameRate = (typeof FRAME_RATES)[number];

/** Milisegundos entre dibujos. `0` significa cada callback del navegador. */
export function frameIntervalMs(rate: FrameRate): number {
  if (rate === 'unlimited') return 0;
  return 1000 / Number(rate);
}

/**
 * Decide si este callback debe dibujar. El acumulador guarda el resto para que
 * la tasa media sea el tope aunque el monitor no divida exacto (120 Hz con tope
 * de 60 dibuja uno sí y uno no). Un hitch no dispara una ráfaga: sobra a lo
 * sumo un intervalo.
 */
export class FramePacer {
  private debt = 0;
  private primed = false;
  private rate: FrameRate = '60';

  present(frameMs: number, rate: FrameRate): boolean {
    if (rate !== this.rate) {
      this.rate = rate;
      this.debt = 0;
      this.primed = false;
    }
    const cap = frameIntervalMs(rate);
    if (cap === 0) return true;
    // Sin intervalo medible (al reanudar, el primer rAF puede traer una marca anterior al reloj guardado)
    // se dibuja: un frame de más es inocuo; uno de menos deja el HUD atrasado respecto de la simulación.
    if (!Number.isFinite(frameMs) || frameMs <= 0) return true;
    // El primer callback de un tope siempre dibuja: cambiar a 30 no deja un frame en negro.
    if (!this.primed) {
      this.primed = true;
      return true;
    }
    this.debt += frameMs;
    if (this.debt + 0.05 < cap) return false;
    this.debt -= cap;
    // Un hitch largo no encola dibujos: el siguiente intervalo empieza de cero.
    if (this.debt > cap) this.debt = 0;
    return true;
  }
}

export interface StepResult {
  steps: number;
  alpha: number;
  dropped: number;
}

export class FixedStepLoop {
  private accumulator = 0;

  constructor(
    readonly fixedDt: number = FIXED_DT,
    readonly maxSteps: number = MAX_STEPS,
    readonly maxFrameDt: number = MAX_FRAME_DT,
  ) {}

  reset(): void {
    this.accumulator = 0;
  }

  get pending(): number {
    return this.accumulator;
  }

  advance(frameDt: number): StepResult {
    const dt = Math.min(Math.max(frameDt, 0), this.maxFrameDt);
    this.accumulator += dt;
    let steps = 0;
    while (this.accumulator >= this.fixedDt && steps < this.maxSteps) {
      this.accumulator -= this.fixedDt;
      steps += 1;
    }
    let dropped = 0;
    if (steps === this.maxSteps && this.accumulator >= this.fixedDt) {
      dropped = Math.floor(this.accumulator / this.fixedDt);
      this.accumulator = 0;
    }
    return { steps, alpha: this.accumulator / this.fixedDt, dropped };
  }
}

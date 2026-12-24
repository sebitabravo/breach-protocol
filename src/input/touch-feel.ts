/**
 * Cómo responde el dedo: palanca con zona muerta y recorte radial, y mirada que afina despacio y gira rápido.
 * Funciones puras; `input.ts` pone los punteros.
 */

/** Recorrido de la perilla, en píxeles CSS. */
export const STICK_RADIUS = 52;
/** Fracción del recorrido que no mueve: un pulgar apoyado nunca está del todo quieto. */
export const STICK_DEAD_ZONE = 0.1;

export interface StickVector {
  /** Dirección para la simulación, con largo entre 0 y 1. Y hacia arriba. */
  x: number;
  y: number;
  /** Desplazamiento de la perilla, en píxeles. */
  knobX: number;
  knobY: number;
}

export function stickVector(dx: number, dy: number, radius = STICK_RADIUS): StickVector {
  const length = Math.hypot(dx, dy);
  if (length === 0) return { x: 0, y: 0, knobX: 0, knobY: 0 };
  const reach = Math.min(1, length / radius);
  // Reescalar desde la zona muerta: sin esto, salir de ella sería un tirón.
  const tilt = Math.max(0, (reach - STICK_DEAD_ZONE) / (1 - STICK_DEAD_ZONE));
  const ux = dx / length, uy = dy / length;
  return { x: ux * tilt, y: uy === 0 ? 0 : -uy * tilt, knobX: ux * reach * radius, knobY: uy * reach * radius };
}

const SLOW = 120;
const FAST = 1100;
const FINE = 0.8;
const FLICK = 1.65;

/** Ganancia de la mirada según la velocidad del dedo, en px/s: precisión al ajustar, media vuelta en un gesto. */
export function lookGain(speed: number): number {
  const t = Math.min(1, Math.max(0, (speed - SLOW) / (FAST - SLOW)));
  return FINE + (FLICK - FINE) * t;
}

/** Un dedo que mira. Guarda su última posición y su velocidad suavizada. */
export class LookDrag {
  private speed = 0;

  constructor(private x: number, private y: number, private at: number) {}

  /** Píxeles ya ponderados por la velocidad. Sin marca de tiempo válida no hay curva. */
  move(x: number, y: number, at: number): { dx: number; dy: number } {
    const dx = x - this.x, dy = y - this.y, elapsed = (at - this.at) / 1000;
    this.x = x;
    this.y = y;
    this.at = at;
    if (!Number.isFinite(elapsed)) return { dx, dy };
    // Dos eventos con la misma marca (coalescidos) no son un gesto infinito.
    const now = Math.hypot(dx, dy) / Math.max(0.004, elapsed);
    this.speed += (now - this.speed) * Math.min(1, Math.max(0.2, elapsed / 0.035));
    const gain = lookGain(this.speed);
    return { dx: dx * gain, dy: dy * gain };
  }
}

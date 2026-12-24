/**
 * Luz del fogonazo sobre la sala y el arma.
 *
 * Un tiro suelto ilumina de golpe; en ráfaga la luz se sostiene y apenas ondula. No es estética: a once tiros por
 * segundo, un destello completo por disparo pasa el umbral de WCAG 2.3.1 (más de tres por segundo sobre un cuarto
 * del campo central), el que protege a quien tiene epilepsia fotosensible.
 */
import { WEAPON } from '../wasm/protocol';

/** Candelas. `flash` sale solo tras un descanso; `glow` es hasta dónde sube la luz sostenida. */
const BLAZE: Record<number, { flash: number; glow: number }> = {
  [WEAPON.sidearm]: { flash: 4, glow: 1.2 },
  [WEAPON.carbine]: { flash: 3, glow: 2 },
  [WEAPON.shotgun]: { flash: 9, glow: 2 },
};
const FLASH_DECAY = 9;
const GLOW_DECAY = 4;
/** Descanso entre destellos completos: nunca más de tres por segundo. */
const FLASH_REST = 0.36;
/**
 * Lo más que un tiro de ráfaga puede subir la luz. Medido en el peor rincón de los tres sectores, el cambio pasa
 * de 0,1 de luminancia relativa en menos de un cuarto del campo central, que es el límite de la norma.
 */
const RIPPLE_LIMIT = 0.5;

export class MuzzleLight {
  private flash = 0;
  private glow = 0;
  private rest = FLASH_REST;

  get intensity(): number {
    return this.flash + this.glow;
  }

  fire(weapon: number): void {
    const { flash, glow } = BLAZE[weapon] ?? BLAZE[WEAPON.sidearm];
    if (this.rest >= FLASH_REST) this.flash = flash;
    this.glow = Math.min(Math.max(this.glow, glow), this.glow + RIPPLE_LIMIT);
    this.rest = 0;
  }

  update(dt: number): void {
    this.rest += dt;
    this.flash *= Math.exp(-dt * FLASH_DECAY);
    this.glow *= Math.exp(-dt * GLOW_DECAY);
  }
}

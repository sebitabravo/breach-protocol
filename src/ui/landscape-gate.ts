/**
 * Aviso a pantalla completa cuando una partida queda en vertical en un teléfono. Decide si la postura
 * bloquea; qué se pausa y qué se reanuda lo decide `GameApp`.
 */
import { isPhone, mustRotate, type Posture } from '../core/landscape';
import { byId } from './dom';
import { trapModalTab } from './focus-trap';

export class LandscapeGate {
  private readonly portrait = window.matchMedia('(orientation: portrait)');
  private readonly coarse = window.matchMedia('(pointer: coarse)');
  private readonly root = byId('rotate-gate');

  constructor(onChange: () => void, signal: AbortSignal) {
    for (const query of [this.portrait, this.coarse]) query.addEventListener('change', onChange, { signal });
    this.root.addEventListener('keydown', (event) => trapModalTab(event, this.root), { signal });
  }

  private get posture(): Posture {
    return {
      portrait: this.portrait.matches,
      coarse: this.coarse.matches,
      shortSide: Math.min(window.screen.width, window.screen.height),
    };
  }

  get blocked(): boolean {
    return mustRotate(this.posture);
  }

  get phone(): boolean {
    return isPhone(this.posture);
  }

  /** Muestra el aviso solo durante una partida. Devuelve si quedó visible. */
  sync(inMatch: boolean): boolean {
    const show = inMatch && this.blocked;
    if (show === !this.root.hidden) return show;
    this.root.hidden = !show;
    if (show) this.root.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    return show;
  }
}

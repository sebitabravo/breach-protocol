/** El CSS cubre el primer fotograma. GameApp controla la pausa y la reanudación. */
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

  sync(inMatch: boolean): boolean {
    const back = this.root.querySelector<HTMLButtonElement>('button')!;
    back.hidden = !inMatch;
    if (!this.blocked) return false;
    const target = inMatch ? back : this.root;
    if (document.activeElement !== target) target.focus({ preventScroll: true });
    return true;
  }
}

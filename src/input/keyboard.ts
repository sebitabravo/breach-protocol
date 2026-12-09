/**
 * Estado de teclado sin DOM. Separado de `InputManager` para testear el
 * manejo de auto-repeat y el criterio de `preventDefault`.
 */
import { DEFAULT_BINDS, keyMatches, type Binds } from './bindings';

const SCROLL_KEYS = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

export class KeyboardState {
  private keys = new Set<string>();
  private jump = false;
  private reload = false;
  private switchTo = 0;

  /** Una tecla ya presionada que llega como `repeat` igual debe quedar registrada (pausa, blur). */
  keyDown(code: string, repeat: boolean, playing = true, binds: Binds = DEFAULT_BINDS): void {
    // Fuera de partida las teclas activan botones (Espacio, Enter): no deben llegar armadas al primer tick.
    if (!playing) return;
    this.keys.add(code);
    if (repeat) return;
    if (keyMatches(binds.jump, code)) this.jump = true;
    if (keyMatches(binds.reload, code)) this.reload = true;
    if (keyMatches(binds.weapon1, code)) this.switchTo = 1;
    if (keyMatches(binds.weapon2, code)) this.switchTo = 2;
    if (keyMatches(binds.weapon3, code)) this.switchTo = 3;
  }

  keyUp(code: string): void {
    this.keys.delete(code);
  }

  has(code: string): boolean {
    return this.keys.has(code);
  }

  consumeJump(): boolean {
    const value = this.jump;
    this.jump = false;
    return value;
  }

  consumeReload(): boolean {
    const value = this.reload;
    this.reload = false;
    return value;
  }

  consumeSwitch(): number {
    const value = this.switchTo;
    this.switchTo = 0;
    return value;
  }

  clear(): void {
    this.keys.clear();
    this.jump = false;
    this.reload = false;
    this.switchTo = 0;
  }
}

export interface KeyContext {
  playing: boolean;
  formTarget: boolean;
}

/** Bloquear scroll con Espacio/flechas solo en juego y nunca sobre controles de formulario. */
export function shouldPreventDefault(code: string, context: KeyContext): boolean {
  return context.playing && !context.formTarget && SCROLL_KEYS.has(code);
}

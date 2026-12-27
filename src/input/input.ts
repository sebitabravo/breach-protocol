/**
 * Keyboard + mouse + multitouch normaliser.
 *
 * The simulation only ever sees a neutral `Float32Array` for one tick, so it
 * cannot depend on the DOM. Continuous touch input owns its own `pointerId`
 * with pointer capture, so move, aim and fire can coexist. One-shot buttons
 * activate on a matching pointer release, or a non-pointer button click.
 */
import { I, INPUT_LEN } from '../wasm/protocol';
import type { Settings } from '../core/settings';
import { bindHeld } from './bindings';
import { FireBuffer } from './fire-buffer';
import { KeyboardState, shouldPreventDefault } from './keyboard';
import { lockPointer } from './pointer-lock';
import { LookDrag, STICK_RADIUS, stickVector } from './touch-feel';

const MOUSE_RAD_PER_PX = 0.0021;
const TOUCH_RAD_PER_PX = 0.0034;

/** Mantener sigue al dedo. Alternar invierte al pulsar y no suelta al levantar. */
export function nextAdsHeld(held: boolean, toggle: boolean, down: boolean): boolean {
  if (toggle) return down ? !held : held;
  return down;
}

export interface InputHooks {
  onPause(): void;
  onEngineering(): void;
  onTutorialKey(action: 'continue' | 'skip', repeat: boolean): boolean;
  onPointerLockLost(): void;
  onPointerLockError(): void;
  isPlaying(): boolean;
  onTouchDetected(): void;
  onMouseDetected(): void;
  getWeapon(): number;
  unlockedWeapons(): readonly number[];
  /** Si el arma puede disparar en el próximo tick; sin él, el clic se entrega de inmediato. */
  canFire?(): boolean;
  /** Cuánto achicar la mirada por el zoom al apuntar, para que el giro en pantalla sea el mismo. */
  lookScale?(): number;
}

/** Deflexión del stick (0..1) a partir de la cual se corre: no depende de la simulación, solo se registra en el input. */
export const STICK_SPRINT_THRESHOLD = 0.9;

export function stickSprints(x: number, y: number): boolean {
  return Math.hypot(x, y) > STICK_SPRINT_THRESHOLD;
}

/** Siguiente arma desbloqueada en orden de ids; si la actual está bloqueada, vuelve a la primera. */
export function nextWeapon(current: number, unlocked: readonly number[]): number {
  if (unlocked.length === 0) return 0;
  const index = unlocked.indexOf(current);
  return unlocked[(index + 1) % unlocked.length];
}

type PointerKind = 'stick' | 'look';
type ClosestTarget = EventTarget & { closest?: (selector: string) => Element | null };
const TAP_BUTTONS = 'button[data-touch="jump"], button[data-touch="reload"], button[data-touch="switch"], button[data-touch="pause"]';

interface TrackedPointer {
  kind: PointerKind;
  startX: number;
  startY: number;
  /** Solo en los punteros que miran. */
  drag?: LookDrag;
}

export class InputManager {
  readonly buffer = new Float32Array(INPUT_LEN);

  private kb = new KeyboardState();
  private lookX = 0;
  private lookY = 0;
  private fireHeld = false;
  private readonly fireBuffer = new FireBuffer();
  private jumpPressed = false;
  private reloadPressed = false;
  private switchTo = 0;
  private adsHeld = false;
  private touchFire = false;
  private touchInteract = false;
  private interactLatched = false;
  private runLatched = false;
  private interactWasDown = false;
  private runWasDown = false;
  private stickX = 0;
  private stickY = 0;
  /** Centro del aro en reposo, en píxeles de pantalla. */
  private stickRest: { x: number; y: number } | null = null;
  private pointers = new Map<number, TrackedPointer>();
  private tapPointers = new Map<number, HTMLButtonElement>();
  /** Dedos sobre disparar o apuntar: además de mantener el botón, arrastran la mira. */
  private readonly holdDrags = new Map<number, LookDrag>();

  private frameLookX = 0;
  private frameLookY = 0;
  private frameJumpPressed = false;
  private frameReloadPressed = false;
  private frameSwitch = 0;
  private frameMoveX = 0;
  private frameMoveZ = 0;

  usingTouch = false;
  pointerLocked = false;
  /** Mientras se prueba el movimiento crudo, su rechazo también emite `pointerlockerror`: no es un fallo todavía. */
  private lockPending = false;

  private settings: Settings;
  private attached = false;

  private readonly stick = document.getElementById('touch-stick');
  private readonly knob = document.getElementById('touch-knob');

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly hooks: InputHooks,
    settings: Settings,
  ) {
    this.settings = settings;
    if (typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches) {
      this.usingTouch = true;
    }
  }

  updateSettings(settings: Settings): void {
    this.settings = settings;
  }

  attach(): void {
    if (this.attached) return;
    this.attached = true;
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    document.addEventListener('pointerlockerror', this.onPointerLockError);
    this.canvas.addEventListener('pointerdown', this.onCanvasPointerDown);
    this.canvas.addEventListener('contextmenu', this.preventDefault);
    this.canvas.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('pointermove', this.onWindowPointerMove, { passive: true });
    const touchLayer = document.getElementById('touch-layer');
    touchLayer?.addEventListener('pointerdown', this.onTouchLayerDown);
    touchLayer?.addEventListener('click', this.onTouchLayerClick);
    window.addEventListener('pointerup', this.onWindowPointerUp);
    window.addEventListener('pointercancel', this.onWindowPointerUp);
    this.stick?.addEventListener('pointerdown', this.onStickDown);
    this.stick?.addEventListener('pointermove', this.onStickMove);
    this.stick?.addEventListener('pointerup', this.onStickUp);
    this.stick?.addEventListener('pointercancel', this.onStickUp);
    this.stick?.addEventListener('lostpointercapture', this.onStickUp);
  }

  detach(): void {
    if (!this.attached) return;
    this.attached = false;
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    document.removeEventListener('pointerlockerror', this.onPointerLockError);
    this.canvas.removeEventListener('pointerdown', this.onCanvasPointerDown);
    this.canvas.removeEventListener('contextmenu', this.preventDefault);
    this.canvas.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('pointermove', this.onWindowPointerMove);
    const touchLayer = document.getElementById('touch-layer');
    touchLayer?.removeEventListener('pointerdown', this.onTouchLayerDown);
    touchLayer?.removeEventListener('click', this.onTouchLayerClick);
    window.removeEventListener('pointerup', this.onWindowPointerUp);
    window.removeEventListener('pointercancel', this.onWindowPointerUp);
    this.stick?.removeEventListener('pointerdown', this.onStickDown);
    this.stick?.removeEventListener('pointermove', this.onStickMove);
    this.stick?.removeEventListener('pointerup', this.onStickUp);
    this.stick?.removeEventListener('pointercancel', this.onStickUp);
    this.stick?.removeEventListener('lostpointercapture', this.onStickUp);
    this.tapPointers.clear();
  }

  // --------------------------------------------------------------- frame api

  /** Consumes buffered look deltas and edge-triggered actions for this frame. */
  beginFrame(): void {
    this.frameLookX = this.lookX;
    this.frameLookY = this.lookY;
    this.frameJumpPressed = this.jumpPressed || this.kb.consumeJump();
    this.frameReloadPressed = this.reloadPressed || this.kb.consumeReload();
    const keyboardSwitch = this.kb.consumeSwitch();
    const requested = this.switchTo || keyboardSwitch;
    this.frameSwitch = this.hooks.unlockedWeapons().includes(requested) ? requested : 0;
    this.lookX = 0;
    this.lookY = 0;
    this.jumpPressed = false;
    this.reloadPressed = false;
    this.switchTo = 0;

    const keys = this.kb;
    const binds = this.settings.binds;
    let mx = 0;
    let mz = 0;
    if (bindHeld((code) => keys.has(code), binds.forward) || keys.has('ArrowUp')) mz += 1;
    if (bindHeld((code) => keys.has(code), binds.back) || keys.has('ArrowDown')) mz -= 1;
    if (bindHeld((code) => keys.has(code), binds.right) || keys.has('ArrowRight')) mx += 1;
    if (bindHeld((code) => keys.has(code), binds.left) || keys.has('ArrowLeft')) mx -= 1;
    this.frameMoveX = mx + this.stickX;
    this.frameMoveZ = mz + this.stickY;
  }

  /**
   * Writes one tick of input. `first` is true only for the first substep of the
   * frame: look deltas and edge flags must not be multiplied by substepping.
   */
  writeTo(target: Float32Array, first: boolean): void {
    const touchScale = TOUCH_RAD_PER_PX * this.settings.sensitivityTouch;
    const mouseScale = MOUSE_RAD_PER_PX * this.settings.sensitivityMouse;
    const scale = (this.usingTouch ? touchScale : mouseScale) * (this.hooks.lookScale?.() ?? 1);
    const invert = this.settings.invertY ? -1 : 1;

    target[I.moveX] = clamp(this.frameMoveX, -1, 1);
    target[I.moveZ] = clamp(this.frameMoveZ, -1, 1);
    target[I.lookDx] = first ? this.frameLookX * scale : 0;
    target[I.lookDy] = first ? this.frameLookY * scale * invert : 0;
    target[I.fireHeld] = this.fireHeld || this.touchFire ? 1 : 0;
    target[I.firePressed] = this.fireBuffer.take(this.hooks.canFire?.() ?? true) ? 1 : 0;
    target[I.jump] = first && this.frameJumpPressed ? 1 : 0;
    const interactDown = bindHeld((code) => this.kb.has(code), this.settings.binds.interact) || this.touchInteract;
    target[I.interact] = this.heldAction('interact', interactDown) ? 1 : 0;
    target[I.reload] = first && this.frameReloadPressed ? 1 : 0;
    const runKey = bindHeld((code) => this.kb.has(code), this.settings.binds.run);
    target[I.run] = this.heldAction('run', runKey) || stickSprints(this.stickX, this.stickY) ? 1 : 0;
    target[I.switch] = first ? this.frameSwitch : 0;
    target[I.ads] = this.adsHeld ? 1 : 0;
  }

  /** Mantener sigue el botón. Alternar cambia en el flanco de bajada. */
  private heldAction(which: 'interact' | 'run', down: boolean): boolean {
    const toggle = which === 'interact' ? this.settings.interactToggle : this.settings.runToggle;
    const wasDown = which === 'interact' ? this.interactWasDown : this.runWasDown;
    let latched = which === 'interact' ? this.interactLatched : this.runLatched;
    if (toggle) {
      if (down && !wasDown) latched = !latched;
    } else latched = false;
    if (which === 'interact') {
      this.interactWasDown = down;
      this.interactLatched = latched;
    } else {
      this.runWasDown = down;
      this.runLatched = latched;
    }
    return toggle ? latched : down;
  }

  /** Clears every held state: used on pause, blur and orientation change. */
  reset(): void {
    this.kb.clear();
    this.pointers.clear();
    this.tapPointers.clear();
    this.holdDrags.clear();
    this.lookX = 0;
    this.lookY = 0;
    this.fireHeld = false;
    this.fireBuffer.clear();
    this.jumpPressed = false;
    this.reloadPressed = false;
    this.switchTo = 0;
    this.adsHeld = false;
    this.touchFire = false;
    this.touchInteract = false;
    this.interactLatched = false;
    this.runLatched = false;
    this.interactWasDown = false;
    this.runWasDown = false;
    this.centerStick();
    this.buffer.fill(0);
  }

  // --------------------------------------------------------------- pointer lock

  async requestPointerLock(): Promise<boolean> {
    if (this.usingTouch) return false;
    if (document.pointerLockElement === this.canvas || this.lockPending) return true;
    this.lockPending = true;
    try {
      await lockPointer(this.canvas);
      return true;
    } catch {
      this.lockPending = false;
      this.onPointerLockError();
      return false;
    } finally {
      this.lockPending = false;
    }
  }

  releasePointerLock(): void {
    if (document.pointerLockElement === this.canvas) {
      document.exitPointerLock();
    }
  }

  // ------------------------------------------------------------------ handlers

  private preventDefault = (event: Event): void => {
    event.preventDefault();
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    const code = event.code;
    if (code === 'Escape') {
      if (!event.repeat) this.hooks.onPause();
      return;
    }
    if (code === 'F3') {
      event.preventDefault();
      if (!event.repeat) this.hooks.onEngineering();
      return;
    }
    const target = event.target as HTMLElement | null;
    const formTarget = target?.closest?.('input, select, textarea, button') != null;
    const tutorialKey = code === 'Enter' || code === 'NumpadEnter' ? 'continue' : code === 'Backspace' ? 'skip' : null;
    if (tutorialKey && !formTarget && !event.defaultPrevented && !event.isComposing &&
        !event.ctrlKey && !event.altKey && !event.metaKey && this.hooks.onTutorialKey(tutorialKey, event.repeat)) {
      event.preventDefault();
      return;
    }
    if (shouldPreventDefault(code, { playing: this.hooks.isPlaying(), formTarget })) {
      event.preventDefault();
    }
    // Space on a focused one-shot button belongs to its native click, not the
    // arena's Space-to-jump shortcut as well.
    if (code === 'Space' && formTarget && target?.closest?.(TAP_BUTTONS)) return;
    this.kb.keyDown(code, event.repeat, this.hooks.isPlaying(), this.settings.binds);
  };

  private onKeyUp = (event: KeyboardEvent): void => {
    this.kb.keyUp(event.code);
  };

  private onBlur = (): void => {
    this.reset();
  };

  private mouseButton(button: number, down: boolean): void {
    if (button === 0) {
      this.fireHeld = down;
      if (down) this.fireBuffer.press();
    } else if (button === 2) {
      this.adsHeld = nextAdsHeld(this.adsHeld, this.settings.adsToggle, down);
    }
  }

  private onMouseMove = (event: MouseEvent): void => {
    if (!this.pointerLocked || this.usingTouch) return;
    this.lookX += event.movementX;
    this.lookY += event.movementY;
  };

  private onPointerLockChange = (): void => {
    const locked = document.pointerLockElement === this.canvas;
    const was = this.pointerLocked;
    this.pointerLocked = locked;
    if (locked && this.hooks.isPlaying()) {
      this.canvas.focus({ preventScroll: true });
    } else if (was && !locked) {
      this.fireHeld = false;
      this.hooks.onPointerLockLost();
    }
  };

  private onPointerLockError = (): void => {
    if (this.lockPending) return;
    this.pointerLocked = document.pointerLockElement === this.canvas;
    if (this.hooks.isPlaying()) this.canvas.focus({ preventScroll: true });
    this.hooks.onPointerLockError();
  };

  /** El modo sigue al último puntero real; los eventos de mouse de compatibilidad ya no disparan. */
  private markTouch(event: PointerEvent): void {
    if (event.pointerType === 'touch' && !this.usingTouch) {
      this.usingTouch = true;
      this.hooks.onTouchDetected();
    } else if (event.pointerType === 'mouse' && this.usingTouch) {
      this.usingTouch = false;
      this.hooks.onMouseDetected();
    }
  }

  private onCanvasPointerDown = (event: PointerEvent): void => {
    this.markTouch(event);
    if (event.pointerType === 'mouse') {
      if (!this.hooks.isPlaying()) return;
      this.mouseButton(event.button, true);
      if (!this.pointerLocked) {
        void this.requestPointerLock();
      }
      return;
    }
    // Touch look: a free finger on the game surface drags the camera.
    this.canvas.setPointerCapture(event.pointerId);
    this.trackLook(event);
  };

  private trackLook(event: PointerEvent): void {
    this.pointers.set(event.pointerId, {
      kind: 'look', startX: event.clientX, startY: event.clientY,
      drag: new LookDrag(event.clientX, event.clientY, event.timeStamp),
    });
  }

  private onStickDown = (event: PointerEvent): void => {
    event.preventDefault();
    event.stopPropagation();
    this.markTouch(event);
    this.stick?.setPointerCapture(event.pointerId);
    this.pointers.set(event.pointerId, { kind: 'stick', startX: event.clientX, startY: event.clientY });
    this.stick?.classList.add('is-held');
    // En reposo, sin mover: medirlo en cada arrastre obligaría a recalcular el layout.
    if (this.stick) this.stick.style.transform = '';
    const rest = this.stick?.getBoundingClientRect?.();
    this.stickRest = rest ? { x: rest.left + rest.width / 2, y: rest.top + rest.height / 2 } : null;
    this.moveRing(event.clientX, event.clientY);
  };

  private onStickMove = (event: PointerEvent): void => {
    const tracked = this.pointers.get(event.pointerId);
    if (!tracked || tracked.kind !== 'stick') return;
    event.preventDefault();
    let dx = event.clientX - tracked.startX, dy = event.clientY - tracked.startY;
    const length = Math.hypot(dx, dy);
    if (length > STICK_RADIUS) {
      // El centro sigue al pulgar: cambiar de dirección responde al instante aunque se haya ido lejos.
      dx *= STICK_RADIUS / length;
      dy *= STICK_RADIUS / length;
      tracked.startX = event.clientX - dx;
      tracked.startY = event.clientY - dy;
      this.moveRing(tracked.startX, tracked.startY);
    }
    const { x, y, knobX, knobY } = stickVector(dx, dy);
    this.stickX = x;
    this.stickY = y;
    if (this.knob) this.knob.style.transform = `translate(${knobX}px, ${knobY}px)`;
  };

  /** Lleva el aro bajo el pulgar. Su lugar de reposo es el que dice la hoja de estilos. */
  private moveRing(x: number, y: number): void {
    if (!this.stick || !this.stickRest) return;
    this.stick.style.transform = `translate(${x - this.stickRest.x}px, ${y - this.stickRest.y}px)`;
  }

  private centerStick(): void {
    this.stickX = 0;
    this.stickY = 0;
    this.stick?.classList.remove('is-held');
    if (this.stick) this.stick.style.transform = '';
    if (this.knob) this.knob.style.transform = 'translate(0px, 0px)';
  }

  private onStickUp = (event: PointerEvent): void => {
    const tracked = this.pointers.get(event.pointerId);
    if (!tracked || tracked.kind !== 'stick') return;
    this.pointers.delete(event.pointerId);
    this.centerStick();
  };

  private onWindowPointerUp = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse') {
      if (event.type === 'pointercancel') {
        this.fireHeld = this.adsHeld = false;
        this.fireBuffer.clear();
      } else {
        this.mouseButton(event.button, false);
      }
    }
    // A mouse can also use the on-screen controls on a hybrid device.
    const button = this.tapPointers.get(event.pointerId);
    if (button) {
      this.tapPointers.delete(event.pointerId);
      // Implicit touch capture can retarget pointerup after a drag. Check the
      // physical release point rather than the event target.
      if (event.type === 'pointerup' && this.hooks.isPlaying() && !button.disabled &&
          button.contains(document.elementFromPoint(event.clientX, event.clientY))) {
        if (event.pointerType === 'touch' && document.activeElement === button) button.blur();
        this.activateTapButton(button);
      }
      return;
    }
    const tracked = this.pointers.get(event.pointerId);
    if (!tracked) return;
    if (tracked.kind === 'stick') {
      this.onStickUp(event);
      return;
    }
    this.pointers.delete(event.pointerId);
  };

  private onTouchLayerDown = (event: PointerEvent): void => {
    const target = event.target as ClosestTarget | null;
    if (typeof target?.closest !== 'function' || target.closest('#touch-stick')) return;
    const control = target.closest('[data-touch]') as HTMLElement | null;
    // Look drags may start anywhere that is not a control, so the player never
    // has to find a "dead zone" to turn the camera.
    if (!control) {
      this.markTouch(event);
      this.canvas.setPointerCapture?.(event.pointerId);
      this.trackLook(event);
      return;
    }

    const kind = control.dataset.touch;
    if (kind !== 'fire' && kind !== 'interact' && kind !== 'ads') {
      const button = target.closest(TAP_BUTTONS) as HTMLButtonElement | null;
      if (!button || button.disabled || event.button !== 0 || !this.hooks.isPlaying()) return;
      // Don't leave touch activation focused for the next hardware keypress.
      if (event.pointerType === 'touch') event.preventDefault();
      this.tapPointers.set(event.pointerId, button);
      return;
    }
    event.preventDefault();
    this.markTouch(event);
    const release = (): void => {
      control.classList.remove('is-down');
      control.removeEventListener('pointerup', release);
      control.removeEventListener('pointercancel', release);
      control.removeEventListener('lostpointercapture', release);
      if (kind === 'fire') this.touchFire = false;
      if (kind === 'interact') this.touchInteract = false;
      if (kind === 'ads') this.adsHeld = nextAdsHeld(this.adsHeld, this.settings.adsToggle, false);
      this.holdDrags.delete(event.pointerId);
    };
    if (kind !== 'interact') this.holdDrags.set(
      event.pointerId, new LookDrag(event.clientX, event.clientY, event.timeStamp));
    control.classList.add('is-down');
    control.setPointerCapture(event.pointerId);
    control.addEventListener('pointerup', release);
    control.addEventListener('pointercancel', release);
    control.addEventListener('lostpointercapture', release);

    if (kind === 'fire') {
      this.touchFire = true;
      this.fireBuffer.press();
    } else if (kind === 'interact') {
      if (this.settings.interactToggle) {
        this.interactLatched = !this.interactLatched;
        this.interactWasDown = true;
      } else this.touchInteract = true;
    }
    else this.adsHeld = nextAdsHeld(this.adsHeld, this.settings.adsToggle, true);
  };

  private onTouchLayerClick = (event: MouseEvent): void => {
    // A physical pointer has already been handled on pointerup. Keep native
    // Space/Enter and assistive activation, which have no pointer or click count.
    if (event.detail !== 0 || (event as PointerEvent).pointerType || !this.hooks.isPlaying()) return;
    const target = event.target as ClosestTarget | null;
    if (typeof target?.closest !== 'function') return;
    const button = target.closest(TAP_BUTTONS) as HTMLButtonElement | null;
    if (button && !button.disabled) this.activateTapButton(button);
  };

  private activateTapButton(button: HTMLButtonElement): void {
    switch (button.dataset.touch) {
      case 'jump':
        this.jumpPressed = true;
        break;
      case 'reload':
        this.reloadPressed = true;
        break;
      case 'switch':
        this.switchTo = nextWeapon(this.hooks.getWeapon(), this.hooks.unlockedWeapons());
        break;
      case 'pause':
        this.hooks.onPause();
        break;
      default:
        break;
    }
  }

  /** Called on every window pointermove while a look pointer is active. */
  private onWindowPointerMove = (event: PointerEvent): void => {
    // With a button held, the other button's press/release is a pointermove.
    // A plain move has button === -1 and must never trigger another shot.
    if (event.pointerType === 'mouse') {
      if (event.button !== 0 && event.button !== 2) return;
      const down = (event.buttons & (event.button === 0 ? 1 : 2)) !== 0;
      if (down && (event.target !== this.canvas || !this.hooks.isPlaying())) return;
      this.mouseButton(event.button, down);
      return;
    }
    const drag = this.pointers.get(event.pointerId)?.drag ?? this.holdDrags.get(event.pointerId);
    if (!drag) return;
    const { dx, dy } = drag.move(event.clientX, event.clientY, event.timeStamp);
    this.lookX += dx;
    this.lookY += dy;
  };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

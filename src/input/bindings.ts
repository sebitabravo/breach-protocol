/** Teclas de partida. Escape y F3 no entran: pausa e ingeniería quedan fijas. */

export const BIND_ACTIONS = [
  'forward', 'back', 'left', 'right',
  'jump', 'reload', 'interact', 'run',
  'weapon1', 'weapon2', 'weapon3',
] as const;

export type BindAction = (typeof BIND_ACTIONS)[number];
export type Binds = Record<BindAction, string>;

export const DEFAULT_BINDS: Binds = {
  forward: 'KeyW',
  back: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  jump: 'Space',
  reload: 'KeyR',
  interact: 'KeyE',
  run: 'ShiftLeft',
  weapon1: 'Digit1',
  weapon2: 'Digit2',
  weapon3: 'Digit3',
};

const RESERVED = new Set(['Escape', 'F3']);

function isCode(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9]{1,32}$/.test(value);
}

/** Shift izquierdo y derecho son la misma tecla física. */
export function keyMatches(bind: string, code: string): boolean {
  if (bind === code) return true;
  const shift = bind === 'ShiftLeft' || bind === 'ShiftRight';
  return shift && (code === 'ShiftLeft' || code === 'ShiftRight');
}

export function bindHeld(has: (code: string) => boolean, bind: string): boolean {
  if (has(bind)) return true;
  return (bind === 'ShiftLeft' || bind === 'ShiftRight') && (has('ShiftLeft') || has('ShiftRight'));
}

/** Un blob hostil vuelve a las teclas de serie y no deja dos acciones en la misma tecla. */
export function sanitizeBinds(raw: unknown): Binds {
  const src = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const desired: Binds = { ...DEFAULT_BINDS };
  for (const action of BIND_ACTIONS) {
    const code = src[action];
    if (isCode(code) && !RESERVED.has(code)) desired[action] = code;
  }
  const counts = new Map<string, number>();
  for (const action of BIND_ACTIONS) counts.set(desired[action], (counts.get(desired[action]) ?? 0) + 1);
  const next: Binds = { ...DEFAULT_BINDS };
  const used = new Set<string>();
  for (const action of BIND_ACTIONS) {
    const code = desired[action];
    if (counts.get(code) !== 1 || used.has(code)) continue;
    next[action] = code;
    used.add(code);
  }
  for (const action of BIND_ACTIONS) {
    if (counts.get(desired[action]) === 1) continue;
    const fallback = DEFAULT_BINDS[action];
    if (used.has(fallback)) continue;
    next[action] = fallback;
    used.add(fallback);
  }
  return next;
}

/** Mueve la tecla a esta acción. Si otra la tenía, se quedan intercambiadas. */
export function rebind(current: Binds, action: BindAction, code: string): Binds {
  if (!isCode(code) || RESERVED.has(code) || current[action] === code) return { ...current };
  const next: Binds = { ...current, [action]: code };
  const owner = BIND_ACTIONS.find((other) => other !== action && current[other] === code);
  if (owner) next[owner] = current[action];
  return next;
}

export function bindLabel(code: string, locale: 'es' | 'en'): string {
  if (code === 'Space') return locale === 'es' ? 'espacio' : 'space';
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'shift';
  if (code.startsWith('Key') && code.length === 4) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code;
}

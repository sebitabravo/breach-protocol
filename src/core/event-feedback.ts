/**
 * Presentación de eventos de la simulación (extraída de game.ts en P5):
 * traduce cada WorldEvent a sus sonidos y a las líneas/destellos del HUD.
 * Traducción pura: no decide flujo ni muta estado del juego.
 */
import type { WorldEvent } from '../wasm/bridge';
import { EVT } from '../wasm/protocol';
import type { AudioManager, Point } from '../audio/audio';
import type { HitKind, Hud } from '../ui/hud';
import { HEADSHOT_DAMAGE } from './constants';
import { effectsOf } from './events';

/** Lo más importante que confirmó este cuadro: baja, cabeza o cuerpo. */
export function hitKindOf(events: readonly WorldEvent[]): HitKind | null {
  let kind: HitKind | null = null;
  for (const event of events) {
    if (event.type === EVT.enemyDied) return 'kill';
    if (event.type === EVT.enemyHit) kind = event.d >= HEADSHOT_DAMAGE ? 'head' : kind ?? 'body';
  }
  return kind;
}

const PLACED: ReadonlySet<number> = new Set([
  EVT.wallHit, EVT.enemyDied, EVT.enemyShot, EVT.enemyMiss, EVT.enemyWindup,
]);

/** Los eventos del mundo traen dónde ocurrieron en a, b, c. La confirmación de impacto va al centro. */
export function soundPlace(event: WorldEvent): Point | undefined {
  return PLACED.has(event.type) ? { x: event.a, y: event.b, z: event.c } : undefined;
}

/** Segundos que tarda un casquillo en tocar el piso. */
const CASING_FALL = 0.42;

export function presentEvents(events: readonly WorldEvent[], tick: number, audio: AudioManager, hud: Hud | null): void {
  for (const event of events) {
    const effects = effectsOf(event);
    const at = soundPlace(event);
    for (const sound of effects.sounds) audio.play(sound, { at });
    if (event.type === EVT.shot) audio.play('casing', { delay: CASING_FALL });
    for (const line of effects.feed) hud?.pushFeed(line.text, line.kind);
    if (event.type === EVT.playerDamaged && event.a > 0) hud?.showDamageFrom(event.b, event.d, tick);
  }
  const hit = hitKindOf(events);
  if (hit) hud?.flashHit(hit);
}

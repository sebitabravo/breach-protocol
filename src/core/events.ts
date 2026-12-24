/**
 * Traduce eventos de la simulación a sonidos y líneas de feed. Función pura: no
 * toca audio ni DOM, así el mapeo se testea sin navegador.
 */
import type { SoundName } from '../audio/audio';
import type { WorldEvent } from '../wasm/bridge';
import { ENEMY_KIND, EVT, WAVE_START_REASON, WEAPON } from '../wasm/protocol';
import { t, type CatalogKey } from '../i18n/runtime';
import { HEADSHOT_DAMAGE } from './constants';

export type FeedKind = 'good' | 'danger' | 'plain';

export interface FeedLine {
  text: string;
  kind: FeedKind;
}

export interface EventEffects {
  sounds: SoundName[];
  feed: FeedLine[];
}

const NO_EFFECTS: EventEffects = { sounds: [], feed: [] };

const ENEMY_DOWN: Record<number, CatalogKey> = {
  [ENEMY_KIND.scout]: 'feed.scoutDown',
  [ENEMY_KIND.sentinel]: 'feed.sentinelDown',
  [ENEMY_KIND.interceptor]: 'feed.interceptorDown',
};

const SHOT_SOUND: Partial<Record<number, SoundName>> = {
  [WEAPON.sidearm]: 'shotSidearm',
  [WEAPON.carbine]: 'shotCarbine',
  [WEAPON.shotgun]: 'shotShotgun',
};

function line(text: string, kind: FeedKind = 'plain'): FeedLine {
  return { text, kind };
}

export function effectsOf(event: WorldEvent): EventEffects {
  switch (event.type) {
    case EVT.shot:
      return { sounds: [SHOT_SOUND[event.a] ?? 'shotSidearm'], feed: [] };
    case EVT.enemyHit:
      return { sounds: [event.d >= HEADSHOT_DAMAGE ? 'headshot' : 'hit'], feed: [] };
    case EVT.wallHit:
      // Una de cada cuatro rebota.
      return { sounds: event.seq % 4 === 0 ? ['impact', 'ricochet'] : ['impact'], feed: [] };
    case EVT.enemyDied:
      return {
        sounds: ['kill'],
        feed: [line(t(ENEMY_DOWN[event.d] ?? 'feed.scoutDown'), 'good')],
      };
    case EVT.playerDamaged:
      return { sounds: event.a >= 1 ? ['damage'] : [], feed: [] };
    case EVT.enemyShot:
      return { sounds: ['enemyShot'], feed: [] };
    case EVT.enemyMiss:
      return event.d === 1 ? { sounds: ['impact'], feed: [] } : NO_EFFECTS;
    case EVT.enemyWindup:
      return { sounds: ['windup'], feed: [] };
    case EVT.nodeActivated:
      return { sounds: ['node'], feed: [line(t('feed.node'), 'good')] };
    case EVT.waveStart: {
      const wave = Math.round(event.a);
      if (event.b === WAVE_START_REASON.accelerated || event.b === WAVE_START_REASON.surge) {
        const key = event.b === WAVE_START_REASON.surge ? 'feed.waveSurgeFmt' : 'feed.waveAcceleratedFmt';
        return { sounds: ['wave', 'windup'], feed: [line(t(key, { wave }), 'danger')] };
      }
      return { sounds: ['wave'], feed: [line(t('feed.waveFmt', { wave }))] };
    }
    case EVT.extraction:
      return { sounds: ['wave'], feed: [line(t('feed.extraction'), 'danger')] };
    case EVT.reloadStart:
      return { sounds: ['reload'], feed: [] };
    case EVT.reloadEnd:
      // b=1 es una recarga completa; b=0 es el cambio de arma, que no suena como recarga.
      return event.b >= 1
        ? { sounds: ['reloadEnd'], feed: [line(t('feed.reloaded'))] }
        : NO_EFFECTS;
    case EVT.emptyMag:
      return { sounds: ['empty'], feed: [] };
    case EVT.win:
      return { sounds: [], feed: [line(t('feed.won'), 'good')] };
    case EVT.lose:
      return { sounds: [], feed: [line(t('feed.lost'), 'danger')] };
    default:
      return NO_EFFECTS;
  }
}

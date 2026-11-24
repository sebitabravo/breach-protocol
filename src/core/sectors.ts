/**
 * Catálogo narrativo del modo Misión. Un sector es un subsistema que el operador
 * recupera reactivando sus terminales. El índice coincide con el `map id` del
 * núcleo (0, 1, 2).
 */
import { formatClock, t } from '../i18n/runtime';
import { MATCH_SECONDS } from './constants';

export type SectorId = 0 | 1 | 2;

export const SECTOR_IDS: readonly SectorId[] = [0, 1, 2];

export interface SectorInfo {
  id: SectorId;
  code: string;
  title: string;
  briefing: string;
  debrief: string;
  /** Alias for the current briefing view. */
  narrative: string;
  objectives: readonly string[];
  rewards: readonly string[];
  unlocks: string;
}

type SectorName = 'control' | 'cryo' | 'archive';
const sectorCode = (id: SectorId) => `SECTOR_0${id + 1}`;

/** Resolve copy on access so an existing view can repaint in the active locale. */
function defineSector(id: SectorId, name: SectorName, unlock: () => string): SectorInfo {
  return {
    id,
    code: sectorCode(id),
    get title() { return t(`sector.${name}.title`); },
    get briefing() { return t(`sector.${name}.briefing`); },
    get debrief() { return t(`sector.${name}.debrief`); },
    get narrative() { return this.briefing; },
    get objectives() {
      return [
        t('brief.reactivate'),
        t(`sector.${name}.objective`),
        t('brief.deadlineFmt', { time: formatClock(MATCH_SECONDS) }),
      ];
    },
    get rewards() { return [t('brief.terminalReward'), t(`sector.${name}.reward`)]; },
    get unlocks() { return unlock(); },
  };
}

export const SECTORS: readonly SectorInfo[] = [
  defineSector(0, 'control', () => sectorCode(1)),
  defineSector(1, 'cryo', () => t('sector.cryo.unlock')),
  defineSector(2, 'archive', () => t('sector.archive.unlock')),
];

export function sectorInfo(id: SectorId): SectorInfo {
  return SECTORS[id];
}

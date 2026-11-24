import { readFileSync } from 'node:fs';
import { afterEach, expect, it } from 'vitest';
import { defaultProgress, recordMission } from '../../src/core/progress';
import { SECTOR_IDS, sectorInfo } from '../../src/core/sectors';
import { formatClock, setLocale } from '../../src/i18n/runtime';
import { menuSurvey } from '../../src/ui/campaign-view';
import { Engine } from '../../src/wasm/bridge';
import { H, MODE } from '../../src/wasm/protocol';

afterEach(() => setLocale('es'));

it('surveys the recommended sector and mirrors real mission facts from WASM', async () => {
  const engine = await Engine.fromBytes(readFileSync(new URL('../../public/bp_core.wasm', import.meta.url)));
  let progress = defaultProgress();
  for (const sector of SECTOR_IDS) {
    setLocale(sector === 1 ? 'en' : 'es');
    const map = engine.loadMap(sector);
    expect(engine.start({ mode: MODE.mission, map: sector, seed: 42, aimAssist: false, autoReload: false })).toBe(true);
    expect(menuSurvey(progress)).toMatchObject({
      code: sectorInfo(sector).code,
      briefing: sectorInfo(sector).briefing,
      terminals: map.nodes.length,
      drones: engine.state.at(H.waveEnemiesLeft),
      time: formatClock(engine.state.timeLeft),
    });
    progress = recordMission(progress, { sector, won: true, score: 1, timeMs: 1000 });
  }
});

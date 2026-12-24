import { describe, expect, it } from 'vitest';
import { applyMotionPreference, type SettingsApplyContext } from '../../src/core/settings-apply';
import { DEFAULT_SETTINGS } from '../../src/core/settings';
import { MuzzleLight } from '../../src/render/muzzle-light';
import { WEAPON } from '../../src/wasm/protocol';

const HZ = 240;
/**
 * Vaivén en candelas que ya cuenta como destello. Medido en el navegador en 366 rincones de los tres sectores: con
 * este valor cambia 0,1 de luminancia relativa el 23,8 % del campo central, y la norma pone el límite en 25 %.
 */
const FLASH_SWING = 0.63;
/** Cadencias de core/src/weapons.rs, en tiros por minuto. */
const RPM = { [WEAPON.sidearm]: 320, [WEAPON.carbine]: 660, [WEAPON.shotgun]: 70 };

/** Destellos según WCAG: una subida y una bajada seguidas, las dos sobre el límite. Devuelve cuándo cierra cada uno. */
function flashes(weapon: number, gap: number, seconds = 5): number[] {
  const light = new MuzzleLight(), found: number[] = [];
  let next = 0, low = 0, high = 0, rising = false;
  const watch = (now: number): void => {
    const level = light.intensity;
    if (rising) {
      high = Math.max(high, level);
      if (high - level > FLASH_SWING) { found.push(now); rising = false; low = level; }
    } else {
      low = Math.min(low, level);
      if (level - low > FLASH_SWING) { rising = true; high = level; }
    }
  };
  for (let tick = 0; tick < seconds * HZ; tick += 1) {
    const now = tick / HZ;
    if (now >= next) { light.fire(weapon); next += gap; }
    watch(now);
    light.update(1 / HZ);
    watch(now);
  }
  return found;
}

describe('muzzle light', () => {
  it('lights the room at once on a single shot and is gone within a second', () => {
    const light = new MuzzleLight();
    light.fire(WEAPON.sidearm);
    expect(light.intensity).toBeGreaterThan(4);
    for (let i = 0; i < 60; i += 1) light.update(1 / 60);
    expect(light.intensity).toBeLessThan(0.05);
  });

  it.each([
    ['PB-01', WEAPON.sidearm],
    ['AR-04', WEAPON.carbine],
    ['SG-08', WEAPON.shotgun],
  ])('never flashes more than three times in any second with the %s, at any click rate', (_name, weapon) => {
    for (const gap of [60 / RPM[weapon], 0.2, 0.3, 0.34, 0.36, 0.4, 0.5].filter((s) => s >= 60 / RPM[weapon])) {
      const at = flashes(weapon, gap);
      for (const start of at) expect(
        at.filter((t) => t >= start && t < start + 1).length, `gap ${gap}`).toBeLessThanOrEqual(3);
    }
  });

  it('holds steady during a burst instead of strobing', () => {
    expect(flashes(WEAPON.carbine, 60 / RPM[WEAPON.carbine])).toHaveLength(1);
  });
});

describe('reduce flashes', () => {
  const context = (matches: boolean): SettingsApplyContext => ({
    app: { dataset: {} }, motionPreference: { matches }, hooks: { reducedMotion: false }, hud: null,
  }) as unknown as SettingsApplyContext;

  it('reaches the renderer from the setting and from the system motion preference', () => {
    const off = context(false), setting = context(false), system = context(true);
    applyMotionPreference(off, { ...DEFAULT_SETTINGS, reduceFlashes: false, reduceMotion: false });
    applyMotionPreference(setting, { ...DEFAULT_SETTINGS, reduceFlashes: true, reduceMotion: false });
    applyMotionPreference(system, { ...DEFAULT_SETTINGS, reduceFlashes: false, reduceMotion: false });
    expect([off, setting, system].map((ctx) => ctx.hooks.reduceFlashes)).toEqual([false, true, true]);
  });
});

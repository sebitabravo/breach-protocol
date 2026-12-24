/**
 * Regresiones de la calidad automática medidas en partida: el tope de cuadros por segundo no es carga,
 * y cada partida vuelve a ignorar el tirón con que empieza.
 */
import { describe, expect, it, vi } from 'vitest';
import { frameIntervalMs } from '../../src/core/loop';
import { ResolutionPolicy, type QualitySetting } from '../../src/core/resolution-policy';
import { DEFAULT_SETTINGS } from '../../src/core/settings';
import { applySettings, type SettingsApplyContext } from '../../src/core/settings-apply';

const VSYNC = frameIntervalMs('60');

/** Umbrales y ventanas de producción; solo se aísla el almacenamiento. */
function production(mode: QualitySetting = 'auto'): ResolutionPolicy {
  return new ResolutionPolicy(mode, { applyVerified: false, signature: () => null });
}

function feed(policy: ResolutionPolicy, frames: number, frameMs: number, targetMs?: number): void {
  for (let i = 0; i < frames; i += 1) policy.sampleRenderSignal(frameMs, targetMs);
}

describe('a frame cap is not load', () => {
  it.each(['auto', 'high'] as const)('keeps full resolution at a steady 30 fps cap in %s', (mode) => {
    const policy = production(mode);
    feed(policy, 600, frameIntervalMs('30'), frameIntervalMs('30'));
    expect(policy.scale).toBe(1);
  });

  it('still sheds when the machine misses the 30 fps cap', () => {
    const policy = production();
    feed(policy, 200, 50, frameIntervalMs('30'));
    expect(policy.scale).toBeLessThan(1);
  });

  it.each(['60', '120', 'unlimited'] as const)('keeps the 60 fps budget with the cap at %s', (rate) => {
    const slow = production();
    feed(slow, 200, 2 * VSYNC, frameIntervalMs(rate));
    expect(slow.scale).toBeLessThan(1);

    const healthy = production();
    feed(healthy, 200, VSYNC, frameIntervalMs(rate));
    expect(healthy.scale).toBe(1);
  });

  it('the settings path tells the renderer how far apart draws are', () => {
    const root = { style: { setProperty: vi.fn() }, dataset: {} };
    vi.stubGlobal('document', { documentElement: root });
    const renderer = { setGfx: vi.fn(), setQuality: vi.fn(), resize: vi.fn(), drawIntervalMs: 0 };
    const context = {
      app: { dataset: {}, classList: { add: vi.fn() } },
      motionPreference: { matches: false },
      hooks: { reducedMotion: false },
      audio: { setEnabled: vi.fn(), setVolume: vi.fn(), setChannelVolumes: vi.fn() },
      input: null, hud: null, objectiveMarker: null, dprCap: 2,
      quality: { setManual: vi.fn(), preset: 'medium' },
      renderer,
    } as unknown as SettingsApplyContext;
    try {
      applySettings(context, { ...DEFAULT_SETTINGS, frameRate: '30' });
      expect(renderer.drawIntervalMs).toBeCloseTo(1000 / 30);
      applySettings(context, { ...DEFAULT_SETTINGS, frameRate: 'unlimited' });
      expect(renderer.drawIntervalMs).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('every match warms up', () => {
  it('a slow first frame after a reset does not shed on a healthy machine', () => {
    const policy = production();
    feed(policy, 200, VSYNC);
    policy.resetScale();
    feed(policy, 1, 200);
    feed(policy, 400, VSYNC);
    expect(policy.shed).toBe(0);
    expect(policy.scale).toBe(1);
  });

  it('sustained load after a reset still sheds', () => {
    const policy = production();
    feed(policy, 200, VSYNC);
    policy.resetScale();
    feed(policy, 200, 40);
    expect(policy.scale).toBeLessThan(1);
  });
});

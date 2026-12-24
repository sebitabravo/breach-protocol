import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HEADSHOT_DAMAGE, PLAYER } from '../../src/core/constants';
import { hitKindOf } from '../../src/core/event-feedback';
import { ADS_ZOOM, aimFov, angleToPixels, CAMERA_FOV, easeAim, zoomLookScale } from '../../src/core/optics';
import { crosshairGap } from '../../src/ui/hud';
import type { WorldEvent } from '../../src/wasm/bridge';
import { EVT } from '../../src/wasm/protocol';

describe('lens', () => {
  it('closes from the hip to the sight and stays put outside 0..1', () => {
    expect(aimFov(0)).toBe(CAMERA_FOV);
    expect(aimFov(1)).toBe(CAMERA_FOV - ADS_ZOOM);
    expect(aimFov(-3)).toBe(CAMERA_FOV);
    expect(easeAim(0.5)).toBeCloseTo(0.5, 6);
  });

  it('slows the look just enough for the same gesture to travel the same on screen', () => {
    expect(zoomLookScale(0)).toBe(1);
    const turn = 0.02, height = 900;
    const hip = angleToPixels(turn, height, aimFov(0)), aimed = angleToPixels(
      turn * zoomLookScale(1), height, aimFov(1));
    expect(aimed / hip).toBeCloseTo(1, 3);
  });
});

describe('crosshair', () => {
  it('opens to where a shot can land, in pixels of the current lens', () => {
    expect(crosshairGap(0, 0, 900)).toBe(3);
    const wide = crosshairGap(0.06, 0, 900);
    expect(wide).toBe(Math.round(3 + angleToPixels(0.06, 900, CAMERA_FOV)));
    expect(crosshairGap(0.06, 1, 900)).toBeGreaterThan(wide);
    expect(crosshairGap(0.06, 0, 450)).toBeLessThan(wide);
  });

  it('never leaves the reticle box', () => {
    expect(crosshairGap(1.2, 0, 2000)).toBe(96);
  });
});

describe('hit confirmation', () => {
  const event = (type: number, d = 0): WorldEvent => ({ type, a: 0, b: 0, c: 0, d, seq: 1 });

  it('shows the most important thing the frame confirmed', () => {
    expect(hitKindOf([])).toBeNull();
    expect(hitKindOf([event(EVT.wallHit)])).toBeNull();
    expect(hitKindOf([event(EVT.enemyHit, 12)])).toBe('body');
    expect(hitKindOf([event(EVT.enemyHit, 12), event(EVT.enemyHit, HEADSHOT_DAMAGE)])).toBe('head');
    expect(hitKindOf([event(EVT.enemyHit, HEADSHOT_DAMAGE), event(EVT.enemyHit, 12)])).toBe('head');
    expect(hitKindOf([event(EVT.enemyHit, 12), event(EVT.enemyDied)])).toBe('kill');
  });

  it('separates head and body with the numbers of the core', () => {
    const rust = readFileSync(new URL('../../core/src/weapons.rs', import.meta.url), 'utf8');
    const read = (field: string) => [...rust.matchAll(new RegExp(`\\b${field}: ([\\d.]+)`, 'g'))].map(
      (m) => Number(m[1]));
    const damage = read('damage'), head = read('headshot_mult');
    expect(damage.length).toBeGreaterThanOrEqual(3);
    expect(head).toHaveLength(damage.length);
    // La escopeta reparte perdigones: su impacto a la cabeza no llega al umbral y se muestra como cuerpo.
    const single = damage.map((d, i) => [d, d * head[i]]).filter(([d]) => d >= 14);
    for (const [body, skull] of single) {
      expect(body).toBeLessThan(HEADSHOT_DAMAGE);
      expect(skull).toBeGreaterThanOrEqual(HEADSHOT_DAMAGE);
    }
  });

  it('mirrors the run speed of the core', () => {
    const rust = readFileSync(new URL('../../core/src/player.rs', import.meta.url), 'utf8');
    expect(PLAYER.runSpeed).toBe(Number(/const RUN_SPEED: f32 = ([\d.]+)/.exec(rust)?.[1]));
  });
});

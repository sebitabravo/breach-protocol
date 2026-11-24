import { expect, test, type Page } from '@playwright/test';
import type { Color, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import type { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { STATE_COLORS } from '../../src/render/palette';
import type { QualityName, Renderer } from '../../src/render/renderer';
import { mockApi, screenIs, seedStorage } from './support';

test.use({ viewport: { width: 480, height: 320 } });

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await seedStorage(page, { tutorialSeen: true });
  await mockApi(page, {});
  await page.goto('/');
  await screenIs(page, 'menu');
});

type Probe = {
  preset: QualityName;
  swatches?: (number | string)[];
  compareUngraded?: boolean;
  consecutive?: boolean;
  bloom?: 'auto' | 'on' | 'off';
};

async function probe(page: Page, {
  preset, swatches = [], compareUngraded = false, consecutive = false, bloom = 'off',
}: Probe) {
  return page.evaluate(({ preset, swatches, compareUngraded, consecutive, bloom }) => {
    const { renderer } = window.__BREACH__ as unknown as { renderer: Renderer };
    const world = Reflect.get(renderer, 'scene') as Scene;
    const camera = Reflect.get(renderer, 'camera') as PerspectiveCamera;
    const gl = (Reflect.get(renderer, 'renderer') as WebGLRenderer).getContext();
    const previous = renderer.preset.name;
    const previousGfx = Reflect.get(renderer, 'gfx') as Parameters<Renderer['setGfx']>[0];
    const original = world.background as Color;
    const mask = camera.layers.mask;
    const flat = original.clone();
    const linear = Array.from({ length: 256 }, (_, byte) => {
      const value = byte / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    const fmt = (r: number, g: number, b: number) => 0.2126 * linear[r] + 0.7152 * linear[g] + 0.0722 * linear[b];

    try {
      renderer.setQuality(preset, 1);
      renderer.setGfx({ gfxBloom: bloom });
      const composer = Reflect.get(Reflect.get(renderer, 'postfx'), 'composer') as EffectComposer | null;
      // Tag the pass by behavior, not by its minifiable constructor name.
      const passes = composer?.passes.filter((pass) => pass.enabled) ?? [];
      const chain = passes.map((pass) => {
        if (Reflect.get(pass, 'material')?.name === 'OutputShader') return 'output';
        if ('textureID' in pass) return 'grade'; // ShaderPass samples the composer input.
        if ('compositeMaterial' in pass) return 'bloom';
        if ('scene' in pass && 'camera' in pass) return 'world';
        return 'unknown';
      });
      const grade = passes[chain.indexOf('grade')];
      // Keep the real renderer, bloom settings, and output conversion. A flat
      // world isolates luma from scene lighting, camera motion and the DOM HUD.
      world.background = flat;
      camera.layers.mask = 0;
      const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
      const draw = () => {
        Reflect.set(renderer, 'orbitDirty', true);
        renderer.renderOrbit(0);
        // Read in the same turn; the default framebuffer is not preserved.
        const bytes = new Uint8Array(width * height * 4);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
        return bytes;
      };
      const patch = (pixels: Uint8Array, x0: number, y0: number) => {
        const size = 16;
        const rgb = [0, 0, 0];
        let sum = 0, sumSq = 0;
        for (let y = y0; y < y0 + size; y++) {
          for (let x = x0; x < x0 + size; x++) {
            const i = 4 * (y * width + x);
            const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
            rgb[0] += r;
            rgb[1] += g;
            rgb[2] += b;
            const luma = fmt(r, g, b);
            sum += luma;
            sumSq += luma * luma;
          }
        }
        const n = size * size, mean = sum / n;
        return { mean, variance: Math.max(0, sumSq / n - mean * mean), rgb: rgb.map((v) => v / n) };
      };
      const centerX = Math.floor(width / 2) - 8, centerY = Math.floor(height / 2) - 8;
      const samples = swatches.map((swatch) => {
        if (typeof swatch === 'number') flat.setRGB(swatch, swatch, swatch);
        else flat.set(swatch);
        const first = draw();
        const center = patch(first, centerX, centerY);
        const corners = [[0, 0], [width - 16, 0], [0, height - 16], [width - 16, height - 16]];
        const cornerRatios = corners.map(([x, y]) => patch(first, x, y).mean / center.mean);
        let min = Infinity, max = 0;
        for (let i = 0; i < first.length; i += 4) {
          const y = fmt(first[i], first[i + 1], first[i + 2]);
          min = Math.min(min, y);
          max = Math.max(max, y);
        }
        let changedBytes = 0;
        if (consecutive) {
          const second = draw();
          for (let i = 0; i < first.length; i++) if (first[i] !== second[i]) changedBytes++;
        }
        let ungraded: number[] | undefined;
        if (compareUngraded) {
          // The grade is the output pass. Bypass only its look, not tone mapping.
          const gradeMix = grade?.uniforms?.uGrade as { value: number } | undefined;
          if (gradeMix) gradeMix.value = 0;
          try {
            ungraded = patch(draw(), centerX, centerY).rgb;
          } finally {
            if (gradeMix) gradeMix.value = 1;
          }
        }
        return { center, cornerRatios, min, max, changedBytes, ungraded };
      });
      if (composer) {
        Reflect.set(renderer, 'orbitDirty', true);
        renderer.renderOrbit(0);
      }
      return {
        chain,
        samples,
        gradeToScreen: Boolean(grade && grade.renderToScreen === true && grade.needsSwap === false),
      };
    } finally {
      world.background = original;
      camera.layers.mask = mask;
      renderer.setGfx(previousGfx);
      renderer.setQuality(previous, 1);
    }
  }, { preset, swatches, compareUngraded, consecutive, bloom });
}

test('the grade folds output, renders to the screen, and never runs on low', async ({ page }) => {
  const high = await probe(page, { preset: 'high', bloom: 'auto' });
  expect.soft(high.chain).toEqual(['world', 'bloom', 'grade']);
  expect.soft(high.gradeToScreen).toBe(true);
  const medium = await probe(page, { preset: 'medium', bloom: 'off' });
  expect.soft(medium.chain).toEqual(['world', 'grade']);
  expect.soft(medium.gradeToScreen).toBe(true);
  expect.soft((await probe(page, { preset: 'low', bloom: 'auto' })).chain).toEqual([]);
  expect.soft((await probe(page, { preset: 'low', bloom: 'on' })).chain).toEqual(['world', 'bloom', 'output']);
});

test('vignette puts all four corners at 70–90% of centre luminance on medium and high', async ({ page }) => {
  for (const preset of ['high', 'medium', 'low'] as const) {
    const { samples: [frame] } = await probe(page, { preset, swatches: [0.12] });
    console.log(`[vignette ${preset}] corner/centre: ${JSON.stringify(frame.cornerRatios)}`);
    console.log(`[equiv vignette ${preset}] ${JSON.stringify(frame.center)}`);
    if (preset === 'low') {
      for (const ratio of frame.cornerRatios) expect.soft(ratio).toBeCloseTo(1, 2);
    } else {
      for (const ratio of frame.cornerRatios) {
        expect.soft(ratio).toBeGreaterThanOrEqual(0.70);
        expect.soft(ratio).toBeLessThanOrEqual(0.90);
      }
    }
  }
});

test('black lift clears zero without exceeding 0.003 linear relative luminance', async ({ page }) => {
  for (const preset of ['high', 'medium', 'low'] as const) {
    const { samples: [{ min, max, center }] } = await probe(page, { preset, swatches: [0] });
    console.log(`[black lift ${preset}] min=${min}, max=${max}, center=${JSON.stringify(center)}`);
    if (preset === 'low') expect.soft({ min, max }).toEqual({ min: 0, max: 0 });
    else {
      expect.soft(min).toBeGreaterThan(0);
      expect.soft(max).toBeLessThan(0.003);
    }
  }
});

test('high adds grain, but consecutive reduced-motion frames are byte-identical', async ({ page }) => {
  await expect(page.locator('#app')).toHaveAttribute('data-motion', 'reduce');
  const { samples: [reduced] } = await probe(page, { preset: 'high', swatches: [0.12], consecutive: true });
  console.log(`[grain reduced] variance=${reduced.center.variance}, changed bytes=${reduced.changedBytes}`);
  expect.soft(reduced.center.variance).toBeGreaterThan(1e-9);
  expect.soft(reduced.changedBytes).toBe(0);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(page.locator('#app')).toHaveAttribute('data-motion', 'full');
  for (const preset of ['high', 'medium'] as const) {
    const { samples: [live] } = await probe(page, { preset, swatches: [0.12], consecutive: true });
    console.log(`[grain live ${preset}] variance=${live.center.variance}, changed bytes=${live.changedBytes}`);
    if (preset === 'high') expect.soft(live.changedBytes).toBeGreaterThan(0);
    else {
      expect.soft(live.center.variance).toBeLessThan(1e-9);
      expect.soft(live.changedBytes).toBe(0);
    }
  }
});

test('high cools neutral shadows without shifting the base, state tokens or neutral highlights', async ({ page }) => {
  // premium.spec.ts checks the DOM tokens; this checks the actual WebGL output
  // against the same HDR/output pipeline with only the grade bypassed.
  const swatches = [0.028, '#080f14', STATE_COLORS.ok, STATE_COLORS.danger, STATE_COLORS.warning, 0.75];
  const { samples } = await probe(page, { preset: 'high', swatches, compareUngraded: true });
  const [red, green, blue] = samples[0].center.rgb;
  console.log(`[split tone] graded shadow=${[red, green, blue]}, ungraded=${samples[0].ungraded}`);
  expect.soft(blue - red).toBeGreaterThanOrEqual(2);
  expect.soft(green).toBeGreaterThanOrEqual(red);
  expect.soft(blue).toBeGreaterThanOrEqual(green);
  for (let i = 1; i < swatches.length; i++) {
    const { center, ungraded } = samples[i];
    const shift = Math.max(...center.rgb.map((channel, c) => Math.abs(channel - ungraded![c])));
    console.log(`[split tone ${swatches[i]}] max centre channel shift=${shift} sRGB code value(s)`);
    expect.soft(shift, `swatch ${swatches[i]}`).toBeLessThanOrEqual(1);
  }
  const { samples: [medium] } = await probe(page, { preset: 'medium', swatches: [0.028] });
  expect.soft(Math.max(...medium.center.rgb) - Math.min(...medium.center.rgb)).toBeLessThanOrEqual(1);
});

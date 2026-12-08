import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { postPlan, PostFx } from '../../src/render/postfx';

describe('postPlan', () => {
  it('renders low straight to the canvas: no composer, no bloom, no MSAA target', () => {
    expect(postPlan('low')).toEqual({ bloom: false, msaaSamples: 0 });
  });

  it('turns bloom on for medium and high; medium keeps 4× MSAA and high uses 2×', () => {
    expect(postPlan('medium')).toEqual({ bloom: true, msaaSamples: 4 });
    expect(postPlan('high')).toEqual({ bloom: true, msaaSamples: 2 });
  });

  it('keeps three high bloom mips and grade with a color-only 2× scene resolve and no fullscreen depth', () => {
    const world = new THREE.Scene();
    const draws: { world: boolean; samples: number; screen?: boolean; depth?: boolean; resolveDepth?: boolean; material?: string }[] = [];
    let target: THREE.WebGLRenderTarget | null = null;
    const renderer = {
      autoClear: false,
      outputColorSpace: THREE.SRGBColorSpace,
      toneMapping: THREE.ACESFilmicToneMapping,
      getPixelRatio: () => 1,
      getRenderTarget: () => target,
      setRenderTarget: (next: THREE.WebGLRenderTarget | null) => { target = next; },
      getClearColor: (color: THREE.Color) => color.set(0),
      getClearAlpha: () => 1,
      setClearColor: () => {},
      clear: () => {},
      render: (object: THREE.Scene | THREE.Mesh) => {
        draws.push({ world: object === world, samples: target?.samples ?? 0, screen: target === null,
          depth: target?.depthBuffer, resolveDepth: target?.resolveDepthBuffer,
          material: object instanceof THREE.Mesh ? (object.material as THREE.Material).name : undefined });
      },
    } as unknown as THREE.WebGLRenderer;
    const fx = new PostFx(renderer, world, new THREE.PerspectiveCamera());
    try {
      fx.configure('high', 1, 1200, 800);
      for (let frame = 0; frame < 2; frame += 1) {
        draws.length = 0;
        fx.render(frame);
        expect(draws.filter((draw) => draw.samples > 0)).toEqual([
          { world: true, samples: 2, screen: false, depth: true, resolveDepth: false, material: undefined },
        ]);
        // Grade is the last pass and writes the screen. Output is folded in, not a second quad.
        expect(draws.at(-1)).toMatchObject({ material: 'CinematicGrade', screen: true });
        expect(draws.some((draw) => draw.material === 'OutputShader')).toBe(false);
        expect(draws).toHaveLength(10); // world, extract, 3 blur pairs, composite, grade
      }
      const passes = Reflect.get(fx, 'composer').passes as { material?: { name?: string; fragmentShader?: string; isRawShaderMaterial?: boolean; defines?: Record<string, string | number> }; needsSwap: boolean; renderToScreen: boolean; enabled: boolean }[];
      const grade = passes.find((pass) => pass.material?.name === 'CinematicGrade');
      expect(grade?.needsSwap).toBe(false);
      expect(grade?.renderToScreen).toBe(true);
      expect(grade?.material?.isRawShaderMaterial).toBe(true);
      expect(grade?.material?.defines?.ACES_FILMIC_TONE_MAPPING).toBe('');
      expect(grade?.material?.defines?.SRGB_TRANSFER).toBe('');
      expect(grade?.material?.defines?.FULL_GRADE).toBe(1);
      expect(grade?.material?.fragmentShader).toContain('#include <tonemapping_pars_fragment>');
      expect(grade?.material?.fragmentShader).toContain('#include <colorspace_pars_fragment>');
      expect(grade?.material?.fragmentShader).toContain('ACESFilmicToneMapping');
      expect(grade?.material?.fragmentShader?.indexOf('uGrainPhase')).toBeLessThan(grade?.material?.fragmentShader?.indexOf('// tone mapping') ?? -1);
      expect(passes.some((pass) => pass.material?.name === 'OutputShader')).toBe(false);
    } finally {
      fx.dispose();
    }
  });

  it('keeps low on the canvas, and forced low bloom on OutputPass without a grade', () => {
    const renderer = {
      autoClear: false,
      outputColorSpace: THREE.SRGBColorSpace,
      toneMapping: THREE.ACESFilmicToneMapping,
      getPixelRatio: () => 1,
      getRenderTarget: () => null,
      setRenderTarget: () => {},
      getClearColor: (color: THREE.Color) => color.set(0),
      getClearAlpha: () => 1,
      setClearColor: () => {},
      clear: () => {},
      render: () => {},
    } as unknown as THREE.WebGLRenderer;
    const fx = new PostFx(renderer, new THREE.Scene(), new THREE.PerspectiveCamera());
    try {
      fx.configure('low', 1, 64, 64);
      expect(fx.usesComposer).toBe(false);
      fx.configure('low', 1, 64, 64, 'on');
      const passes = Reflect.get(fx, 'composer').passes as { material?: { name?: string }; enabled: boolean }[];
      const chain = passes.filter((pass) => pass.enabled).map((pass) => {
        if (pass.material?.name === 'OutputShader') return 'output';
        if (pass.material?.name === 'CinematicGrade') return 'grade';
        if ('compositeMaterial' in pass) return 'bloom';
        if ('scene' in pass && 'camera' in pass) return 'world';
        return 'unknown';
      });
      expect(chain).toEqual(['world', 'bloom', 'output']);
    } finally {
      fx.dispose();
    }
  });
});

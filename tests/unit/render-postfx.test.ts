import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { postPlan, PostFx } from '../../src/render/postfx';

describe('postPlan', () => {
  it('renders low straight to the canvas: no composer, no bloom, no MSAA target', () => {
    expect(postPlan('low')).toEqual({ bloom: false, msaaSamples: 0 });
  });

  it('turns bloom on for medium and high, with 4× MSAA on the composer target', () => {
    expect(postPlan('medium')).toEqual({ bloom: true, msaaSamples: 4 });
    expect(postPlan('high')).toEqual({ bloom: true, msaaSamples: 4 });
  });

  it('keeps three high bloom mips and grade with a color-only 4× scene resolve and no fullscreen depth', () => {
    const world = new THREE.Scene();
    const draws: { world: boolean; samples: number; depth?: boolean; resolveDepth?: boolean; material?: string }[] = [];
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
        draws.push({ world: object === world, samples: target?.samples ?? 0,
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
          { world: true, samples: 4, depth: true, resolveDepth: false, material: undefined },
        ]);
        expect(draws.at(-2)).toMatchObject({ material: 'CinematicGrade', samples: 0, depth: false });
        expect(draws).toHaveLength(11); // world, extract, 3 blur pairs, composite, grade, output
      }
    } finally {
      fx.dispose();
    }
  });
});

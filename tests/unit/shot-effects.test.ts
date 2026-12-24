import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FeedbackFx } from '../../src/render/feedback-fx';
import { FxPool } from '../../src/render/fx';
import { wantsCompactAtlas } from '../../src/render/models/model-material';

const child = <T extends THREE.Object3D>(
  scene: THREE.Scene, match: (o: THREE.Object3D) => boolean): T => scene.children.find(match) as T;

describe('impact sparks', () => {
  it('stretch along the velocity of each spark, uploaded every frame', () => {
    const scene = new THREE.Scene(), fx = new FxPool(scene, 64);
    const sparks = child<THREE.Points>(scene, (o) => o.type === 'Points');
    const velocity = sparks.geometry.getAttribute('aVelocity') as THREE.BufferAttribute;
    fx.impact(new THREE.Vector3(), 0xffffff);
    const before = velocity.version, fall = velocity.getY(0);
    fx.update(1 / 60);
    expect(velocity.version).toBeGreaterThan(before);
    expect(velocity.getY(0)).toBeLessThan(fall);
  });

  it('patch every shader hook they rely on, so a three.js upgrade cannot drop them silently', () => {
    const scene = new THREE.Scene();
    new FxPool(scene, 64);
    const { material } = child<THREE.Points>(scene, (o) => o.type === 'Points');
    const { vertexShader, fragmentShader } = THREE.ShaderLib.points;
    const shader = {
      vertexShader, fragmentShader, uniforms: {},
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    (material as THREE.PointsMaterial).onBeforeCompile(shader, null as unknown as THREE.WebGLRenderer);
    expect(shader.vertexShader).toContain('attribute vec3 aVelocity');
    expect(shader.vertexShader).toContain('gl_PointSize = reach');
    expect(shader.fragmentShader).toContain('varying vec2 vAlong');
    expect(shader.fragmentShader).toContain('diffuseColor.a *= glow');
  });
});

it('ejects casings the size of a cartridge, not of a can', () => {
  const scene = new THREE.Scene();
  new FeedbackFx(scene);
  const { geometry } = child<THREE.InstancedMesh>(scene, (o) => o.name === 'feedback: casings');
  geometry.computeBoundingBox();
  const size = geometry.boundingBox!.getSize(new THREE.Vector3());
  expect(size.y).toBeLessThanOrEqual(0.06);
  expect(Math.max(size.x, size.z)).toBeLessThanOrEqual(0.022);
});

describe('model atlases', () => {
  afterEach(() => vi.unstubAllGlobals());
  const device = (coarse: boolean, width: number, height: number): void => {
    vi.stubGlobal('window', { matchMedia: () => ({ matches: coarse }), screen: { width, height } });
  };

  it('halve on a phone, where 120 MB of textures can kill the tab', () => {
    device(true, 844, 390);
    expect(wantsCompactAtlas()).toBe(true);
    device(true, 390, 844);
    expect(wantsCompactAtlas()).toBe(true);
  });

  it('stay whole on tablets and desktops', () => {
    device(true, 1180, 820);
    expect(wantsCompactAtlas()).toBe(false);
    device(false, 1440, 500);
    expect(wantsCompactAtlas()).toBe(false);
  });
});

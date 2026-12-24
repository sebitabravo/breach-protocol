import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Engine, type Snapshot } from '../../src/wasm/bridge';
import { EnemyPool, WINDUP } from '../../src/render/enemies';
import { newPoseAngles, PART, poseAnglesInto } from '../../src/render/robot-rig';
import {
  E, ENEMY_BASE, ENEMY_KIND, ENEMY_STATE, ENEMY_STRIDE, INPUT_LEN, MAX_ENEMIES, MODE, SNAPSHOT_LEN,
} from '../../src/wasm/protocol';

interface Slot { slot?: number; x: number; z?: number; yaw?: number; state?: number; kind?: number }

function snapshot(tick: number, slots: Slot[]): Snapshot {
  const f = new Float32Array(SNAPSHOT_LEN);
  for (let i = 0; i < MAX_ENEMIES; i += 1) f[ENEMY_BASE + i * ENEMY_STRIDE + E.state] = ENEMY_STATE.dead;
  for (const s of slots) {
    f.set([s.x, 0, s.z ?? 0, s.yaw ?? 0, 35, s.state ?? ENEMY_STATE.chase, s.kind ?? ENEMY_KIND.scout, 0],
      ENEMY_BASE + (s.slot ?? 0) * ENEMY_STRIDE);
  }
  return { float: f, tick, px: 0, py: 0, pz: 10 } as unknown as Snapshot;
}

function setup() {
  const scene = new THREE.Scene(), pool = new EnemyPool(scene), camera = new THREE.PerspectiveCamera();
  const drawn = (kind: number): THREE.Vector3[] => {
    const mesh = scene.children.filter((c): c is THREE.InstancedMesh => c instanceof THREE.InstancedMesh)
      .find((c) => (c.material as THREE.Material).customProgramCacheKey?.() === 'bp-rigid-robot'
        && c.geometry === robots(scene)[kind].geometry)!;
    return Array.from({ length: mesh.count }, (_, i) => {
      const m = new THREE.Matrix4();
      mesh.getMatrixAt(i, m);
      return new THREE.Vector3().setFromMatrixPosition(m);
    });
  };
  return { pool, camera, drawn };
}
const robots = (scene: THREE.Scene) => scene.children.filter((c): c is THREE.InstancedMesh =>
  c instanceof THREE.InstancedMesh && (c.material as THREE.Material).customProgramCacheKey?.() === 'bp-rigid-robot');

describe('enemy motion between simulation ticks', () => {
  it('draws a robot part of the way between two ticks, like the camera', () => {
    const { pool, camera, drawn } = setup();
    pool.update(snapshot(1, [{ x: 0 }]), false, camera, 0, 1);
    const next = snapshot(2, [{ x: 0.1 }]);
    pool.update(next, false, camera, 0.004, 0.25);
    expect(drawn(ENEMY_KIND.scout)[0].x).toBeCloseTo(0.025, 5);
    pool.update(next, false, camera, 0.012, 0.75);
    expect(drawn(ENEMY_KIND.scout)[0].x).toBeCloseTo(0.075, 5);
  });

  it('snaps instead of sliding when the slot is reused far away', () => {
    const { pool, camera, drawn } = setup();
    pool.update(snapshot(1, [{ x: 0 }]), false, camera, 0, 1);
    pool.update(snapshot(2, [{ x: 12 }]), false, camera, 0.016, 0.5);
    expect(drawn(ENEMY_KIND.scout).map((p) => p.x)).toContain(12);
  });

  it('lets a falling robot finish when the core reuses its slot', () => {
    const { pool, camera, drawn } = setup();
    pool.update(snapshot(1, [{ x: 1 }]), false, camera, 0, 1);
    pool.update(snapshot(2, [{ x: 1, state: ENEMY_STATE.dead }]), false, camera, 0.016, 1);
    pool.update(snapshot(3, [{ x: 9 }]), false, camera, 0.4, 1);
    expect(drawn(ENEMY_KIND.scout).map((p) => p.x).sort()).toEqual([1, 9]);
  });

  it('forgets the fallen when a match ends', () => {
    const { pool, camera } = setup();
    pool.update(snapshot(1, [{ x: 1 }]), false, camera, 0, 1);
    pool.update(snapshot(2, []), false, camera, 0.016, 1);
    pool.hide();
    pool.update(snapshot(1, []), false, camera, 0.03, 1);
    expect(pool.visibleCount(ENEMY_KIND.scout)).toBe(0);
  });
});

describe('robot stance', () => {
  const pose = (extra: object) => poseAnglesInto(
    { kind: ENEMY_KIND.scout, state: ENEMY_STATE.chase, phase: 0, speed: 4, time: 0, death: 0, ...extra },
    newPoseAngles());

  it('turns the hips to where it walks and keeps the chest on its front', () => {
    const straight = pose({}), side = pose({ hips: 0.7 });
    const hips = side.y[PART.pelvis] - straight.y[PART.pelvis];
    expect(hips).toBeGreaterThan(0.4);
    expect(side.y[PART.torso] - straight.y[PART.torso]).toBeCloseTo(-hips, 6);
  });

  it('turns the chest towards the player', () => {
    expect(pose({ aim: 0.5 }).y[PART.torso] - pose({}).y[PART.torso]).toBeCloseTo(0.5, 6);
  });
});

describe('facing', () => {
  const home = { x: 3, z: -2 };
  /** Yaw del núcleo hacia el jugador de `snapshot` (0, 10): su frente es (-sin, -cos). */
  const yaw = Math.atan2(home.x, -(10 - home.z));
  const settle = (kind: number, state: number): THREE.Scene => {
    const scene = new THREE.Scene(), pool = new EnemyPool(scene), camera = new THREE.PerspectiveCamera();
    for (let tick = 1; tick < 40; tick += 1) {
      pool.update(snapshot(tick, [{ ...home, yaw, kind, state }]), false, camera, tick / 60, 1);
    }
    return scene;
  };

  it.each(Object.entries(ENEMY_KIND))('turns the %s to the player with the yaw the core gives it', (_name, kind) => {
    const m = new THREE.Matrix4();
    robots(settle(kind, ENEMY_STATE.chase))[kind].getMatrixAt(0, m);
    const front = new THREE.Vector3(0, 0, 1).transformDirection(m);
    const toPlayer = new THREE.Vector3(-home.x, 0, 10 - home.z).normalize();
    expect(front.dot(toPlayer)).toBeGreaterThan(0.95);
  });

  it('starts the laser of the sentinel at its rifle, on the side of the player', () => {
    const scene = settle(ENEMY_KIND.sentinel, ENEMY_STATE.aim);
    const laser = scene.children.find((child): child is THREE.LineSegments => child instanceof THREE.LineSegments)!;
    const muzzle = new THREE.Vector3().fromBufferAttribute(laser.geometry.getAttribute('position'), 0);
    const body = Math.hypot(home.x, 10 - home.z);
    expect(Math.hypot(muzzle.x, 10 - muzzle.z)).toBeLessThan(body - 0.4);
  });
});

it('shows its face, not its back, to the player it hunts', async () => {
  const engine = await Engine.fromBytes(readFileSync(new URL('../../public/bp_core.wasm', import.meta.url)));
  engine.start({ mode: MODE.practice, map: 0, seed: 7, aimAssist: false, autoReload: true });
  const input = new Float32Array(INPUT_LEN), camera = new THREE.PerspectiveCamera();
  const scene = new THREE.Scene(), pool = new EnemyPool(scene);
  // Tras golpear, el robot retrocede dándose vuelta: recién vuelto a la persecución, todavía está girando.
  const chasing = new Int32Array(MAX_ENEMIES);
  let checked = 0;
  for (let tick = 1; tick < 900; tick += 1) {
    engine.tick(input);
    const { state } = engine, f = state.float;
    pool.update(state, false, camera, tick / 60, 1);
    const slots = Array.from({ length: MAX_ENEMIES }, (_, i) => ENEMY_BASE + i * ENEMY_STRIDE);
    slots.forEach((at, i) => {
      const hunts = f[at + E.state] === ENEMY_STATE.chase && f[at + E.kind] === ENEMY_KIND.scout;
      chasing[i] = hunts ? chasing[i] + 1 : 0;
    });
    const hunting = slots.filter((_, i) => chasing[i] >= 30);
    if (tick % 60 !== 0 || hunting.length === 0) continue;
    const mesh = robots(scene)[ENEMY_KIND.scout], m = new THREE.Matrix4();
    const front = new THREE.Vector3(), at = new THREE.Vector3();
    for (let i = 0; i < mesh.count; i += 1) {
      mesh.getMatrixAt(i, m);
      at.setFromMatrixPosition(m);
      if (!hunting.some((base) => Math.hypot(f[base] - at.x, f[base + 2] - at.z) < 0.01)) continue;
      front.set(0, 0, 1).transformDirection(m);
      const away = Math.hypot(state.px - at.x, state.pz - at.z);
      expect((front.x * (state.px - at.x) + front.z * (state.pz - at.z)) / away).toBeGreaterThan(0.6);
      checked += 1;
    }
  }
  expect(checked).toBeGreaterThan(3);
});

it('closes the warning halo at the windup of the core', () => {
  const rust = readFileSync(new URL('../../core/src/enemy.rs', import.meta.url), 'utf8');
  const windup = (name: string) => Number(
    new RegExp(`pub const ${name}: KindDef = KindDef \\{[^}]*?telegraph: ([\\d.]+)`).exec(rust)?.[1]);
  expect(WINDUP[ENEMY_KIND.scout]).toBe(windup('SCOUT'));
  expect(WINDUP[ENEMY_KIND.sentinel]).toBe(windup('SENTINEL'));
  expect(WINDUP[ENEMY_KIND.interceptor]).toBe(windup('INTERCEPTOR'));
});

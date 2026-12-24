import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  FALL, newPoseAngles, PART, PART_COUNT, poseAnglesInto, rigFor, RigSolver, type PoseInput,
} from '../../src/render/robot-rig';
import { ENEMY_KIND, ENEMY_STATE } from '../../src/wasm/protocol';

const KINDS = Object.values(ENEMY_KIND);
const base = (kind: number, extra: Partial<PoseInput> = {}): PoseInput =>
  ({ kind, state: ENEMY_STATE.chase, phase: 0, speed: 0, time: 0, death: 0, ...extra });

describe('robot reactions', () => {
  it('throws the torso back on a hit and does nothing without one', () => {
    for (const kind of KINDS) {
      const calm = poseAnglesInto(base(kind), newPoseAngles());
      const hit = poseAnglesInto(base(kind, { flinch: 1, flinchSide: 1 }), newPoseAngles());
      const none = poseAnglesInto(base(kind, { flinch: 0 }), newPoseAngles());
      expect(hit.x[PART.torso]).toBeLessThan(calm.x[PART.torso] - 0.2);
      expect(none).toEqual(calm);
    }
  });

  it('turns the torso to alternating sides', () => {
    const left = poseAnglesInto(base(ENEMY_KIND.scout, { flinch: 1, flinchSide: -1 }), newPoseAngles());
    const right = poseAnglesInto(base(ENEMY_KIND.scout, { flinch: 1, flinchSide: 1 }), newPoseAngles());
    expect(Math.sign(left.y[PART.torso])).toBe(-Math.sign(right.y[PART.torso]));
  });

  it.each(Object.entries(FALL))('ends the %s fall on the floor for every kind, without NaN', (_name, fall) => {
    for (const kind of KINDS) {
      const solver = new RigSolver(kind);
      const out = solver.solve(
        base(kind, { state: ENEMY_STATE.dead, death: 1, fall }), new Float32Array(PART_COUNT * 16));
      expect(out.every(Number.isFinite)).toBe(true);
      const at = (part: number) => new THREE.Vector3().setFromMatrixPosition(solver.partMatrix(part)).y;
      expect(at(PART.pelvis), `kind ${kind}`).toBeLessThan(0.45);
      expect(at(PART.head), `kind ${kind} head`).toBeLessThan(rigFor(kind).height * 0.55);
    }
  });

  it('keeps the sentinel rifle ahead of the body while it walks instead of swinging it', () => {
    const solver = new RigSolver(ENEMY_KIND.sentinel);
    const reach: number[] = [];
    for (let phase = 0; phase < Math.PI * 2; phase += Math.PI / 6) {
      solver.solve(base(ENEMY_KIND.sentinel, { phase, speed: 2 }), new Float32Array(PART_COUNT * 16));
      const fore = rigFor(ENEMY_KIND.sentinel).foreArmLen;
      reach.push(new THREE.Vector3(0, -fore - 0.36, 0.1).applyMatrix4(solver.partMatrix(PART.foreArmR)).z);
    }
    expect(Math.min(...reach)).toBeGreaterThan(0.4);
    expect(Math.max(...reach) - Math.min(...reach)).toBeLessThan(0.25);
  });
});

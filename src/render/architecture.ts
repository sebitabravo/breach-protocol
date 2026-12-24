import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { ArenaBox } from '../world/layout';
import { SOLID_KIND, type MapData } from '../world/map';
import { FACE, MeshBuilder } from './geometry';
import { FINISH, FINISH_SURFACE } from './finishes';
import { contactShadow } from './feedback-fx';
import { SURFACE, TILE } from './surfaces';
import { controlDecalUV } from './textures';
import { PALETTE } from './themes';
import type { WallFace } from './walls';

export type Tint = readonly [number, number, number];
const METAL = SURFACE.metal;
const SHELL = SURFACE.enclosure;
const ORANGE = 0xff8c37;
const HARDWARE = 0x313c43;
const RECESS = 0x202b30;
const RUBBER = 0x182228;
const COPPER = 0x986652;
export const STENCIL_UV = [0.008, 0.51, 0.992, 0.892] as const;
const HAZARD_UV = [0.008, 0.015, 0.992, 0.485] as const;
const WHITE: Tint = [1, 1, 1];

export function tint(hex: number, k = 1): Tint {
  const c = new THREE.Color(hex);
  return [c.r * k, c.g * k, c.b * k];
}

function box(b: MeshBuilder, x: number, y: number, z: number, sx: number, sy: number, sz: number, hex: number, surface: number = METAL, faces?: number): void {
  const base = surface >= FINISH_SURFACE.paint ? METAL : surface % SHELL;
  const uvTile = base === SURFACE.floor ? TILE.floor : base === SURFACE.concrete ? TILE.wall : TILE.metal;
  b.addBox(x, y, z, sx, sy, sz, { rgb: tint(hex), uvTile, surface, faces });
}

function rounded(b: MeshBuilder, x: number, y: number, z: number, sx: number, sy: number, sz: number, radius: number, color: Tint, surface: number): void {
  const mesh = new RoundedBoxGeometry(sx, sy, sz, 1, radius);
  mesh.translate(x, y, z);
  const tile = surface === SURFACE.concrete ? TILE.wall : TILE.metal;
  b.addGeometry(mesh, color, surface, Math.max(sx, sy, sz) / tile);
  mesh.dispose();
}

/** Paint on the existing geometry without new objects for individual signs. */
export function wallDecal(
  b: MeshBuilder, f: WallFace, halfW: number, halfH: number, yc: number,
  uv: readonly [number, number, number, number], rgb: Tint, off = 0.012,
): void {
  const nx = f.axis === 'x' ? f.dir : 0, nz = f.axis === 'z' ? f.dir : 0;
  const x = f.axis === 'x' ? f.at + nx * off : f.centre;
  const z = f.axis === 'z' ? f.at + nz * off : f.centre;
  const ax = nz * halfW, az = -nx * halfW;
  b.addQuad([x - ax, yc - halfH, z - az, x + ax, yc - halfH, z + az,
    x + ax, yc + halfH, z + az, x - ax, yc + halfH, z - az], [nx, 0, nz],
    [uv[0], uv[1], uv[2], uv[1], uv[2], uv[3], uv[0], uv[3]], rgb);
}

export function floorPaint(
  b: MeshBuilder, x: number, z: number, dx: number, dz: number, y: number, rgb: Tint,
  uv: readonly [number, number, number, number] = [0, 0, 1, 1], mode = 0,
): void {
  b.addQuad([x - dx, y, z - dz, x - dx, y, z + dz, x + dx, y, z + dz, x + dx, y, z - dz],
    [0, 1, 0], [uv[0], uv[1], uv[0], uv[3], uv[2], uv[3], uv[2], uv[1]], rgb, 0, mode);
}

/** Two-piece cargo shell, recessed panels, reinforcing bars and lift sockets. */
export function cargo(lit: MeshBuilder, decals: MeshBuilder, b: ArenaBox, color: Tint, variant = 0): void {
  const { x, y, z, sx, sy, sz } = b;
  const bevel = Math.min(0.14, sy * 0.14, sx * 0.15, sz * 0.15);
  const top = y + sy / 2, bottom = y - sy / 2;
  rounded(lit, x, y, z, sx - 0.015, sy, sz - 0.015, bevel, color, FINISH_SURFACE.paint);
  if (sy < 0.45) return;
  rounded(lit, x, top - bevel * 0.60, z, sx + 0.022, bevel * 1.18, sz + 0.022, bevel * 0.48, tint(0x707d82), FINISH_SURFACE.steel);
  rounded(lit, x, bottom + bevel * 0.60, z, sx + 0.015, bevel * 1.25, sz + 0.015, bevel * 0.5, tint(RECESS), FINISH_SURFACE.rubber);
  for (const dir of [-1, 1] as const) {
    for (const axis of ['x', 'z'] as const) {
      const sideX = axis === 'x';
      const width = sideX ? sz : sx;
      const at = (sideX ? x + dir * sx / 2 : z + dir * sz / 2);
      const centre = sideX ? z : x;
      const face = { axis, dir, at, centre, span: width / 2 };
      const panel = (shift: number, py: number, w: number, h: number, depth: number, hex: number, finish: number = FINISH_SURFACE.paint): void => {
        const p = at + dir * depth / 4;
        box(lit, sideX ? p : centre + shift, py, sideX ? centre + shift : p,
          sideX ? depth : w, h, sideX ? w : depth, hex, finish);
      };
      const spread = [0.30, 0.33, 0.27, 0.36][variant % 4];
      const inset = [0.42, 0.50, 0.56, 0.47][variant % 4];
      panel(0, y, width - 0.34, sy * 0.57, 0.026, RECESS);
      panel(0, y - sy * 0.035, width - inset, sy * (0.42 + (variant % 3) * 0.035), 0.054, b.material === 'cover' ? 0x686f70 : 0x58696f);
      for (const shift of [-spread, spread]) {
        panel(width * shift, y, 0.095, sy * 0.60, 0.082, HARDWARE);
        panel(width * shift, top - sy * 0.22, 0.19, 0.11, 0.105, 0x809092, FINISH_SURFACE.steel);
        for (let scuff = 0; scuff < 3; scuff += 1) {
          panel(width * shift + scuff * 0.044, top - sy * 0.22 + scuff * 0.016,
            0.065 - scuff * 0.013, 0.009, 0.109, 0x9da5a3, FINISH_SURFACE.steel);
        }
      }
      panel(0, bottom + sy * 0.12, Math.min(0.5, width / 3), Math.min(0.105, sy * 0.12), 0.064, RUBBER, FINISH_SURFACE.rubber);
      wallDecal(decals, face, Math.min(width * 0.29, 0.95), bevel * 0.40, top - bevel * 0.65, HAZARD_UV, WHITE, 0.032);
    }
  }
}

function wallPoint(f: WallFace, t: number, y: number, inset: number): THREE.Vector3 {
  const c = f.at + f.dir * inset;
  return f.axis === 'x' ? new THREE.Vector3(c, y, f.centre + t) : new THREE.Vector3(f.centre + t, y, c);
}

function wallBox(b: MeshBuilder, f: WallFace, t: number, y: number, inset: number, width: number, height: number, depth: number, hex: number, surface: number = METAL + SHELL): void {
  const p = wallPoint(f, t, y, inset);
  box(b, p.x, p.y, p.z, f.axis === 'x' ? depth : width, height, f.axis === 'x' ? width : depth, hex, surface);
}

function tube(b: MeshBuilder, curve: THREE.Curve<THREE.Vector3>, segments: number, radius: number, hex: number, surface: number = METAL + SHELL): void {
  const g = new THREE.TubeGeometry(curve, segments, radius, 8);
  b.addGeometry(g, tint(hex), surface, 4);
  g.dispose();
}

/** Perimeter service level: panel seams, skirting, duct vents, two pipe diameters and spill. */
export function services(lit: MeshBuilder, emit: MeshBuilder, mist: MeshBuilder, f: WallFace, h: number): void {
  const len = f.span * 2 - 2.3;
  const deckY = 0.54;
  const n = Math.max(1, Math.round(len / 4.4));
  for (let i = 0; i < n; i += 1) {
    const w = len / n, t = (i + 0.5) * w - len / 2;
    wallBox(lit, f, t, 0.98, 0.065, w - 0.055, 1.94, 0.13, i % 3 === 0 ? 0x4b565b : 0x414d54);
    wallBox(lit, f, t, 1.99, 0.075, w - 0.055, 0.12, 0.17, 0x647580);
    wallBox(lit, f, t, 0.17, 0.13, w - 0.08, 0.26, 0.25, RECESS);
    wallBox(lit, f, t, deckY, 0.15, w * 0.67, 0.13, 0.12, RUBBER);
    const p = wallPoint(f, t, deckY, 0.224);
    emit.addBox(p.x, p.y, p.z, f.axis === 'x' ? 0.035 : w * 0.57, 0.045, f.axis === 'x' ? w * 0.57 : 0.035, { rgb: tint(ORANGE, 4.4) });
    const pool = wallPoint(f, t, 0.018, 0.85);
    floorPaint(mist, pool.x, pool.z, f.axis === 'x' ? 1.6 : w * 0.48, f.axis === 'x' ? w * 0.48 : 1.6, pool.y, tint(ORANGE, 0.33));
    floorPaint(mist, pool.x, pool.z, f.axis === 'x' ? 1.5 : w * 0.30, f.axis === 'x' ? w * 0.30 : 1.5, 0.024, tint(ORANGE, 0.63), undefined, 2);
    wallDecal(mist, f, w * 0.48, 0.53, deckY, [0, 0, 1, 1], tint(ORANGE, 0.17), 0.14);
    wallBox(lit, f, t + w * 0.18, 1.22, 0.15, 1.12, 0.53, 0.11, RUBBER);
    for (let s = 0; s < 5; s += 1) wallBox(lit, f, t + w * 0.18, 1.04 + s * 0.085, 0.22, 1, 0.035, 0.055, 0x77878a);
    wallBox(lit, f, t - w * 0.44, h * 0.71, 0.14, 0.19, 1.1, 0.32, HARDWARE);
  }
  for (const [y, depth, radius, hex] of [[h - 1.24, 0.32, 0.115, COPPER], [h - 0.89, 0.28, 0.085, 0x607782]] as const) {
    tube(lit, new THREE.LineCurve3(wallPoint(f, -len / 2, y, depth), wallPoint(f, len / 2, y, depth)), 1, radius, hex);
    for (let t = -len / 2 + 1; t < len / 2; t += 3) {
      tube(lit, new THREE.LineCurve3(wallPoint(f, t - 0.09, y, depth), wallPoint(f, t + 0.09, y, depth)), 1, radius * 1.30, HARDWARE);
    }
  }
  // Paired dark cable loops droop below the rigid run, with raised connection boxes.
  for (let t = -len / 2 + 2; t < len / 2 - 2.6; t += 6) {
    wallBox(lit, f, t, h - 1.6, 0.22, 0.47, 0.49, 0.43, HARDWARE);
    const a = wallPoint(f, t, h - 1.78, 0.47), d = wallPoint(f, t + 2.6, h - 1.24, 0.38);
    for (let c = 0; c < 2; c += 1) {
      const curve = new THREE.CubicBezierCurve3(a, wallPoint(f, t + 0.28, h - 3.05 + c * 0.20, 0.64),
        wallPoint(f, t + 1.05, h - 2.8 + c * 0.18, 0.49), d);
      tube(lit, curve, 10, 0.032, c === 0 ? 0x273139 : 0x63777b);
    }
  }
}

/** Bolt-on repairable cladding; the concrete core/AABB behind it stays untouched. */
export function controlCore(map: MapData, lit: MeshBuilder, decals: MeshBuilder, emit: MeshBuilder, mist: MeshBuilder, stencil: Tint): void {
  const core = map.solids.find((s) => s.kind === SOLID_KIND.pillar);
  if (!core) return;
  const S = FINISH_SURFACE;
  const { paint, steel, rubber, polymer } = FINISH;
  const [x, , z] = core.min.map((lo, axis) => (lo + core.max[axis]) / 2);
  const h = core.max[1];
  const modules = [0.34, 2.20, 3.42, 4.64, h - 0.05];
  for (const axis of ['x', 'z'] as const) for (const dir of [-1, 1] as const) {
    const alongX = axis === 'x';
    const a = alongX ? 0 : 2, run = alongX ? 2 : 0;
    const f: WallFace = {
      axis, dir, at: (dir > 0 ? core.max : core.min)[a], centre: alongX ? z : x,
      span: (core.max[run] - core.min[run]) / 2,
    };
    const front = axis === 'z' && dir === 1;
    const out = alongX ? (dir > 0 ? FACE.posX : FACE.negX) : (dir > 0 ? FACE.posZ : FACE.negZ);
    // Single outward faces suffice for the flat seam lips and fastener heads.
    const lip = (u: number, y: number, at: number, w: number, dy: number, hex = steel.color) => {
      const p = wallPoint(f, u, y, at);
      box(lit, p.x, p.y, p.z, alongX ? 0 : w, dy, alongX ? w : 0, hex, S.steel, out);
    };
    const width = 2 * f.span - 0.08;
    wallBox(lit, f, 0, 0.165, 0.035, width, 0.32, 0.14, polymer.color, S.polymer);
    wallDecal(decals, { ...f, at: f.at + dir * 0.105 }, f.span - 0.11, 0.105, 0.17, controlDecalUV('hazard'), WHITE, 0.005);
    for (let i = 1; i < modules.length; i++) {
      const lo = modules[i - 1], hi = modules[i];
      wallBox(lit, f, 0, (lo + hi) / 2, 0.014, width, hi - lo - 0.047, 0.06,
        i % 2 ? paint.color : PALETTE.trim, S.paint);
      if (i === 1) continue;
      lip(0, lo + 0.045, 0.05, width - 0.05, 0.055);
      for (let j = -4; j <= 4; j++) lip(j * f.span * 0.215, lo + 0.145, 0.052, 0.057, 0.057);
    }
    if (!front) continue;

    // 1.08 × 1.92 m access hatch, with a waist-high pull and a real raised frame.
    const door = -0.91;
    rounded(lit, x + door, 1.28, f.at + 0.073, 1.15, 1.94, 0.14, 0.035, tint(steel.color), S.steel);
    wallBox(lit, f, door, 1.28, 0.145, 1.027, 1.82, 0.025, rubber.color, S.rubber);
    wallBox(lit, f, door, 1.28, 0.168, 0.944, 1.73, 0.039, paint.color, S.paint);
    for (const y of [0.68, 1.88]) wallBox(lit, f, door - 0.49, y, 0.194, 0.12, 0.18, 0.07, steel.color, S.steel);
    wallBox(lit, f, door + 0.30, 1.07, 0.202, 0.16, 0.32, 0.05, polymer.color, S.polymer);
    wallBox(lit, f, door + 0.30, 1.07, 0.245, 0.05, 0.20, 0.04, steel.color, S.steel);
    wallDecal(decals, { ...f, at: f.at + 0.188, centre: x + door }, 0.34, 0.13, 1.77, controlDecalUV('hatch'), stencil, 0.003);
    wallDecal(decals, { ...f, centre: x - 0.5 }, 1.14, 0.27, 2.85, STENCIL_UV, stencil, 0.052);

    // Conduits emerge from a junction box and disappear through the ceiling plane.
    wallBox(lit, f, 1.11, 0.87, 0.104, 0.83, 0.80, 0.19, polymer.color, S.polymer);
    wallBox(lit, f, 1.11, 0.87, 0.203, 0.70, 0.67, 0.045, paint.color, S.paint);
    for (const u of [0.90, 1.30]) {
      const a = wallPoint(f, u, 1.17, 0.11), b = wallPoint(f, u, h, 0.11);
      tube(lit, new THREE.LineCurve3(a, b), 1, 0.074, steel.color, S.steel);
    }
    for (const y of [1.56, 2.26, 3.48, 4.70, h - 0.26]) wallBox(lit, f, 1.10, y, 0.124, 0.73, 0.084, 0.17, steel.color, S.steel);
    emit.addBox(x + 1.32, 1.04, f.at + 0.231, 0.081, 0.049, 0.008, { rgb: tint(PALETTE.glow, 1.1), faces: FACE.posZ });
    contactShadow(mist, x, 0, f.at, width, 0.23, 0, 0.24, 0.55);
  }
}

/** Fixture housing plus crossed, depth-tested local haze cards; no light per lamp. */
export function fixture(lit: MeshBuilder, mist: MeshBuilder, b: ArenaBox, color: Tint): void {
  box(lit, b.x, b.y + 0.087, b.z, b.sx + 0.17, 0.21, b.sz + 0.21, 0x4e6068, METAL + SHELL);
  const length = Math.max(b.sx, b.sz), y = b.y - 0.035;
  for (const dir of [0, 1]) {
    const ax = dir === 0 ? length * 0.49 : 0, az = dir === 0 ? 0 : length * 0.49;
    mist.addQuad([b.x - ax * 1.7, y - 2.25, b.z - az * 1.7, b.x + ax * 1.7, y - 2.25, b.z + az * 1.7,
      b.x + ax, y, b.z + az, b.x - ax, y, b.z - az], [0, 0, 1], [0, 0, 1, 0, 1, 1, 0, 1], color, 0, 1);
  }
  const alongX = b.sx > b.sz;
  floorPaint(mist, b.x, b.z, alongX ? 1.32 : 0.19, alongX ? 0.19 : 1.48, 0.021, color, undefined, 2);
}

/** S-01 floor plan in metres. All stamps are flush render-only quads. */
export function controlFloor(decals: MeshBuilder, mist: MeshBuilder, bayX: number): void {
  const mark = (
    tile: Parameters<typeof controlDecalUV>[0], x: number, z: number, w: number, d: number, rgb = WHITE) => {
    const [u0, v0, u1, v1] = controlDecalUV(tile);
    // floorPaint lleva la parte alta de la imagen hacia +Z. Con texto eso lo espeja para quien entra mirando a -Z.
    floorPaint(decals, x, z, w / 2, d / 2, 0.009, rgb, tile === 'code' ? [u0, v1, u1, v0] : [u0, v0, u1, v1]);
  };
  const oldPaint = tint(FINISH.steel.color);
  for (const z of [3.55, 5.95, 8.35, 10.75, 13.15]) {
    mark('chevrons', 0, z, 2.6, 1.78, oldPaint);
    for (const x of [-1.72, 1.72]) {
      mark('lane', x, z, 0.17, 2.32, oldPaint);
      mark('socket', x * 0.81, z + 0.66, 0.34, 0.32, tint(FINISH.steel.color));
    }
  }
  mark('code', 0, 12.05, 1.50, 0.63, oldPaint);

  // Drain and its steel shoulders separate the pedestrian lane from cargo staging.
  for (let i = 0; i < 7; i++) mark('drain', -2.58, 3.50 + i * 1.54, 1.04, 1.53, oldPaint);
  // Removable grates in the maintenance apron and directly in front of the pressure lock.
  for (let i = 0; i < 4; i++) mark('grille', 3.87, 5.85 + i * 0.97, 1.93, 0.965, oldPaint);
  for (let i = -1; i <= 1; i++) mark('grille', bayX + i * 1.95, -14.83, 1.93, 1.07, oldPaint);
  mark('code', 3.86, 4.74, 1.13, 0.52, oldPaint);
  mark('code', bayX, -13.61, 1.35, 0.61, oldPaint);

  // Dark sealant leaks have a dense source and a thinner dragged tail; no luminous spill.
  for (const [x, z, w, d] of [[1.10, 2.46, 0.46, 0.66], [1.30, 3.00, 0.29, 0.83],
    [4.64, 9.64, 0.71, 0.52], [bayX - 2.46, -14.06, 0.62, 0.91], [bayX - 2.12, -13.28, 0.27, 0.56]]) {
    floorPaint(mist, x, z, w, d, 0.013, tint(PALETTE.bg), undefined, 3);
  }
}

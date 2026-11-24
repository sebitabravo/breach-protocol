/**
 * Decoración procedural por sector. Solo visual: nunca colisiona ni bloquea
 * disparos. Devuelve cajas planas con su batch de destino para que el arena las
 * funda en sus dos batches existentes (lit y unlit), sin draw calls nuevas.
 *
 * - todos: tuberías y bandeja de cables pegadas a los muros, rejillas de ventilación.
 * - cryo: anillos de torre de enfriamiento en los pilares de altura completa.
 * - archive: paneles de servidor con LEDs parpadeantes en las caras de los racks,
 *   y barandilla con soportes en el borde del pasillo elevado.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { SOLID_KIND, type MapData, type Solid } from '../world/map';
import { tint } from './architecture';
import { contactShadow } from './feedback-fx';
import { FINISH, FINISH_SURFACE as S } from './finishes';
import { FACE, type MeshBuilder } from './geometry';
import { SURFACE, TILE } from './surfaces';
import { PLAYER_HEIGHT } from './terminal-model';
import type { ThemeLook } from './themes';
import { perimeterFaces, type WallFace } from './walls';

export type DressRole = 'lit' | 'glow' | 'led';

export interface DressBox {
  role: DressRole;
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  hex: number;
  /** Multiplicador HDR para role glow/led (> 1 entra al bloom). */
  intensity: number;
  /** Máscara de caras (FACE_*); omitida = todas. */
  faces?: number;
  /** Fase de parpadeo para LEDs (0 = fijo). */
  blink?: number;
}

const PIPE = 0x34404c;
const TRAY = 0x2a333d;
const VENT = 0x1a222b;
const SLAT = 0x2c3842;
const BAND = 0x3b4d5b;
const PANEL = 0x161e26;
const RAIL = 0x3b4a56;

const PIPE_INSET = 0.22;
const VENT_SPACING_M = 4.5;
const RACK_LED_ROW = 0.32;
const RACK_LED_COL = 0.42;
const RING_T = 0.14;

/** Caja de un muro: `inset` separa del plano, `depth` es el grosor, `t` el corrimiento a lo largo. */
function onWall(f: WallFace, t: number, y: number, inset: number, depth: number, width: number, height: number, hex: number): DressBox {
  const c = f.at + f.dir * (inset + depth / 2);
  if (f.axis === 'x') return box('lit', c, y, f.centre + t, depth, height, width, hex, 1);
  return box('lit', f.centre + t, y, c, width, height, depth, hex, 1);
}

function box(
  role: DressRole,
  x: number,
  y: number,
  z: number,
  sx: number,
  sy: number,
  sz: number,
  hex: number,
  intensity: number,
  extra: Partial<DressBox> = {},
): DressBox {
  return { role, x, y, z, sx, sy, sz, hex, intensity, ...extra };
}

/** Tuberías a la altura del techo y una bandeja de cable más abajo, a lo largo de cada muro. */
export function pipesAlong(f: WallFace, h: number): DressBox[] {
  const len = 2 * f.span - 0.6;
  return [
    onWall(f, 0, h - 0.35, PIPE_INSET, 0.16, len, 0.16, PIPE),
    onWall(f, 0, h - 0.75, PIPE_INSET, 0.12, len, 0.12, PIPE),
    onWall(f, 0, 2.6, PIPE_INSET, 0.3, len, 0.04, TRAY),
  ];
}

/** Rejillas de ventilación a la altura de la cintura, repartidas cada ~4.5 m. */
export function ventsAlong(f: WallFace): DressBox[] {
  const out: DressBox[] = [];
  const n = Math.max(1, Math.floor((2 * f.span) / VENT_SPACING_M));
  const step = (2 * f.span) / n;
  for (let i = 0; i < n; i += 1) {
    const t = -f.span + (i + 0.5) * step;
    out.push(onWall(f, t, 1.0, 0.0, 0.08, 0.9, 0.6, VENT));
    for (const dy of [-0.2, 0, 0.2]) {
      out.push(onWall(f, t, 1.0 + dy, 0.0, 0.03, 0.7, 0.05, SLAT));
    }
  }
  return out;
}

/** Cuatro tiras que forman un anillo alrededor de un pilar, a la altura `y`. */
function ring(s: Solid, y: number, height: number, hex: number, intensity: number, role: DressRole): DressBox[] {
  const cx = (s.min[0] + s.max[0]) / 2;
  const cz = (s.min[2] + s.max[2]) / 2;
  const hx = (s.max[0] - s.min[0]) / 2 + RING_T;
  const hz = (s.max[2] - s.min[2]) / 2 + RING_T;
  return [
    box(role, cx, y, cz + hz - RING_T / 2, 2 * hx, height, RING_T, hex, intensity),
    box(role, cx, y, cz - hz + RING_T / 2, 2 * hx, height, RING_T, hex, intensity),
    box(role, cx + hx - RING_T / 2, y, cz, RING_T, height, 2 * hz - 2 * RING_T, hex, intensity),
    box(role, cx - hx + RING_T / 2, y, cz, RING_T, height, 2 * hz - 2 * RING_T, hex, intensity),
  ];
}

/** Anillos de torre de enfriamiento: dos bandas oscuras y uno emisivo arriba. */
export function towerRings(map: MapData, look: ThemeLook): DressBox[] {
  const out: DressBox[] = [];
  for (const s of map.solids) {
    if (s.kind !== SOLID_KIND.pillar) continue;
    out.push(...ring(s, 0.25, 0.3, BAND, 1, 'lit'));
    out.push(...ring(s, 3.4, 0.3, BAND, 1, 'lit'));
    out.push(...ring(s, s.max[1] - 0.5, 0.12, look.strip, look.stripIntensity, 'glow'));
  }
  return out;
}

/** Hash determinista [0,1) para desfasar los parpadeos sin Math.random. */
function hash01(a: number, b: number): number {
  const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return v - Math.floor(v);
}

/**
 * Panel de servidor en las dos caras largas de un rack, con LEDs parpadeantes.
 * Las caras largas dan al pasillo; el color alterna acento y tira del tema.
 */
export function serverPanels(rack: Solid, look: ThemeLook, seed: number): DressBox[] {
  const out: DressBox[] = [];
  const sx = rack.max[0] - rack.min[0];
  const sz = rack.max[2] - rack.min[2];
  const alongZ = sz > sx;
  const length = alongZ ? sz : sx;
  const cu = alongZ ? (rack.min[2] + rack.max[2]) / 2 : (rack.min[0] + rack.max[0]) / 2;
  const faceEdges: [number, number][] = alongZ
    ? [[rack.min[0], -1], [rack.max[0], 1]]
    : [[rack.min[2], -1], [rack.max[2], 1]];
  const cols = Math.max(1, Math.floor((length - 0.6) / RACK_LED_COL));
  const rows = 6;
  for (const [edge, dir] of faceEdges) {
    const faceMask = alongZ ? (dir > 0 ? FACE.posX : FACE.negX) : dir > 0 ? FACE.posZ : FACE.negZ;
    const pos = edge + dir * 0.02;
    const panelY = 1.5;
    const panelH = 2.0;
    const panel = alongZ
      ? box('lit', pos, panelY, cu, 0.05, panelH, length - 0.6, PANEL, 1)
      : box('lit', cu, panelY, pos, length - 0.6, panelH, 0.05, PANEL, 1);
    out.push(panel);
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const along = -(length - 0.6) / 2 + (c + 0.5) * ((length - 0.6) / cols);
        const y = panelY - panelH / 2 + 0.25 + r * RACK_LED_ROW;
        const hex = (r + c) % 2 === 0 ? look.accent : look.strip;
        const blink = 0.01 + hash01(seed + r * 13, c * 7 + (dir > 0 ? 1 : 0)) * 0.98;
        const led = alongZ
          ? box('led', pos + dir * 0.03, y, cu + along, 0.02, 0.05, 0.05, hex, look.accentIntensity, { faces: faceMask, blink })
          : box('led', cu + along, y, pos + dir * 0.03, 0.05, 0.05, 0.02, hex, look.accentIntensity, { faces: faceMask, blink });
        out.push(led);
      }
    }
  }
  return out;
}

/** S16 — alturas de barandilla derivadas del jugador, nunca de la cubierta
 * vecina (la misma disciplina que la escala de terminales). Passerillo: 0.6 ×
 * PLAYER_HEIGHT sobre el plano de piso: una persona no puede caer por encima
 * (supera el ~1.05 m de una barandilla real) sin llegar a la altura del ojo;
 * travesaño medio en la mitad convencional; montantes cada 1.2 ×
 * PLAYER_HEIGHT para que el ritmo se lea a distancia de arena. La decoración
 * nunca colisiona, así que la subida no puede cambiar la travesía. */
export const RAIL_TOP = 0.6 * PLAYER_HEIGHT;
export const RAIL_MID = RAIL_TOP / 2;
export const RAIL_BAY = 1.2 * PLAYER_HEIGHT;
export const RAIL_SIZE = 0.06;

/** Barandilla y soportes en el borde del pasillo elevado (la cubierta más alta del sector). */
export function catwalkRail(deck: Solid, look: ThemeLook): DressBox[] {
  const out: DressBox[] = [];
  // borde frontal: el más cercano al centro del sector (z = 0)
  const edge = deck.max[2] <= 0 ? deck.max[2] : deck.min[2];
  const inward = edge < 0 ? 1 : -1;
  const z = edge + inward * 0.05;
  const x0 = deck.min[0];
  const x1 = deck.max[0];
  const len = x1 - x0;
  const walk = deck.max[1];
  // Passerillo que corona los montantes 3 cm (relación autoriada, mantenida a la
  // altura derivada para que ninguna cara quede coplanar).
  out.push(box('lit', (x0 + x1) / 2, walk + RAIL_TOP - RAIL_SIZE / 2, z, len, RAIL_SIZE, RAIL_SIZE, RAIL, 1));
  out.push(box('glow', (x0 + x1) / 2, walk + RAIL_TOP + 0.03, z, len, 0.02, 0.04, look.accent, look.accentIntensity));
  out.push(box('lit', (x0 + x1) / 2, walk + RAIL_MID - RAIL_SIZE / 2, z, len, RAIL_SIZE, RAIL_SIZE, RAIL, 1));
  const bays = Math.max(1, Math.round(len / RAIL_BAY));
  const bay = len / bays;
  for (let i = 0; i <= bays; i += 1) {
    out.push(box('lit', x0 + i * bay, walk + (RAIL_TOP - 0.03) / 2, z, RAIL_SIZE, RAIL_TOP - 0.03, RAIL_SIZE, RAIL, 1));
  }
  for (let i = 1; i < bays; i += 1) {
    out.push(box('lit', x0 + i * bay, deck.min[1] / 2, z - inward * 0.1, 0.1, deck.min[1], 0.1, PIPE, 1));
  }
  return out;
}

/** Control staging: offset loads on existing solid cargo, one recessed wall-side stop.
 * Local axes and dimensions are authored per load; no rules of play depend on these props. */
export function industrialStaging(map: MapData, lit: MeshBuilder, mist: MeshBuilder): void {
  if (map.id !== 0) return;
  const steel = FINISH.steel.color, paint = FINISH.paint.color, rubber = FINISH.rubber.color;
  const anchor = (side: number, front: boolean) => map.solids.find((s) => s.kind === SOLID_KIND.crate
    && Math.sign(s.min[0]) === side && (s.min[2] > 0) === front);
  const frame = (x: number, y: number, z: number, yaw: number) => {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const part = (g: THREE.BufferGeometry, u: number, h: number, v: number, hex: number, surface: number = S.paint) => {
      g.rotateY(yaw).translate(x + c * u + s * v, y + h, z - s * u + c * v);
      lit.addGeometry(g, tint(hex), surface, 1 / TILE.metal);
      g.dispose();
    };
    return {
      block: (u: number, h: number, v: number, w: number, height: number, d: number, hex: number, surface = S.paint as number) =>
        part(new RoundedBoxGeometry(w, height, d, 1, Math.min(height * 0.27, 0.025)), u, h, v, hex, surface),
      drum: (u: number, h: number, v: number, top: number, r: number, height: number, hex: number, surface = S.paint as number) =>
        part(new THREE.CylinderGeometry(top, r, height, 12), u, h, v, hex, surface),
      part,
      shade: (w: number, d: number) => contactShadow(mist, x, y, z, w, d, yaw, 0.18, 0.66),
    };
  };
  const load = (solid: Solid, dx: number, dz: number, yaw: number) => frame(
    (solid.min[0] + solid.max[0]) / 2 + dx, solid.max[1], (solid.min[2] + solid.max[2]) / 2 + dz, yaw);

  const left = anchor(-1, true);
  if (left) {
    const f = load(left, 0.02, -0.12, -0.24);
    f.shade(1.03, 0.72);
    f.block(0, 0.06, 0, 1.04, 0.12, 0.73, rubber, S.rubber);
    for (const [x, z, h, radius] of [[-0.26, -0.02, 0.77, 0.17], [0.19, 0.13, 0.64, 0.14], [0.22, -0.22, 0.91, 0.13]]) {
      f.drum(x, 0.12 + h / 2, z, radius, radius, h, paint);
      f.drum(x, 0.12 + h + 0.045, z, radius * 0.48, radius, 0.09, steel, S.steel);
      f.drum(x, 0.12 + h + 0.12, z, radius * 0.33, radius * 0.33, 0.06, FINISH.emissive.color, S.steel);
      for (const strap of [0.21, h - 0.11]) f.drum(x, 0.12 + strap, z, radius + 0.014, radius + 0.014, 0.046, rubber, S.rubber);
    }
  }
  const right = anchor(1, true);
  if (right) {
    const f = load(right, -0.12, -0.14, 0.20);
    f.shade(1.02, 0.74);
    for (const level of [0, 1, 2]) {
      const y = level * 0.14, shift = level * 0.04;
      for (const u of [-0.39, 0, 0.39]) f.block(u + shift, y + 0.043, 0, 0.08, 0.086, 0.70, paint);
      for (const v of [-0.26, 0, 0.26]) f.block(shift, y + 0.113, v, 1.02 - level * 0.08, 0.054, 0.16, steel, S.steel);
    }
    f.block(0.15, 0.55, -0.08, 0.64, 0.26, 0.44, paint);
    f.block(0.15, 0.681, -0.08, 0.67, 0.055, 0.47, steel, S.steel);
    f.block(0.15, 0.54, 0.156, 0.22, 0.069, 0.036, rubber, S.rubber);
  }
  const rear = anchor(-1, false);
  if (rear) {
    const f = load(rear, 0.09, 0.04, 0.36);
    f.shade(1.09, 1.05);
    for (const [y, r, h, hex, finish] of [[0.065, 0.55, 0.13, steel, S.steel], [0.37, 0.39, 0.49, rubber, S.rubber],
      [0.67, 0.55, 0.12, paint, S.paint], [0.75, 0.13, 0.04, steel, S.steel]]) f.drum(0, y, 0, r, r, h, hex, finish);
    for (let i = 0; i < 5; i += 1) f.drum(0, 0.19 + i * 0.083, 0, 0.406, 0.406, 0.033, paint);
  }
  // Tapered jersey stop in the rear service margin, away from the lane and spawn points.
  const stop = frame(-12.12, 0, -15.23, -0.34);
  stop.shade(2.04, 0.69);
  stop.block(0, 0.062, 0, 2.04, 0.124, 0.69, steel);
  const profile = new THREE.Shape().moveTo(-0.30, 0).lineTo(0.30, 0).lineTo(0.27, 0.16)
    .lineTo(0.135, 0.37).lineTo(0.135, 0.58).lineTo(-0.135, 0.58).lineTo(-0.135, 0.37).lineTo(-0.27, 0.16);
  const shoulder = new THREE.ExtrudeGeometry(profile, { depth: 1.94, bevelEnabled: true, bevelSegments: 1, bevelThickness: 0.022, bevelSize: 0.021 });
  shoulder.translate(0, 0, -0.97).rotateY(Math.PI / 2);
  stop.part(shoulder, 0, 0.07, 0, steel, SURFACE.concrete);
  for (const x of [-0.73, 0.58]) stop.block(x, 0.55, 0.146, 0.22, 0.10, 0.018, FINISH.emissive.color);
}

/** Toda la decoración de un sector, según su tema y su geometría. */
export function dressingFor(map: MapData, look: ThemeLook, h: number): DressBox[] {
  const out: DressBox[] = [];
  for (const f of perimeterFaces(map)) {
    out.push(...pipesAlong(f, h), ...ventsAlong(f));
  }
  if (map.theme === 'cryo') out.push(...towerRings(map, look));
  if (map.theme === 'archive') {
    map.solids.forEach((s, i) => {
      if (s.kind === SOLID_KIND.rack) out.push(...serverPanels(s, look, i + 1));
      if (s.kind === SOLID_KIND.deck) out.push(...catwalkRail(s, look));
    });
  }
  return out;
}

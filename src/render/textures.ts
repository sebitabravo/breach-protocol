/**
 * Texturas procedurales del arena (CanvasTexture), sin imágenes en el bundle.
 *
 * Los generadores reciben una fábrica de canvas inyectable: en el navegador es
 * `document.createElement('canvas')`; en vitest (entorno node) se pasa un stub
 * que registra las llamadas de dibujo. Así la lógica de pintura se prueba sin DOM.
 */
import * as THREE from 'three';
import { STATE_COLORS } from './palette';
import { mulberry32 } from './random';

/** Subconjunto de CanvasRenderingContext2D que usan los generadores. */
export type Canvas2D = Pick<
  CanvasRenderingContext2D,
  | 'fillStyle'
  | 'strokeStyle'
  | 'lineWidth'
  | 'font'
  | 'textAlign'
  | 'textBaseline'
  | 'globalAlpha'
  | 'globalCompositeOperation'
  | 'fillRect'
  | 'clearRect'
  | 'save'
  | 'scale'
  | 'restore'
  | 'beginPath'
  | 'moveTo'
  | 'lineTo'
  | 'closePath'
  | 'stroke'
  | 'fill'
  | 'fillText'
  | 'createRadialGradient'
>;

export interface CanvasSurface {
  width: number;
  height: number;
  getContext(kind: '2d'): Canvas2D | null;
}

export type SurfaceFactory<T extends CanvasSurface> = (width: number, height: number) => T | null;

/** Fábrica de producción: un canvas del DOM del tamaño pedido. */
export const domCanvas: SurfaceFactory<HTMLCanvasElement> = (width, height) => {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
};

/** Panel grid + grime (speckles y rayaduras sembradas) en un tile periódico. */
export function paintPanelTile<T extends CanvasSurface>(factory: SurfaceFactory<T>, size = 256): T | null {
  const surface = factory(size, size);
  const ctx = surface?.getContext('2d');
  if (!surface || !ctx) return null;
  // base at 0.83 sRGB: lines (≈ 1.0) end up ≈ +20% over the floor pixel
  ctx.fillStyle = '#d4d4d4'; // albedo = material.color × map
  ctx.fillRect(0, 0, size, size);
  // one subtly brighter sub-panel per 2×2 panel group
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.fillRect(0, 0, size / 2, size / 2);
  paintGrime(ctx, size);
  // 1 px bright panel lines on a 2×2 panel grid (128 px panels)
  ctx.strokeStyle = 'rgba(255,255,255,0.95)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0.5, 0);
  ctx.lineTo(0.5, size);
  ctx.moveTo(size / 2 + 0.5, 0);
  ctx.lineTo(size / 2 + 0.5, size);
  ctx.moveTo(0, 0.5);
  ctx.lineTo(size, 0.5);
  ctx.moveTo(0, size / 2 + 0.5);
  ctx.lineTo(size, size / 2 + 0.5);
  ctx.stroke();
  return surface;
}

/** Speckles oscuros/claros y rayaduras finas con PRNG sembrado (estable entre sesiones). */
function paintGrime(ctx: Canvas2D, size: number): void {
  const rng = mulberry32(0x9a1f3);
  for (let i = 0; i < 90; i += 1) {
    const dark = rng() < 0.7;
    ctx.fillStyle = dark ? `rgba(40,48,56,${(0.05 + rng() * 0.12).toFixed(3)})` : `rgba(255,255,255,${(0.04 + rng() * 0.06).toFixed(3)})`;
    ctx.fillRect(Math.floor(rng() * size), Math.floor(rng() * size), 1 + Math.floor(rng() * 2), 1 + Math.floor(rng() * 2));
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.05)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i < 6; i += 1) {
    const x = rng() * size;
    const y = rng() * size;
    ctx.moveTo(x, y);
    ctx.lineTo(x + 18 + rng() * 26, y + 4 + rng() * 10);
  }
  ctx.stroke();
}

/** Halo radial blanco con alfa decreciente: textura de charcos de luz en el piso. */
export function paintRadialGlow<T extends CanvasSurface>(factory: SurfaceFactory<T>, size = 256): T | null {
  const surface = factory(size, size);
  const ctx = surface?.getContext('2d');
  if (!surface || !ctx) return null;
  const c = size / 2;
  const gradient = ctx.createRadialGradient(c, c, 0, c, c, c);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.45, 'rgba(255,255,255,0.35)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  return surface;
}

/** Alfa con que el atlas marca lo que es metal estampado y no pintura: el material no lo pica. */
export const METAL_ALPHA = 0.8;
const ATLAS_W = 1024, ATLAS_H = 512;
const LEGACY_CONTROL_W = 768;
export const CONTROL_DECAL_SCALE = LEGACY_CONTROL_W / ATLAS_W;
const CONTROL_TILES = {
  chevrons: [776, 8, 240, 96],
  lane: [776, 112, 44, 112],
  socket: [828, 112, 56, 56],
  code: [892, 112, 124, 56],
  grille: [832, 180, 184, 140],
  drain: [776, 232, 48, 168],
  hazard: [832, 328, 184, 56],
  hatch: [832, 392, 184, 48],
} as const;

/** Control's right-hand bank uses the same logical UVs (legacy 0–1) and draw. */
export function controlDecalUV(tile: keyof typeof CONTROL_TILES): readonly [number, number, number, number] {
  const [x, y, w, h] = CONTROL_TILES[tile];
  return [x / LEGACY_CONTROL_W, 1 - (y + h) / ATLAS_H, (x + w) / LEGACY_CONTROL_W, 1 - y / ATLAS_H];
}

/** La misma tipografía del HUD: la de reserva del sistema cambia de equipo en equipo. */
const letters = (size: number): string => `bold ${size}px "Geist Mono", ui-monospace, Menlo, monospace`;

/** Nulo si la tipografía ya está. Si no, avisa cuándo llega, para repintar el atlas. */
export function lettersPending(): Promise<unknown> | null {
  if (typeof document === 'undefined' || !document.fonts || document.fonts.check(letters(16))) return null;
  return document.fonts.load(letters(16));
}

/** One 1024×512 texture for hazards, lettering, and Control's surface stamps; `density` multiplies its pixels. */
export function paintDecalAtlas<T extends CanvasSurface>(
  factory: SurfaceFactory<T>, label: string, control = false, density = 1,
): T | null {
  const surface = factory(ATLAS_W * density, ATLAS_H * density);
  const ctx = surface?.getContext('2d');
  if (!surface || !ctx) return null;
  if (density !== 1) ctx.scale(density, density);
  if (control) {
    ctx.save();
    ctx.scale(CONTROL_DECAL_SCALE, 1);
  }
  ctx.fillStyle = 'rgba(255,255,255,1)';
  ctx.font = letters(170);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 512, 128);
  paintHazard(ctx, 0, 256, 1024, 256);
  if (label === 'SECTOR 01') {
    ctx.fillStyle = 'rgba(255,255,255,1)';
    ctx.font = letters(45);
    ctx.fillText('07 // PRESSURE LOCK', 512, 24);
  }
  // Puentes de la plantilla; el desgaste lo pone el material (ink.ts).
  for (const x of [79, 281, 480, 680, 889]) {
    ctx.clearRect(x, 64, 7, 48);
    ctx.clearRect(x + 4, 147, 7, 45);
  }
  if (control) {
    ctx.restore();
    paintControlStamps(ctx);
  }
  return surface;
}

function paintControlStamps(ctx: Canvas2D): void {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const stamp = (tile: keyof typeof CONTROL_TILES, draw: (x: number, y: number, w: number, h: number) => void) => {
    const [x, y, w, h] = CONTROL_TILES[tile];
    draw(x, y, w, h);
  };
  const rect = (color: string, x: number, y: number, w: number, h: number) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
  /** Baja el alfa del estampado completo: así el material sabe que no es pintura. */
  const metal = (tile: 'socket' | 'grille' | 'drain', draw: Parameters<typeof stamp>[1]) => {
    stamp(tile, draw);
    ctx.globalCompositeOperation = 'destination-out';
    stamp(tile, (x, y, w, h) => rect(`rgba(0,0,0,${(1 - METAL_ALPHA).toFixed(2)})`, x, y, w, h));
    ctx.globalCompositeOperation = 'source-over';
  };
  stamp('chevrons', (x, y, w) => {
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 12;
    for (const dy of [10, 49]) {
      // floorPaint maps the top of the image toward +Z; the tips lead toward the core (-Z).
      ctx.beginPath();
      ctx.moveTo(x + 10, y + dy);
      ctx.lineTo(x + w / 2, y + dy + 30);
      ctx.lineTo(x + w - 10, y + dy);
      ctx.stroke();
    }
  });
  stamp('lane', (x, y, w, h) => {
    rect('#fff', x + 6, y, w - 12, h);
  });
  metal('socket', (x, y, w, h) => {
    rect('#949494', x + 3, y + 3, w - 6, h - 6);
    rect('#343434', x + 6, y + 6, w - 12, h - 12);
    rect('#d4d4d4', x + 12, y + 20, w - 24, 16);
    rect('#202020', x + 12, y + 25, w - 24, 6);
    for (const dx of [8, w - 12]) for (const dy of [8, h - 12]) rect('#fff', x + dx, y + dy, 4, 4);
  });
  metal('grille', (x, y, w, h) => {
    rect('#242424', x, y, w, h);
    for (let dy = 6; dy < h - 12; dy += 22) {
      rect('#919191', x + 8, y + dy, w - 16, 9);
      rect('#e0e0e0', x + 8, y + dy, w - 16, 3);
    }
    for (const dx of [0, w / 2 - 3, w - 8]) rect('#797979', x + dx, y, dx === 0 || dx === w - 8 ? 8 : 6, h);
    rect('#aaa', x, y, w, 4);
    rect('#666', x, y + h - 4, w, 4);
  });
  metal('drain', (x, y, w, h) => {
    rect('#aaa', x, y, w, h);
    rect('#666', x + 7, y, w - 14, h);
    rect('#141414', x + 17, y, w - 34, h);
    for (const dy of [24, 84, 144]) rect('#454545', x + 17, y + dy, w - 34, 4);
  });
  const stencil = (tile: 'code' | 'hatch', headline: string, subline: string) => stamp(tile, (x, y, w, h) => {
    ctx.fillStyle = '#fff';
    ctx.font = letters(25);
    ctx.fillText(headline, x + w / 2, y + h * 0.32);
    ctx.font = letters(14);
    ctx.fillText(subline, x + w / 2, y + h * 0.77);
  });
  stencil('code', 'S-01', 'CONTROL');
  stencil('hatch', 'P-01', 'ACCESO');
  stamp('hazard', (x, y, w, h) => {
    rect('#080f14', x, y, w, h);
    ctx.fillStyle = STATE_COLORS.warning;
    for (let dx = 0; dx < w - 25; dx += 29) {
      ctx.beginPath();
      ctx.moveTo(x + dx, y + h);
      ctx.lineTo(x + dx + 14, y + h);
      ctx.lineTo(x + dx + 38, y);
      ctx.lineTo(x + dx + 24, y);
      ctx.closePath();
      ctx.fill();
    }
  });
}

/** Franjas de 45° ámbar y negro: marcado de peligro en el piso. */
function paintHazard(ctx: Canvas2D, x0: number, y0: number, w: number, h: number): void {
  const band = 64;
  const slant = h;
  ctx.fillStyle = 'rgba(12,10,6,0.9)';
  ctx.fillRect(x0, y0, w, h);
  ctx.fillStyle = 'rgba(255,177,59,0.95)';
  for (let x = x0 - slant; x < x0 + w; x += band * 2) {
    ctx.beginPath();
    ctx.moveTo(x, y0 + h);
    ctx.lineTo(x + band, y0 + h);
    ctx.lineTo(x + band + slant, y0);
    ctx.lineTo(x + slant, y0);
    ctx.closePath();
    ctx.fill();
  }
}

/** Convierte un canvas del DOM en una textura de three (solo el borde del módulo lo usa). */
export function toCanvasTexture(canvas: HTMLCanvasElement, opts: { wrap: boolean }): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  if (opts.wrap) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

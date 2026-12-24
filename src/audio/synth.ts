/**
 * Síntesis por capas, sin Web Audio: cada receta suma ruido filtrado, tonos con caída de afinación y modos
 * metálicos, y devuelve muestras listas para un `AudioBuffer`. Es determinista: la misma semilla da el mismo
 * sonido, y las variantes de una receta solo cambian afinación, tiempos y ruido.
 */

import { mulberry32 } from '../render/random';

type FilterKind = 'low' | 'high' | 'band';

/** Filtro de segundo orden (fórmulas RBJ, https://www.w3.org/TR/audio-eq-cookbook/). */
export class Biquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;

  constructor(
    private readonly kind: FilterKind, frequency: number, private readonly q: number, private readonly rate: number) {
    this.tune(frequency);
  }

  tune(frequency: number): void {
    const w = 2 * Math.PI * Math.min(this.rate * 0.45, Math.max(20, frequency)) / this.rate;
    const cos = Math.cos(w), alpha = Math.sin(w) / (2 * this.q), a0 = 1 + alpha;
    const edge = this.kind === 'low' ? 1 - cos : 1 + cos;
    this.b0 = (this.kind === 'band' ? alpha : edge / 2) / a0;
    this.b1 = (this.kind === 'band' ? 0 : this.kind === 'low' ? edge : -edge) / a0;
    this.b2 = this.kind === 'band' ? -this.b0 : this.b0;
    this.a1 = -2 * cos / a0;
    this.a2 = (1 - alpha) / a0;
  }

  step(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

interface Layer {
  /** Segundos desde el inicio del sonido. */
  at?: number;
  /** Segundos hasta caer 60 dB. */
  last: number;
  gain: number;
  attack?: number;
}

/** Ruido: estallidos, roce, cola. `low` y `high` barren de una frecuencia a otra mientras suena. */
export interface NoiseLayer extends Layer {
  kind: 'noise';
  low?: readonly [number, number];
  high?: number;
  band?: readonly [number, number];
}

/** Tono que cae de `from` a `to`: golpes graves, servos, zumbidos. `fm` es [razón, profundidad]. */
export interface ToneLayer extends Layer {
  kind: 'tone';
  from: number;
  to: number;
  fm?: readonly [number, number];
}

/** Modos inarmónicos amortiguados: cerrojos, cargadores, chapa. */
export interface MetalLayer extends Layer {
  kind: 'metal';
  modes: readonly number[];
}

export interface Recipe {
  /** Saturación suave del total: 1 casi no toca, 3 aprieta como un disparo grabado de cerca. */
  drive?: number;
  /** Pico final, de 0 a 1. */
  level: number;
  layers: readonly (NoiseLayer | ToneLayer | MetalLayer)[];
}

const noise = (layer: Omit<NoiseLayer, 'kind'>): NoiseLayer => ({ kind: 'noise', ...layer });
const tone = (layer: Omit<ToneLayer, 'kind'>): ToneLayer => ({ kind: 'tone', ...layer });
const metal = (layer: Omit<MetalLayer, 'kind'>): MetalLayer => ({ kind: 'metal', ...layer });

const DECAY = Math.log(1000);
/** Cada cuántas muestras se reafinan los filtros que barren. */
const HOP = 32;

function envelope(t: number, layer: Layer): number {
  const attack = layer.attack ?? 0.0004;
  return (t < attack ? t / attack : 1) * Math.exp(-DECAY * t / layer.last);
}

/** Barrido exponencial: rápido al principio, como la presión de un estallido. */
const sweep = (from: number, to: number, t: number, last: number): number => to + (from - to) * Math.exp(-5 * t / last);

function renderLayer(out: Float32Array, layer: Recipe['layers'][number], rate: number, random: () => number): void {
  const spread = (amount: number): number => 1 + (random() * 2 - 1) * amount;
  const start = Math.floor((layer.at ?? 0) * spread(0.06) * rate);
  const count = Math.min(out.length - start, Math.ceil(layer.last * rate));
  const gain = layer.gain * spread(0.1);
  if (layer.kind === 'noise') {
    const filters: { filter: Biquad; range?: readonly [number, number] }[] = [];
    if (layer.low) filters.push({ filter: new Biquad('low', layer.low[0], 0.7, rate), range: layer.low });
    if (layer.high) filters.push({ filter: new Biquad('high', layer.high * spread(0.05), 0.7, rate) });
    if (layer.band) filters.push({ filter: new Biquad('band', layer.band[0] * spread(0.05), layer.band[1], rate) });
    for (let i = 0; i < count; i += 1) {
      const t = i / rate;
      if (i % HOP === 0) for (const { filter, range } of filters) if (range) filter.tune(
        sweep(range[0], range[1], t, layer.last));
      let x = random() * 2 - 1;
      for (const { filter } of filters) x = filter.step(x);
      out[start + i] += x * envelope(t, layer) * gain;
    }
    return;
  }
  const detune = spread(0.03);
  if (layer.kind === 'tone') {
    let phase = 0, carrier = 0;
    for (let i = 0; i < count; i += 1) {
      const t = i / rate, frequency = sweep(layer.from, layer.to, t, layer.last) * detune;
      phase += 2 * Math.PI * frequency / rate;
      if (layer.fm) carrier += 2 * Math.PI * frequency * layer.fm[0] / rate;
      out[start + i] += Math.sin(phase + (layer.fm ? Math.sin(carrier) * layer.fm[1] : 0)) * envelope(t, layer) * gain;
    }
    return;
  }
  layer.modes.forEach((mode, k) => {
    const step = 2 * Math.PI * mode * detune * spread(0.015) / rate, phase = random() * Math.PI;
    // Los modos altos se apagan antes: es lo que separa el metal de un pitido.
    const ringing = { ...layer, last: layer.last / (1 + k * 0.45) }, share = layer.modes.length ** 0.7;
    for (let i = 0; i < count; i += 1) {
      out[start + i] += Math.sin(phase + i * step) * envelope(i / rate, ringing) * gain / share;
    }
  });
}

export function render(recipe: Recipe, rate: number, seed: number): Float32Array {
  const random = mulberry32(seed);
  const length = Math.max(...recipe.layers.map((layer) => (layer.at ?? 0) * 1.06 + layer.last));
  const out = new Float32Array(Math.ceil(length * rate) + 1);
  for (const layer of recipe.layers) renderLayer(out, layer, rate, random);
  const drive = recipe.drive ?? 1;
  let peak = 1e-6;
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Math.tanh(out[i] * drive);
    peak = Math.max(peak, Math.abs(out[i]));
  }
  const fade = Math.min(out.length, Math.ceil(rate * 0.004));
  for (let i = 0; i < out.length; i += 1) out[i] *= recipe.level / peak * Math.min(1, (out.length - 1 - i) / fade);
  return out;
}

/** Respuesta de una sala: ecos tempranos y cola que pierde agudos. Dos canales sin correlación. */
export function roomImpulse(
  rate: number, seconds: number, brightness: number, seed: number): [Float32Array, Float32Array] {
  return [0, 1].map((side) => {
    const random = mulberry32(seed + side * 977), out = new Float32Array(Math.ceil(seconds * rate));
    const low = new Biquad('low', brightness, 0.7, rate), high = new Biquad('high', 140, 0.7, rate);
    for (let i = 0; i < out.length; i += 1) {
      const t = i / rate;
      if (i % HOP === 0) low.tune(sweep(brightness, 500, t, seconds));
      // La cola crece unos milisegundos después del golpe directo: así no lo ensucia.
      out[i] = high.step(low.step(random() * 2 - 1)) * Math.exp(-DECAY * t / seconds) * Math.min(1, t / 0.018);
    }
    for (let k = 0; k < 7; k += 1) {
      const at = Math.floor((0.007 + 0.0085 * k + random() * 0.006) * rate);
      out[at] += (random() < 0.5 ? -1 : 1) * 0.9 * 0.74 ** k;
    }
    return out;
  }) as [Float32Array, Float32Array];
}

/** Ambiente continuo de una sala, sin costura: el final se funde con el principio. */
export interface Bed {
  hum: readonly number[];
  humGain: number;
  air: readonly [number, number];
  airGain: number;
  rumble: number;
}

export function renderBed(bed: Bed, rate: number, seconds: number, seed: number): Float32Array {
  const random = mulberry32(seed), count = Math.floor(seconds * rate), seam = Math.floor(rate * 0.8);
  const raw = new Float32Array(count + seam);
  const air = new Biquad('band', bed.air[0], bed.air[1], rate), rumble = new Biquad('low', 95, 0.7, rate);
  for (let i = 0; i < raw.length; i += 1) {
    const t = i / rate, white = random() * 2 - 1;
    // Todo ciclo lento cabe un número entero de veces en el largo: el fundido solo tapa el ruido.
    const drift = 1 + 0.18 * Math.sin(2 * Math.PI * 2 * t / seconds) + 0.10 * Math.sin(2 * Math.PI * 5 * t / seconds);
    let x = air.step(white) * bed.airGain * drift + rumble.step(white) * bed.rumble;
    bed.hum.forEach(
      (f, k) => { x += Math.sin(2 * Math.PI * Math.round(f * seconds) / seconds * t) * bed.humGain / (k + 1); });
    raw[i] = x;
  }
  const out = raw.slice(0, count);
  for (let i = 0; i < seam; i += 1) {
    const k = i / seam;
    out[i] = raw[i] * Math.sqrt(k) + raw[count + i] * Math.sqrt(1 - k);
  }
  let peak = 1e-6;
  for (const x of out) peak = Math.max(peak, Math.abs(x));
  return out.map((x) => x / peak * 0.7);
}

export const RECIPES = {
  // Disparos: chasquido, estallido, cuerpo, golpe grave, mecánica y cola seca. La sala pone el resto.
  shotSidearm: { drive: 2.2, level: 0.80, layers: [
    noise({ last: 0.005, gain: 1.3, high: 3800 }), noise({ last: 0.075, gain: 1.1, low: [11000, 1300] }),
    noise({ last: 0.11, gain: 0.6, band: [900, 0.8] }), tone({ last: 0.10, gain: 0.85, from: 230, to: 72 }),
    metal({ at: 0.024, last: 0.05, gain: 0.20, modes: [2650, 4110, 5870, 8300] }),
    metal({ at: 0.055, last: 0.06, gain: 0.16, modes: [2090, 3480, 5120, 7400] }),
    noise({ at: 0.012, last: 0.30, gain: 0.10, low: [3200, 420] }),
  ] },
  shotCarbine: { drive: 2.6, level: 0.86, layers: [
    noise({ last: 0.005, gain: 1.4, high: 3400 }), noise({ last: 0.115, gain: 1.1, low: [9000, 750] }),
    noise({ last: 0.17, gain: 0.6, band: [520, 0.7] }), tone({ last: 0.14, gain: 1.0, from: 175, to: 50 }),
    metal({ at: 0.030, last: 0.05, gain: 0.18, modes: [2350, 3710, 5230, 7900] }),
    metal({ at: 0.063, last: 0.06, gain: 0.14, modes: [1890, 3120, 4680, 6900] }),
    noise({ at: 0.012, last: 0.42, gain: 0.13, low: [2600, 340] }),
  ] },
  shotShotgun: { drive: 3.0, level: 0.95, layers: [
    noise({ last: 0.006, gain: 1.4, high: 2600 }), noise({ last: 0.21, gain: 1.3, low: [7200, 380] }),
    noise({ last: 0.28, gain: 0.8, band: [310, 0.6] }), tone({ last: 0.30, gain: 1.4, from: 128, to: 36 }),
    noise({ at: 0.016, last: 0.70, gain: 0.18, low: [2100, 240] }),
  ] },
  enemyShot: { drive: 1.8, level: 0.70, layers: [
    noise({ last: 0.035, gain: 0.7, high: 1900 }),
    tone({ last: 0.17, gain: 0.7, from: 1450, to: 230, fm: [1.51, 2.4] }),
    tone({ last: 0.10, gain: 0.7, from: 170, to: 62 }), noise({ last: 0.24, gain: 0.16, band: [1300, 0.8] }),
  ] },
  windup: { level: 0.46, layers: [
    tone({ last: 0.60, gain: 0.6, attack: 0.16, from: 270, to: 940, fm: [2.0, 0.8] }),
    noise({ last: 0.5, gain: 0.12, attack: 0.18, band: [3100, 3] }),
  ] },
  // Confirmaciones de impacto: chapa sorda en el cuerpo, campanazo agudo en la cabeza.
  hit: { drive: 1.5, level: 0.50, layers: [
    noise({ last: 0.018, gain: 0.7, band: [1900, 1.1] }),
    metal({ last: 0.10, gain: 0.8, modes: [820, 1430, 2210, 3350] }),
    tone({ last: 0.06, gain: 0.6, from: 250, to: 120 }),
  ] },
  headshot: { drive: 1.4, level: 0.62, layers: [
    noise({ last: 0.012, gain: 0.8, high: 3000 }), metal({ last: 0.30, gain: 0.9, modes: [1760, 2655, 3990, 5310] }),
    tone({ last: 0.07, gain: 0.6, from: 320, to: 140 }),
  ] },
  kill: { drive: 1.8, level: 0.72, layers: [
    noise({ last: 0.34, gain: 0.7, low: [3000, 200] }),
    tone({ last: 0.55, gain: 0.55, from: 620, to: 48, fm: [0.5, 2.2] }),
    metal({ at: 0.07, last: 0.32, gain: 0.8, modes: [310, 640, 1170, 1890, 2870] }),
    metal({ at: 0.24, last: 0.30, gain: 0.5, modes: [265, 555, 1010, 1660] }),
  ] },
  damage: { drive: 1.6, level: 0.74, layers: [
    tone({ last: 0.26, gain: 1.0, from: 125, to: 44 }), noise({ last: 0.20, gain: 0.7, low: [1100, 160] }),
    metal({ last: 0.05, gain: 0.2, modes: [980, 1720] }),
  ] },
  impact: { drive: 1.3, level: 0.42, layers: [
    noise({ last: 0.07, gain: 1.0, low: [3600, 420] }),
    noise({ at: 0.012, last: 0.15, gain: 0.22, attack: 0.008, high: 2100 }),
    tone({ last: 0.05, gain: 0.4, from: 210, to: 95 }),
  ] },
  ricochet: { level: 0.34, layers: [
    noise({ last: 0.02, gain: 0.6, high: 2400 }),
    tone({ last: 0.34, gain: 0.5, attack: 0.004, from: 3400, to: 980, fm: [1.03, 0.9] }),
  ] },
  // Recarga por etapas, a la par de la animación (reloadPose).
  reload: { level: 0.26, layers: [
    noise({ last: 0.16, gain: 0.7, attack: 0.03, band: [850, 0.6] }),
    metal({ at: 0.04, last: 0.03, gain: 0.25, modes: [2100, 3650] }),
  ] },
  magOut: { drive: 1.3, level: 0.46, layers: [
    metal({ last: 0.05, gain: 0.7, modes: [1480, 2950, 4300] }),
    noise({ at: 0.015, last: 0.11, gain: 0.5, attack: 0.01, band: [2500, 1.3] }),
    tone({ at: 0.03, last: 0.06, gain: 0.4, from: 210, to: 120 }),
  ] },
  magIn: { drive: 1.6, level: 0.60, layers: [
    noise({ last: 0.05, gain: 0.5, band: [1500, 1.1] }), tone({ at: 0.012, last: 0.09, gain: 0.9, from: 190, to: 78 }),
    metal({ at: 0.014, last: 0.09, gain: 0.7, modes: [1210, 2380, 3560, 5150] }),
  ] },
  boltBack: { drive: 1.3, level: 0.48, layers: [
    noise({ last: 0.09, gain: 0.5, attack: 0.012, band: [3100, 1.8] }),
    metal({ at: 0.05, last: 0.07, gain: 0.7, modes: [1900, 3300, 5100] }),
  ] },
  boltForward: { drive: 1.7, level: 0.62, layers: [
    noise({ last: 0.03, gain: 0.6, high: 2300 }), metal({ last: 0.11, gain: 0.9, modes: [1500, 2700, 4100, 6300] }),
    tone({ last: 0.06, gain: 0.6, from: 240, to: 105 }),
  ] },
  shell: { drive: 1.3, level: 0.44, layers: [
    noise({ last: 0.04, gain: 0.6, band: [1900, 1.8] }),
    metal({ at: 0.018, last: 0.05, gain: 0.6, modes: [2200, 3900, 5600] }),
    tone({ at: 0.016, last: 0.04, gain: 0.5, from: 290, to: 170 }),
  ] },
  reloadEnd: { level: 0.22, layers: [metal({ last: 0.05, gain: 0.7, modes: [2400, 4050] })] },
  empty: {
    level: 0.42,
    layers: [
      metal({ last: 0.03, gain: 0.9, modes: [2850, 4400, 6700] }), tone({ last: 0.02, gain: 0.3, from: 420, to: 260 }),
    ],
  },
  equip: { level: 0.34, layers: [
    noise({ last: 0.20, gain: 0.7, attack: 0.05, band: [780, 0.6] }),
    metal({ at: 0.13, last: 0.05, gain: 0.4, modes: [1750, 3100, 4700] }),
  ] },
  casing: { level: 0.20, layers: [
    metal({ last: 0.06, gain: 0.8, modes: [4200, 6150, 8300] }),
    metal({ at: 0.10, last: 0.05, gain: 0.5, modes: [4550, 6500, 8800] }),
    metal({ at: 0.17, last: 0.04, gain: 0.3, modes: [4350, 6300] }),
  ] },
  // Cuerpos en movimiento.
  footstep: { drive: 1.2, level: 0.34, layers: [
    noise({ last: 0.08, gain: 0.9, attack: 0.002, low: [1500, 260] }),
    tone({ last: 0.07, gain: 0.7, from: 105, to: 54 }),
    noise({ at: 0.014, last: 0.06, gain: 0.12, attack: 0.006, high: 2600 }),
  ] },
  land: { drive: 1.5, level: 0.60, layers: [
    tone({ last: 0.18, gain: 1.0, from: 98, to: 38 }), noise({ last: 0.15, gain: 0.8, low: [1300, 170] }),
    metal({ at: 0.03, last: 0.07, gain: 0.18, modes: [1650, 2900, 4400] }),
  ] },
  jump: { level: 0.24, layers: [noise({ last: 0.17, gain: 0.8, attack: 0.03, band: [620, 0.6] })] },
  robotStep: { drive: 1.4, level: 0.56, layers: [
    metal({ last: 0.09, gain: 0.7, modes: [415, 905, 1540, 2480] }), tone({ last: 0.08, gain: 0.8, from: 140, to: 62 }),
    tone({ last: 0.16, gain: 0.10, attack: 0.03, from: 330, to: 460, fm: [3, 0.6] }),
  ] },
  // Interfaz y avisos: tonos limpios, sin sala.
  node: { level: 0.42, layers: [
    tone({ last: 0.45, gain: 0.6, attack: 0.006, from: 660, to: 660 }),
    tone({ at: 0.11, last: 0.70, gain: 0.6, attack: 0.006, from: 990, to: 990 }),
    tone({ at: 0.11, last: 0.5, gain: 0.15, attack: 0.006, from: 1980, to: 1980 }),
  ] },
  wave: { drive: 1.6, level: 0.42, layers: [
    ...[0, 0.30].flatMap((at) => [
      tone({ at, last: 0.40, gain: 0.7, attack: 0.02, from: 220, to: 214, fm: [2, 1.6] }),
      tone({ at, last: 0.40, gain: 0.5, attack: 0.02, from: 277, to: 270, fm: [1, 1.2] }),
    ]),
  ] },
  step: { level: 0.32, layers: [
    tone({ last: 0.25, gain: 0.6, attack: 0.004, from: 740, to: 740 }),
    tone({ at: 0.07, last: 0.38, gain: 0.6, attack: 0.004, from: 988, to: 988 }),
  ] },
  ui: { level: 0.20, layers: [metal({ last: 0.025, gain: 0.7, modes: [1650, 2480] })] },
  win: {
    level: 0.42,
    layers: [523.25, 659.25, 783.99, 1046.5].map(
      (f, i) => tone({ at: i * 0.13, last: 0.9, gain: 0.5, attack: 0.01, from: f, to: f })),
  },
  lose: {
    level: 0.42,
    layers: [392, 311.13, 233.08].map(
      (f, i) => tone({ at: i * 0.2, last: 0.95, gain: 0.55, attack: 0.02, from: f, to: f * 0.97, fm: [1, 0.35] })),
  },
} as const satisfies Record<string, Recipe>;

export type SoundName = keyof typeof RECIPES;
export const SOUND_NAMES = Object.keys(RECIPES) as SoundName[];

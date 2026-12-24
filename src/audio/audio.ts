/**
 * Mezcla y reproducción. Todo se sintetiza al desbloquear el audio (`synth.ts`): sin archivos, sin descargas
 * y sin licencias. Cada sonido tiene variantes, los del mundo se ubican en el espacio y comparten la reverb
 * de la sala. El contexto se crea recién con un gesto, como exigen los navegadores.
 */
import type { ThemeName } from '../world/map';
import { RECIPES, render, renderBed, roomImpulse, SOUND_NAMES, type Bed, type SoundName } from './synth';

export type { SoundName } from './synth';

export interface Point { x: number; y: number; z: number }

export interface PlayOptions {
  /** Dónde suena. Sin posición, va al centro: arma propia, avisos, interfaz. */
  at?: Point;
  gain?: number;
  /** Segundos de espera. */
  delay?: number;
}

/** Sonidos del canal de interfaz; el resto va al canal de efectos. */
const UI_SOUNDS: ReadonlySet<SoundName> = new Set<SoundName>(['ui', 'step']);
/** Sin reverb: avisos que no ocurren en la sala. */
const DRY: ReadonlySet<SoundName> = new Set<SoundName>(
  ['ui', 'step', 'node', 'wave', 'win', 'lose', 'hit', 'headshot', 'damage']);
/** Lo primero que se corta si se juntan muchas voces. */
const MINOR: ReadonlySet<SoundName> = new Set<SoundName>(
  ['footstep', 'robotStep', 'casing', 'impact', 'ricochet', 'jump']);
const MAX_VOICES = 30;
const MINOR_VOICES = 18;

const MIN_GAP_MS: Partial<Record<SoundName, number>> = {
  shotSidearm: 40, shotCarbine: 28, shotShotgun: 60, hit: 25, headshot: 40, enemyShot: 45, ui: 60, impact: 18,
  robotStep: 30,
};

/** Cuántas versiones de cada sonido. La repetición exacta es lo que delata a un sonido sintético. */
const VARIANTS: Partial<Record<SoundName, number>> = {
  shotCarbine: 5, shotSidearm: 4, shotShotgun: 3, enemyShot: 3, hit: 4, headshot: 2, kill: 3, impact: 4, ricochet: 3,
  footstep: 6, robotStep: 5, casing: 3, windup: 2, damage: 2,
};

interface Room { seconds: number; brightness: number; wet: number; bed: Bed; level: number }
interface RoomSound { theme: ThemeName; impulse: AudioBuffer; loop: AudioBuffer }

/** Tamaño y tono de cada sala: el hangar resuena, la planta de frío más, los pasillos de racks casi nada. */
const ROOMS: Record<ThemeName, Room> = {
  control: { seconds: 1.3, brightness: 5200, wet: 0.36, level: 0.10,
    bed: { hum: [50, 100, 150], humGain: 0.05, air: [380, 0.5], airGain: 0.9, rumble: 1.5 } },
  cryo: { seconds: 1.9, brightness: 6400, wet: 0.44, level: 0.13,
    bed: { hum: [60, 120], humGain: 0.04, air: [1250, 0.45], airGain: 1.1, rumble: 2.0 } },
  archive: { seconds: 0.75, brightness: 3600, wet: 0.26, level: 0.11,
    bed: { hum: [118, 237, 355], humGain: 0.05, air: [880, 0.8], airGain: 1.0, rumble: 0.7 } },
};
const BED_SECONDS = 8;
/** Trabajo de síntesis por turno, en milisegundos: nunca llega a trabar un cuadro. */
const SLICE_MS = 5;
const OPEN = 20_000;

export class AudioManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private uiBus: GainNode | null = null;
  private muffle: BiquadFilterNode | null = null;
  private reverb: ConvolverNode | null = null;
  private wet: GainNode | null = null;
  private bed: { source: AudioBufferSourceNode; gain: GainNode } | null = null;
  private room: ThemeName | null = null;
  private roomSound: RoomSound | null = null;
  private readonly buffers = new Map<SoundName, AudioBuffer[]>();
  private readonly turn = new Map<SoundName, number>();
  private readonly lastPlayed = new Map<SoundName, number>();
  private voices = 0;
  private sfxLevel = 1;
  private uiLevel = 1;
  private enabled = true;
  private volume = 0.7;
  private health = 1;

  get ready(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.glide(this.master?.gain, enabled ? this.volume : 0);
  }

  setVolume(volume: number): void {
    this.volume = Math.min(1, Math.max(0, volume));
    if (this.enabled) this.glide(this.master?.gain, this.volume);
  }

  setChannelVolumes(sfx: number, ui: number): void {
    this.sfxLevel = Math.min(1, Math.max(0, sfx));
    this.uiLevel = Math.min(1, Math.max(0, ui));
    this.glide(this.sfxBus?.gain, this.sfxLevel);
    this.glide(this.uiBus?.gain, this.uiLevel);
  }

  private glide(param: AudioParam | undefined, value: number, seconds = 0.02): void {
    if (param && this.ctx) param.setTargetAtTime(value, this.ctx.currentTime, seconds);
  }

  /** Must be called from a user gesture. Safe to call repeatedly. */
  unlock(): void {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      try {
        this.ctx = new Ctor();
      } catch {
        return;
      }
      this.wire(this.ctx);
      this.prepare();
      if (this.room) this.enterRoom(this.room);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  /** Efectos: directo y reverb se suman, pasan por el filtro de vida baja y un limitador. La interfaz va aparte. */
  private wire(ctx: AudioContext): void {
    const gain = (value: number, to: AudioNode): GainNode => {
      const node = ctx.createGain();
      node.gain.value = value;
      node.connect(to);
      return node;
    };
    this.master = gain(this.enabled ? this.volume : 0, ctx.destination);
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.16;
    limiter.connect(this.master);
    this.muffle = ctx.createBiquadFilter();
    this.muffle.type = 'lowpass';
    this.muffle.frequency.value = OPEN;
    this.muffle.connect(limiter);
    this.sfxBus = gain(this.sfxLevel, this.muffle);
    this.uiBus = gain(this.uiLevel, this.master);
    this.wet = gain(0, this.sfxBus);
    this.reverb = ctx.createConvolver();
    this.reverb.connect(this.wet);
  }

  /** Sintetiza por tandas cortas, empezando por lo que suena primero. */
  private prepare(): void {
    const queue = SOUND_NAMES.flatMap(
      (name) => Array.from({ length: VARIANTS[name] ?? 1 }, (_, i) => [name, i] as const))
      .sort((a, b) => a[1] - b[1]);
    const work = (): void => {
      const until = performance.now() + SLICE_MS;
      while (queue.length && this.ctx && performance.now() < until) {
        const [name, variant] = queue.shift()!;
        if ((this.buffers.get(name)?.length ?? 0) <= variant) this.synthesize(name, variant);
      }
      if (queue.length && this.ctx) setTimeout(work, 12);
    };
    setTimeout(work, 0);
  }

  private synthesize(name: SoundName, variant: number): void {
    const ctx = this.ctx!;
    const data = render(RECIPES[name], ctx.sampleRate, SOUND_NAMES.indexOf(name) * 101 + variant * 7919 + 1);
    const buffer = ctx.createBuffer(1, data.length, ctx.sampleRate);
    buffer.getChannelData(0).set(data);
    this.buffers.set(name, [...(this.buffers.get(name) ?? []), buffer]);
  }

  /** Reverb y ambiente de la sala. Se puede llamar antes de desbloquear: se aplica al crear el contexto. */
  enterRoom(theme: ThemeName): void {
    this.room = theme;
    const ctx = this.ctx;
    if (!ctx || !this.reverb || !this.sfxBus) return;
    this.stopBed();
    const room = ROOMS[theme];
    if (this.roomSound?.theme !== theme) this.roomSound = this.renderRoom(ctx, theme);
    const { impulse, loop } = this.roomSound;
    this.reverb.buffer = impulse;
    this.glide(this.wet?.gain, room.wet);
    const source = ctx.createBufferSource(), gain = ctx.createGain();
    source.buffer = loop;
    source.loop = true;
    gain.gain.value = 0;
    source.connect(gain).connect(this.sfxBus);
    source.start();
    this.glide(gain.gain, room.level, 0.8);
    this.bed = { source, gain };
  }

  /** Sintetizar una sala bloquea unos 50 ms: reiniciar el mismo sector reutiliza la última. */
  private renderRoom(ctx: AudioContext, theme: ThemeName): RoomSound {
    const room = ROOMS[theme], rate = ctx.sampleRate;
    const [left, right] = roomImpulse(rate, room.seconds, room.brightness, 31);
    const impulse = ctx.createBuffer(2, left.length, rate);
    impulse.getChannelData(0).set(left);
    impulse.getChannelData(1).set(right);
    const loop = ctx.createBuffer(2, Math.floor(rate * BED_SECONDS), rate);
    for (const side of [0, 1]) loop.getChannelData(side).set(renderBed(room.bed, rate, BED_SECONDS, 11 + side));
    return { theme, impulse, loop };
  }

  leaveRoom(): void {
    this.room = null;
    this.stopBed();
    this.setHealth(1);
  }

  private stopBed(): void {
    this.bed?.source.stop();
    this.bed?.gain.disconnect();
    this.bed = null;
  }

  suspend(): void {
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend();
  }

  resume(): void {
    if (this.ctx && this.ctx.state === 'suspended' && this.enabled) void this.ctx.resume();
  }

  /** Oído del jugador: posición y hacia dónde mira. */
  listen(at: Point, yaw: number, pitch: number): void {
    const ear = this.ctx?.listener;
    if (!ear) return;
    const flat = Math.cos(pitch), forward = [-Math.sin(yaw) * flat, Math.sin(pitch), -Math.cos(yaw) * flat] as const;
    if (ear.positionX) {
      ear.positionX.value = at.x;
      ear.positionY.value = at.y;
      ear.positionZ.value = at.z;
      [ear.forwardX.value, ear.forwardY.value, ear.forwardZ.value] = forward;
    } else {
      // Safari anterior a 14.1.
      ear.setPosition(at.x, at.y, at.z);
      ear.setOrientation(...forward, 0, 1, 0);
    }
  }

  /** Con poca vida el mundo se oye apagado. `ratio` va de 0 a 1. */
  setHealth(ratio: number): void {
    const near = Math.round(Math.min(1, Math.max(0, ratio) / 0.34) * 20) / 20;
    if (near === this.health) return;
    this.health = near;
    this.glide(this.muffle?.frequency, near >= 1 ? OPEN : 1100 * (OPEN / 1100) ** (near * 0.72), 0.12);
  }

  private throttled(name: SoundName): boolean {
    const gap = MIN_GAP_MS[name];
    if (!gap) return false;
    const now = performance.now();
    if (now - (this.lastPlayed.get(name) ?? -Infinity) < gap) return true;
    this.lastPlayed.set(name, now);
    return false;
  }

  play(name: SoundName, { at, gain = 1, delay = 0 }: PlayOptions = {}): void {
    const { ctx, sfxBus, uiBus } = this;
    if (!this.enabled || !ctx || !sfxBus || !uiBus || ctx.state !== 'running') return;
    if (this.voices >= (MINOR.has(name) ? MINOR_VOICES : MAX_VOICES) || this.throttled(name)) return;
    if (!this.buffers.has(name)) this.synthesize(name, 0);
    const options = this.buffers.get(name)!, turn = (this.turn.get(name) ?? -1) + 1;
    this.turn.set(name, turn);

    const source = ctx.createBufferSource(), level = ctx.createGain();
    source.buffer = options[turn % options.length];
    source.playbackRate.value = UI_SOUNDS.has(name) || DRY.has(name) ? 1 : 0.97 + Math.random() * 0.06;
    level.gain.value = gain;
    source.connect(level);
    const nodes: AudioNode[] = [source, level];
    let out: AudioNode = level;
    if (at) {
      const place = ctx.createPanner();
      place.panningModel = 'equalpower';
      place.distanceModel = 'inverse';
      place.refDistance = 4;
      place.rolloffFactor = 1.1;
      place.maxDistance = 70;
      if (place.positionX) {
        place.positionX.value = at.x;
        place.positionY.value = at.y;
        place.positionZ.value = at.z;
      } else place.setPosition(at.x, at.y, at.z);
      out = level.connect(place);
      nodes.push(place);
    }
    out.connect(UI_SOUNDS.has(name) ? uiBus : sfxBus);
    if (this.reverb?.buffer && !DRY.has(name)) out.connect(this.reverb);
    this.voices += 1;
    source.onended = () => {
      this.voices -= 1;
      for (const node of nodes) node.disconnect();
    };
    source.start(ctx.currentTime + delay);
  }

  dispose(): void {
    this.stopBed();
    void this.ctx?.close();
    this.ctx = this.master = this.sfxBus = this.uiBus = this.muffle = this.reverb = this.wet = null;
    this.buffers.clear();
  }
}

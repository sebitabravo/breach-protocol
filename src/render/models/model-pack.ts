/**
 * Mallas horneadas en Blender (`art/blender`). Viajan incrustadas en el chunk del renderer:
 * construir un robot o un arma sigue siendo síncrono y no pide archivos.
 *
 * El orden de los bloques y sus diferencias los define `art/blender/export.py`.
 */
export interface PackIndex {
  readonly materials: readonly {
    readonly name: string;
    /** RGB lineal. */
    readonly color: readonly number[];
    readonly roughness: number;
    readonly metalness: number;
    readonly glow: boolean;
  }[];
  readonly meshes: readonly {
    readonly name: string;
    readonly vertices: number;
    readonly indices: number;
    readonly min: readonly number[];
    /** Paso de cuantización en metros. */
    readonly grid: number;
    readonly offset: number;
  }[];
}

export interface ModelMesh {
  readonly position: Float32Array;
  readonly uv: Float32Array;
  readonly normal: Float32Array;
  /** Color liso del material: lo que se ve hasta que llega el atlas. */
  readonly color: Float32Array;
  /** Rugosidad y metalicidad por vértice, también hasta que llega el atlas. */
  readonly finish: Float32Array;
  /** Oclusión entre piezas, de 0 a 1. */
  readonly shade: Float32Array;
  /** Parte del robot, zona del arma o acabado del mundo, según la familia. */
  readonly tag: Uint8Array;
  readonly glow: Uint8Array;
  readonly index: Uint16Array;
}

const UV_STEPS = 8191;

function decode(source: string): Uint8Array {
  const text = atob(source.slice(source.indexOf(',') + 1));
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i);
  return bytes;
}

export class ModelPack {
  private bytes: Uint8Array | null = null;

  constructor(private readonly source: string, private readonly index: PackIndex) {}

  get names(): string[] {
    return this.index.meshes.map((mesh) => mesh.name);
  }

  mesh(name: string): ModelMesh {
    const meta = this.index.meshes.find((mesh) => mesh.name === name);
    if (!meta) throw new Error(`modelo inexistente: ${name}`);
    const bytes = this.bytes ??= decode(this.source);
    const count = meta.vertices;
    let at = meta.offset;

    const deltas = (out: Float32Array, stride: number, axis: number, base: number, step: number): void => {
      let value = 0;
      for (let i = 0; i < count; i += 1) {
        const zigzag = bytes[at + i] | (bytes[at + count + i] << 8);
        value += (zigzag & 1) === 0 ? zigzag >> 1 : -((zigzag + 1) >> 1);
        out[i * stride + axis] = base + value * step;
      }
      at += count * 2;
    };
    const position = new Float32Array(count * 3), normal = new Float32Array(count * 3);
    const uv = new Float32Array(count * 2);
    for (let axis = 0; axis < 3; axis += 1) deltas(position, 3, axis, meta.min[axis], meta.grid);
    for (let axis = 0; axis < 2; axis += 1) deltas(uv, 2, axis, 0, 1 / UV_STEPS);
    for (let axis = 0; axis < 3; axis += 1, at += count) {
      for (let i = 0; i < count; i += 1) normal[i * 3 + axis] = (bytes[at + i] << 24) >> 24;
    }
    const take = (): Uint8Array => bytes.slice(at, at += count);
    const material = take(), occlusion = take(), tag = take();

    const color = new Float32Array(count * 3), finish = new Float32Array(count * 2);
    const shade = new Float32Array(count), glow = new Uint8Array(count);
    for (let i = 0; i < count; i += 1) {
      const scale = 1 / Math.hypot(normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]);
      const paint = this.index.materials[material[i]];
      for (let axis = 0; axis < 3; axis += 1) {
        normal[i * 3 + axis] *= scale;
        color[i * 3 + axis] = paint.color[axis];
      }
      finish[i * 2] = paint.roughness;
      finish[i * 2 + 1] = paint.metalness;
      shade[i] = occlusion[i] / 255;
      glow[i] = Number(paint.glow);
    }
    const index = new Uint16Array(meta.indices);
    let top = 0;
    for (let i = 0; i < index.length; i += 1) {
      const value = top - (bytes[at + i] | (bytes[at + index.length + i] << 8));
      index[i] = value;
      if (value === top) top += 1;
    }
    return { position, uv, normal, color, finish, shade, tag, glow, index };
  }
}

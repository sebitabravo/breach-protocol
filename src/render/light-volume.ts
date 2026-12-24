/**
 * Luz horneada del sector (`art/blender/light.py`): una grilla de sondas con la irradiancia que llega por
 * cada sentido de cada eje. Trae lo que las luces en vivo no calculan: el aporte de las luminarias, los
 * rebotes y la penumbra detrás de los muebles. Los materiales la muestrean por píxel; el arma, en la CPU.
 */
import * as THREE from 'three';
import index from './models/light.json';

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];

/** Sentidos en el orden del archivo. */
export const SIDE = { posX: 0, negX: 1, posY: 2, negY: 3, posZ: 4, negZ: 5 } as const;
const SIDES = 6;

const black = new THREE.Data3DTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, 1);
black.needsUpdate = true;

/** Compartidos por todos los materiales: cambiar de sector no recompila nada. */
const uniforms = {
  uLight: { value: black },
  uLightMin: { value: new THREE.Vector3() },
  uLightCells: { value: new THREE.Vector3(1, 1, 1) },
  uLightCell: { value: 1 },
  /** Pico de irradiancia por cuánto de la luz horneada ya entró. 0 mientras no hay archivo. */
  uLightGain: { value: 0 },
};

const PARS = /* glsl */ `
uniform sampler3D uLight;
uniform vec3 uLightMin;
uniform vec3 uLightCells;
uniform float uLightCell;
uniform float uLightGain;
vec3 bakedSide(vec3 cell, float side) {
  // Medio texel de margen: el filtro no puede mezclar un sentido con el siguiente.
  vec3 at = clamp(cell, vec3(0.5), uLightCells - 0.5);
  at.z += side * uLightCells.z;
  vec3 code = texture(uLight, at / vec3(uLightCells.xy, uLightCells.z * 6.0)).rgb;
  return code * code;
}
vec3 bakedIrradiance(vec3 world, vec3 n) {
  if (uLightGain <= 0.0) return vec3(0.0);
  vec3 cell = (world + n * 0.4 * uLightCell - uLightMin) / uLightCell;
  vec3 w = n * n;
  return uLightGain * (w.x * bakedSide(cell, n.x < 0.0 ? 1.0 : 0.0)
    + w.y * bakedSide(cell, n.y < 0.0 ? 3.0 : 2.0) + w.z * bakedSide(cell, n.z < 0.0 ? 5.0 : 4.0));
}
`;

const APPLY = /* glsl */ `
#if defined( RE_IndirectDiffuse )
  irradiance += bakedIrradiance(cameraPosition + (vec4(geometryPosition, 0.0) * viewMatrix).xyz,
    inverseTransformDirection(geometryNormal, viewMatrix));
#endif
#include <lights_fragment_maps>`;

/** Suma la luz horneada a un material estándar. Se puede encadenar con otros parches. */
export function receiveBakedLight(shader: Shader): void {
  Object.assign(shader.uniforms, uniforms);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${PARS}`)
    .replace('#include <lights_fragment_maps>', APPLY);
}

interface Baked {
  texture: THREE.Data3DTexture;
  codes: Uint8Array;
}

/** Cuánto pesa la luz horneada frente a la clave en vivo. Fijado mirando las tres salas. */
const STRENGTH = 2.3;
/** Segundos que tarda en entrar la luz horneada cuando llega con la partida en marcha. */
const FADE = 0.8;

/** Posición en la grilla sin salirse de sus celdas. */
const inside = (v: number, cells: number): number => Math.max(0, Math.min(cells - 1, v));

async function unpack(response: Response): Promise<Uint8Array> {
  const stream = response.body!.pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export class LightVolume {
  private readonly cache = new Map<number, Promise<Baked | null>>();
  private readonly owned: THREE.Texture[] = [];
  private active: Baked | null = null;
  private sector = -1;
  private share = 0;
  private disposed = false;

  /** Cuánto de la luz horneada está puesta, de 0 a 1. Las luces de relleno en vivo bajan con ella. */
  get amount(): number {
    return this.share;
  }

  /** Cambia de sector: apaga lo anterior y pide el archivo del nuevo si hace falta. */
  setSector(sector: number, fetchFile: ((url: string) => Promise<Response>) | null = null): void {
    if (sector !== this.sector) {
      this.sector = sector;
      this.active = null;
      this.share = 0;
      uniforms.uLightGain.value = 0;
      uniforms.uLight.value = black;
    }
    if (!fetchFile || !index[sector] || typeof DecompressionStream === 'undefined') return;
    let pending = this.cache.get(sector);
    if (!pending) this.cache.set(sector, pending = this.load(sector, fetchFile));
    void pending.then((baked) => { if (baked && this.sector === sector && !this.disposed) this.use(baked); });
  }

  private async load(sector: number, fetchFile: (url: string) => Promise<Response>): Promise<Baked | null> {
    try {
      const response = await fetchFile(
        `${import.meta.env.BASE_URL}assets/light/sector-${sector}.lv?v=${index[sector].version}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const codes = await unpack(response);
      const [w, h, d] = index[sector].cells;
      if (codes.length !== w * h * d * SIDES * 3) throw new Error(`tamaño inesperado: ${codes.length}`);
      const texels = new Uint8Array(w * h * d * SIDES * 4).fill(255);
      for (let from = 0, to = 0; from < codes.length; from += 3, to += 4) {
        texels[to] = codes[from];
        texels[to + 1] = codes[from + 1];
        texels[to + 2] = codes[from + 2];
      }
      const texture = new THREE.Data3DTexture(texels, w, h, d * SIDES);
      texture.minFilter = texture.magFilter = THREE.LinearFilter;
      texture.needsUpdate = true;
      this.owned.push(texture);
      return { texture, codes };
    } catch (error) {
      if (!this.disposed) console.warn(`Luz del sector ${sector}: usando solo luces en vivo`, error);
      return null;
    }
  }

  private use(baked: Baked): void {
    if (this.active === baked) return;
    this.active = baked;
    const { min, cells, cell } = index[this.sector];
    uniforms.uLight.value = baked.texture;
    uniforms.uLightMin.value.fromArray(min);
    uniforms.uLightCells.value.fromArray(cells);
    uniforms.uLightCell.value = cell;
  }

  update(dt: number): void {
    if (!this.active || this.share === 1) return;
    this.share = this.share + dt / FADE > 0.999 ? 1 : this.share + dt / FADE;
    uniforms.uLightGain.value = index[this.sector].peak * STRENGTH * this.share;
  }

  /** Irradiancia en un punto para los seis sentidos (RGB seguido). Devuelve falso si no hay luz horneada. */
  sample(at: THREE.Vector3, out: Float32Array): boolean {
    if (!this.active) return false;
    const { min, cells: [w, h, d], cell, peak } = index[this.sector], { codes } = this.active;
    // Corre en cada cuadro: coordenadas sueltas en vez de listas, para no dejar basura.
    const nx = inside((at.x - min[0]) / cell - 0.5, w), x0 = Math.floor(nx), fx = nx - x0;
    const ny = inside((at.y - min[1]) / cell - 0.5, h), y0 = Math.floor(ny), fy = ny - y0;
    const nz = inside((at.z - min[2]) / cell - 0.5, d), z0 = Math.floor(nz), fz = nz - z0;
    out.fill(0);
    for (let corner = 0; corner < 8; corner += 1) {
      const sx = corner & 1, sy = (corner >> 1) & 1, sz = corner >> 2;
      const weight = (sx ? fx : 1 - fx) * (sy ? fy : 1 - fy) * (sz ? fz : 1 - fz);
      if (weight === 0) continue;
      const x = Math.min(w - 1, x0 + sx), y = Math.min(h - 1, y0 + sy), z = Math.min(d - 1, z0 + sz);
      for (let side = 0; side < SIDES; side += 1) {
        const texel = (((side * d + z) * h + y) * w + x) * 3;
        for (let c = 0; c < 3; c += 1) out[side * 3 + c] += weight * (codes[texel + c] / 255) ** 2 * peak;
      }
    }
    return true;
  }

  dispose(): void {
    this.disposed = true;
    this.setSector(-1);
    for (const texture of this.owned) texture.dispose();
    this.owned.length = 0;
    this.cache.clear();
  }
}

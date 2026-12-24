/**
 * Material de las mallas de Blender. Sirve antes y después de que llegue el atlas: sin mapas usa el
 * color y el acabado por vértice; con mapas, el horneado (color, normales, ORM).
 */
import * as THREE from 'three';
import { isPhone } from '../../core/landscape';
import versions from './atlas.json';

export type ModelFamily = 'robots' | 'weapons' | 'props';

export interface ModelMaps {
  readonly color: THREE.Texture;
  readonly normal: THREE.Texture;
  /** R oclusión fina, G rugosidad, B metalicidad. */
  readonly orm: THREE.Texture;
}

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];

/** Cuánto apaga la oclusión a la luz directa: estas mallas no se proyectan sombra a sí mismas. */
const DIRECT_OCCLUSION = 0.55;

export function patchModelShader(shader: Shader): void {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>
attribute vec2 aFinish;
attribute float aShade;
varying vec2 vFinish;
varying float vShade;`)
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFinish = aFinish;\nvShade = aShade;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec2 vFinish;\nvarying float vShade;')
    .replace('#include <color_fragment>', `#ifndef USE_MAP
  diffuseColor.rgb *= vColor;
#endif`)
    .replace('#include <roughnessmap_fragment>', `#ifdef USE_ROUGHNESSMAP
  float roughnessFactor = texture2D( roughnessMap, vRoughnessMapUv ).g;
#else
  float roughnessFactor = vFinish.x;
#endif`)
    .replace('#include <metalnessmap_fragment>', `#ifdef USE_METALNESSMAP
  float metalnessFactor = texture2D( metalnessMap, vMetalnessMapUv ).b;
#else
  float metalnessFactor = vFinish.y;
#endif`)
    .replace('#include <aomap_fragment>', `float ambientOcclusion = vShade;
#ifdef USE_AOMAP
  ambientOcclusion *= texture2D( aoMap, vAoMapUv ).r;
#endif
  reflectedLight.indirectDiffuse *= ambientOcclusion;
#if defined( USE_ENVMAP ) && defined( STANDARD )
  float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
  reflectedLight.indirectSpecular *= computeSpecularOcclusion( dotNV, ambientOcclusion, material.roughness );
#endif
  float contact = mix( 1.0, ambientOcclusion, ${DIRECT_OCCLUSION} );
  reflectedLight.directDiffuse *= contact;
  reflectedLight.directSpecular *= contact;`);
}

export function applyModelMaps(material: THREE.MeshStandardMaterial, maps: ModelMaps): void {
  // Los tres canales del ORM leen el mismo juego de UV que el color.
  maps.orm.channel = 0;
  material.map = maps.color;
  material.normalMap = maps.normal;
  material.aoMap = material.roughnessMap = material.metalnessMap = maps.orm;
  material.needsUpdate = true;
}

/** Lado máximo de un atlas en un teléfono. A 2048 las tres familias suman unos 120 MB de video; a 1024, 40. */
const PHONE_ATLAS = 1024;

/** Pantalla táctil chica: menos memoria, y menos píxeles donde notar la diferencia. */
export function wantsCompactAtlas(): boolean {
  return typeof window !== 'undefined' && isPhone({
    coarse: window.matchMedia('(pointer: coarse)').matches,
    shortSide: Math.min(window.screen.width, window.screen.height),
  });
}

async function loadImage(url: string, compact: boolean): Promise<THREE.Texture> {
  if (compact && typeof createImageBitmap === 'function') {
    try {
      const blob = await (await fetch(url)).blob();
      const options = { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' } as const;
      let bitmap = await createImageBitmap(blob, options);
      if (bitmap.width > PHONE_ATLAS) {
        const small = await createImageBitmap(
          bitmap, { resizeWidth: PHONE_ATLAS, resizeHeight: PHONE_ATLAS, resizeQuality: 'high' });
        bitmap.close();
        bitmap = small;
      }
      const texture = new THREE.Texture(bitmap);
      texture.flipY = false; // Ya viene dado vuelta.
      texture.needsUpdate = true;
      return texture;
    } catch {
      // Sin achicar también sirve: sigue por el camino normal.
    }
  }
  return new THREE.TextureLoader().loadAsync(url);
}

export async function loadModelMaps(
  family: ModelFamily, renderer: THREE.WebGLRenderer, compact = wantsCompactAtlas()): Promise<ModelMaps> {
  const anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const [color, normal, orm] = await Promise.all((['color', 'normal', 'orm'] as const).map(async (kind) => {
    const texture = await loadImage(
      `${import.meta.env.BASE_URL}assets/textures/models/${family}_${kind}.webp?v=${versions[family]}`, compact);
    texture.colorSpace = kind === 'color' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    texture.anisotropy = anisotropy;
    return texture;
  }));
  return { color, normal, orm };
}

export function disposeModelMaps(maps: ModelMaps): void {
  maps.color.dispose();
  maps.normal.dispose();
  maps.orm.dispose();
}

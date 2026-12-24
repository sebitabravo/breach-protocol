/**
 * Pintura y rótulos estampados: franjas, flechas, letras. El atlas solo trae la forma; el desgaste lo hace el
 * shader con ruido en coordenadas del mundo, así las picaduras miden lo mismo en toda la sala y no se vuelven
 * cuadrados al acercarse.
 */
import * as THREE from 'three';
import { receiveBakedLight } from './light-volume';
import { METAL_ALPHA } from './textures';

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];

const NOISE = /* glsl */ `
float inkHash(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float inkNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f *= f * (3.0 - 2.0 * f);
  vec2 o = vec2(0.0, 1.0);
  vec4 low = vec4(inkHash(i), inkHash(i + o.yxx), inkHash(i + o.xyx), inkHash(i + o.yyx));
  vec4 high = vec4(inkHash(i + o.xxy), inkHash(i + o.yxy), inkHash(i + o.xyy), inkHash(i + o.yyy));
  vec4 slab = mix(low, high, f.z);
  vec2 row = mix(slab.xz, slab.yw, f.x);
  return mix(row.x, row.y, f.y);
}`;

const WEAR = /* glsl */ `
{
  float shape = diffuseColor.a;
  vec3 at = cameraPosition + (vec4(-vViewPosition, 0.0) * viewMatrix).xyz;
  // Cada escala de ruido se apaga cuando su grano baja del píxel: de lejos no centellea.
  float px = max(length(dFdx(at)), length(dFdy(at)));
  float fine = mix(0.5, inkNoise(at * 46.0), clamp(1.6 - px * 90.0, 0.0, 1.0));
  float chips = mix(0.5, inkNoise(at * 12.0), clamp(1.6 - px * 24.0, 0.0, 1.0));
  float traffic = inkNoise(at * 1.4);
  float worn = smoothstep(
    0.40, 0.53, fine * 0.42 + chips * 0.40 + traffic * 0.32) * smoothstep(0.02, 0.45, traffic + 0.12);
  float paint = smoothstep(METAL_ALPHA + 0.03, METAL_ALPHA + 0.09, shape);
  float soft = clamp(fwidth(shape) * 0.8, 0.03, 0.5);
  float edge = smoothstep(0.5 - soft, 0.5 + soft, shape + (fine - 0.5) * 0.4 * paint);
  // El canvas deja negro donde no pintó: sin esto el borde filtrado saldría oscuro.
  diffuseColor.rgb /= max(shape, 0.5);
  diffuseColor.rgb *= mix(1.0, 0.52 + 0.40 * traffic + 0.10 * fine, paint);
  diffuseColor.a = edge * mix(1.0, mix(0.08, 1.0, worn), paint);
}`.replaceAll('METAL_ALPHA', METAL_ALPHA.toFixed(2));

function wearPaint(shader: Shader): void {
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>\n${NOISE}`)
    .replace('#include <map_fragment>', `#include <map_fragment>\n${WEAR}`);
}

/** Se mezcla con lo que tiene debajo, así que se dibuja antes que las luces y sombras de contacto. */
export const INK_ORDER = -1;

export function inkMaterial(map: THREE.Texture | null): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true, map, roughness: 0.94, envMapIntensity: 0.49, alphaTest: 0.02, transparent: true,
    depthWrite: false,
  });
  material.onBeforeCompile = (shader) => {
    receiveBakedLight(shader);
    wearPaint(shader);
  };
  material.customProgramCacheKey = () => 'bp-ink';
  return material;
}

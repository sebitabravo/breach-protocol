/**
 * Lente del mundo, en un solo lugar: la usan la cámara y la cruz del HUD. Si la cruz no conociera el
 * campo de visión, su apertura no diría dónde puede pegar un disparo.
 */

/** Campo de visión vertical en grados. */
export const CAMERA_FOV = 75;
/** Cuánto se cierra al apuntar del todo. */
export const ADS_ZOOM = 15;

/** Curva suave de 0 a 1 para el avance de la mira que publica la simulación. */
export function easeAim(ads: number): number {
  const t = Math.min(1, Math.max(0, ads));
  return t * t * (3 - 2 * t);
}

export function aimFov(ads: number): number {
  return CAMERA_FOV - ADS_ZOOM * easeAim(ads);
}

/** Escala de la mirada al apuntar: con la lente cerrada, el mismo gesto recorre lo mismo en pantalla. */
export function zoomLookScale(ads: number): number {
  const half = Math.PI / 360;
  return Math.tan(aimFov(ads) * half) / Math.tan(CAMERA_FOV * half);
}

/** Radio en píxeles CSS de un ángulo (radianes) medido desde el centro de la pantalla. */
export function angleToPixels(angle: number, viewportHeight: number, fov: number): number {
  return (Math.tan(angle) * viewportHeight) / 2 / Math.tan((fov * Math.PI) / 360);
}

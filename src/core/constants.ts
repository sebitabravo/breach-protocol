/**
 * Dueño único de constantes cuyo origen real vive en el núcleo Rust congelado
 * (no se puede importar); el comparador de drift tests/unit/single-source.test.ts
 * lee el archivo Rust y falla si alguno de estos valores se aparta de él.
 */
/** Métricas del jugador, espejo de `core/src/player.rs` (RADIUS/HEIGHT/EYE_HEIGHT/RUN_SPEED).
 * El renderer (src/render/camera.ts, src/render/terminal-model.ts) las deriva de acá. */
export const PLAYER = {
  /** Radio de colisión, metros. */
  radius: 0.36,
  /** Altura de pie (corona), metros. */
  height: 1.8,
  /** Altura de los ojos sobre los pies, metros. */
  eyeHeight: 1.62,
  /** Velocidad de carrera, m/s. */
  runSpeed: 6.9,
} as const;

/** Daño desde el que un impacto solo puede ser a la cabeza: el máximo al cuerpo es 26 (PB-01) y el mínimo
 * a la cabeza con daño doble es 30 (AR-04). La SG-08 reparte por perdigón y no distingue. */
export const HEADSHOT_DAMAGE = 28;

/** Duración objetivo de la partida en segundos, espejo de `MATCH_SECONDS`
 * en `core/src/sim.rs`. El copy de sector y el HUD derivan de acá. */
export const MATCH_SECONDS = 180;

/** Reloj m:ss del copy de la interfaz, p. ej. 180 → "3:00". */
export function formatMatchClock(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds - minutes * 60);
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

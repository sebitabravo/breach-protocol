/**
 * Embestidas que vienen de fuera de cuadro.
 *
 * El interceptor carga siempre desde el costado o la espalda (`FLANK_ARC_COS` en core/src/enemy.rs), más allá de lo
 * que alcanza a mostrar la cámara: su halo no se ve y el sonido no puede ser el único aviso.
 */
import type { Snapshot } from '../wasm/bridge';
import { E, ENEMY_BASE, ENEMY_KIND, ENEMY_STATE, ENEMY_STRIDE, MAX_ENEMIES } from '../wasm/protocol';
import { damageBearing } from './bearing';

/** Más cerca del centro que esto (rad), el robot ya está en pantalla y basta su halo. */
export const IN_SIGHT = Math.PI / 4;

const player = { x: 0, z: 0 };
const robot = { x: 0, z: 0 };

/** Escribe en `out` el rumbo de cada embestida sin ver (0 = al frente, +π/2 = a la derecha) y devuelve cuántas son. */
export function unseenDashes(state: Pick<Snapshot, 'float' | 'yaw' | 'px' | 'pz'>, out: Float32Array): number {
  const { float } = state;
  let count = 0;
  player.x = state.px;
  player.z = state.pz;
  for (let i = 0; i < MAX_ENEMIES && count < out.length; i += 1) {
    const base = ENEMY_BASE + i * ENEMY_STRIDE;
    if (float[base + E.kind] !== ENEMY_KIND.interceptor || float[base + E.state] !== ENEMY_STATE.charge) continue;
    robot.x = float[base + E.x];
    robot.z = float[base + E.z];
    const bearing = damageBearing(state.yaw, player, robot);
    if (Math.abs(bearing) > IN_SIGHT) out[count++] = bearing;
  }
  return count;
}

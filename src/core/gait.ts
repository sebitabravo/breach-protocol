import { ENEMY_KIND } from '../wasm/protocol';

/** Metros por ciclo completo de pasos de cada robot. Lo comparten la animación y sus pisadas. */
export const ROBOT_STRIDE: Record<number, number> = {
  [ENEMY_KIND.scout]: 1.5,
  [ENEMY_KIND.sentinel]: 1.3,
  [ENEMY_KIND.interceptor]: 1.9,
};

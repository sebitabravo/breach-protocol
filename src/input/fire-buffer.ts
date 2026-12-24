/**
 * Guarda un clic semiautomático hecho durante el enfriamiento hasta que la simulación pueda dispararlo.
 * El núcleo descarta cualquier gatillo con enfriamiento pendiente (`core/src/sim.rs`): sin esto, un clic
 * adelantado se pierde y el arma parece no responder.
 *
 * Vive en la capa de entrada: el registro de la partida guarda lo que la simulación consumió, así que
 * las repeticiones y la clasificación no cambian.
 */
export const FIRE_BUFFER_TICKS = 8;

export class FireBuffer {
  private ticks = 0;

  press(): void {
    this.ticks = FIRE_BUFFER_TICKS;
  }

  /** Se llama una vez por tick. Entrega el gatillo en el primer tick en que el arma está lista. */
  take(ready: boolean): boolean {
    if (this.ticks === 0) return false;
    if (ready) {
      this.ticks = 0;
      return true;
    }
    this.ticks -= 1;
    return false;
  }

  clear(): void {
    this.ticks = 0;
  }
}

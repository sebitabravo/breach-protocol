/**
 * Captura el mouse sin la aceleración del sistema: el mismo recorrido de la mano gira siempre lo mismo.
 * Donde el sistema no entrega el movimiento crudo (NotSupportedError), lo captura igual con la aceleración puesta.
 */
export async function lockPointer(target: Pick<HTMLElement, 'requestPointerLock'>): Promise<void> {
  try {
    await target.requestPointerLock({ unadjustedMovement: true });
  } catch (error) {
    if ((error as DOMException).name !== 'NotSupportedError') throw error;
    await target.requestPointerLock();
  }
}

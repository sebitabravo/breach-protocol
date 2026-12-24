/**
 * Las partidas son solo en horizontal. En un teléfono vertical la mira, el HUD y los controles se pisan,
 * y el campo de visión horizontal cae a menos de la mitad.
 *
 * Los menús siguen disponibles en vertical: es como se abre un enlace. Una ventana angosta de escritorio y
 * una tableta tampoco se bloquean, porque tienen espacio.
 */

/** Lado corto de la pantalla, en píxeles CSS, bajo el que un equipo táctil se trata como teléfono. */
export const PHONE_SHORT_SIDE = 600;

export interface Posture {
  portrait: boolean;
  coarse: boolean;
  shortSide: number;
}

export function isPhone({ coarse, shortSide }: Omit<Posture, 'portrait'>): boolean {
  return coarse && shortSide < PHONE_SHORT_SIDE;
}

export function mustRotate(posture: Posture): boolean {
  return posture.portrait && isPhone(posture);
}

type LockableOrientation = ScreenOrientation & { lock?(orientation: 'landscape'): Promise<void> };

/**
 * Pide pantalla completa y fija la orientación. Hay que llamarla dentro del gesto de Jugar o Continuar.
 * Android Chrome lo permite; Safari de iPhone no tiene ninguna de las dos y ahí queda solo la compuerta.
 * Solo para teléfonos: en una tableta con teclado, Safari usaría Escape para salir de pantalla completa y la
 * partida no se pausaría.
 */
export async function enterLandscape(root: HTMLElement): Promise<void> {
  try {
    if (!document.fullscreenElement) await root.requestFullscreen?.({ navigationUI: 'hide' });
  } catch {
    // Sin permiso para pantalla completa: la compuerta alcanza.
  }
  try {
    await (screen.orientation as LockableOrientation | undefined)?.lock?.('landscape');
  } catch {
    // NotSupportedError en escritorio e iOS.
  }
}

/** Devuelve la pantalla al navegador al volver al menú. */
export function leaveLandscape(): void {
  try {
    screen.orientation?.unlock?.();
  } catch {
    // Nada que soltar.
  }
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
}

/**
 * Ciclo de Tab dentro de un diálogo `aria-modal`. El navegador mueve el foco
 * entre los controles del medio; acá solo se cierra el borde para que Tab no
 * salga del diálogo.
 */

const TABBABLE = 'a[href], button, input, select, textarea, [tabindex]';

/** Índice al que hay que saltar, o null si el navegador puede mover el foco solo. */
export function trapEdge(count: number, index: number, shift: boolean): number | null {
  if (count <= 0) return null;
  if (index < 0) return shift ? count - 1 : 0;
  if (shift && index === 0) return count - 1;
  if (!shift && index === count - 1) return 0;
  return null;
}

function isTabbable(node: HTMLElement): boolean {
  if (node.tabIndex < 0 || node.hasAttribute('disabled')) return false;
  if (node.getAttribute('aria-hidden') === 'true') return false;
  return node.getClientRects().length > 0;
}

/** Controles que el navegador realmente puede enfocar dentro de `root`. */
export function tabbableIn(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(TABBABLE)].filter(isTabbable);
}

export function trapModalTab(event: KeyboardEvent, root: HTMLElement): void {
  if (event.key !== 'Tab' || event.ctrlKey || event.altKey || event.metaKey) return;
  const items = tabbableIn(root);
  const active = document.activeElement;
  const index = active instanceof HTMLElement ? items.indexOf(active) : -1;
  const next = trapEdge(items.length, index, event.shiftKey);
  if (next === null) return;
  event.preventDefault();
  items[next]?.focus();
}

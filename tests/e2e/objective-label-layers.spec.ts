import { expect, test } from '@playwright/test';
import { seedStorage, startPractice } from './support';

/**
 * WebKit dibuja en la esquina de la pantalla cualquier capa que nazca dentro de un foreignObject. Con el terminal
 * tras un muro, el rótulo quedaba vacío en Safari y su texto aparecía sobre el minimapa. Se comprueba la causa, que
 * es igual en todos los motores, porque el perfil WebKit no corre en todas partes.
 */
test('the objective label is dimmed behind a wall without opening a layer', async ({ page }) => {
  await seedStorage(page, { tutorialSeen: true });
  await page.goto('/');
  await startPractice(page);
  const nodes = await page.evaluate(() => {
    const { rafId } = window.__BREACH__ as unknown as { rafId: number };
    cancelAnimationFrame(rafId);
    const root = document.querySelector('#objective-marker')!;
    root.toggleAttribute('data-occluded', true);
    return Array.from(root.querySelectorAll('.objective-label, .objective-label *'), (node) => {
      const { opacity, transform, filter, position, willChange, mixBlendMode, color } = getComputedStyle(node);
      return { layer: { opacity, transform, filter, position, willChange, mixBlendMode }, color };
    });
  });
  expect(nodes.length).toBeGreaterThan(2);
  for (const { layer } of nodes) {
    expect(layer).toEqual({
      opacity: '1', transform: 'none', filter: 'none', position: 'static', willChange: 'auto', mixBlendMode: 'normal',
    });
  }
  const [box, name] = nodes;
  expect(name.color, 'still dimmer than the open-sight label').not.toBe(box.color);
});

// El menú ya acepta toques mientras el navegador descarga el módulo principal.
(() => {
  const app = document.getElementById('app');
  function queueIntent(event) {
    if (app.dataset.shellReady || app.dataset.screen !== 'shell') return;
    const control = event.target.closest('#screen-menu [data-action], #screen-menu [data-goto]');
    if (!control) return;
    control.dataset.queuedIntent = '';
    app.dataset.screen = 'boot';
  }
  app.addEventListener('click', queueIntent);
  document.addEventListener('DOMContentLoaded', () => app.removeEventListener('click', queueIntent), { once: true });
})();

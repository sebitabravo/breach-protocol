import { ProgressStore } from '../core/progress';
import { loadSettings } from '../core/settings';
import { initI18n } from '../i18n/runtime';
import { renderMenu } from './campaign-view';
import { byId } from './dom';

// Paint the briefing before the game (and its WebGL dependencies) is ready.
const settings = loadSettings();
initI18n(settings.locale);
renderMenu(ProgressStore.open().state);

const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
// Match both compact menu layouts, including phones held sideways.
const compact = window.matchMedia('(max-width: 760px), (max-height: 500px)');
if (!compact.matches && !settings.reduceMotion && !motion.matches) revealBriefing();

function revealBriefing(): void {
  const copy = byId('menu-briefing');
  const visual = byId('menu-briefing-reveal');
  const transcript = copy.parentElement!;
  const fullText = copy.textContent ?? '';
  const characters = Array.from(fullText);
  const events = new AbortController();
  const { signal } = events;
  const start = performance.now();
  const duration = Math.min(1_500, characters.length * 14);

  // The full paragraph stays in the accessibility tree and reserves the final
  // line breaks. Only the decorative overlay changes character by character.
  visual.textContent = characters[0] ?? '';
  visual.hidden = false;
  transcript.dataset.typing = '';
  const timer = window.setInterval(() => {
    const elapsed = performance.now() - start;
    if (elapsed >= duration || copy.textContent !== fullText) {
      finish();
      return;
    }
    const end = Math.max(1, Math.floor(characters.length * elapsed / duration));
    visual.textContent = characters.slice(0, end).join('');
  }, 32);

  function finish(): void {
    window.clearInterval(timer);
    events.abort();
    delete transcript.dataset.typing;
    visual.hidden = true;
    visual.textContent = '';
  }

  // Do not consume the gesture; Play, Tab, and other controls still act normally.
  document.addEventListener('click', finish, { capture: true, signal });
  document.addEventListener('keydown', finish, { capture: true, signal });
  motion.addEventListener('change', finish, { signal });
  window.addEventListener('pagehide', finish, { signal });
}

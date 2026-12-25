import { expect, test, type Page } from '@playwright/test';
import type { PerspectiveCamera } from 'three';
import type { Renderer } from '../../src/render/renderer';
import type { Engine, WorldEvent } from '../../src/wasm/bridge';
import { EVT, I, INPUT_LEN } from '../../src/wasm/protocol';
import { mockApi, screenIs, seedStorage, turnSideways } from './support';
import { ES } from '../../src/i18n/catalog';

const capture = process.env.PREM_CAPTURE === '1';
const nitCapture = process.env.NIT_CAPTURE === '1';
const shot = async (page: Page, name: string) => {
  if (capture) await page.screenshot({
    path: `/tmp/prem-${name}.png`,
    animations: name === 'results' ? 'disabled' : 'allow',
  });
  if (nitCapture && ['spawn', 'mobile', '320'].includes(name)) {
    await page.screenshot({ path: `/tmp/nit-${name}.png` });
  }
};

async function scoreBackground(page: Page) {
  const label = await page.locator('.hud__score .hud__kicker').boundingBox();
  if (!label) throw new Error('Score label is not visible');
  // Hide just the glyphs, leaving the exact same frame, layout and scrims.
  const png = await page.screenshot({ scale: 'css', style: '.hud__score > * { visibility: hidden }' });
  return page.evaluate(async ({ url, label }) => {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(label.x + label.width) - Math.ceil(label.x);
    canvas.height = Math.floor(label.y + label.height) - Math.ceil(label.y);
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, -Math.ceil(label.x), -Math.ceil(label.y));
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const linear = (value: number) => value <= 10 ? value / 3294.6 : ((value / 255 + 0.055) / 1.055) ** 2.4;
    let sum = 0, peak = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const y = 0.2126 * linear(pixels[i]) + 0.7152 * linear(pixels[i + 1]) + 0.0722 * linear(pixels[i + 2]);
      sum += y;
      peak = Math.max(peak, y);
    }
    return { mean: sum / (pixels.length / 4), peak };
  }, { url: `data:image/png;base64,${png.toString('base64')}`, label });
}

async function checkBuffClearance(page: Page) {
  const { collisions, pauseHit } = await page.evaluate(() => {
    const pause = document.querySelector('#touch-layer [data-touch="pause"]')!;
    const box = pause.getBoundingClientRect();
    const winner = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    const pauseHit = pause.contains(winner);
    const root = document.documentElement;
    const hud = document.querySelector('#hud')!;
    const props = ['--hud-scale', '--safe-l', '--safe-r', '--safe-t', '--safe-b'];
    const original = props.map((key) => root.style.getPropertyValue(key));
    // Chromium's getBoundingClientRect is already in viewport pixels under CSS zoom.
    // WebKit reports descendants of a zoomed element in pre-zoom layout pixels
    // (a 100px probe stays 100px) while the stick, outside #hud, stays in viewport
    // pixels. Comparing those spaces reports a false overlap at scale 0.8; the
    // painted gap is still the 12px the rule requires. Convert only that case.
    const viewportBox = (selector: string): DOMRect => {
      const el = document.querySelector(selector)!;
      const rect = el.getBoundingClientRect();
      if (!hud.contains(el)) return rect;
      const zoom = Number(getComputedStyle(hud).zoom) || 1;
      if (zoom === 1) return rect;
      const probe = document.createElement('div');
      probe.style.cssText = 'position:absolute;left:0;top:0;width:100px;height:100px;pointer-events:none';
      hud.appendChild(probe);
      const reported = probe.getBoundingClientRect().width;
      probe.remove();
      if (Math.abs(reported - 100 * zoom) < 1) return rect;
      if (Math.abs(reported - 100) >= 1) throw new Error(`unexpected zoomed box width ${reported} at zoom ${zoom}`);
      const origin = hud.getBoundingClientRect();
      const map = (value: number, start: number) => start + (value - start) * zoom;
      return new DOMRect(map(rect.left, origin.left), map(rect.top, origin.top), rect.width * zoom, rect.height * zoom);
    };
    const overlaps = (a: DOMRect, b: DOMRect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    try {
      const collisions = [[1, 0, 0, 0, 0], [0.8, 20, 0, 12, 34], [1.4, 0, 20, 12, 34]].flatMap(([scale, left, right, top, bottom]) => {
        [String(scale), `${left}px`, `${right}px`, `${top}px`, `${bottom}px`].forEach((value, i) => root.style.setProperty(props[i], value));
        const row = viewportBox('.vitals__buffs');
        const issues = [];
        if (overlaps(row, viewportBox('.touch__stick'))) issues.push('joystick');
        if (overlaps(row, viewportBox('.vitals__row'))) issues.push('vitals label');
        if (row.left < left || row.right > innerWidth - right || row.top < top || row.bottom > innerHeight - bottom) issues.push('safe area');
        return issues.map((issue) => `${scale}: ${issue}`);
      });
      return { collisions, pauseHit };
    } finally {
      original.forEach((value, i) => value ? root.style.setProperty(props[i], value) : root.style.removeProperty(props[i]));
    }
  });
  expect(collisions).toEqual([]);
  expect(pauseHit, 'the pause button owns its centre hit target').toBe(true);
}

async function setup(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript(() => localStorage.setItem('bp.settings', JSON.stringify({
    version: 2, quality: 'high', tutorialSeen: true, audioEnabled: false,
  })));
  await mockApi(page, {});
  await page.goto('/');
  await screenIs(page, 'menu');
  return errors;
}

async function waitForArenaArt(page: Page) {
  await page.waitForFunction(() => {
    const { renderer } = window.__BREACH__ as unknown as { renderer: Renderer };
    return Reflect.get(renderer, 'scene').environment && Reflect.get(renderer, 'surfaces').materials.slice(0, 3).every((m: { map: unknown }) => m.map);
  });
}

type Point = { x: number; y: number };

async function withinViewport(page: Page, screen: string, selectors: string, requiredVisible?: string) {
  const measure = () => page.evaluate(({ screen, selectors, requiredVisible }) => {
    const root = document.querySelector<HTMLElement>(screen)!;
    const width = innerWidth;
    const required = requiredVisible ? root.querySelector<HTMLElement>(requiredVisible) : null;
    const bounds = required?.getBoundingClientRect();
    const center = required?.checkVisibility({ visibilityProperty: true }) && bounds?.width && bounds.height
      ? { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 } : null;
    const overflow = [...root.querySelectorAll<HTMLElement>(selectors)].filter((el) => el.checkVisibility()).flatMap((el) => {
      const rect = el.getBoundingClientRect();
      // Vertically scrollable screens may overflow; their controls must remain reachable via the scroller.
      const scroller = root !== document.querySelector('#app') && ['scroll', 'auto'].includes(getComputedStyle(root).overflowY);
      const bottom = scroller ? root.getBoundingClientRect().top + root.scrollHeight - root.scrollTop : innerHeight;
      return rect.left < -1 || rect.right > width + 1 || rect.bottom > bottom + 1 || (!scroller && rect.top < -1)
        || (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === 'visible') ? [el.id || el.className] : [];
    });
    return { center, overflow };
  }, { screen, selectors, requiredVisible });
  let snapshot = await measure();
  if (requiredVisible && !snapshot.center) {
    await expect.poll(async () => {
      snapshot = await measure();
      return snapshot.center !== null;
    }, { message: `${requiredVisible} is visible` }).toBe(true);
  }
  expect(snapshot.overflow).toEqual([]);
  return snapshot.center;
}

test('Sector 01 uses real collider hits and bounded renderer counters', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const errors = await setup(page);
  await waitForArenaArt(page);
  // P4: la práctica vive en "Cómo jugar" desde el menú.
  await page.locator('#screen-menu [data-goto="about"]').tap();
  await screenIs(page, 'about');
  await page.locator('#screen-about [data-action="practice"]').tap();
  await screenIs(page, 'playing');
  const render = (mode: 'spawn' | 'landmark' | 'impact' | 'metrics') => page.evaluate(({ mode, I, INPUT_LEN, EVT }) => {
    const { engine, renderer, rafId } = window.__BREACH__ as unknown as { engine: Engine; renderer: Renderer; rafId: number };
    cancelAnimationFrame(rafId);
    const { state } = engine;
    const pose = mode === 'landmark' ? [10.54, -9.8, -0.27, 0.155] : null;
    const view = new Proxy(state, {
      get(target, field) {
        if (pose && field === 'px') return pose[0];
        if (pose && field === 'pz') return pose[1];
        if (pose && field === 'yaw') return pose[2];
        if (pose && field === 'pitch') return pose[3];
        const value = Reflect.get(target, field);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const draw = (dt: number, events: WorldEvent[] = []) => {
      Reflect.get(renderer, 'interp').reset();
      renderer.renderGame(view, 1, dt, events, mode === 'spawn' || mode === 'metrics' ? 1 : -1);
      return [renderer.calls, renderer.triangles];
    };
    if (mode === 'spawn' || mode === 'landmark') {
      if (mode === 'landmark') Reflect.get(window.__BREACH__!, 'objectiveMarker').hide();
      draw(0.016);
      return { marks: 0, metrics: [] };
    }
    if (mode === 'impact') {
      const input = new Float32Array(INPUT_LEN), events: WorldEvent[] = [];
      input[I.moveX] = 1;
      for (let i = 0; i < 58 && state.px < 4; i += 1) engine.tick(input);
      input.fill(0);
      for (let i = 0; i < 10; i += 1) engine.tick(input);
      state.readEvents(0, events);
      let seq = events.at(-1)?.seq ?? 0;
      let marks = 0;
      for (const [x, y] of [[3.54, 0.29], [3.94, 0.45], [4.42, 0.34]]) {
        const dx = x - state.px, dz = state.pz - 11.3;
        const yaw = -Math.atan2(dx, dz), pitch = Math.atan2(y - state.py - 1.62, Math.hypot(dx, dz));
        for (let i = 0; i < 22; i += 1) {
          input[I.lookDx] = state.yaw - yaw;
          input[I.lookDy] = state.pitch - pitch;
          engine.tick(input);
        }
        input.fill(0);
        input[I.firePressed] = input[I.fireHeld] = 1;
        engine.tick(input);
        input.fill(0);
        state.readEvents(seq, events);
        seq = events.at(-1)?.seq ?? seq;
        marks += events.filter((ev) => ev.type === EVT.wallHit).length;
        draw(0.083, events);
      }
      draw(0.083);
      draw(0.038);
      if (Reflect.get(Reflect.get(renderer, 'feedback'), 'impactCursor') < 2) throw new Error('fewer than two marks rendered');
      Reflect.get(window.__BREACH__!, 'hud').update(state, true);
      return { marks, metrics: [] };
    }
    const metrics = (['high', 'medium', 'low'] as const).map((preset) => {
      renderer.setQuality(preset, 1);
      const cold = draw(0);
      const live = draw(0);
      return { preset, cold, live };
    });
    return { marks: 0, metrics };
  }, { mode, I, INPUT_LEN, EVT });
  await render('spawn');
  await shot(page, 'spawn');
  const background = await scoreBackground(page);
  if (nitCapture) console.log(`Score background (linear sRGB relative luminance): ${JSON.stringify(background)}`);
  expect(background.peak).toBeLessThan(0.008);
  await render('landmark');
  await shot(page, 'landmark');
  expect((await render('impact')).marks).toBe(3);
  await shot(page, 'impact');
  const { metrics } = await render('metrics');
  if (capture || nitCapture) console.log(`Premium counters: ${JSON.stringify(metrics)}; console/page errors: ${errors.length}`);
  for (const { preset, cold, live } of metrics) {
    const budget = { high: 60, medium: 30, low: 20 }[preset];
    expect(cold[0], `${preset} first frame`).toBeLessThanOrEqual(budget);
    expect(live[0], `${preset} live frame`).toBeLessThanOrEqual(budget);
    if (preset === 'high') expect(cold[1]).toBeLessThanOrEqual(120_000);
  }
  expect(errors).toEqual([]);
});

const HOW_TO = '[data-goto="about"]';

async function touchHowTo(page: Page, center?: Point | null) {
  if (!center) {
    const box = await page.locator(`#screen-menu ${HOW_TO}`).boundingBox();
    if (!box) throw new Error('Cómo jugar is not visible');
    center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }
  // Playwright's Chromium touchscreen sends CDP touchStart then touchEnd.
  await page.touchscreen.tap(center.x, center.y);
  await expect(page.locator('#app'), 'a real touch opens Cómo jugar').toHaveAttribute('data-screen', 'about');
}

test('a real touch activates pause on release and resumes once', async ({ page, browserName }) => {
  // Finger-down vs touchCancel needs CDP touchStart/touchCancel/touchEnd.
  // Playwright WebKit only exposes Input.dispatchTapEvent, so that distinction
  // cannot be injected here. The assertion stays exact on Chromium.
  test.skip(browserName !== 'chromium', 'Playwright WebKit cannot inject touchStart, touchCancel and touchEnd separately. See docs/QA_TEST_PLAN.md.');
  await page.setViewportSize({ width: 844, height: 390 });
  await seedStorage(page, { tutorialSeen: true });
  await page.goto('/');
  await screenIs(page, 'menu');
  await touchHowTo(page);
  await page.locator('#screen-about [data-action="practice"]').tap();
  await screenIs(page, 'playing');

  const app = page.locator('#app');
  const pause = page.locator('#touch-layer [data-touch="pause"]');
  const box = await pause.boundingBox();
  if (!box) throw new Error('Pause control is not visible');
  const touch = await page.context().newCDPSession(page);
  try {
    const press = () => touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
    });
    await press();
    expect(await app.getAttribute('data-screen'), 'a finger down has not activated Pause').toBe('playing');
    await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    expect(await app.getAttribute('data-screen'), 'a cancelled touch does not activate Pause').toBe('playing');
    await press();
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await screenIs(page, 'pause');
  } finally {
    await touch.detach();
  }
  await page.locator('#screen-pause [data-action="resume"]').tap();
  await screenIs(page, 'playing');
});

const PALETTE_TOKENS = ['--bg', '--fill', '--text', '--muted', '--subtle', '--border', '--state-ok', '--warning', '--danger'] as const;
type PaletteProbe = [token: typeof PALETTE_TOKENS[number], selector: string, property: string];

async function measurePalette(page: Page, probes: PaletteProbe[], scanLanding = false) {
  return page.evaluate(({ tokens, probes, scanLanding }) => {
    const root = getComputedStyle(document.documentElement);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })!;
    // Normalize both authored and computed CSS colors, including CSS Color 4
    // syntax, to 8-bit sRGB. Keep alpha so partial transparency cannot pass.
    function rgba(color: string): number[] {
      if (!CSS.supports('color', color)) throw new Error(`Invalid CSS color: ${color}`);
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1, { colorSpace: 'srgb' }).data);
    }
    const values = Object.fromEntries(tokens.map((token) => {
      const source = root.getPropertyValue(token).trim();
      const channels = rgba(source);
      if (channels[3] !== 255) throw new Error(`Expected an opaque root token: ${token} = ${source}`);
      return [token, channels.slice(0, 3).join(',')];
    }));
    const mismatches = probes.flatMap(([token, selector, property]) => {
      const node = document.querySelector(selector);
      const actual = node ? rgba(getComputedStyle(node).getPropertyValue(property)).join(',') : 'missing';
      return actual === `${values[token]},255` ? [] : [{ selector, property, token, expected: values[token], actual }];
    });
    if (!scanLanding) return { mismatches };

    const menu = document.querySelector('#screen-menu')!;
    const base = [8, 15, 20, 255];
    const palette = new Set([base.join(','), ...Object.values(values).map((value) => `${value},255`)]);
    const outside = new Set<string>();
    for (const node of menu.querySelectorAll('.menu__art, .menu__art *, .menu__status, .menu__status *')) {
      for (const pseudo of [null, '::before', '::after']) {
        const style = getComputedStyle(node, pseudo);
        if (pseudo && ['none', 'normal'].includes(style.content)) continue;
        const colors = [style.color, style.backgroundColor];
        for (const edge of ['top', 'right', 'bottom', 'left']) {
          if (style.getPropertyValue(`border-${edge}-style`) !== 'none') colors.push(style.getPropertyValue(`border-${edge}-color`));
        }
        for (const color of colors) {
          const channels = rgba(color);
          if (channels[3] !== 0 && !palette.has(channels.join(','))) outside.add(color);
        }
        if (style.backgroundImage !== 'none') outside.add(style.backgroundImage);
      }
    }
    return { base: rgba(getComputedStyle(menu).backgroundColor), outside: [...outside], mismatches };
  }, { tokens: PALETTE_TOKENS, probes, scanLanding });
}

// Drive the screenshot probes at the real orbit cadence without an rAF racing the capture.
const MENU_ORBIT_STEP = 1 / 8;

async function stepMenuOrbit(page: Page) {
  return page.evaluate((dt) => {
    const { renderer, rafId } = window.__BREACH__ as unknown as { renderer: Renderer; rafId: number };
    cancelAnimationFrame(rafId);
    const { position } = Reflect.get(renderer, 'camera') as PerspectiveCamera;
    const before = position.clone();
    renderer.renderOrbit(dt);
    return !position.equals(before);
  }, MENU_ORBIT_STEP);
}

async function sampleMenuBackdrop(page: Page, coverCanvas = false) {
  const occupied = await page.locator('#screen-menu :is(.menu__nav, .menu__art, .menu__status, .menufoot)').evaluateAll((nodes) =>
    nodes.map((node) => node.getBoundingClientRect().toJSON() as { left: number; right: number; top: number; bottom: number }));
  const png = await page.screenshot({
    scale: 'css',
    // Negative control: cover the canvas and vignette, without changing or hiding any menu element.
    style: coverCanvas ? '#app::before { content: ""; position: absolute; inset: 0; z-index: 1; background: #080f14; }' : undefined,
  });
  return page.evaluate(async ({ url, occupied }) => {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = innerWidth;
    canvas.height = innerHeight;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    const levels: number[] = [];
    let awayFromBase = 0;
    for (let y = 8; y < canvas.height - 8; y += 4) {
      for (let x = 8; x < canvas.width - 8; x += 4) {
        if (occupied.some(({ left, right, top, bottom }) => x >= left - 4 && x <= right + 4 && y >= top - 4 && y <= bottom + 4)) continue;
        const offset = 4 * (y * canvas.width + x);
        const [r, g, b] = pixels.subarray(offset, offset + 3);
        if (Math.max(Math.abs(r - 8), Math.abs(g - 15), Math.abs(b - 20)) >= 12) awayFromBase++;
        levels.push((r * 54 + g * 183 + b * 19) / 256);
      }
    }
    levels.sort((a, b) => a - b);
    return {
      samples: levels.length,
      awayFromBase: awayFromBase / levels.length,
      spread: levels[Math.floor(levels.length * 0.90)] - levels[Math.floor(levels.length * 0.10)],
    };
  }, { url: `data:image/png;base64,${png.toString('base64')}`, occupied });
}

function hasArenaBackdrop(metrics: Awaited<ReturnType<typeof sampleMenuBackdrop>>) {
  // Require actual image contrast as well as a meaningful departure from the cold-shell base.
  return metrics.samples >= 10_000 && metrics.awayFromBase >= 0.25 && metrics.spread >= 12;
}

async function measureNavContrast(page: Page, whiteBackdrop = false) {
  const labels = await page.locator('#screen-menu .navitem__meta').evaluateAll((nodes) => nodes.map((node) => {
    const { left, top, right, bottom } = node.getBoundingClientRect();
    return { text: node.textContent?.trim(), color: getComputedStyle(node).color, left, top, right, bottom };
  }));
  // Hide only the ink, keeping layout and all compositing layers. For the stress
  // sample, replace the scene at its own layer with the brightest possible input.
  const png = await page.screenshot({
    scale: 'css',
    style: `#screen-menu .navitem__meta { visibility: hidden; }
      ${whiteBackdrop ? '#app { background: white; } #gl { visibility: hidden; }' : ''}`,
  });
  return page.evaluate(async ({ url, labels }) => {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true })!;
    ctx.drawImage(image, 0, 0);
    const linear = Array.from({ length: 256 }, (_, value) => {
      const s = value / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    const luminance = (r: number, g: number, b: number) => 0.2126 * linear[r] + 0.7152 * linear[g] + 0.0722 * linear[b];
    return labels.map(({ text, color, left, top, right, bottom }) => {
      const x = Math.floor(left), y = Math.floor(top);
      const pixels = ctx.getImageData(x, y, Math.ceil(right) - x, Math.ceil(bottom) - y).data;
      // Read the computed foreground through the same sRGB pixel path.
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      const foreground = luminance(r, g, b);
      let minimum = Infinity;
      for (let i = 0; i < pixels.length; i += 4) {
        const background = luminance(pixels[i], pixels[i + 1], pixels[i + 2]);
        minimum = Math.min(minimum, (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05));
      }
      return { text, minimum };
    });
  }, { url: `data:image/png;base64,${png.toString('base64')}`, labels });
}

test.describe('landing shell', () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test('every secondary navigation label meets WCAG contrast over the arena', async ({ page }) => {
    await setup(page);
    await waitForArenaArt(page);
    await stepMenuOrbit(page);
    for (const whiteBackdrop of [false, true]) {
      const source = whiteBackdrop ? 'white backdrop stress test' : 'live arena';
      const ratios = await measureNavContrast(page, whiteBackdrop);
      console.log(`[nav contrast · ${source}] ${ratios.map(({ text, minimum }) => `${text}: ${minimum.toFixed(3)}:1`).join(' | ')}`);
      expect(ratios).toHaveLength(3);
      for (const { text, minimum } of ratios) {
        expect.soft(minimum, `${source}: ${text} must meet WCAG AA at every background pixel`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  test('the composited arena survives an explicit menu orbit step outside the cards', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await setup(page);
    await waitForArenaArt(page);
    await stepMenuOrbit(page);
    const live = await sampleMenuBackdrop(page);
    expect.soft(await stepMenuOrbit(page), 'the second renderOrbit call advances the camera').toBe(true);
    const later = await sampleMenuBackdrop(page);
    const covered = await sampleMenuBackdrop(page, true);
    expect.soft(hasArenaBackdrop(live), `initial steady-state backdrop: ${JSON.stringify(live)}`).toBe(true);
    expect.soft(hasArenaBackdrop(later), `backdrop after the orbit step: ${JSON.stringify(later)}`).toBe(true);
    expect.soft(hasArenaBackdrop(covered), `covered canvas must fail the same check: ${JSON.stringify(covered)}`).toBe(false);
    await screenIs(page, 'menu');
  });

  test('the sector card is filled, framed, vertically balanced and has a composed wordmark', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await seedStorage(page, { tutorialSeen: true });
    await page.goto('/');
    await screenIs(page, 'menu');
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const card = page.locator('.menu__art');
    const layout = await card.evaluate((el) => {
      const frame = el.getBoundingClientRect();
      const sections = ['.panel__head', '.menu__sector b', '#menu-briefing', '.menu__survey'];
      const intervals = sections.flatMap((sel) => {
        const node = el.querySelector(sel);
        if (!node?.checkVisibility()) return [];
        const r = node.getBoundingClientRect();
        return [{ start: Math.max(r.top, frame.top), end: Math.min(r.bottom, frame.bottom) }];
      }).sort((a, b) => a.start - b.start);
      let filled = 0, end = frame.top;
      for (const interval of intervals) {
        filled += Math.max(0, interval.end - Math.max(end, interval.start));
        end = Math.max(end, interval.end);
      }
      const number = el.querySelector('.menu__sector b')!;
      const r = number.getBoundingClientRect();
      const inside = (box: DOMRect) => r.top >= box.top && r.bottom <= box.bottom && r.left >= box.left && r.right <= box.right;
      const clippingParents = [];
      for (let node = number.parentElement; node && node !== el; node = node.parentElement) {
        const style = getComputedStyle(node);
        if ((style.overflowX !== 'visible' || style.overflowY !== 'visible') && !inside(node.getBoundingClientRect())) clippingParents.push(node.className);
      }
      return { filled: filled / frame.height, inside: inside(frame), clippingParents, number: number.textContent };
    });
    expect.soft(layout.filled, 'header, numeral, briefing copy and survey occupy at least 75% of the card height').toBeGreaterThanOrEqual(0.75);
    expect.soft(layout).toMatchObject({ inside: true, clippingParents: [], number: '01' });
    const bottomBand = await card.evaluate((el) => document.querySelector('.menufoot')!.getBoundingClientRect().top - el.getBoundingClientRect().bottom);
    expect.soft(bottomBand, '1280×720: no more than 144px between the card and footer').toBeLessThanOrEqual(144);
    const briefing = card.locator('#menu-briefing');
    await expect.soft(briefing).toBeVisible({ timeout: 1_500 });
    await expect.soft(briefing).toHaveText(/\S/, { timeout: 1_500 });
    await expect.soft(card.locator('.menu__survey dd')).toHaveText(['3', '4', '3:00', 'SECTOR_01'], { timeout: 1_500 });
    const wordmark = page.locator('#screen-menu h1');
    await expect.soft(wordmark).toHaveAccessibleName('SEBITA BREACH PROTOCOL', { timeout: 1_500 });
    expect.soft(await wordmark.evaluate((el) => {
      const slashes = el.querySelector('.wordmark__slash')!;
      const kicker = slashes.parentElement!;
      const brandLine = document.createRange();
      brandLine.setStartAfter(slashes);
      brandLine.setEnd(kicker, kicker.childNodes.length);
      const rule = slashes.getBoundingClientRect();
      const brand = brandLine.getBoundingClientRect();
      const style = getComputedStyle(kicker);
      return {
        brand: brandLine.toString().trim(),
        isSmallMono: style.fontSize === style.getPropertyValue('--fs-caption').trim() && style.fontFamily.startsWith('"Geist Mono"'),
        slashesLeadBrand: rule.right <= brand.left && rule.top < brand.bottom && brand.top < rule.bottom,
      };
    })).toEqual({ brand: 'SEBITA', isSmallMono: true, slashesLeadBrand: true });
    const title = page.locator('.menu__wordmark-title');
    await expect.soft(title).toHaveText('BREACH PROTOCOL', { timeout: 1_500 });
    if (await title.count()) {
      expect(await title.evaluate((el) => {
        const text = document.createRange();
        text.selectNodeContents(el);
        const line = text.getBoundingClientRect();
        const mark = el.closest('.menu__wordmark')!.getBoundingClientRect();
        const rail = el.closest('.menu__nav')!.getBoundingClientRect();
        return { lines: text.getClientRects().length, fits: line.right <= rail.right, twoRows: line.top > mark.top, size: getComputedStyle(el).fontSize };
      })).toEqual({ lines: 1, fits: true, twoRows: true, size: '34px' });
    }
  });

  test('reduced motion paints the full briefing and progress rows before WebGL starts', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const fonts = new Set<string>();
    page.on('request', (request) => {
      if (request.resourceType() === 'font') fonts.add(new URL(request.url()).pathname);
    });
    // Hold back the engine: the landing shell must not need the renderer to paint.
    await page.route(/\/assets\/game-[^/]+\.js$/, () => {});
    await seedStorage(page, { tutorialSeen: true, progress: { sectors: [{ wins: 1 }] } });
    // El motor retenido es un subrecurso pendiente: en WebKit de macOS el evento load no llega nunca.
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('#app')).toHaveAttribute('data-screen', 'shell');
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
    const menu = page.locator('#screen-menu');
    await expect.soft(menu.locator('#menu-briefing')).toHaveText(ES['sector.cryo.briefing'], { timeout: 1_500 });
    await expect.soft(menu.locator('#menu-briefing')).toBeVisible({ timeout: 1_500 });
    await expect.soft(menu.locator('.menu__sector b')).toHaveText('02', { timeout: 1_500 });
    const rows = menu.locator('.menu__status li');
    await expect.soft(rows).toHaveCount(3, { timeout: 1_500 });
    await expect.soft(rows).toHaveText([/01.*Control.*recuperado/i, /02.*Criopreservación.*pendiente/i, /03.*Archivo.*pendiente/i], { timeout: 1_500 });
    expect.soft(await menu.evaluate((el) => ({
      typing: el.querySelector('[data-typing]') !== null,
      animations: el.getAnimations({ subtree: true }).filter((animation) => animation.pending || animation.playState === 'running').length,
    }))).toEqual({ typing: false, animations: 0 });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    expect.soft([...fonts].filter((path) => ![
      '/fonts/GeistPixel-Square.woff2', '/fonts/GeistMono-Regular.woff2', '/fonts/GeistMono-Medium.woff2',
    ].includes(path)), 'no requests outside the existing Geist font set').toEqual([]);
    expect.soft(await measurePalette(page, [
      ['--bg', 'body', 'background-color'],
      ['--fill', '.menu__art', 'background-color'],
      ['--text', '.menu__survey dd', 'color'],
      ['--muted', '.menu__survey dt', 'color'],
      ['--subtle', '.menu__stats li > :first-child', 'color'],
      ['--border', '.menu__art', 'border-top-color'],
      ['--state-ok', '.menu__stats [data-state="cleared"] b', 'color'],
    ], true), 'all six landing swatches occupy their roles, with no off-palette colors').toEqual({
      base: [8, 15, 20, 255], outside: [], mismatches: [],
    });
  });

  test('boot status surfaces use the warning and danger tokens', async ({ page }) => {
    await page.route('**/bp_core.wasm', () => {});
    await page.goto('/?boot=slow', { waitUntil: 'domcontentloaded' });
    await page.locator('#screen-menu [data-action="play"]').click();
    await expect(page.locator('#screen-boot .boot__slow')).toBeVisible();
    expect(await measurePalette(page, [['--warning', '#screen-boot .boot__slow', 'color']])).toEqual({ mismatches: [] });

    await page.goto('/?boot=unsupported', { waitUntil: 'domcontentloaded' });
    await screenIs(page, 'fallback');
    const failure = '#fallback-missing .check__dot';
    await expect(page.locator(failure).first()).toBeVisible();
    expect(await measurePalette(page, [['--danger', failure, 'background-color']])).toEqual({ mismatches: [] });
  });

  for (const gesture of ['click', 'key'] as const) {
    test(`the first-paint reveal can be skipped with a ${gesture}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await page.route(/\/assets\/game-[^/]+\.js$/, () => {});
      const time = new Date('2026-01-01T00:00:00Z');
      await page.clock.install({ time });
      await page.clock.pauseAt(new Date(time.getTime() + 100));
      await page.goto('/');
      const visual = page.locator('#menu-briefing-reveal');
      await expect(visual).toBeVisible();
      const first = await visual.textContent();
      await page.clock.runFor(320);
      const typed = (await visual.textContent()) ?? '';
      const full = ES['sector.control.briefing'];
      expect(typed.length).toBeGreaterThan(first?.length ?? 0);
      expect(typed.length).toBeLessThan(full.length);
      expect(full.startsWith(typed)).toBe(true);
      if (gesture === 'click') await visual.click();
      else await page.keyboard.press('Tab');
      await expect(visual).toBeHidden();
      await expect(page.locator('#menu-briefing')).toHaveText(full);
      if (gesture === 'key') await expect(page.locator('#screen-menu [data-action="play"]')).toBeFocused();
    });
  }
});

for (const [width, height] of [[1280, 720], [1024, 768], [390, 844], [320, 640]]) {
  test(`${width}×${height}: mission screens and HUD fit`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const errors = await setup(page);
    if (width >= 960) await waitForArenaArt(page);
    if (width === 1280) await shot(page, 'menu');
    const howTo = await withinViewport(page, '#screen-menu', 'button, .menu__wordmark, .menu__art, .menu__status, .menufoot', width === 1280 ? HOW_TO : undefined);
    if (width === 1280) await touchHowTo(page, howTo);
    else {
      await page.locator('#screen-menu [data-goto="about"]').tap();
      await screenIs(page, 'about');
    }
    await withinViewport(page, '#screen-about', 'h2, button, .panel');
    await page.locator('#screen-about [data-action="practice"]').tap();
    await screenIs(page, 'playing');
    await turnSideways(page); // En teléfono la partida es solo en horizontal; menú y resultados, en ambas.
    if (width < 960) await waitForArenaArt(page);
    await withinViewport(page, '#app', '#hud-hp, #hud-ammo, #hud-time, #hud-score, .hud__minimap, #touch-layer button', '#buff-assist');
    if (width === 390) await shot(page, 'mobile');
    if (width === 320) await shot(page, '320');
    await checkBuffClearance(page);
    await page.locator('#touch-layer [data-touch="pause"]').tap();
    await screenIs(page, 'pause');
    for (const pane of ['game', 'controls', 'graphics', 'audio', 'access']) {
      await page.locator(`[data-tab="${pane}"]`).tap();
      await withinViewport(page, '#screen-pause', '.tab, h3, .pane button, .field', `[data-pane="${pane}"] h3`);
    }
    await page.locator('[data-tab="game"]').tap();
    await page.locator('#screen-pause [data-action="resume"]').tap();
    await screenIs(page, 'playing');
    await page.evaluate(() => Reflect.get(window.__BREACH__!, 'finish').call(window.__BREACH__, true));
    await screenIs(page, 'result');
    await page.setViewportSize({ width, height });
    await expect(page.getByRole('heading', { name: 'Registro de partida' })).toBeVisible();
    await withinViewport(page, '#screen-result', 'h2, h3, dd, button');
    if (width === 1280) await shot(page, 'results');
    if (capture || nitCapture) console.log(`${width}×${height} console/page errors: ${errors.length}`);
    expect(errors).toEqual([]);
  });
}

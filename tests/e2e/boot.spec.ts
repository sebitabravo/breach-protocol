import { expect, test } from '@playwright/test';
import { seedStorage, turnSideways } from './support';

test('the cold shell paints and Jugar queues a match while game JS is still blocked', async ({ page, browserName }) => {
  await seedStorage(page, { tutorialSeen: true });
  await page.addInitScript(() => {
    const timings = { bootAt: 0, playingAt: 0, firstFrameAt: 0, frameMs: 0, bootLinks: 0, firstFrameLinks: 0 };
    Reflect.set(window, 'coldEntryTimings', timings);
    const link = WebGL2RenderingContext.prototype.linkProgram;
    WebGL2RenderingContext.prototype.linkProgram = function (program) {
      const screen = document.getElementById('app')?.dataset.screen;
      if (screen === 'boot') timings.bootLinks++;
      if (screen === 'playing' && !timings.firstFrameAt) timings.firstFrameLinks++;
      link.call(this, program);
    };
    new MutationObserver(() => {
      const screen = document.getElementById('app')?.dataset.screen;
      if (screen === 'boot' && !timings.bootAt) timings.bootAt = performance.now();
      if (screen !== 'playing' || timings.playingAt) return;
      timings.playingAt = performance.now();
      const renderer = Reflect.get(window.__BREACH__!, 'renderer');
      const renderGame = renderer.renderGame;
      renderer.renderGame = function (...args: unknown[]) {
        renderer.renderGame = renderGame;
        const started = performance.now();
        renderGame.apply(this, args);
        timings.firstFrameAt = performance.now();
        timings.frameMs = timings.firstFrameAt - started;
      };
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-screen'] });
  });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });

  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  const artRequests: string[] = [];
  page.on('request', (request) => {
    if (/\.(hdr|webp|glb)$/.test(request.url())) artRequests.push(request.url());
  });
  await page.route(/\/assets\/(?:game|three)-[^/]+\.js$/, async (route) => {
    await hold;
    await route.continue();
  });

  try {
    await page.goto('/', { waitUntil: 'commit' });
    const app = page.locator('#app');
    const play = page.locator('#screen-menu').getByRole('button', { name: /^Jugar/ });
    await expect(play).toBeVisible({ timeout: 5_000 });
    // Chromium records `first-paint`. WebKit 26 records `first-contentful-paint`
    // and does not emit `first-paint`. Either entry is one recorded paint of the
    // shell; the Chromium name and count stay exact.
    const paintEntry = browserName === 'webkit' ? 'first-contentful-paint' : 'first-paint';
    await expect.poll(() => page.evaluate((name) => performance.getEntriesByName(name).length, paintEntry)).toBe(1);
    await expect(page.locator('link[rel="preload"][as="fetch"][crossorigin][href="/bp_core.wasm"]')).toHaveCount(1);
    await expect(page.locator('link[rel="modulepreload"][href*="/game-"]')).toHaveCount(1);
    expect(artRequests).toEqual([]);

    await play.tap();
    await expect(app).toHaveAttribute('data-screen', 'boot');
    await expect(page.getByRole('status', { name: '' }).filter({ hasText: 'cargando módulos' })).toBeVisible();
    await expect(page.locator('#hud')).toBeHidden();
    expect(artRequests).toEqual([]);

    release();
    await expect(app).toHaveAttribute('data-screen', 'playing', { timeout: 30_000 });
    await turnSideways(page);
    await expect(page.locator('#hud-time')).toHaveText(/^(?!3:00$)\d+:\d{2}$/, { timeout: 30_000 });
    const timing = await page.evaluate(() => Reflect.get(window, 'coldEntryTimings'));
    console.log('[cold-entry]', JSON.stringify(timing));
    expect(timing.bootLinks, 'the loading screen prelinks arena shaders').toBeGreaterThan(0);
    expect(timing.firstFrameLinks, 'the first arena frame reuses those programs').toBe(0);
    expect(errors).toEqual([]);
  } finally {
    release();
  }
});

test('an idle visit adds the orbit without hiding the menu for a boot screen', async ({ page }) => {
  await seedStorage(page, { tutorialSeen: true });
  await page.addInitScript(() => {
    const screens = new Set<string>();
    Reflect.set(window, 'bootScreens', screens);
    new MutationObserver((records) => {
      for (const record of records) {
        if (record.attributeName === 'data-screen' && (record.target as HTMLElement).id === 'app') {
          if (record.oldValue) screens.add(record.oldValue);
          screens.add((record.target as HTMLElement).dataset.screen ?? '');
        }
      }
    }).observe(document, { subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['data-screen'] });
  });
  await page.goto('/', { waitUntil: 'commit' });
  await expect(page.locator('#app')).toHaveAttribute('data-screen', 'menu', { timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => {
    const app = window.__BREACH__;
    return app && Reflect.get(app, 'renderer')?.calls;
  }), { timeout: 30_000 }).toBeGreaterThan(0);
  expect(await page.evaluate(() => [...Reflect.get(window, 'bootScreens')])).toEqual(['shell', 'menu']);
});

test('a first tap before the menu module arrives starts the match exactly once', async ({ page }) => {
  await seedStorage(page, { tutorialSeen: true });
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  // The small, same-origin listener runs before the menu. Hold every bundled module.
  await page.route(/\/assets\/[^/]+\.js$/, async (route) => {
    await hold;
    await route.continue();
  });

  try {
    await page.goto('/', { waitUntil: 'commit' });
    const app = page.locator('#app');
    const play = page.locator('#screen-menu [data-action="play"]');
    await expect(play).toBeVisible();
    expect(await app.getAttribute('data-shell-ready')).toBeNull();
    await play.tap();
    await expect(app).toHaveAttribute('data-screen', 'boot');
    await expect(play).toBeHidden();
    release();
    await expect(app).toHaveAttribute('data-screen', 'playing', { timeout: 30_000 });
    await expect(page.locator('[data-queued-intent]')).toHaveCount(0);
  } finally {
    release();
  }
});

test('a phone draws the menu without downloading the arena artwork until play', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await seedStorage(page, { tutorialSeen: true });
  const art: string[] = [];
  page.on('request', (request) => {
    if (/\.(hdr|ktx2|glb)$/.test(request.url())) art.push(request.url());
  });
  await page.goto('/');
  await page.waitForFunction(() => {
    const game = window.__BREACH__;
    return game && Reflect.get(game, 'renderer')?.calls > 0;
  });
  await expect(page.locator('#app')).toHaveAttribute('data-screen', 'menu');
  expect(art).toEqual([]);
  await page.locator('#screen-menu [data-action="play"]').tap();
  await expect(page.locator('#app')).toHaveAttribute('data-screen', 'playing');
  await expect.poll(() => art.length).toBeGreaterThan(0);
});

test('a wide phone shows the complete briefing on the first menu paint', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const time = new Date('2026-01-01T00:00:00Z');
  await page.clock.install({ time });
  await page.clock.pauseAt(new Date(time.getTime() + 100));
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#app')).toHaveAttribute('data-shell-ready', 'true');
  const briefing = await page.locator('#menu-briefing').evaluate((el) => ({
    visible: getComputedStyle(el).visibility === 'visible' && getComputedStyle(el).opacity === '1',
    hasText: Boolean(el.textContent?.trim()),
    typing: el.parentElement?.hasAttribute('data-typing'),
  }));
  expect(briefing).toEqual({ visible: true, hasText: true, typing: false });
  await expect(page.locator('#menu-briefing-reveal')).toBeHidden();
});

test('the phone reserves the sector card before the menu module arrives', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 375 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  let release!: () => void;
  const hold = new Promise<void>((resolve) => { release = resolve; });
  await page.route(/\/assets\/[^/]+\.js$/, async (route) => {
    await hold;
    await route.continue();
  });
  const stage = page.locator('.menu__stage');
  const offsets = () => stage.evaluate((el) => {
    const origin = el.getBoundingClientRect().top;
    return ['.menu__survey', '.menu__status', '.menufoot'].map((selector) =>
      Math.round(document.querySelector(selector)!.getBoundingClientRect().top - origin));
  });
  try {
    await page.goto('/', { waitUntil: 'commit' });
    await expect(page.locator('.menufoot')).toBeVisible();
    // WebKit defers fonts.ready until load, which is blocked by the held module.
    await page.evaluate(async () => {
      await Promise.all(['400 15px "Geist Mono"', '500 15px "Geist Mono"', '400 32px "Geist Pixel"']
        .map((font) => document.fonts.load(font)));
    });
    const before = await offsets();
    release();
    await expect(page.locator('#app')).toHaveAttribute('data-shell-ready', 'true');
    await expect(page.locator('#menu-briefing')).toHaveText(/\S/);
    expect(await offsets()).toEqual(before);
    await expect(page.locator('#menu-briefing-reveal')).toBeHidden();
    await expect(page.locator('#menu-network-rows li')).toHaveCount(3);
  } finally {
    release();
  }
});

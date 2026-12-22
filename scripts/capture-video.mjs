// Records real gameplay footage for a vertical trailer.
//
//   bun scripts/capture-video.mjs
//   bun scripts/capture-video.mjs --only establish,combat
//
// Output: video/footage/<clip>.mp4
//
// Input: keyboard (WASD, E, Digit2) is the same Playwright keyboard path the
// e2e specs use. Pointer lock cannot drive aim here — Chromium rejects
// canvas.requestPointerLock() with WrongDocumentError even in a focused headed
// window, and InputManager ignores mousemove unless that lock is held. Aim
// (and combat fire, which has no key) is the gameplay.spec.ts fallback: lookDx,
// lookDy, fireHeld and firePressed written into the WASM input buffer on the
// game loop's own engine.tick, so the renderer keeps painting real frames.
// A mouse button does fire, but it re-requests pointer lock and raises the
// "clic para capturar el mouse" toast, so it is not used inside a clip.
import { spawn } from 'node:child_process';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const require = createRequire(resolve(root, 'package.json'));
const { chromium } = require('@playwright/test');

const OUT = resolve(root, 'video/footage');
const RAW = '/tmp/breach-footage-raw';
const only = new Set(String(arg('only', '')).split(',').map((s) => s.trim()).filter(Boolean));
const want = (name) => only.size === 0 || only.has(name);

const LANDSCAPE = { width: 1920, height: 1080, deviceScaleFactor: 1 };
// iPhone 14/15 logical viewport. Recording is the 3× device bitmap, not a scaled CSS frame.
const MOBILE = { width: 390, height: 844, deviceScaleFactor: 3, video: { width: 1170, height: 2532 } };
const LOCK = { x: 12.35, y: 4.0, z: -15.63 };
const HUD_WIDTHS = [
  { width: 390, height: 844 },
  { width: 412, height: 915 },
  { width: 540, height: 960 },
  { width: 600, height: 960 },
];

const BLOCKERS = [
  { x: 0, z: 0, hx: 2.3, hz: 2.3 },
  { x: -7, z: -7, hx: 2.2, hz: 1.4 },
  { x: 7, z: -7, hx: 1.4, hz: 2.2 },
  { x: -7, z: 7, hx: 1.4, hz: 2.2 },
  { x: 7, z: 7, hx: 2.2, hz: 1.4 },
  { x: -13, z: -9, hx: 0.7, hz: 3.2 },
  { x: -13, z: 9, hx: 0.7, hz: 3.2 },
  { x: 13, z: -9, hx: 0.7, hz: 3.2 },
  { x: 13, z: 9, hx: 0.7, hz: 3.2 },
];

function arg(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  if (index < 0) return fallback;
  const next = process.argv[index + 1];
  return next === undefined || next.startsWith('--') ? true : next;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function wrap(angle) {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function blocked(ax, az, bx, bz) {
  for (let t = 0.08; t <= 0.92; t += 0.06) {
    const x = ax + (bx - ax) * t;
    const z = az + (bz - az) * t;
    if (BLOCKERS.some((box) => Math.abs(x - box.x) < box.hx && Math.abs(z - box.z) < box.hz)) return true;
  }
  return false;
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolvePort(port));
    });
  });
}

function run(command, args) {
  return new Promise((done, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? done({ stdout, stderr }) : reject(new Error(`${command} ${args.join(' ')} exited ${code}: ${stderr.slice(-800)}`))));
  });
}

async function ffprobe(file) {
  const { stdout } = await run('ffprobe', [
    '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file,
  ]);
  const parsed = JSON.parse(stdout);
  const video = parsed.streams.find((stream) => stream.codec_type === 'video');
  return {
    duration: Number(parsed.format.duration),
    size: Number(parsed.format.size),
    width: video.width,
    height: video.height,
    fps: video.r_frame_rate,
    codec: video.codec_name,
  };
}

async function startVite() {
  const port = await freePort();
  const child = spawn('bunx', ['vite', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (chunk) => { log += chunk; });
  child.stderr.on('data', (chunk) => { log += chunk; });
  const url = `http://127.0.0.1:${port}/`;
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`vite exited ${child.exitCode}: ${log}`);
    try {
      const response = await fetch(url);
      if (response.ok) return { url, child };
    } catch { /* not up yet */ }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 150));
  }
  child.kill('SIGTERM');
  throw new Error(`vite did not listen: ${log}`);
}

async function boot(browser, url, profile, mobile) {
  const videoSize = profile.video ?? { width: profile.width, height: profile.height };
  const context = await browser.newContext({
    viewport: { width: profile.width, height: profile.height },
    deviceScaleFactor: profile.deviceScaleFactor,
    isMobile: mobile,
    hasTouch: mobile,
    screen: { width: profile.width, height: profile.height },
    recordVideo: { dir: RAW, size: videoSize },
  });
  const page = await context.newPage();
  const marks = { page: Date.now() };
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.addInitScript(() => {
    localStorage.setItem('bp.settings', JSON.stringify({
      version: 3,
      quality: 'high',
      tutorialSeen: true,
      audioEnabled: false,
      volume: 0,
      reduceMotion: false,
    }));
  });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__BREACH__?.currentScreen === 'menu', null, { timeout: 60_000 });
  if (mobile) {
    const coarse = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
    if (!coarse) {
      const cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.__BREACH__?.currentScreen === 'menu', null, { timeout: 60_000 });
    }
  }
  await page.evaluate((seed) => {
    const engine = window.__BREACH__.engine;
    const start = engine.start.bind(engine);
    engine.start = (options) => start({ ...options, seed });
    const tick = engine.tick.bind(engine);
    const pending = { dx: 0, dy: 0, fire: 0, edge: 0 };
    window.__captureLook = pending;
    // Same fields gameplay.spec.ts writes before engine.tick. Applied on the
    // live loop's tick so rendering stays on the game's own rAF.
    engine.tick = (input) => {
      if (pending.dx || pending.dy) {
        input[2] += pending.dx;
        input[3] += pending.dy;
        pending.dx = 0;
        pending.dy = 0;
      }
      if (pending.fire) {
        input[4] = 1;
        if (pending.edge) {
          input[5] = 1;
          pending.edge = 0;
        }
      }
      return tick(input);
    };
  }, 0x00c0ffee);
  const play = page.locator('#screen-menu [data-action="play"]');
  if (mobile) await play.tap();
  else await play.click();
  await page.waitForFunction(() => {
    const app = document.querySelector('#app');
    return app?.dataset.screen === 'playing' && !app.dataset.loading && window.__BREACH__?.renderer?.calls > 0;
  }, null, { timeout: 30_000 });
  // Pointer-lock failure toasts for 2.2s. Let it expire before a recorded window.
  await page.waitForTimeout(2400);
  const ready = await readState(page);
  if (ready.screen !== 'playing') throw new Error(`match did not stay in play: ${ready.screen}`);
  if (ready.quality !== 'high') throw new Error(`quality is ${ready.quality}, expected high`);
  if (!ready.hud) throw new Error('HUD is not visible');
  return { context, page, marks, errors };
}

async function readState(page) {
  return page.evaluate(() => {
    const s = window.__BREACH__.engine.state;
    const enemies = [];
    for (let i = 0; i < 16; i += 1) {
      const enemy = s.enemy(i);
      if (enemy.hp > 0.02 && enemy.state !== 6) enemies.push({ i, ...enemy });
    }
    const hud = document.getElementById('hud');
    const touch = document.getElementById('touch-layer');
    return {
      screen: document.querySelector('#app').dataset.screen,
      touch: document.querySelector('#app').classList.contains('is-touch'),
      touchVisible: !!touch && getComputedStyle(touch).display !== 'none',
      px: s.px, py: s.py, pz: s.pz, yaw: s.yaw, pitch: s.pitch,
      hp: s.hp, weapon: s.weapon, shots: s.shots, nodes: s.nodesActive,
      interacting: s.interacting,
      nodesView: [0, 1, 2].map((index) => s.node(index)),
      enemies,
      quality: window.__BREACH__.renderer.preset.name,
      hud: !!hud && hud.checkVisibility(),
      toast: document.getElementById('toast')?.textContent ?? '',
    };
  });
}

async function aim(page, yaw, pitch, maxStep = 0.2) {
  const pose = await readState(page);
  const dyaw = clamp(wrap(yaw - pose.yaw), -maxStep, maxStep);
  const dpitch = clamp(pitch - pose.pitch, -maxStep, maxStep);
  if (Math.abs(dyaw) < 0.0015 && Math.abs(dpitch) < 0.0015) return pose;
  await page.evaluate(({ dx, dy }) => {
    window.__captureLook.dx += dx;
    window.__captureLook.dy += dy;
  }, { dx: -dyaw, dy: -dpitch });
  await page.waitForFunction(() => window.__captureLook.dx === 0 && window.__captureLook.dy === 0, null, { timeout: 1000 });
  return readState(page);
}

async function snapAim(page, yaw, pitch) {
  for (let i = 0; i < 10; i += 1) await aim(page, yaw, pitch, 1.2);
}

async function releaseKeys(page) {
  for (const key of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyE', 'ShiftLeft']) {
    await page.keyboard.up(key).catch(() => {});
  }
}

async function sweep(page, from, to, ms) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const t = Math.min(1, (Date.now() - start) / ms);
    const e = t * t * (3 - 2 * t);
    await aim(page, from.yaw + (to.yaw - from.yaw) * e, from.pitch + (to.pitch - from.pitch) * e, 0.06);
    await page.waitForTimeout(30);
  }
}

async function walkTo(page, x, z, stop = 0.7) {
  const deadline = Date.now() + 14_000;
  let stuck = 0;
  try {
    while (Date.now() < deadline) {
      const s = await readState(page);
      const dist = Math.hypot(x - s.px, z - s.pz);
      if (dist <= stop) return s;
      await aim(page, Math.atan2(s.px - x, s.pz - z), 0.03, 0.45);
      await page.keyboard.down('KeyW');
      const before = s;
      await page.waitForTimeout(90);
      const next = await readState(page);
      if (Math.hypot(next.px - before.px, next.pz - before.pz) < 0.04) {
        stuck += 1;
        await page.keyboard.up('KeyW');
        const key = stuck % 2 === 0 ? 'KeyD' : 'KeyA';
        await page.keyboard.down(key);
        await page.waitForTimeout(220);
        await page.keyboard.up(key);
      } else stuck = 0;
    }
  } finally {
    await page.keyboard.up('KeyW');
  }
  throw new Error(`could not reach ${x.toFixed(1)},${z.toFixed(1)}`);
}

async function approachTerminal(page) {
  // West node is the nearest from spawn and the first objective. Route around
  // the west cover: west along the spawn wall, then north into the 1.9 m radius.
  await walkTo(page, -11, 12.2, 0.8);
  await walkTo(page, -10.7, 1.1, 0.7);
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    const s = await readState(page);
    if (s.interacting === 0) return s;
    await aim(page, Math.atan2(s.px - -12, s.pz - 0), 0.02, 0.4);
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(120);
    await page.keyboard.up('KeyW');
  }
  const s = await readState(page);
  throw new Error(`not in terminal range (interacting ${s.interacting}, pos ${s.px.toFixed(2)},${s.pz.toFixed(2)})`);
}

function nearestEnemy(s) {
  return s.enemies.slice().sort((a, b) => Math.hypot(a.x - s.px, a.z - s.pz) - Math.hypot(b.x - s.px, b.z - s.pz))[0];
}

async function approachEnemy(page) {
  await page.waitForFunction(() => {
    const s = window.__BREACH__.engine.state;
    for (let i = 0; i < 16; i += 1) {
      const enemy = s.enemy(i);
      if (enemy.hp > 0.02 && enemy.state !== 6) return true;
    }
    return false;
  }, null, { timeout: 10_000 });
  const deadline = Date.now() + 16_000;
  while (Date.now() < deadline) {
    const s = await readState(page);
    if (s.screen !== 'playing') throw new Error(`left play while approaching: ${s.screen}`);
    const enemy = nearestEnemy(s);
    if (!enemy) throw new Error('enemy despawned before the shot');
    const dist = Math.hypot(enemy.x - s.px, enemy.z - s.pz);
    const clear = !blocked(s.px, s.pz, enemy.x, enemy.z);
    await aim(page, Math.atan2(s.px - enemy.x, s.pz - enemy.z), Math.atan2(1.05 - (s.py + 1.62), Math.max(dist, 0.3)), 0.4);
    if (dist < 7.2 && clear) {
      await releaseKeys(page);
      return enemy.i;
    }
    await page.keyboard.up('KeyA');
    await page.keyboard.up('KeyD');
    await page.keyboard.up('KeyW');
    if (!clear) await page.keyboard.down(s.px < enemy.x ? 'KeyD' : 'KeyA');
    else await page.keyboard.down('KeyW');
    await page.waitForTimeout(70);
  }
  throw new Error('could not get a clear shot');
}

async function finalize(page, context, marks, name, seconds) {
  const video = page.video();
  const closed = Date.now();
  await page.close();
  await context.close();
  const raw = await video.path();
  const probed = await ffprobe(raw);
  // The video clock lags wall clock and drops the boot, so anchor on the end
  // of the file (context close) rather than on page-creation time.
  const tail = Math.max(0, (closed - marks.end) / 1000);
  const action = Math.min(seconds, Math.max(0.2, (marks.end - marks.action) / 1000));
  const start = Math.max(0, probed.duration - action - tail - 0.12);
  const duration = Math.min(action, probed.duration - start);
  const out = resolve(OUT, `${name}.mp4`);
  await run('ffmpeg', [
    '-y', '-ss', start.toFixed(3), '-i', raw, '-t', duration.toFixed(3),
    '-an', '-c:v', 'libx264', '-preset', 'fast', '-crf', '16', '-pix_fmt', 'yuv420p',
    '-movflags', '+faststart', out,
  ]);
  const info = await ffprobe(out);
  return { name, out, raw, start, requested: seconds, ...info };
}

function startDevicePump(page) {
  const frames = [];
  let running = true;
  const done = (async () => {
    while (running) {
      const t = Date.now();
      const buf = await page.screenshot({ type: 'jpeg', quality: 72 });
      frames.push({ t, buf });
    }
  })();
  return {
    stop: async () => {
      running = false;
      await done.catch(() => {});
      return frames;
    },
  };
}

async function encodeDeviceFrames(frames, marks, seconds, name) {
  const windowed = frames.filter((frame) => frame.t >= marks.action - 40 && frame.t <= marks.end + 80);
  if (windowed.length < 6) throw new Error(`device capture got ${windowed.length} frames`);
  await mkdir('/tmp/breach-hud-measure', { recursive: true });
  const probePath = '/tmp/breach-hud-measure/device-frame.jpg';
  await writeFile(probePath, windowed[0].buf);
  const size = await ffprobe(probePath);
  if (size.width !== 1170 || size.height !== 2532) {
    throw new Error(`device frame is ${size.width}x${size.height}, expected 1170x2532`);
  }
  const span = Math.max(0.4, (windowed.at(-1).t - windowed[0].t) / 1000);
  const fps = Math.min(25, Math.max(8, Math.round((windowed.length - 1) / span)));
  const out = resolve(OUT, `${name}.mp4`);
  await new Promise((done, reject) => {
    const child = spawn('ffmpeg', [
      '-y', '-f', 'image2pipe', '-framerate', String(fps), '-i', 'pipe:0',
      '-an', '-c:v', 'libx264', '-preset', 'fast', '-crf', '16', '-pix_fmt', 'yuv420p',
      '-movflags', '+faststart', out,
    ], { stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? done() : reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-500)}`))));
    for (const frame of windowed) child.stdin.write(frame.buf);
    child.stdin.end();
  });
  const info = await ffprobe(out);
  return { name, out, requested: seconds, frames: windowed.length, captureFps: fps, ...info };
}

async function clip(browser, url, name, profile, mobile, seconds, play) {
  const session = await boot(browser, url, profile, mobile);
  // recordVideo pads a 3× phone bitmap with grey on this host. Screenshots are the device frame.
  const device = Boolean(profile.video && profile.deviceScaleFactor > 1);
  const pump = device ? startDevicePump(session.page) : null;
  try {
    await play(session.page, session.marks);
    await releaseKeys(session.page);
    session.marks.end = Date.now();
    if (pump) {
      const frames = await pump.stop();
      const info = await encodeDeviceFrames(frames, session.marks, seconds, name);
      await session.page.close().catch(() => {});
      await session.context.close().catch(() => {});
      info.errors = session.errors;
      console.log(JSON.stringify({ clip: name, ...info, errors: session.errors.length }));
      return info;
    }
    const info = await finalize(session.page, session.context, session.marks, name, seconds);
    info.errors = session.errors;
    console.log(JSON.stringify({ clip: name, ...info, errors: session.errors.length }));
    return info;
  } catch (error) {
    if (pump) await pump.stop().catch(() => {});
    await session.page.close().catch(() => {});
    await session.context.close().catch(() => {});
    throw error;
  }
}

const APPROACH = [
  ...BLOCKERS,
  { x: -4, z: 10.5, hx: 0.8, hz: 0.8 },
  { x: 4, z: 10.5, hx: 0.8, hz: 0.8 },
  { x: -4, z: -10.5, hx: 0.8, hz: 0.8 },
  { x: 4, z: -10.5, hx: 0.8, hz: 0.8 },
];

function clearance(x, z) {
  let best = Infinity;
  let hit = null;
  for (const box of APPROACH) {
    const dx = Math.max(Math.abs(x - box.x) - box.hx, 0);
    const dz = Math.max(Math.abs(z - box.z) - box.hz, 0);
    const gap = Math.hypot(dx, dz);
    if (gap < best) {
      best = gap;
      hit = box;
    }
  }
  return { best, hit };
}

function lockYaw(pose) {
  return Math.atan2(pose.px - LOCK.x, pose.pz - LOCK.z);
}

async function retreat(page, yaw, ms) {
  await releaseKeys(page);
  await snapAim(page, yaw, 0.02);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(ms);
  await page.keyboard.up('KeyW');
}

/** Walk without the strafe-into-cover recovery. A stall backs up and re-aims. */
async function walkOpen(page, x, z, stop = 0.7) {
  const first = await readState(page);
  await snapAim(page, Math.atan2(first.px - x, first.pz - z), 0.02);
  const deadline = Date.now() + 12_000;
  let retreats = 0;
  try {
    while (Date.now() < deadline) {
      const s = await readState(page);
      if (Math.hypot(x - s.px, z - s.pz) <= stop) return s;
      const { best, hit } = clearance(s.px, s.pz);
      if (best < 0.75 && hit) {
        retreats += 1;
        if (retreats > 5) break;
        await retreat(page, wrap(Math.atan2(s.px - hit.x, s.pz - hit.z) + Math.PI), 420);
        continue;
      }
      await aim(page, Math.atan2(s.px - x, s.pz - z), 0.02, 0.45);
      await page.keyboard.down('KeyW');
      const before = s;
      await page.waitForTimeout(80);
      const next = await readState(page);
      if (Math.hypot(next.px - before.px, next.pz - before.pz) < 0.03) {
        retreats += 1;
        await page.keyboard.up('KeyW');
        if (retreats > 5) break;
        await retreat(page, Math.PI, 480);
      }
    }
  } finally {
    await page.keyboard.up('KeyW');
  }
  return readState(page);
}

/** Corridor mouth: east along the open spawn latitude, then north. Never nudge into a crate. */
async function standAtLane(page, x, z) {
  // East along the spawn latitude, north past the south cover, then to the mark.
  // A direct diagonal from the east lane clips the south-east cover.
  await walkOpen(page, 11.0, 12.7, 0.55);
  await walkOpen(page, 11.0, 4.0, 0.6);
  let pose = await walkOpen(page, x, z, 0.8);
  for (let i = 0; i < 4; i += 1) {
    const { best, hit } = clearance(pose.px, pose.pz);
    const inLane = pose.px > 7.0 && pose.px < 11.2 && pose.pz > -1 && pose.pz < 4.5 && best >= 1.05;
    if (inLane) break;
    const away = hit ? wrap(Math.atan2(pose.px - hit.x, pose.pz - hit.z) + Math.PI) : Math.PI;
    await retreat(page, away, 500);
    pose = await readState(page);
    await snapAim(page, lockYaw(pose), 0.05);
  }
  const gap = clearance(pose.px, pose.pz);
  if (gap.best < 0.9 || pose.pz > 8 || pose.px < 6.5) {
    throw new Error(`standoff missed the corridor mouth (${pose.px.toFixed(2)}, ${pose.pz.toFixed(2)}, clearance ${gap.best.toFixed(2)})`);
  }
  return pose;
}

async function establish(page, marks) {
  // Stand back at the lane mouth with clear floor toward the lock. If the
  // approach meets cover, standAtLane backs up before the recorded window.
  // West of the east terminal so that console stays out of the foreground.
  // A few degrees up keeps the lock sign, gantry and ceiling tubes in frame.
  const pose = await standAtLane(page, 8.2, 1.4);
  const yaw = lockYaw(pose);
  const pitch = 0.11;
  await snapAim(page, yaw + 0.28, pitch);
  marks.action = Date.now();
  await page.waitForTimeout(1600);
  await sweep(page, { yaw: yaw + 0.28, pitch }, { yaw, pitch }, 4400);
  await page.waitForTimeout(600);
  const end = await readState(page);
  console.log(JSON.stringify({
    establish: {
      px: Number(end.px.toFixed(2)), pz: Number(end.pz.toFixed(2)),
      yaw: Number(end.yaw.toFixed(3)), pitch: Number(end.pitch.toFixed(3)),
      lockYaw: Number(yaw.toFixed(3)),
      clearance: Number(clearance(end.px, end.pz).best.toFixed(2)),
    },
  }));
}

async function move(page, marks) {
  await snapAim(page, -0.28, 0.03);
  marks.action = Date.now();
  await page.keyboard.down('KeyW');
  const start = Date.now();
  while (Date.now() - start < 4200) {
    const t = (Date.now() - start) / 4200;
    const strafe = t > 0.28 && t < 0.55 ? 'KeyD' : t >= 0.55 && t < 0.82 ? 'KeyA' : null;
    await page.keyboard.up('KeyA');
    await page.keyboard.up('KeyD');
    if (strafe) await page.keyboard.down(strafe);
    await aim(page, -0.28 - 0.35 * t, 0.03 + 0.03 * Math.sin(t * Math.PI), 0.05);
    const s = await readState(page);
    if (Math.abs(s.px) > 14 || s.pz < -12 || s.pz > 15) break;
    await page.waitForTimeout(40);
  }
  await releaseKeys(page);
}

async function combat(page, marks) {
  const index = await approachEnemy(page);
  await page.keyboard.press('Digit2');
  await page.waitForTimeout(200);
  // Back off so the recorded window includes the approach, not only the burst.
  await page.keyboard.down('KeyS');
  await page.waitForTimeout(500);
  await page.keyboard.up('KeyS');
  const before = await readState(page);
  marks.action = Date.now();
  const beat = Date.now();
  while (Date.now() - beat < 1400) {
    const s = await readState(page);
    const live = s.enemies.find((item) => item.i === index) ?? nearestEnemy(s);
    if (!live) break;
    const dist = Math.hypot(live.x - s.px, live.z - s.pz);
    await aim(page, Math.atan2(s.px - live.x, s.pz - live.z), Math.atan2(1.05 - (s.py + 1.62), Math.max(dist, 0.3)), 0.15);
    await page.waitForTimeout(30);
  }
  await page.evaluate(() => { window.__captureLook.fire = 1; window.__captureLook.edge = 1; });
  let killed = false;
  const firing = Date.now();
  while (Date.now() - firing < 2800) {
    const s = await readState(page);
    const live = s.enemies.find((item) => item.i === index);
    if (!live) { killed = true; break; }
    const dist = Math.hypot(live.x - s.px, live.z - s.pz);
    await aim(page, Math.atan2(s.px - live.x, s.pz - live.z), Math.atan2(1.05 - (s.py + 1.62), Math.max(dist, 0.3)), 0.12);
    await page.waitForTimeout(30);
  }
  await page.evaluate(() => { window.__captureLook.fire = 0; });
  await page.waitForTimeout(1800);
  const after = await readState(page);
  console.log(JSON.stringify({
    combat: {
      killed, weapon: after.weapon, shots: after.shots - before.shots,
      hp: after.hp, enemies: after.enemies.length,
    },
  }));
  if (!killed && after.enemies.some((item) => item.i === index)) {
    throw new Error(`enemy ${index} survived ${after.shots - before.shots} shots`);
  }
}

async function terminal(page, marks) {
  await approachTerminal(page);
  // Step back along the approach so the clip shows the walk into the terminal.
  await page.keyboard.down('KeyS');
  await page.waitForTimeout(1400);
  await page.keyboard.up('KeyS');
  const s = await readState(page);
  await snapAim(page, Math.atan2(s.px - -12, s.pz - 0), 0.04);
  marks.action = Date.now();
  await page.keyboard.down('KeyW');
  const walk = Date.now();
  while (Date.now() - walk < 2500) {
    const now = await readState(page);
    if (now.interacting === 0) break;
    await aim(page, Math.atan2(now.px - -12, now.pz - 0), 0.04, 0.08);
    await page.waitForTimeout(40);
  }
  await page.keyboard.up('KeyW');
  await page.keyboard.down('KeyE');
  await page.waitForFunction(() => window.__BREACH__.engine.state.node(0).active, null, { timeout: 4000 });
  await page.waitForTimeout(800);
  await page.keyboard.up('KeyE');
}

async function progress(page, marks) {
  await approachTerminal(page);
  const s = await readState(page);
  await snapAim(page, Math.atan2(s.px - -12, s.pz - 0), 0.02);
  marks.action = Date.now();
  await page.keyboard.down('KeyE');
  await page.waitForFunction(() => document.querySelector('#hud-nodes .node.is-active'), null, { timeout: 4000 });
  await page.waitForTimeout(1100);
  await page.keyboard.up('KeyE');
}

async function mobile(page, marks) {
  await page.waitForFunction(() => {
    const touch = document.getElementById('touch-layer');
    return document.querySelector('#app')?.classList.contains('is-touch')
      && touch && getComputedStyle(touch).display !== 'none';
  }, null, { timeout: 5000 });
  const staged = await standAtLane(page, 10.8, 2.2);
  const stick = await page.locator('#touch-stick').boundingBox();
  if (!stick) throw new Error('touch stick is not visible');
  const cdp = await page.context().newCDPSession(page);
  const origin = { x: stick.x + stick.width / 2, y: stick.y + stick.height / 2 };
  const forward = { x: origin.x, y: origin.y - 36, id: 1 };
  marks.action = Date.now();
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ ...origin, id: 1 }],
  });
  const start = Date.now();
  let pose = staged;
  while (Date.now() - start < 2600) {
    pose = await readState(page);
    const dist = Math.hypot(LOCK.x - pose.px, LOCK.z - pose.pz);
    const pitch = clamp(Math.atan2(LOCK.y - (pose.py + 1.62), Math.max(dist, 0.4)) - 0.05, 0.04, 0.16);
    await aim(page, lockYaw(pose), pitch, 0.35);
    if (pose.pz < -6.2 || dist < 8.8 || clearance(pose.px, pose.pz).best < 1.0) break;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [forward] });
    await page.waitForTimeout(50);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  pose = await readState(page);
  const dist = Math.hypot(LOCK.x - pose.px, LOCK.z - pose.pz);
  const yaw = lockYaw(pose);
  const pitch = clamp(Math.atan2(LOCK.y - (pose.py + 1.62), Math.max(dist, 0.4)) - 0.05, 0.04, 0.16);
  await snapAim(page, yaw, pitch);
  await page.waitForTimeout(1500);
  const after = await readState(page);
  const moved = Math.hypot(after.px - staged.px, after.pz - staged.pz);
  const yawErr = Math.abs(wrap(after.yaw - lockYaw(after)));
  console.log(JSON.stringify({
    mobile: {
      touch: after.touch, touchVisible: after.touchVisible,
      px: Number(after.px.toFixed(2)), pz: Number(after.pz.toFixed(2)),
      yaw: Number(after.yaw.toFixed(3)), pitch: Number(after.pitch.toFixed(3)),
      moved: Number(moved.toFixed(2)), yawErr: Number(yawErr.toFixed(3)),
    },
  }));
  if (!after.touch || !after.touchVisible) throw new Error('touch HUD was not visible');
  if (moved < 1.5) throw new Error(`mobile walk only moved ${moved.toFixed(2)} m`);
  if (yawErr > 0.22) throw new Error(`mobile ended ${yawErr.toFixed(2)} rad off the pressure lock`);
}

async function measureHud(browser, url) {
  const session = await boot(browser, url, { width: 600, height: 960, deviceScaleFactor: 1 }, true);
  const rows = [];
  try {
    await session.page.evaluate(() => document.fonts.ready);
    for (const size of HUD_WIDTHS) {
      await session.page.setViewportSize(size);
      await session.page.waitForTimeout(350);
      const row = await session.page.evaluate(() => {
        const ink = (el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const r = range.getBoundingClientRect();
          return {
            text: (el.textContent || '').replace(/\s+/g, ' ').trim(),
            x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom,
          };
        };
        const labels = [
          document.querySelector('#hud-time-label'),
          document.querySelector('[data-i18n="hud.enemies"]'),
          document.querySelector('.hud__score .hud__kicker'),
        ].filter(Boolean).map(ink).sort((a, b) => a.x - b.x);
        const yHits = (a, b) => Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > 0.5;
        const gaps = [];
        for (let i = 1; i < labels.length; i += 1) {
          const gap = labels[i].x - labels[i - 1].right;
          gaps.push({
            between: `${labels[i - 1].text}|${labels[i].text}`,
            gap: Number(gap.toFixed(2)),
            sameLine: yHits(labels[i - 1], labels[i]),
          });
        }
        const same = gaps.filter((item) => item.sameLine);
        const left = Math.min(...labels.map((label) => label.x));
        const right = Math.max(...labels.map((label) => label.right));
        const block = document.querySelector('.hud__block--right')?.getBoundingClientRect();
        const objective = document.querySelector('#hud-objective-line');
        const track = document.querySelector('.hud__objective-track');
        const objectiveInk = objective ? ink(objective) : null;
        const trackBox = track ? track.getBoundingClientRect() : null;
        return {
          viewport: { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio },
          labels: labels.map((label) => ({
            text: label.text,
            x: Number(label.x.toFixed(1)),
            y: Number(label.y.toFixed(1)),
            w: Number(label.w.toFixed(1)),
          })),
          rowWidth: Number((right - left).toFixed(1)),
          blockWidth: block ? Number(block.width.toFixed(1)) : null,
          gaps,
          overlap: same.some((item) => item.gap < -0.5),
          touch: same.some((item) => item.gap <= 1),
          objectiveTop: objectiveInk ? Number(objectiveInk.y.toFixed(1)) : null,
          terminalsBottom: trackBox ? Number(trackBox.bottom.toFixed(1)) : null,
          objectiveGap: objectiveInk && trackBox ? Number((objectiveInk.y - trackBox.bottom).toFixed(1)) : null,
        };
      });
      rows.push({ width: size.width, height: size.height, ...row });
      await mkdir('/tmp/breach-hud-measure', { recursive: true });
      await session.page.screenshot({
        path: `/tmp/breach-hud-measure/${size.width}x${size.height}.png`,
      });
    }
  } finally {
    await session.page.close().catch(() => {});
    await session.context.close().catch(() => {});
  }
  await mkdir(OUT, { recursive: true });
  await writeFile(resolve(OUT, 'hud-measure.json'), `${JSON.stringify(rows, null, 2)}\n`);
  console.log(JSON.stringify({ hud: rows }, null, 2));
  return rows;
}

const CLIPS = [
  ['establish', LANDSCAPE, false, 6.8, establish],
  ['move', LANDSCAPE, false, 4.2, move],
  ['combat', LANDSCAPE, false, 4.6, combat],
  ['terminal', LANDSCAPE, false, 4.2, terminal],
  ['progress', LANDSCAPE, false, 2.6, progress],
  ['mobile', MOBILE, true, 5.4, mobile],
];
const measureHudFlag = process.argv.includes('--measure-hud');

await mkdir(OUT, { recursive: true });
await mkdir(RAW, { recursive: true });
const vite = await startVite();
const browser = await chromium.launch({
  headless: false,
  args: [
    '--mute-audio',
    '--autoplay-policy=no-user-gesture-required',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
  ],
});
const results = [];
const failures = [];
try {
  if (measureHudFlag) {
    try {
      await measureHud(browser, vite.url);
    } catch (error) {
      failures.push({ name: 'hud', error: String(error.stack ?? error) });
      console.error(`FAIL hud: ${error.message ?? error}`);
    }
  }
  for (const [name, profile, mobileProfile, seconds, play] of CLIPS) {
    if (measureHudFlag && only.size === 0) continue;
    if (!want(name)) continue;
    try {
      results.push(await clip(browser, vite.url, name, profile, mobileProfile, seconds, play));
    } catch (error) {
      failures.push({ name, error: String(error.stack ?? error) });
      console.error(`FAIL ${name}: ${error.message ?? error}`);
    }
  }
} finally {
  await browser.close().catch(() => {});
  vite.child.kill('SIGTERM');
}

const onDisk = [];
for (const file of (await readdir(OUT)).filter((name) => name.endsWith('.mp4')).sort()) {
  const probed = await ffprobe(resolve(OUT, file));
  const fresh = results.find((item) => item.name === file.replace(/\.mp4$/, ''));
  onDisk.push({ name: file.replace(/\.mp4$/, ''), file: resolve(OUT, file), ...probed, errors: fresh?.errors ?? null });
}
const manifest = { aim: 'wasm-lookDx-on-live-tick', pointerLock: 'WrongDocumentError', clips: onDisk, failures };
await writeFile(resolve(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
if (failures.length) {
  console.error(JSON.stringify(failures, null, 2));
  process.exitCode = 1;
}
console.log(`wrote ${results.length} clip(s) to ${OUT}`);

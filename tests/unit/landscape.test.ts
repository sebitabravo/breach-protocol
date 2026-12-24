import { afterEach, describe, expect, it, vi } from 'vitest';
import { enterLandscape, isPhone, leaveLandscape, mustRotate, PHONE_SHORT_SIDE } from '../../src/core/landscape';
import { ScreenWake } from '../../src/core/wake-lock';

afterEach(() => vi.unstubAllGlobals());

describe('mustRotate', () => {
  const phone = { portrait: true, coarse: true, shortSide: 390 };

  it('stops a phone held upright', () => {
    expect(mustRotate(phone)).toBe(true);
  });

  it('lets through a phone on its side, a tablet and a narrow desktop window', () => {
    expect(mustRotate({ ...phone, portrait: false })).toBe(false);
    expect(mustRotate({ ...phone, shortSide: PHONE_SHORT_SIDE })).toBe(false);
    expect(mustRotate({ ...phone, coarse: false })).toBe(false);
  });
});

describe('isPhone', () => {
  it('holds in both postures, and leaves out tablets and touch laptops', () => {
    expect(isPhone({ coarse: true, shortSide: 390 })).toBe(true);
    expect(isPhone({ coarse: true, shortSide: 768 })).toBe(false);
    expect(isPhone({ coarse: false, shortSide: 390 })).toBe(false);
  });
});

describe('orientation lock', () => {
  const setup = (lock: () => Promise<void>, fullscreen: () => Promise<void>) => {
    const calls: string[] = [];
    const root = {
      requestFullscreen: () => { calls.push('fullscreen'); return fullscreen(); },
    } as unknown as HTMLElement;
    const doc = {
      fullscreenElement: null as unknown,
      exitFullscreen: () => { calls.push('exit'); return Promise.resolve(); },
    };
    vi.stubGlobal('document', doc);
    vi.stubGlobal(
      'screen',
      { orientation: { lock: () => { calls.push('lock'); return lock(); }, unlock: () => calls.push('unlock') } });
    return { calls, root, doc };
  };

  it('goes fullscreen first, because the lock needs it', async () => {
    const { calls, root } = setup(() => Promise.resolve(), () => Promise.resolve());
    await enterLandscape(root);
    expect(calls).toEqual(['fullscreen', 'lock']);
  });

  it('never throws where the browser refuses both, as iPhone does', async () => {
    const no = () => Promise.reject(new Error('NotSupportedError'));
    const { root } = setup(no, no);
    await expect(enterLandscape(root)).resolves.toBeUndefined();
    vi.stubGlobal('screen', {});
    await expect(enterLandscape({} as HTMLElement)).resolves.toBeUndefined();
    expect(() => leaveLandscape()).not.toThrow();
  });

  it('gives the screen back on the way to the menu', () => {
    const { calls, doc } = setup(() => Promise.resolve(), () => Promise.resolve());
    doc.fullscreenElement = {};
    leaveLandscape();
    expect(calls).toEqual(['unlock', 'exit']);
  });
});

describe('ScreenWake', () => {
  function setup(request: () => Promise<unknown>) {
    let visible: () => void = () => undefined;
    const doc = { hidden: false, addEventListener: (_: string, listener: () => void) => { visible = listener; } };
    vi.stubGlobal('document', doc);
    vi.stubGlobal('navigator', { wakeLock: { request } });
    return { wake: new ScreenWake(new AbortController().signal), doc, back: () => visible() };
  }
  const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });

  it('holds the screen during a match and releases it after', async () => {
    const release = vi.fn(() => Promise.resolve());
    const { wake } = setup(() => Promise.resolve({ released: false, release }));
    wake.hold();
    await flush();
    wake.release();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('asks again when the tab returns, only if a match is on', async () => {
    const request = vi.fn(() => Promise.resolve({ released: true, release: () => Promise.resolve() }));
    const { wake, back } = setup(request);
    wake.hold();
    await flush();
    back();
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
    wake.release();
    back();
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('drops a lock that arrives after the match ended, and ignores a refusal', async () => {
    const release = vi.fn(() => Promise.resolve());
    const { wake } = setup(() => Promise.resolve({ released: false, release }));
    wake.hold();
    wake.release();
    await flush();
    expect(release).toHaveBeenCalledTimes(1);
    const refused = setup(() => Promise.reject(new Error('NotAllowedError')));
    refused.wake.hold();
    await expect(flush()).resolves.toBeUndefined();
  });
});

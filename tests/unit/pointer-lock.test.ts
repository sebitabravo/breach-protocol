import { describe, expect, it, vi } from 'vitest';
import { lockPointer } from '../../src/input/pointer-lock';

const refusal = (name: string) => Object.assign(new Error(name), { name });

describe('lockPointer', () => {
  it('asks for raw movement, without the acceleration of the system', async () => {
    const requestPointerLock = vi.fn(() => Promise.resolve());
    await lockPointer({ requestPointerLock });
    expect(requestPointerLock.mock.calls).toEqual([[{ unadjustedMovement: true }]]);
  });

  it('still captures the mouse where the system has no raw movement', async () => {
    const requestPointerLock = vi.fn((options?: PointerLockOptions) =>
      options?.unadjustedMovement ? Promise.reject(refusal('NotSupportedError')) : Promise.resolve());
    await expect(lockPointer({ requestPointerLock })).resolves.toBeUndefined();
    expect(requestPointerLock).toHaveBeenCalledTimes(2);
  });

  it('does not insist when the browser refuses for another reason', async () => {
    const requestPointerLock = vi.fn(() => Promise.reject(refusal('SecurityError')));
    await expect(lockPointer({ requestPointerLock })).rejects.toThrow('SecurityError');
    expect(requestPointerLock).toHaveBeenCalledTimes(1);
  });
});

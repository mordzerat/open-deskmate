import { describe, it, expect } from 'vitest';
import { getIpcErrorMessage } from '@/lib/ipc-errors';

describe('getIpcErrorMessage', () => {
  it("strips Electron's remote-method prefix and the error class name", () => {
    const error = new Error(
      "Error invoking remote method 'settings:add-api-key': KeychainUnavailableError: OS keychain unavailable: the secret was not saved."
    );
    expect(getIpcErrorMessage(error, 'fallback')).toBe('OS keychain unavailable: the secret was not saved.');
  });

  it('keeps plain messages as they are', () => {
    expect(getIpcErrorMessage(new Error('Invalid key'), 'fallback')).toBe('Invalid key');
  });

  it('uses the fallback when there is no message', () => {
    expect(getIpcErrorMessage(undefined, 'fallback')).toBe('fallback');
    expect(getIpcErrorMessage(new Error(''), 'fallback')).toBe('fallback');
  });
});

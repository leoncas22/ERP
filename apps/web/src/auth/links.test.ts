import { describe, expect, it, vi } from 'vitest';
import { takeEmailedLink } from './links';

describe('emailed links', () => {
  it('takes the token out of the address bar and the history at once', () => {
    for (const kind of ['invitation', 'password-reset'] as const) {
      const replaceState = vi.fn();
      expect(
        takeEmailedLink({ pathname: `/${kind}`, hash: '#link-token' }, { replaceState }),
      ).toEqual({ kind, token: 'link-token' });
      expect(replaceState.mock.calls).toEqual([[null, '', '/']]);
    }
  });

  it('leaves every other address alone', () => {
    const replaceState = vi.fn();
    for (const pathname of ['/', '/users', '/password-reset/x', '/toString']) {
      expect(takeEmailedLink({ pathname, hash: '#link-token' }, { replaceState })).toBeNull();
    }
    expect(replaceState).not.toHaveBeenCalled();
  });
});

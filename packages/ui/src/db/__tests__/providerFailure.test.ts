import { describe, expect, it } from 'vitest';
import { isProviderFailure } from '../providerFailure';

describe('native provider fallbacks', () => {
  it.each(['HTTP error from Xtream streams: 458', 'Failed to connect to M3U URL: timed out',
    'Failed to read Xtream Series streams: connection lost', 'EMPTY_PLAYLIST', 'database is locked'])(
    'does not repeat %s in the WebView', message => expect(isProviderFailure(message)).toBe(true));
  it('still supports the compatibility parser', () => {
    expect(isProviderFailure('invalid type: sequence, expected a string')).toBe(false);
  });
});

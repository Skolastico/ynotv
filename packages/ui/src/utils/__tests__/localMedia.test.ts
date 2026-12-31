import { describe, expect, it } from 'vitest';
import { isLocalUrl } from '../localMedia';

describe('local playback', () => {
  it('recognises local names, IPv6 and private IPv4 without matching public lookalikes', () => {
    for (const host of ['nas', 'media.local', 'host.lan', 'nas.home.arpa', '127.0.0.1', '172.20.1.3', '192.168.10.11',
      '10.0.1.1', '169.254.1.3', '[::1]', '[fe80::43]', '[fd10:2211::1]']) {
      expect(isLocalUrl('http://' + host + ':8585/lists/live.ts?token=x'), host).toBe(true);
    }
    for (const host of ['10.example.org', '192.168.1.2.example.com', '172.32.0.1', '172.15.0.11', 'nas.local.com', '[2001:db8::1]']) {
      expect(isLocalUrl('https://' + host + '/live.ts'), host).toBe(false);
    }
    expect(isLocalUrl('rtp://@239.1.1.1:8000')).toBe(false);
    expect(isLocalUrl('not a url')).toBe(false);
  });
});

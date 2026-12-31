import { describe, expect, it, vi } from 'vitest';
import type { LoaderCallbacks, LoaderContext, LoaderConfiguration } from 'hls.js';
import { createHlsLoader, needsNativePlayback } from '../multiviewHls';

const input = { url: 'http://example.test/playlist.m3u8', responseType: 'text' };
const config = { timeout: 500 } as LoaderConfiguration;
function handlers(): LoaderCallbacks<LoaderContext> {
  return { onSuccess: vi.fn(), onError: vi.fn(), onTimeout: vi.fn(), onAbort: vi.fn(), onProgress: vi.fn() };
}

describe('HLS multiview loader', () => {
  it('keeps TS and multicast addresses intact for the native player', () => {
    expect(needsNativePlayback('rtp://@239.1.1.1:8000')).toBe(true);
    expect(needsNativePlayback('http://example.test/channel.TS?token=a')).toBe(true);
    expect(needsNativePlayback('http://example.test/stream?file=a.ts')).toBe(false);
    expect(needsNativePlayback(input.url)).toBe(false);
  });

  it('keeps byte ranges, user agent and redirected base URL for relative segments', async () => {
    const response = new Response(new Uint8Array([0x47, 2, 3]), { status: 206, headers: { age: '5' } });
    Object.defineProperty(response, 'url', { value: 'http://cdn.test/segment' });
    const http = vi.fn().mockResolvedValue(response);
    const loader = new (createHlsLoader('test-player', http))();
    const callbacks = handlers();
    const ctx = { ...input, responseType: 'arraybuffer', rangeStart: 10, rangeEnd: 13 };
    loader.load(ctx, config, callbacks);
    await vi.waitFor(() => expect(callbacks.onSuccess).toHaveBeenCalledOnce());
    const headers = http.mock.calls[0][1].headers;
    expect(headers.get('Range')).toBe('bytes=10-12');
    expect(headers.get('User-Agent')).toBe('test-player');
    expect(loader.stats.loaded).toBe(3);
    expect(loader.getCacheAge()).toBe(5);
    expect(callbacks.onSuccess).toHaveBeenCalledWith(
      expect.objectContaining({ url: 'http://cdn.test/segment', data: expect.any(ArrayBuffer) }), loader.stats, ctx, response);
  });

  it('stops abandoned requests without late callbacks', async () => {
    const http = vi.fn().mockResolvedValue(new Response('#EXTM3U'));
    const loader = new (createHlsLoader(undefined, http))();
    const callbacks = handlers();
    loader.load(input, config, callbacks);
    loader.abort();
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(http.mock.calls[0][1].signal.aborted).toBe(true);
    expect(callbacks.onAbort).toHaveBeenCalledOnce();
    expect(callbacks.onSuccess).not.toHaveBeenCalled();
    expect(callbacks.onError).not.toHaveBeenCalled();
  });

  it('reports the HTTP status without passing a URL to the error message', async () => {
    const http = vi.fn().mockResolvedValue(new Response('hidden', { status: 403 }));
    const loader = new (createHlsLoader(undefined, http))();
    const callbacks = handlers();
    loader.load(input, config, callbacks);
    await vi.waitFor(() => expect(callbacks.onError).toHaveBeenCalledOnce());
    expect(vi.mocked(callbacks.onError).mock.calls[0][0]).toEqual({ code: 403, text: 'HTTP 403' });
  });
});

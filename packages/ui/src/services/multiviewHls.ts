import { fetch as nativeFetch } from '@tauri-apps/plugin-http';
import { isTauri } from '@tauri-apps/api/core';
import { LoadStats, type Loader, type LoaderCallbacks, type LoaderConfiguration, type LoaderContext } from 'hls.js';

/** WebView requests are subject to mixed-content and CORS restrictions. Use the
 * app's existing HTTP client for the playlist AND its segments/key requests. */
export function createHlsLoader(
  userAgent?: string, transport: typeof fetch = isTauri() ? nativeFetch : fetch,
): new () => Loader<LoaderContext> & { getCacheAge(): number | null } {
  return class implements Loader<LoaderContext> {
    context: LoaderContext | null = null;
    stats = new LoadStats();
    private controller = new AbortController();
    private callbacks?: LoaderCallbacks<LoaderContext>;
    private timer?: ReturnType<typeof setTimeout>;
    private response?: Response;

    load(context: LoaderContext, config: LoaderConfiguration, callbacks: LoaderCallbacks<LoaderContext>) {
      this.context = context;
      this.callbacks = callbacks;
      const stats = this.stats;
      stats.loading.start = performance.now();
      const timeout = config.loadPolicy?.maxLoadTimeMs || config.timeout || 15000;
      this.timer = setTimeout(() => {
        if (!this.callbacks) return;
        this.finish();
        this.controller.abort();
        callbacks.onTimeout(stats, context, this.response);
      }, Math.min(timeout, 30000));

      const read = async () => {
        if (!/^https?:\/\//i.test(context.url)) throw new Error('Unsupported address');
        const headers = new Headers(context.headers);
        if (userAgent) headers.set('User-Agent', userAgent);
        if (context.rangeEnd != null && context.rangeEnd > 0) {
          headers.set('Range', 'bytes=' + (context.rangeStart ?? 0) + '-' + (context.rangeEnd - 1));
        }
        const res = await transport(context.url, { headers, signal: this.controller.signal });
        this.response = res;
        stats.loading.first = Math.max(performance.now(), stats.loading.start + 1);
        const binary = context.responseType === 'arraybuffer';
        const mime = res.headers.get('Content-Type') || '';
        // An extensionless live TS endpoint may never finish. Don't buffer it as text.
        if (!res.ok || (!binary && /^(?:video\/(?:mp2t|mp4)|text\/html)/i.test(mime))) {
          void res.body?.cancel().catch(() => {});
          throw new Error('Invalid HLS response');
        }
        const data = binary ? await res.arrayBuffer() : await res.text();
        if (!this.callbacks) return;
        stats.loading.end = Math.max(performance.now(), stats.loading.first + 1);
        stats.loaded = stats.total = typeof data === 'string' ? data.length : data.byteLength;
        this.finish();
        callbacks.onProgress?.(stats, context, data, res);
        callbacks.onSuccess({ url: res.url || context.url, data, code: res.status }, stats, context, res);
      };
      void read().catch(() => {
        if (!this.callbacks) return;
        this.finish();
        const code = this.response?.status || 0;
        callbacks.onError({ code, text: code ? 'HTTP ' + code : 'Network error' }, context, this.response, stats);
      });
    }

    private finish() {
      clearTimeout(this.timer);
      this.callbacks = undefined;
    }

    abort() {
      const callbacks = this.callbacks;
      if (!callbacks || !this.context) return;
      this.destroy();
      callbacks.onAbort?.(this.stats, this.context, this.response);
    }

    destroy() {
      if (this.callbacks) {
        this.stats.aborted = true;
        this.finish();
        this.controller.abort();
      }
    }

    getResponseHeader(name: string) { return this.response?.headers.get(name) ?? null; }
    getCacheAge() {
      const value = this.getResponseHeader('Age');
      return value !== null && Number.isFinite(Number(value)) ? Number(value) : null;
    }
  };
}

export function needsNativePlayback(url: string) {
  return !/^https?:\/\//i.test(url) || /\.(?:ts|m2ts|mp4|mkv|avi|webm|mov|mp3|aac|flac)(?:[?#]|$)/i.test(url.split(/[?#]/, 1)[0]);
}

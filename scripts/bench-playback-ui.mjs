// Run from the repository root with Node and Playwright. Set CHROME_PATH if needed.
// One dist runs a regression check. Two alternate the builds for timing.
// Events model the Windows sidecar at 30 fps. This measures Chromium renderer
// work, excluding native decoding, Tauri IPC and the provider's network.
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright');
// --hidden compares fully hidden controls and then checks their current
// timeshift position when re-opened. With two builds it alternates ABBA.
const hidden = process.argv.includes('--hidden');
const radio = process.argv.includes('--radio');
const playing = process.argv.includes('--playing') || radio;
const stall = process.argv.includes('--stall');
const gaps = process.argv.includes('--gaps');
const controls = process.argv.includes('--controls');
const normalGuide = process.argv.includes('--guide');
const pairing = process.argv.includes('--pairing');
const alerts = process.argv.includes('--alerts');
// Optional Windows sampling of the test browser's GPU process. Video decoding
// is measured separately by bench-player-windows.py.
const gpu = process.argv.includes('--gpu');
const dirs = process.argv.slice(2).filter(arg => !['--hidden', '--gpu', '--alerts', '--pairing', '--controls', '--playing', '--stall', '--gaps', '--radio', '--guide'].includes(arg));
assert.ok(dirs.length === 1 || dirs.length === 2, 'Expected one or two dist directories');
const mock = readFileSync('packages/ui/public/tauri-mock.js', 'utf8')
  // The generic mock treats every IN as a list of stream IDs, including
  // the source filter used by All Channels. Never benchmark an empty grid.
  .replace('let rows = channels;', `if (sql.includes('like') ||
    (sql.includes('source_id in (') && !sql.includes('stream_id in (') && params?.includes('mock-source'))) return channels;
    let rows = channels;`)
  .replace('stream_id: String(10000 + i),',
    `stream_id: String(10000 + i), direct_url: "http://example.test/" + i + ".${gaps ? 'm3u8' : 'ts'}", enabled: 1,`);

function installPlayer({ pairing, controls }) {
  if (pairing) Object.defineProperty(navigator, 'platform', { value: 'Win32' });
  document.addEventListener('readystatechange', () => {
    if (document.readyState !== 'interactive') return;
    const ipc = window.__TAURI_INTERNALS__;
    const invoke = ipc.invoke;
    const callbacks = new Map(), listeners = new Map();
    let next = 100;
    window.calls = [];
    window.positions = 0;
    window.probes = 0;
    window.healthRequests = 0;
    window.emitPlayer = (event, payload) => {
      for (const [id, entry] of listeners) {
        if (entry.event === event) callbacks.get(entry.handler)?.({ event, id, payload });
      }
    };
    ipc.transformCallback = cb => { callbacks.set(++next, cb); return next; };
    ipc.unregisterCallback = id => callbacks.delete(id);
    ipc.invoke = async (cmd, args) => {
      if (cmd === 'plugin:event|listen') { listeners.set(++next, args); return next; }
      if (cmd === 'plugin:event|unlisten') { listeners.delete(args.eventId); return; }
      if (controls && cmd.startsWith('plugin:window|')) {
        const method = cmd.split('|')[1];
        if (method === 'inner_size' || method === 'outer_size') return { width: innerWidth, height: innerHeight };
        if (method === 'outer_position') return { x: 0, y: 0 };
        if (method === 'scale_factor') return 1;
        if (method === 'is_maximized' || method === 'is_always_on_top') return false;
        if (method.startsWith('set_')) return;
      }
      if (pairing && cmd === 'tv_accounts') {
        window.tvCalls ||= [];
        window.tvCalls.push(args);
        if (args.action === 'discover') return { host: window.tv?.host, devices: [
          { kind: 'tv', name: 'Living Room', host: '192.168.10.24' },
          { kind: 'phone', name: 'Pixel 9', host: '192.168.10.13' },
          { kind: 'tablet', name: 'Galaxy Tab', host: '192.168.10.42' },
          { kind: 'phone', name: 'Pixel 8', host: '192.168.10.43', paired: true },
        ] };
        if (args.action === 'begin') {
          window.approved = false;
          window.destination = args.host;
          return { session: 'nonce', digits: '04827' };
        }
        if (args.action === 'approve') window.approved = true;
        if (args.action === 'wait' || args.action === 'approve') {
          if (window.refused) { window.refused = false; throw 'expired'; }
          if (!window.approved || !window.androidAccepted) return { session: 'nonce', approved: window.approved };
          window.tv = { host: window.destination, automatic: [], delivered: [], pending: [] };
        }
        if (args.action === 'send') window.tv.delivered.push(args.id);
        if (args.action === 'auto') window.tv.automatic = args.enabled ? [args.id] : [];
        if (args.action === 'forget') window.tv = {};
        return window.tv || {};
      }
      if (cmd === 'init_mpv') {
        window.initAt = performance.now();
        window.emitPlayer('mpv-ready', true);
      }
      if (cmd === 'mpv_video_metadata') {
        return { width: 1280, height: 720, fps: 30, audioChannels: 2 };
      }
      if (cmd === 'mpv_playback_health') {
        window.probes++;
        window.healthRequests++;
        return {
          'time-pos': window.positions, 'paused-for-cache': !!window.buffering,
          'core-idle': !!window.buffering, 'cache-buffering-state': window.buffering ? 20 : 100,
          'demuxer-cache-state': window.cacheSample,
        };
      }
      if (cmd === 'set_visualizer_active') {
        (window.spectrum ||= []).push(args.active);
        return;
      }
      if (cmd === 'mpv_get_property') {
        if (['time-pos', 'paused-for-cache', 'cache-buffering-state', 'demuxer-cache-state',
          'eof-reached', 'core-idle', 'idle-active'].includes(args.name)) window.healthRequests++;
        if (args.name === 'time-pos') { window.probes++; return window.positions; }
        if (args.name === 'paused-for-cache' || args.name === 'core-idle') return !!window.buffering;
        if (args.name === 'width') return 1280;
        if (args.name === 'height') return 720;
        if (args.name === 'cache-buffering-state') return 100;
      }
      if (cmd.startsWith('mpv_')) window.calls.push({ cmd, args });
      if (['mpv_get_tracks', 'mpv_get_track_list', 'get_calendar_episodes', 'get_tracked_shows'].includes(cmd)) return [];
      return invoke(cmd, args);
    };
    window.Store.load().then(store => {
      Object.assign(store.data.settings, {
        language: 'en', failoverAlwaysPlayPrimary: false, epgRefreshHours: 0, vodRefreshHours: 0,
      });
      localStorage.setItem('app-settings', JSON.stringify(store.data.settings));
    });
    new MutationObserver((_, observer) => {
      if (document.querySelector('.app .title-bar')) {
        observer.disconnect();
        requestAnimationFrame(() => requestAnimationFrame(() => { window.readyAt = performance.now(); }));
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
}

function startClock({ sampled, radio }) {
  if (radio) {
    // Count actual canvas draws independently of the monitor refresh rate.
    const clear = CanvasRenderingContext2D.prototype.clearRect;
    window.draws = 0;
    CanvasRenderingContext2D.prototype.clearRect = function (...args) {
      if (this.canvas.classList.contains('visualizer-canvas')) window.draws++;
      return clear.apply(this, args);
    };
    const bins = Array.from({ length: 64 }, (_, i) => (i % 8 + 1) / 8);
    let first = true;
    window.spectrumTimer = setInterval(() => {
      first = !first;
      window.emitPlayer('audio-spectrum-data', { bins: first ? bins : bins.slice().reverse(), wave: bins });
    }, 16);
  }
  const status = position => window.emitPlayer('mpv-status', {
    playing: true, volume: 100, muted: false, position, duration: position + 2,
    pausedForCache: false, coreIdle: false, eofReached: false,
    videoFormat: radio ? null : 'h264', videoTrackId: radio ? false : 1,
  });
  const started = performance.now();
  let lastClock = 0, lastCache = 0;
  status(0);
  window.timer = setInterval(() => {
    const ms = performance.now() - started;
    window.positions = ms / 1000;
    if (!sampled || ms - lastClock >= 250) {
      status(window.positions);
      if (!sampled) status(window.positions); // duration also changed
      lastClock = ms;
    }
    if (ms - lastCache >= (sampled ? 1000 : 250)) {
      if (!sampled) status(window.positions);
      window.emitPlayer('timeshift-update', {
        cacheStart: 0, cacheEnd: window.positions + 2, timePos: window.positions,
        behindLive: 2, cachedDuration: window.positions + 2,
      });
      lastCache = ms;
    }
  }, 1000 / 30);
}

async function checkHlsErrors(page) {
  const count = cmd => page.evaluate(cmd => window.calls.filter(c => c.cmd === cmd).length, cmd);
  await page.waitForTimeout(1700);
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('ynotv:retry-settings-changed', {
      detail: { useEventBasedReconnect: true },
    }));
    for (let i = 0; i < 4; i++) window.emitPlayer('mpv-http-error', 'Stream Not Found (404)');
  });
  await page.waitForTimeout(2200);
  assert.equal(await count('mpv_stop'), 0);
  assert.equal(await count('mpv_load'), 1);
  await page.evaluate(() => {
    clearInterval(window.timer);
    window.emitPlayer('mpv-end-file-error', 'Stream Error: loading failed');
    window.emitPlayer('mpv-stream-ended', null);
  });
  await page.waitForFunction(() => window.calls.filter(c => c.cmd === 'mpv_load').length >= 2,
    undefined, { timeout: 5000 });
  await page.waitForTimeout(1300);
  assert.equal(await count('mpv_load'), 2);
  assert.equal(await count('mpv_stop'), 1);
  console.log('Missing HLS segment ignored, terminal error retried once');
}

async function checkStallRecovery(page) {
  // A slow but growing buffer is valid. A constant reader PTS ahead of
  // the paused frame, with no new packets arriving, must not mask a stall.
  const loads = () => page.evaluate(() => window.calls.filter(c => c.cmd === 'mpv_load').length);
  await page.waitForTimeout(6200);
  assert.equal(await loads(), 1);
  assert.equal(await page.evaluate(() => window.probes), 0);
  await page.evaluate(() => {
    clearInterval(window.timer);
    window.dispatchEvent(new CustomEvent('ynotv:retry-settings-changed', {
      detail: { streamWatchdogSeconds: 4, stallDetectionEnabled: true },
    }));
    window.buffering = true;
    window.cacheSample = { 'reader-pts': window.positions + 0.9, 'cache-duration': 0.1, 'fw-bytes': 10 };
    window.timer = setInterval(() => { window.cacheSample['fw-bytes'] += 1024; }, 250);
    window.emitPlayer('mpv-status', {
      playing: true, position: window.positions, coreIdle: true, pausedForCache: true,
    });
  });
  await page.waitForTimeout(7100);
  assert.equal(await loads(), 1, 'A filling cache must not trigger a restart');
  const probes = await page.evaluate(() => {
    clearInterval(window.timer);
    window.cacheSample['fw-bytes'] = 0;
    if (window.healthRequests !== window.probes) throw new Error('Expected one IPC per health check');
    return window.probes;
  });
  assert.ok(probes >= 4);
  await page.waitForFunction(() => window.calls.filter(c => c.cmd === 'mpv_load').length >= 2,
    undefined, { timeout: 9500 });
  await page.waitForTimeout(1000);
  assert.equal(await loads(), 2);
  assert.equal(await page.evaluate(() => window.calls.filter(c => c.cmd === 'mpv_stop').length), 1);
  console.log('Growing cache preserved, frozen reader recovered once');
}

async function checkPlaybackControls(page) {
  // A fixed cache window makes it easy to detect a stale seek or a double
  // command when the mouse is released. The test only uses the mock bridge.
  const key = () => page.evaluate(() => window.calls.filter(c => c.cmd === 'mpv_seek').map(c => c.args.seconds));
  await page.evaluate(() => {
    window.setPosition = (position, video = true, playing = true) => {
      window.positions = position;
      window.emitPlayer('mpv-status', {
        playing, position, duration: 110, coreIdle: false, pausedForCache: false, eofReached: false,
        videoTrackId: video ? 1 : false, videoFormat: video ? 'h264' : null,
      });
    };
    window.setPosition(0);
    window.setPosition(11);
    window.emitPlayer('timeshift-update', {
      cacheStart: 10, timePos: 73, cacheEnd: 110, cachedDuration: 100, behindLive: 37,
    });
  });
  const guide = page.locator('.guide-minibar-seek-bar').first();
  await guide.waitFor();
  await page.waitForFunction(() => document.querySelector('.guide-minibar-seek-fill')?.style.width === '63%');
  // Hidden controls must release backdrop textures without making them
  // unreachable from the keyboard. The fixture uses V3 with blur enabled.
  const bar = page.locator('.guide-preview-minibar').first();
  const barStyle = () => bar.evaluate(el => {
    const style = getComputedStyle(el);
    return { opacity: style.opacity, filter: style.backdropFilter };
  });
  await page.mouse.move(1, 1);
  assert.deepEqual(await barStyle(), { opacity: '0', filter: 'none' });
  await page.keyboard.press('Tab');
  await bar.locator('button:enabled').first().focus();
  assert.equal((await barStyle()).opacity, '1');
  assert.notEqual((await barStyle()).filter, 'none');
  await page.evaluate(() => document.activeElement?.blur());
  assert.deepEqual(await barStyle(), { opacity: '0', filter: 'none' });
  await page.locator('.guide-preview-pane').first().hover();
  assert.equal((await barStyle()).opacity, '1');
  assert.notEqual((await barStyle()).filter, 'none');
  const box = await guide.boundingBox();
  assert.ok(box && box.width > 30);
  const x = ratio => box.x + box.width * ratio;
  const y = box.y + box.height / 2;
  await page.mouse.click(x(0.35), y);
  await page.waitForTimeout(300);
  const clicked = await key();
  assert.equal(clicked.length, 1);
  assert.ok(Math.abs(clicked[0] - 45) < 1);
  await page.mouse.move(x(0.2), y);
  await page.mouse.down();
  await page.mouse.move(x(0.75), y + 24, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const dragged = await key();
  assert.equal(dragged.length, 2);
  assert.ok(Math.abs(dragged[1] - 85) < 1);
  if (!await page.locator('.app.active-view-none').count()) {
    await page.locator('.title-bar .segmented-btn.active').first().dispatchEvent('click');
  }
  await page.waitForFunction(() => document.querySelector('.app.active-view-none'));
  await page.evaluate(() => {
    document.activeElement?.blur();
    window.setPosition(71);
    window.setPosition(73);
  });
  await page.waitForTimeout(120);
  await page.keyboard.press('ArrowLeft');
  await page.waitForTimeout(300);
  assert.deepEqual((await key()).slice(2), [63]);
  await page.mouse.move(640, 430);
  const main = page.locator('.now-playing-bar.visible .npb-clean-progressbar').first();
  await main.waitFor();
  const rect = await main.boundingBox();
  assert.ok(rect && rect.width > 100);
  const middle = rect.y + rect.height / 2;
  const pixel = ratio => rect.x + rect.width * ratio;
  await page.mouse.click(pixel(0.55), middle);
  await page.waitForTimeout(300);
  const tapped = (await key()).slice(3);
  assert.equal(tapped.length, 1);
  assert.ok(Math.abs(tapped[0] - 65) < 1);
  await page.mouse.move(pixel(0.45), middle);
  await page.mouse.down();
  await page.mouse.move(pixel(0.25), middle - 15, { steps: 4 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const mainDrag = (await key()).slice(4);
  assert.equal(mainDrag.length, 1);
  assert.ok(Math.abs(mainDrag[0] - 35) < 1);
  await page.locator('.now-playing-bar.visible button[title^="Picture-in-Picture"]').first().click();
  const pip = page.locator('.pip-media-bar.visible .pip-seek-bar').first();
  await pip.waitFor({ timeout: 5000 });
  const mini = await pip.boundingBox();
  assert.ok(mini && mini.width > 40);
  await page.mouse.click(mini.x + mini.width * 0.6, mini.y + mini.height / 2);
  await page.waitForTimeout(300);
  const pipClick = (await key()).slice(5);
  assert.equal(pipClick.length, 1);
  assert.ok(Math.abs(pipClick[0] - 70) < 1);
  await page.locator('.pip-exit-btn').first().click();
  await page.mouse.move(640, 430);
  await main.waitFor();
  await page.evaluate(() => {
    window.emitPlayer('timeshift-update', null);
    window.setPosition(82);
  });
  await page.waitForTimeout(80);
  await page.evaluate(() => window.setPosition(84));
  await page.waitForFunction(() => document.querySelector('.npb-clean-time-elapsed')?.textContent?.endsWith('1:24'));
  assert.deepEqual(await page.evaluate(() => window.spectrum ?? []), []);
  await page.evaluate(() => { window.setPosition(74, false); window.setPosition(75, false); });
  await page.waitForFunction(() => window.spectrum?.at(-1) === true);
  await page.evaluate(() => window.setPosition(76, false, false));
  await page.waitForFunction(() => window.spectrum.at(-1) === false);
  await page.evaluate(() => window.setPosition(76, false, true));
  await page.waitForFunction(() => window.spectrum.at(-1) === true);
  for (const hidden of [true, false]) {
    await page.evaluate(hidden => {
      Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
    await page.waitForFunction(hidden => window.spectrum.at(-1) === !hidden, hidden);
  }
  await page.evaluate(() => window.setPosition(77));
  await page.waitForFunction(() => window.spectrum.at(-1) === false);
  assert.deepEqual(await page.evaluate(() => window.spectrum), [true, false, true, false, true, false]);
  console.log('Guide, main and PiP seeks, keyboard, fallback clock, radio pause/resume and return to TV passed');
}

async function checkRecovery(page) {
  await page.evaluate(() => {
    window.buffering = true;
    window.emitPlayer('mpv-status', {
      playing: true, position: window.positions, coreIdle: true, pausedForCache: true,
    });
  });
  await page.waitForTimeout(2200);
  assert.ok(await page.evaluate(() => window.probes > 0));
  await page.evaluate(() => {
    window.buffering = false;
    window.emitPlayer('mpv-status', {
      playing: true, position: window.positions + 1, coreIdle: false, pausedForCache: false,
    });
    const get = window.storage.getSource;
    let delay = true;
    window.storage.getSource = async id => {
      if (delay) {
        delay = false;
        await new Promise(resolve => { window.releaseFirst = resolve; });
      }
      return get(id);
    };
  });
  await page.getByText('Channel 2', { exact: true }).first().dispatchEvent('click');
  await page.waitForFunction(() => window.releaseFirst !== undefined);
  const tracks = () => page.evaluate(() => window.calls.filter(c => c.cmd === 'mpv_get_track_list').length);
  const before = await tracks();
  await page.waitForTimeout(1100);
  assert.equal(await tracks(), before, 'Did not poll tracks on a superseded channel');
  await page.getByText('Channel 3', { exact: true }).first().dispatchEvent('click');
  await page.waitForFunction(() => window.calls.some(x => x.cmd === 'mpv_load' && x.args.url.endsWith('/3.ts')));
  await page.evaluate(() => window.releaseFirst());
  await page.waitForTimeout(800);
  assert.ok(await tracks() > before, 'New channel began track selection');
  const urls = await page.evaluate(() => window.calls.filter(x => x.cmd === 'mpv_load').map(x => x.args.url));
  assert.deepEqual(urls, ['http://example.test/1.ts', 'http://example.test/3.ts']);
  console.log('Temporary buffering and out-of-order channel resolutions passed');
}

const browser = await chromium.launch({
  headless: true, chromiumSandbox: true, executablePath: process.env.CHROME_PATH,
  args: ['--disable-background-networking', '--disable-sync', '--no-first-run', '--disable-extensions',
    ...(gpu ? ['--enable-gpu', '--use-angle=d3d11'] : [])],
});

async function startGpuMeasurement() {
  const session = await browser.newBrowserCDPSession();
  const processInfo = async () => (await session.send('SystemInfo.getProcessInfo')).processInfo;
  const { gpu: info } = await session.send('SystemInfo.getInfo');
  const target = (await processInfo()).find(p => p.type === 'GPU');
  assert.ok(target, 'Missing browser GPU process');
  const child = spawn('python', [fileURLToPath(new URL('./windows_gpu.py', import.meta.url)), String(target.id)],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
  const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  child.on('error', error => child.stdout.destroy(error));
  assert.equal((await output.next()).value, 'ready', 'Windows process counters unavailable');
  const first = await processInfo();
  assert.ok(first.some(p => p.id === target.id && p.type === 'GPU'));
  return async () => {
    child.stdin.end();
    const last = await processInfo();
    await session.detach();
    const counters = JSON.parse((await output.next()).value);
    assert.ok('3D' in counters.gpu_pct, 'No hardware 3D counter');
    const cpuMs = type => {
      const before = first.filter(p => p.type === type);
      assert.ok(before.length > 0);
      return Math.round(1000 * before.reduce((sum, p) => {
        const after = last.find(q => q.id === p.id && q.type === type);
        assert.ok(after, 'Browser process changed during measurement');
        return sum + after.cpuTime - p.cpuTime;
      }, 0));
    };
    return { ...counters, adapter: info.auxAttributes.glRenderer,
      rendererCpuMs: cpuMs('renderer'), gpuProcessCpuMs: cpuMs('GPU') };
  };
}

async function checkPairing(page) {
  await page.locator('button[title="Settings"]').first().dispatchEvent('click');
  await page.locator('.settings-body').first().waitFor();
  if (!(await page.locator('.sources-tab-content').count())) {
    await page.getByText('Sources', { exact: true }).first().click();
  }
  const sources = page.locator('.sources-tab-content');
  const tab = sources.getByText('Android', { exact: true }).first();
  if (await tab.isVisible()) await tab.click();
  else await sources.locator('.settings-subtabs select').selectOption({ label: 'Android' });

  const panel = page.locator('.tv-accounts');
  const button = text => panel.getByRole('button', { name: text, exact: true });
  const choose = button('Pair');
  const confirm = button('Digits match');
  const automatic = panel.locator('input[type="checkbox"]').first();
  await choose.first().waitFor();
  assert.equal(await choose.count(), 3);
  assert.equal(await panel.locator('input').count(), 0);
  for (const text of ['Android TV', 'Phone', 'Tablet', 'Already paired']) {
    assert.ok((await panel.innerText()).includes(text));
  }
  await choose.nth(1).click();
  assert.equal(await panel.locator('output').innerText(), '04827');
  await confirm.click();
  await panel.getByText('Waiting for confirmation on Android…').waitFor();
  assert.equal(await automatic.count(), 0);
  await button('Cancel').click();

  await choose.nth(2).click();
  await confirm.waitFor();
  await page.evaluate(() => { window.refused = true; });
  await panel.getByText(/Pairing declined/).waitFor({ timeout: 5000 });
  await button('Enter IP manually').click();
  await panel.locator('input').fill('192.168.10.2');
  await panel.locator('[type="submit"]').click();
  await button('Cancel').click();

  await choose.first().click();
  await confirm.click();
  await page.evaluate(() => { window.androidAccepted = true; });
  await automatic.waitFor();
  assert.equal(await automatic.isChecked(), false);
  assert.deepEqual(await page.evaluate(() => window.tvCalls.filter(x => x.action === 'begin').map(x => x.host)),
    ['192.168.10.13', '192.168.10.42', '192.168.10.2', '192.168.10.24']);
  await panel.getByText('Send now', { exact: true }).first().click();
  await automatic.check();
  await automatic.uncheck();
  await button('Forget device').first().click();
  await panel.locator('.tv-forget .add-btn').click();
  // Android already accepted when the PC user confirms.
  await choose.nth(2).click();
  await confirm.click();
  await automatic.waitFor();
  const calls = await page.evaluate(() => window.tvCalls);
  assert.deepEqual(calls.map(x => x.action).filter(x => ['send', 'auto', 'forget'].includes(x)),
    ['send', 'auto', 'auto', 'forget']);
  assert.ok(calls.every(x => !('code' in x) && !('digits' in x)));
  console.log('Discovery list, manual fallback, cancel, decline, both confirmation orders and sending passed');
}

async function sample(dir, playback) {
  const dist = path.resolve(dir);
  const page = await browser.newPage({
    viewport: { width: 1440, height: 800 },
    reducedMotion: gpu ? 'no-preference' : 'reduce', serviceWorkers: 'block',
  });
  const errors = [];
  let score = 55;
  const date = new Date(Date.now() - 600000).toISOString();
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(10000);
  try {
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (alerts && url.hostname === 'a.espncdn.com' && /^\/i\/teamlogos\/nba\/500\/[12]\.png$/.test(url.pathname)) {
        const color = url.pathname.endsWith('/1.png') ? '#128653' : '#c02e48';
        return route.fulfill({ contentType: 'image/svg+xml', body:
          `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill="${color}" d="M3 3h26v14q0 8-13 14Q3 25 3 17Z"/><path stroke="white" stroke-width="3" d="M10 10h12m-12 6h12m-12 6h8"/></svg>` });
      }
      if (alerts && url.hostname === 'site.web.api.espn.com') {
        const events = url.pathname.endsWith('/nba/scoreboard') ? [{
          id: '4455', name: 'Boston at Chicago', date,
          status: { type: { state: 'in', name: 'STATUS_IN_PROGRESS' }, period: 3, displayClock: '5:42' },
          competitions: [{ competitors: [
            { homeAway: 'home', team: { id: '2', displayName: 'Chicago', abbreviation: 'CHI' }, score },
            { homeAway: 'away', team: { id: '1', displayName: 'Boston', abbreviation: 'BOS' }, score: 60 },
          ] }],
        }] : [];
        return route.fulfill({ json: { events }, headers: { 'Access-Control-Allow-Origin': '*' } });
      }
      if (url.origin !== 'https://desktop.test') return route.abort();
      const file = path.resolve(dist, '.' + url.pathname);
      if (!file.startsWith(dist + path.sep) || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
        return route.fulfill({ status: 404, body: '' });
      }
      return route.fulfill({ path: file });
    });
    await page.addInitScript({ content: mock });
    await page.addInitScript(installPlayer, { pairing, controls });
    await page.goto('https://desktop.test/index.html?ui=v3&theme=dark', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.readyAt && window.initAt);
    const times = await page.evaluate(() => [Math.round(window.readyAt), Math.round(window.initAt)]);
    assert.deepEqual(errors, []);
    if (!playback) return times;
    await page.locator('.whats-new-close').first().click();
    await page.waitForTimeout(500);
    if (pairing) {
      await checkPairing(page);
      assert.deepEqual(errors, []);
      return;
    }
    const input = page.locator('.title-bar-search-input').first();
    await input.fill('Channel');
    await input.press('Enter');
    await page.locator('.guide-search-tabs').first().waitFor();
    await page.waitForTimeout(500);
    await page.evaluate(() => {
      const get = window.storage.getSource;
      window.sourceReads = 0;
      window.storage.getSource = id => { window.sourceReads++; return get(id); };
    });
    await page.getByText('Channel 1', { exact: true }).first().dispatchEvent('click');
    await page.waitForFunction(() => window.calls.some(x => x.cmd === 'mpv_load'));
    const reads = await page.evaluate(() => window.sourceReads);
    const sampling = await page.evaluate(() => window.calls.find(x => x.cmd === 'mpv_load').args.live === true);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    if (controls) {
      await checkPlaybackControls(page);
      assert.deepEqual(errors, []);
      return;
    }
    await page.evaluate(startClock, { sampled: sampling, radio });
    if (normalGuide) {
      await page.locator('.title-bar-search-clear').click();
      await page.locator('.title-bar-search-input').blur();
      await page.locator('.guide-search-tabs').waitFor({ state: 'detached' });
      await page.locator('.guide-channel-row.currently-playing').first().waitFor();
      assert.ok(await page.locator('.guide-channel-row').count() >= 3);
      if (playback === 'check' && !gpu) {
        const row = page.locator('.guide-channel-row.currently-playing').first();
        assert.equal(await row.evaluate(el => getComputedStyle(el, '::before').animationName), 'none');
      }
    }
    if (stall || gaps) {
      await (gaps ? checkHlsErrors : checkStallRecovery)(page);
      assert.deepEqual(errors, []);
      return;
    }
    if (alerts) {
      const sports = page.locator('.title-bar button').filter({ hasText: /Sports/i }).first();
      const capture = async name => {
        if (process.env.ALERT_SHOTS) await page.screenshot({path: path.join(process.env.ALERT_SHOTS, name + '.png')});
      };
      try {
        await sports.dispatchEvent('click');
        const bell = page.locator('.game-card[data-key="4455"] .match-bell').first();
        await bell.click();
        await page.locator('.match-following').waitFor();
        assert.equal(await bell.getAttribute('aria-pressed'), 'true');
        assert.equal(await page.locator('.game-detail-modal,.match-notice').count(), 0);
        await capture('follow');
        await sports.dispatchEvent('click');
        await page.locator('.app.active-view-none').waitFor({ state: 'attached' });
        score = 58;
        await page.locator('.match-notice').waitFor({ timeout: 21000 });
        const result = page.locator('.match-notice-result');
        assert.deepEqual(await result.locator('bdi').allTextContents(), ['BOS', 'CHI']);
        assert.equal(await result.locator('strong').innerText(), '60 – 58');
        await page.waitForFunction(() => document.querySelectorAll('.match-crest img').length === 2 &&
          [...document.querySelectorAll('.match-crest img')].every(image => image.naturalWidth > 0));
        assert.deepEqual(await result.locator('img').evaluateAll(images => images.map(i => i.src.split('/').pop())), ['1.png', '2.png']);
        assert.equal(await page.evaluate(() => window.calls.filter(c => c.cmd === 'mpv_load').length), 1);
        await capture('alert');
        await result.locator('img').first().dispatchEvent('error');
        await result.locator('.match-crest').first().filter({ hasText: /^B$/ }).waitFor();
        assert.equal(await result.locator('img').count(), 1);
        await page.locator('.match-notice button').click();
        await page.mouse.move(600, 17);
        await sports.dispatchEvent('click');
        await page.locator('.match-following button').first().click();
        await page.locator('.match-following').waitFor({ state: 'hidden' });
        assert.equal(await page.evaluate(() => localStorage.getItem('ynotv.followed-games.v1')), null);
        assert.deepEqual(errors, []);
        console.log('Follow, score alert on another stream, dismiss and unfollow passed');
        return times;
      } catch (e) {
        await capture('failure');
        console.log(errors, await page.locator('.title-bar').first().innerText());
        throw e;
      }
    }
    if (hidden || playing) {
      if (!await page.locator('.app.active-view-none').count()) {
        await page.locator('.title-bar .segmented-btn.active').first().dispatchEvent('click');
      }
      await page.mouse.move(655, 422);
      if (playing) {
        await page.locator('.now-playing-bar.visible').first().hover();
      } else {
        await page.locator('.app.controls-hidden.active-view-none').waitFor({ state: 'attached' });
      }
      await page.waitForTimeout(1400);
    } else await page.waitForTimeout(2100);
    const metrics = async () => Object.fromEntries(
      (await cdp.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]));
    const finishGpu = gpu && await startGpuMeasurement();
    const startDraws = radio && await page.evaluate(() => window.draws);
    const start = await metrics();
    await page.waitForTimeout(hidden || playing ? 8000 : 6000);
    const end = await metrics();
    const draws = radio ? (await page.evaluate(() => {
      clearInterval(window.spectrumTimer);
      return window.draws;
    })) - startDraws : undefined;
    if (radio) assert.ok(draws > 25, 'Expected a visible radio canvas');
    const graphics = finishGpu ? await finishGpu() : {};
    await page.evaluate(() => clearInterval(window.timer));
    await cdp.send('HeapProfiler.collectGarbage');
    const retained = await metrics();
    const loads = await page.evaluate(() => window.calls.filter(x => x.cmd === 'mpv_load').length);
    assert.equal(loads, 1);
    const probes = await page.evaluate(() => window.probes);
    const subtitleIpc = await page.evaluate(() => window.calls.filter(c =>
      (c.cmd === 'mpv_set_property' && c.args.name.startsWith('sub-')) ||
      (c.cmd === 'mpv_set_properties' && c.args.properties.some(([name]) => name.startsWith('sub-')))
    ).length);
    console.log(JSON.stringify({
      dir, sampling, reads, times, probes, subtitleIpc, draws, ...graphics,
      layout: end.LayoutCount - start.LayoutCount,
      recalc: end.RecalcStyleCount - start.RecalcStyleCount,
      taskMs: Math.round((end.TaskDuration - start.TaskDuration) * 1000),
      scriptMs: Math.round((end.ScriptDuration - start.ScriptDuration) * 1000),
      heapMiB: +(retained.JSHeapUsedSize / 1048576).toFixed(2),
    }));
    if (playing) {
      assert.equal(probes, 0);
      assert.equal(await page.locator('.now-playing-bar.visible').count(), 1);
      assert.deepEqual(errors, []);
      return times;
    }
    if (hidden) {
      assert.equal(probes, 0);
      await page.evaluate(() => window.emitPlayer('timeshift-update', {
        cacheStart: 10, timePos: 73, cacheEnd: 110, cachedDuration: 100, behindLive: 37,
      }));
      await page.mouse.move(520, 434);
      await page.waitForFunction(() => {
        const fill = document.querySelector('.now-playing-bar.visible .npb-clean-progress-fill');
        return fill?.style.width === '63%' || fill?.style.transform === 'scaleX(0.63)';
      });
      await page.locator('.title-bar .segmented-btn').first().dispatchEvent('click');
      await page.locator('.guide-panel.visible').first().waitFor();
      assert.deepEqual(errors, []);
      console.log('Restored current timeshift position and guide');
      return times;
    }
    if (playback === 'check' && !normalGuide) {
      assert.equal(reads, 1);
      assert.equal(probes, 0);
      await checkRecovery(page);
    }
    await page.mouse.move(70, 18);
    await page.locator('button[title="Settings"]').first().dispatchEvent('click');
    await page.locator('.settings-body').first().waitFor();
    assert.deepEqual(errors, []);
    return times;
  } finally {
    await page.close();
  }
}

try {
  if ((hidden || playing) && dirs.length === 2) {
    for (const dir of [...dirs, ...dirs.slice().reverse()]) await sample(dir, true);
  } else if (dirs.length === 1) {
    await sample(dirs[0], 'check');
  } else {
    for (const dir of dirs) await sample(dir, false);
    for (let round = 0; round < 6; round++) {
      for (const dir of dirs) {
        const times = await sample(dir, round < 3);
        if (round >= 3) console.log(JSON.stringify({ dir, times }));
      }
      dirs.reverse();
    }
  }
} finally {
  await browser.close();
}

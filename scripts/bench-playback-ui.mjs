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
const alerts = process.argv.includes('--alerts');
// Optional Windows sampling of the test browser's GPU process. Video decoding
// is measured separately by bench-player-windows.py.
const gpu = process.argv.includes('--gpu');
const dirs = process.argv.slice(2).filter(arg => !['--hidden', '--gpu', '--alerts'].includes(arg));
assert.ok(dirs.length === 1 || dirs.length === 2, 'Expected one or two dist directories');
const mock = readFileSync('packages/ui/public/tauri-mock.js', 'utf8')
  .replace('let rows = channels;', "if (sql.includes('like')) return channels; let rows = channels;")
  .replace('stream_id: String(10000 + i),',
    'stream_id: String(10000 + i), direct_url: "http://example.test/" + i + ".ts", enabled: 1,');

function installPlayer() {
  document.addEventListener('readystatechange', () => {
    if (document.readyState !== 'interactive') return;
    const ipc = window.__TAURI_INTERNALS__;
    const invoke = ipc.invoke;
    const callbacks = new Map(), listeners = new Map();
    let next = 100;
    window.calls = [];
    window.positions = 0;
    window.probes = 0;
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
      if (cmd === 'init_mpv') {
        window.initAt = performance.now();
        window.emitPlayer('mpv-ready', true);
      }
      if (cmd === 'mpv_get_property') {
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

function startClock(sampled) {
  const status = position => window.emitPlayer('mpv-status', {
    playing: true, volume: 100, muted: false, position, duration: position + 2,
    pausedForCache: false, coreIdle: false, eofReached: false, videoFormat: 'h264', videoTrackId: 1,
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
    if (ms - lastCache >= (sampled ? 500 : 250)) {
      if (!sampled) status(window.positions);
      window.emitPlayer('timeshift-update', {
        cacheStart: 0, cacheEnd: window.positions + 2, timePos: window.positions,
        behindLive: 2, cachedDuration: window.positions + 2,
      });
      lastCache = ms;
    }
  }, 1000 / 30);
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
  await page.getByText('Channel 3', { exact: true }).first().dispatchEvent('click');
  await page.waitForFunction(() => window.calls.some(x => x.cmd === 'mpv_load' && x.args.url.endsWith('/3.ts')));
  await page.evaluate(() => window.releaseFirst());
  await page.waitForTimeout(500);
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

async function sample(dir, playback) {
  const dist = path.resolve(dir);
  const page = await browser.newPage({
    viewport: { width: 1440, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  const errors = [];
  let score = 55;
  const date = new Date(Date.now() - 600000).toISOString();
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(10000);
  try {
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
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
    await page.addInitScript(installPlayer);
    await page.goto('https://desktop.test/index.html?ui=v3&theme=dark', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.readyAt && window.initAt);
    const times = await page.evaluate(() => [Math.round(window.readyAt), Math.round(window.initAt)]);
    assert.deepEqual(errors, []);
    if (!playback) return times;
    await page.locator('.whats-new-close').first().click();
    await page.waitForTimeout(500);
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
    await page.evaluate(startClock, sampling);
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
        assert.match(await page.locator('.match-notice-result').innerText(), /BOS\s+60 – 58\s+CHI/);
        assert.equal(await page.evaluate(() => window.calls.filter(c => c.cmd === 'mpv_load').length), 1);
        await capture('alert');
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
    if (hidden) {
      if (!await page.locator('.app.active-view-none').count()) {
        await page.locator('.title-bar .segmented-btn.active').first().dispatchEvent('click');
      }
      await page.mouse.move(655, 422);
      await page.locator('.app.controls-hidden.active-view-none').waitFor({ state: 'attached' });
      await page.waitForTimeout(1400);
    } else await page.waitForTimeout(2100);
    const metrics = async () => Object.fromEntries(
      (await cdp.send('Performance.getMetrics')).metrics.map(({ name, value }) => [name, value]));
    const finishGpu = gpu && await startGpuMeasurement();
    const start = await metrics();
    await page.waitForTimeout(hidden ? 8000 : 6000);
    const end = await metrics();
    const graphics = finishGpu ? await finishGpu() : {};
    await page.evaluate(() => clearInterval(window.timer));
    await cdp.send('HeapProfiler.collectGarbage');
    const retained = await metrics();
    const loads = await page.evaluate(() => window.calls.filter(x => x.cmd === 'mpv_load').length);
    assert.equal(loads, 1);
    const probes = await page.evaluate(() => window.probes);
    console.log(JSON.stringify({
      dir, sampling, reads, times, probes, ...graphics,
      layout: end.LayoutCount - start.LayoutCount,
      recalc: end.RecalcStyleCount - start.RecalcStyleCount,
      taskMs: Math.round((end.TaskDuration - start.TaskDuration) * 1000),
      scriptMs: Math.round((end.ScriptDuration - start.ScriptDuration) * 1000),
      heapMiB: +(retained.JSHeapUsedSize / 1048576).toFixed(2),
    }));
    if (hidden) {
      assert.equal(probes, 0);
      await page.evaluate(() => window.emitPlayer('timeshift-update', {
        cacheStart: 10, timePos: 73, cacheEnd: 110, cachedDuration: 100, behindLive: 37,
      }));
      await page.mouse.move(520, 434);
      await page.waitForFunction(() => {
        const fill = document.querySelector('.now-playing-bar.visible .npb-clean-progress-fill');
        return fill?.style.width === '63%';
      });
      await page.locator('.title-bar .segmented-btn').first().dispatchEvent('click');
      await page.locator('.guide-panel.visible').first().waitFor();
      assert.deepEqual(errors, []);
      console.log('Restored current timeshift position and guide');
      return times;
    }
    if (playback === 'check') {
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
  if (hidden && dirs.length === 2) {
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

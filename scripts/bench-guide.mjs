// Usage: node scripts/bench-guide.mjs [new-dist] [old-dist]
// Requires Node 22.13+, Playwright and Chromium (set CHROME_PATH if needed).
// The built app runs offline. Real in-memory SQLite runs the search, guide and
// channel queries, with Playwright as the bridge in place of native Tauri IPC.
// A fresh browser context per sample includes the app's input debounce and
// rendering. These timings do not predict native WebView2 or provider latency.
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const { chromium } = createRequire(import.meta.url)('playwright');
const ui = path.resolve(import.meta.dirname, '../packages/ui');
const current = path.resolve(process.argv[2] || path.join(ui, 'dist'));
const baseline = process.argv[3] && path.resolve(process.argv[3]);
const mock = readFileSync(path.join(ui, 'public/tauri-mock.js'), 'utf8');
const db = new DatabaseSync(':memory:');
db.exec(`
  CREATE TABLE channels(stream_id TEXT PRIMARY KEY, source_id TEXT, name TEXT, enabled INTEGER,
    category_ids TEXT, is_favorite INTEGER, channel_num INTEGER, stream_icon TEXT, epg_channel_id TEXT);
  CREATE TABLE programs_effective(id TEXT PRIMARY KEY, stream_id TEXT, title TEXT,
    description TEXT, subtitle TEXT, start TEXT, end TEXT, source_id TEXT);
  CREATE INDEX epg_stream ON programs_effective(stream_id);
`);
const channel = db.prepare("INSERT INTO channels VALUES (?, 'mock-source', ?, 1, '[1]', 0, ?, '', ?)");
const program = db.prepare("INSERT INTO programs_effective VALUES (?,?,?, '', '', ?, ?, 'mock-source')");
const now = Date.now();
const iso = minutes => new Date(now + minutes * 60000).toISOString();
db.exec('BEGIN');
for (let i = 1; i <= 7500; i++) {
  const id = String(10000 + i);
  const upcoming = i > 5000;
  channel.run(id, (upcoming ? 'Other ' : 'Orbit ') + i, i, 'id-' + i);
  program.run('pg-' + id, id, (upcoming ? 'Orbit Upcoming ' : i <= 2500 ? 'Orbit Live ' : 'Daily show ') + i,
    iso(upcoming ? 40 : -15), iso(upcoming ? 100 : 45));
}
db.exec('COMMIT');
const statements = new Map();
const browser = await chromium.launch({
  headless: true, executablePath: process.env.CHROME_PATH, chromiumSandbox: true,
  args: ['--disable-background-networking', '--disable-sync', '--no-first-run', '--disable-extensions'],
});

async function run(dist, checkBatching) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  const errors = [];
  let lookups = 0;
  let timelineRows = 0;
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(90000);
  try {
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== 'https://desktop.test') return route.abort();
      const file = path.resolve(dist, '.' + decodeURIComponent(url.pathname));
      if (!file.startsWith(dist + path.sep) || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
        return route.fulfill({ status: 404, body: '' });
      }
      return route.fulfill({ path: file });
    });
    await page.exposeFunction('searchSQL', (sql, params) => {
      if (!statements.has(sql)) statements.set(sql, db.prepare(sql.replace(/\$\d+/g, '?')));
      const rows = statements.get(sql).all(...params);
      if (/^select \* from channels where stream_id/i.test(sql)) lookups++;
      if (/^select \* from programs_effective where stream_id in/i.test(sql)) timelineRows += rows.length;
      return rows;
    });
    await page.addInitScript({ content: mock + `
      window.Store.load().then(store => {
        Object.assign(store.data.settings, {
          language: 'en', maxSearchResults: 5000, uiScale: 100, epgRefreshHours: 0, vodRefreshHours: 0
        });
        localStorage.setItem('app-settings', JSON.stringify(store.data.settings));
      });` });
    await page.goto('https://desktop.test/index.html?ui=v3&theme=dark', { waitUntil: 'domcontentloaded' });
    await page.locator('.whats-new-close').first().click();
    await page.evaluate(() => {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      window.__TAURI_INTERNALS__.invoke = async (command, args) => {
        const sql = (args?.query || '').replace(/\s+/g, ' ').trim();
        if (command === 'plugin:sql|select' && (
          /^select distinct c\.\* from channels c .*like/i.test(sql) ||
          /^select p\.\*.*from programs_effective p/i.test(sql) ||
          /^select \* from channels where stream_id (?:in|=)/i.test(sql) ||
          /^select \* from programs_effective where stream_id in/i.test(sql)
        )) return window.searchSQL(sql, args.values || []);
        return invoke(command, args);
      };
    });
    await page.waitForTimeout(500);
    const input = page.locator('.title-bar-search-input').first();
    const start = performance.now();
    await input.fill('Orbit');
    await input.press('Enter');
    await page.locator('.guide-search-tabs').first().waitFor();
    await page.waitForFunction(() => Array.from(document.querySelectorAll('.search-tab-count'),
      el => el.innerText).join(',') === '(5000),(2500),(2500)');
    await page.locator('.guide-search-results .program-block-title').first().waitFor();
    const ms = performance.now() - start;
    assert.deepEqual(errors, []);
    if (checkBatching) {
      assert.equal(lookups, 1);
      assert(timelineRows < 200);
      const scroller = page.locator('.guide-search-results .search-virtuoso').first();
      await scroller.evaluate(el => el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }));
      await page.getByText('Daily show 5000', { exact: true }).first().waitFor();
    } else assert(lookups > 0);
    console.log(path.basename(dist), ms.toFixed(2), 'ms,', lookups, 'channel queries,', timelineRows, 'timeline rows including scroll');
    return ms;
  } finally {
    await page.close();
  }
}

try {
  const times = new Map([[current, []]]);
  if (baseline) times.set(baseline, []);
  const median = samples => samples.sort((a, b) => a - b)[Math.floor(samples.length / 2)];
  for (let round = 0; round < 6; round++) {
    const order = [...times.keys()];
    if (round % 2 === 0) order.reverse();
    for (const dir of order) {
      const ms = await run(dir, dir === current);
      if (round) times.get(dir).push(ms);
    }
  }
  for (const [dir, samples] of times) console.log(dir, 'median of 5:', median(samples).toFixed(2), 'ms');
  if (baseline) console.log('Ratio:', (median(times.get(baseline)) / median(times.get(current))).toFixed(2));
} finally {
  await browser.close();
  db.close();
}

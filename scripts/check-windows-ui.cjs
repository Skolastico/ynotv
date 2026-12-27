// Offline smoke test of the built desktop frontend, with the project's Tauri mock.
// Run after building packages/ui. Requires Playwright and a Chromium browser.
// Set CHROME_PATH to use a local browser instead of Playwright's bundled one.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const ui = path.resolve(__dirname, '../packages/ui');
const dist = path.join(ui, 'dist');
const mock = fs.readFileSync(path.join(ui, 'public/tauri-mock.js'), 'utf8');
const origin = 'https://desktop.test';

async function testLayout(browser, layout, theme, scale) {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 800 }, reducedMotion: 'reduce', serviceWorkers: 'block',
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(7500);
  const el = selector => page.locator(selector).first();
  const escape = () => page.keyboard.press('Escape');
  const resize = async (width, height) => {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  const reachable = async selector => {
    await el(selector).click({ trial: true });
    const box = await el(selector).boundingBox();
    const { width, height } = page.viewportSize();
    assert(box && box.x >= -1 && box.y >= -1 && box.x + box.width <= width + 1 &&
      box.y + box.height <= height + 1, selector + ' clipped in ' + width + '×' + height);
  };

  // Fulfil requests from disk, including lazy chunks. Never contact a provider.
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const file = path.resolve(dist, '.' + decodeURIComponent(url.pathname));
    if (!file.startsWith(dist + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      return route.fulfill({ status: 404, body: '' });
    }
    return route.fulfill({ path: file });
  });
  const settings = { language: 'en', uiScale: scale, epgRefreshHours: 0, vodRefreshHours: 0 };
  await page.addInitScript({ content: mock + '\nwindow.Store.load().then(store => {' +
    'store.data.sources = [];' +
    'Object.assign(store.data.settings,' + JSON.stringify(settings) + ');' +
    'localStorage.setItem("app-settings", JSON.stringify(store.data.settings)); });' });
  await page.goto(origin + '/index.html?ui=' + layout + '&theme=' + theme, { waitUntil: 'domcontentloaded' });
  await el('.whats-new-close').click();
  assert.equal(await page.evaluate(() => document.documentElement.dataset.uiVersion), layout);
  await page.waitForFunction(value =>
    (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--app-zoom')) || 1) === value,
    scale / 100);
  await reachable('.title-bar .segmented-btn');
  // The guide stays mounted off screen to preserve its scroll position.
  // Its search and navigation controls must not take focus behind other views.
  const hiddenGuide = el('.guide-panel.hidden');
  await hiddenGuide.waitFor({ state: 'attached' });
  assert(await hiddenGuide.evaluate(panel => panel.inert), 'Closed guide is still focusable');
  await hiddenGuide.locator('.channel-search-input').first().evaluate(field => field.focus());
  assert.equal(await hiddenGuide.locator(':focus').count(), 0);

  await resize(400, 300);

  // The empty state must open the source form, even with no configured provider.
  const addSource = el('.placeholder__add-source');
  await reachable('.placeholder__add-source');
  await addSource.focus();
  await page.keyboard.press('/');
  await reachable('.shortcuts-close-btn');
  await page.keyboard.press('Shift+Tab');
  assert(await el('.shortcuts-modal-container :focus').count(), 'Focus left the shortcuts dialog');
  await page.keyboard.press('l');
  await escape();
  await el('.placeholder__add-source:focus').waitFor();
  await page.keyboard.press('Enter');
  await el('.source-form').waitFor();
  await escape();
  await el('.source-form').waitFor({ state: 'hidden' });
  await escape();
  await el('.settings-panel').waitFor({ state: 'hidden' });

  for (const selector of ['.title-nav-toggle', '.layout-picker-btn', '.title-bar-calendar-btn',
    '.title-bar-cast-btn', '.title-bar > .title-bar-settings-btn', '.window-controls button:last-child']) {
    await reachable(selector);
  }
  await el('.title-nav-toggle').click();
  await page.keyboard.press('Tab');
  assert(await el('.title-bar-segmented button:focus').count(), 'Tab should enter the navigation');
  await escape();
  assert(await el('.title-nav-toggle:focus').count(), 'Escape should restore the opener');
  await el('.title-nav-toggle').click();
  await el('.title-bar-segmented button').click();
  await el('.show-sidebar-btn').click();
  await el('.sidebar-backdrop').waitFor();
  await escape();
  await el('.sidebar-backdrop').waitFor({ state: 'hidden' });
  await el('.guide-panel.visible').waitFor();
  assert(await el('.guide-panel.visible').evaluate(panel => !panel.inert), 'Open guide is inert');
  await el('.guide-panel.visible .channel-search-input').focus();
  assert(await el('.guide-panel.visible .channel-search-input:focus').count(), 'Guide search not focusable');

  await el('.title-bar > .title-bar-settings-btn').click();
  await reachable('.settings-panel');
  await reachable('.settings-header .close-btn');
  await el('.settings-section-select').selectOption('sources');
  await el('.settings-section .add-btn').click();
  await el('.source-form .type-selector button').waitFor();
  await page.locator('.source-form .type-selector button').nth(2).click();
  await escape();
  await el('.source-form-overlay').waitFor({ state: 'hidden' });
  await el('.settings-header .close-btn').click();

  await el('.title-bar-search-input').click();
  await el('.title-bar-advanced-search-btn').click();
  await reachable('.advanced-search-modal');
  await reachable('.advanced-search-btn.secondary');
  await escape();
  await el('.advanced-search-modal').waitFor({ state: 'hidden' });
  await resize(1500, 800);
  // Lazy page styles must not shrink or overlap the shared navigation tabs.
  for (const [selector, index] of [['.dvr-topbar', 3], ['.sports-topbar', 4], ['.tvcp-topbar', null]]) {
    if (index === null) await el('.title-bar-calendar-btn').click();
    else await page.locator('.title-bar .segmented-btn').nth(index).click();
    await el(selector).waitFor();
    for (const [width, height] of [[660, 480], [400, 300]]) {
      await resize(width, height);
      const failures = await el(selector).evaluate(header => {
        const bounds = header.getBoundingClientRect();
        return Array.from(header.querySelectorAll('.page-tabs-center > button')).filter(button => {
          const r = button.getBoundingClientRect();
          const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return r.width < 24 || r.height < 24 || r.x < bounds.x - 1 ||
            r.right > bounds.right + 1 || !button.contains(hit);
        }).map(button => button.title);
      });
      assert.deepEqual(failures, [], selector + ' at ' + width + 'px');
      if (index === 3) {
        await el('.dvr-content').focus();
        assert(await el('.dvr-content:focus').count(), 'DVR content needs keyboard scrolling');
      }
      if (index === 4 && width === 400) {
        // Contrast themes suppress shadows. The current view and keyboard
        // focus must still be distinguishable when only icons are shown.
        await page.emulateMedia({ forcedColors: 'active', colorScheme: theme, reducedMotion: 'reduce' });
        const selected = el('.sports-topbar .page-tabs-center button[aria-pressed="true"]');
        await selected.focus();
        await page.keyboard.press('Tab');
        const focused = el('.sports-topbar .page-tabs-center button:focus-visible');
        await focused.waitFor();
        const outline = button => button.evaluate(node => getComputedStyle(node).outlineStyle);
        const activeStyle = await outline(selected);
        const focusStyle = await outline(focused);
        assert(activeStyle !== 'none' && focusStyle !== 'none' && activeStyle !== focusStyle,
          'Contrast mode should distinguish selection from focus');
        await page.emulateMedia({ forcedColors: 'none', colorScheme: 'light', reducedMotion: 'reduce' });
      }
    }
    await resize(1500, 800);
  }
  await el('.tvcp-page').waitFor();

  // Dismissing a nested dialog must keep its catalog open and restore focus.
  await page.locator('.title-bar .segmented-btn').nth(5).click();
  await el('.stremio-page').waitFor();
  await resize(400, 300);
  // With no catalogs the Discover tab must still give the user a way forward.
  await reachable('.stremio-loading-text .stremio-row-see-all-btn');
  for (const [trigger, close] of [
    ['.stremio-topbar-item:nth-child(2)', '.stremio-addon-close'],
    ['.stremio-topbar-addons-btn', '.stremio-addon-close'],
    ['.stremio-topbar-account-btn', '.stremio-modal-close'],
  ]) {
    await reachable(trigger);
    await el(trigger).focus();
    await page.keyboard.press('Enter');
    await reachable(close);
    await page.keyboard.press('Shift+Tab');
    assert(await el('.catalog-dialog :focus').count(), 'Focus left the catalog dialog');
    await escape();
    await el('.catalog-dialog').waitFor({ state: 'hidden' });
    await el(trigger + ':focus').waitFor();
    assert(await el('.stremio-page').isVisible());
  }

  await resize(1500, 800);
  await page.locator('.title-bar .segmented-btn').nth(6).click();
  await resize(400, 300);
  await el('.nuvio-login-card button[type=submit]').click();
  await el('.nuvio-login-error[role=alert]').waitFor();
  await el('.nuvio-login-card input[type=email]:focus').waitFor();
  await el('.nuvio-login-card .nuvio-login-toggle-btn').click();
  await el('.nuvio-login-error').waitFor({ state: 'hidden' });
  assert.deepEqual(errors, []);
  await page.close();
  console.log('PASS', layout, theme, scale + '%');
}

async function main() {
  assert(fs.existsSync(path.join(dist, 'index.html')), 'Build packages/ui first');
  const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || (fs.existsSync(chrome) ? chrome : undefined),
    chromiumSandbox: true,
  });
  try {
    await testLayout(browser, 'v3', 'dark', 100);
    await testLayout(browser, 'v2', 'light', 125);
    await testLayout(browser, 'v1', 'light', 150);
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

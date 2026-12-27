// Node 22.13+ and Git. Run from the repository root with
// node --expose-gc packages/local-adapter/bench-m3u.mjs
// Measures parseM3U alone, excluding network, storage and rendering.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const baseline = '6ebb41cb755fc1ecfd47fe4ef54369469429e8c8';
const file = 'packages/local-adapter/src/m3u-parser.ts';

// Keep both modules in memory. Stub the unused Tauri import and silence
// the baseline's debug logs so neither version needs desktop dependencies.
async function loadParser(source) {
  const code = stripTypeScriptTypes(source).replace(
    "import { fetch as tauriFetch } from '@tauri-apps/plugin-http';",
    "const tauriFetch = () => { throw new Error('Unexpected network request') };",
  );
  const js = Buffer.from('const console = { log() {} };\n' + code).toString('base64');
  return (await import('data:text/javascript;base64,' + js)).parseM3U;
}

const parsers = await Promise.all([
  loadParser(execFileSync('git', ['show', `${baseline}:${file}`], {
    cwd: import.meta.dirname, encoding: 'utf8',
  })),
  loadParser(readFileSync(new URL('./src/m3u-parser.ts', import.meta.url), 'utf8')),
]);

function channel(i, replay) {
  const attrs = `tvg-id="tv${i}" tvg-name="News HD ${i}" tvg-logo="https://example.com/logo/${i}.png" group-title="News - ${i % 100}"`;
  const extra = replay
    ? ` tvg-chno=${i} catchup="default" catchup-days="3" catchup-source="https://example.com/${i}?start={utc}"`
    : '';
  return `#EXTINF:-1 ${attrs}${extra},News HD ${i}\r\nhttps://portal.example/live/alice/abc/${i}.ts`;
}

function measure(name, count, makeRow, samples) {
  const playlist = '#EXTM3U x-tvg-url="https://epg.example/feed.xml"\r\n'
    + Array.from({ length: count }, (_, i) => makeRow(i)).join('\r\n');
  // Compare every property and ordering, including IDs, groups and catchup.
  const expected = parsers[0](playlist, 's');
  assert.equal(expected.channels.length, count);
  assert.deepStrictEqual(parsers[1](playlist, 's'), expected);

  const times = [[], []];
  for (let round = 0; round < samples + 2; round++) {
    for (const index of round % 2 ? [1, 0] : [0, 1]) {
      globalThis.gc?.();
      const start = performance.now();
      const result = parsers[index](playlist, 's');
      const elapsed = performance.now() - start;
      assert.equal(result.channels.length, count);
      if (round >= 2) times[index].push(elapsed);
    }
  }
  const [before, after] = times.map(values =>
    values.sort((a, b) => a - b)[Math.floor(samples / 2)]);
  console.log(`${name}, ${count} rows, ${samples} samples: ${before.toFixed(2)} → ${after.toFixed(2)} ms (${(before / after).toFixed(2)}×)`);
}

console.log(`Node ${process.version}, synthetic M3U, median after two warm-ups. ${baseline.slice(0, 7)} → working tree`);
measure('Live', 20000, i => channel(i, false), 9);
measure('Live with catchup', 20000, i => channel(i, true), 9);
// Stress case for suffix allocation, deliberately unlike an ordinary playlist.
measure('Repeated placeholder URL', 3000, i =>
  `#EXTINF:-1,Placeholder ${i}\nhttp://portal.example/live/placeholder.ts`, 5);

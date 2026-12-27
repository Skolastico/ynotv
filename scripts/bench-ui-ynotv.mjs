// node scripts/bench-ui-ynotv.mjs
// Models ChannelPanel.tsx:1333–1355 at 6ebb41c. Measures JS grouping only.
// The channel lookup is in memory on both sides: no SQL, Tauri IPC or rendering.
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';

function current(programs, channels, result) {
  const ids = new Set(programs.map(p => p.stream_id));
  for (const id of ids) {
    if (channels.has(id)) result.set(id, programs.filter(p => p.stream_id === id));
  }
  return result;
}

function proposed(programs, channels, result) {
  const groups = new Map();
  for (const p of programs) {
    const list = groups.get(p.stream_id);
    if (list) list.push(p);
    else groups.set(p.stream_id, [p]);
  }
  for (const [id, list] of groups) {
    if (channels.has(id)) result.set(id, list);
  }
  return result;
}

function fixture(count, distinct) {
  const programs = Array.from({ length: count }, (_, id) => ({
    id, stream_id: 'src_1_channel_' + (id % distinct), title: 'Show ' + id,
  }));
  const channels = new Set(programs.map(p => p.stream_id));
  return { programs, channels };
}

function check({ programs, channels }) {
  // The channels tab may have populated the output before program matches arrive.
  const initial = new Map([['other', [{ id: -1 }]], ['src_1_channel_0', [{ id: -2 }]]]);
  const before = current(programs, channels, new Map(initial));
  const after = proposed(programs, channels, new Map(initial));
  assert.deepStrictEqual([...after], [...before]); // includes insertion order
  for (const [id, rows] of before) {
    rows.forEach((row, i) => assert.equal(after.get(id)[i], row));
  }
}

check(fixture(0, 0));
const sparse = fixture(17, 5);
sparse.channels.delete('src_1_channel_0');
sparse.channels.delete('src_1_channel_3');
check(sparse);

function measure(group, { programs, channels }, repetitions) {
  const start = performance.now();
  let total = 0;
  for (let i = 0; i < repetitions; i++) {
    total += group(programs, channels, new Map()).size;
  }
  const elapsed = performance.now() - start;
  assert.equal(total, channels.size * repetitions);
  return elapsed / repetitions;
}

const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
console.log('Node', process.version, process.platform, process.arch);
console.log('Synthetic JS only, ms per grouping. 5 warm-ups, 21 alternating samples per case.');
const rows = [];
// settingsStore.ts:857–861 defaults to 1000 results and allows up to 5000.
for (const [count, distinct] of [[1000, 250], [1000, 1000], [5000, 1250], [5000, 5000]]) {
  const data = fixture(count, distinct);
  check(data);
  const samples = [[], []];
  for (let round = 0; round < 26; round++) {
    for (const index of round % 2 ? [1, 0] : [0, 1]) {
      // Batch faster operations for timer resolution. Always include index construction.
      const time = index === 0 ? measure(current, data, 1) : measure(proposed, data, 20);
      if (round >= 5) samples[index].push(time);
    }
  }
  const [before, after] = samples.map(median);
  rows.push({
    programs: count, channels: distinct,
    current_ms: before.toFixed(3), proposed_ms: after.toFixed(3),
    ratio: (before / after).toFixed(1),
  });
}
console.table(rows);

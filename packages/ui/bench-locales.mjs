// From the repo root after pnpm install: node packages/ui/bench-locales.mjs
// Size experiment only. Empty resources simulate deferred dictionaries without
// implementing the eventual lazy loader or measuring startup time.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build, normalizePath, version } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));
const locales = join(root, 'src', 'i18n', 'locales');
const files = readdirSync(locales).filter(name => name.endsWith('.json')).sort();
const localeIds = new Map(files.map(name => [normalizePath(join(locales, name)), name]));
const selected = ['en.json', 'pt-BR.json'];
assert.equal(files.length, 24, 'Expected 24 locale dictionaries at revision 6ebb41c');

function snapshot() {
  const hashes = {};
  function visit(path) {
    if (!existsSync(path)) return;
    if (statSync(path).isDirectory()) {
      for (const name of readdirSync(path)) visit(join(path, name));
    } else {
      hashes[path] = createHash('sha256').update(readFileSync(path)).digest('hex');
    }
  }
  for (const name of ['src', 'dist', 'index.html', 'vite.config.ts']) visit(join(root, name));
  return hashes;
}

async function bundle(keep) {
  const seen = new Set();
  const { output } = await build({
    root,
    mode: 'production',
    logLevel: 'error',
    build: { write: false, emptyOutDir: false, manifest: true },
    plugins: [{
      name: 'bench-locales',
      enforce: 'pre',
      transform(code, id) {
        const name = localeIds.get(normalizePath(id));
        if (!name) return;
        seen.add(name);
        if (!keep.includes(name)) return { code: '{}', map: null };
      },
    }],
  });
  assert.deepEqual([...seen].sort(), files);
  const entries = output.filter(file => file.type === 'chunk' && file.isEntry);
  assert.equal(entries.length, 1);
  const [entry] = entries;
  assert.equal(normalizePath(entry.facadeModuleId), normalizePath(join(root, 'index.html')));
  const rendered = [...localeIds]
    .filter(([id]) => entry.modules[id]?.renderedLength > 100)
    .map(([, name]) => name);
  assert.deepEqual(rendered, keep, 'Unexpected dictionaries in entry chunk');
  const bytes = Buffer.from(entry.code, 'utf8');
  return { locales: rendered.length, jsBytes: bytes.length, gzipBytes: gzipSync(bytes).length };
}

const before = snapshot();
try {
  console.log('Node', process.version, 'Vite', version);
  const baseline = await bundle(files);
  const experiment = await bundle(selected);
  console.table([baseline, experiment]);
  for (const key of ['jsBytes', 'gzipBytes']) {
    const saved = baseline[key] - experiment[key];
    console.log(key, 'saved', saved, '(' + (100 * saved / baseline[key]).toFixed(2) + '%)');
  }
} finally {
  assert.deepEqual(snapshot(), before, 'Source or output files changed during the experiment');
  console.log('Sources, configuration and dist unchanged.');
}

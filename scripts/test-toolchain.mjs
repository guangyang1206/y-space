import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import {
  readFileSync, readdirSync, mkdtempSync, writeFileSync, unlinkSync, rmdirSync, statSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(new URL('../package.json', import.meta.url));
// Resolve through HTMLHint so this checks the scoped override, not another glob.
const htmlRequire = createRequire(require.resolve('htmlhint'));
const glob = htmlRequire('glob');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
const ignores = ['**/node_modules/**', 'assets/partials/**', 'lessons/**'];

function run(relativeCli, args, options = {}) {
  const result = spawnSync(process.execPath, [join(root, 'node_modules', relativeCli), ...args], {
    cwd: root, encoding: 'utf8', timeout: 30000, ...options,
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null, result.stderr);
  return result;
}

function fixture(t) {
  assert.ok(statSync(tmpdir()).isDirectory());
  const dir = mkdtempSync(join(tmpdir(), 'yspace-toolchain-{a,b}-'));
  const files = [];
  t.after(() => {
    // Only remove the exact files created here; never recursively clean a tree.
    for (const file of files) unlinkSync(file);
    rmdirSync(dir);
  });
  return {
    dir,
    write(name, content) {
      const file = join(dir, name);
      writeFileSync(file, content, { flag: 'wx' });
      files.push(file);
      return file;
    },
  };
}

function expectedHtml(dir = '') {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap(entry => {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') return [];
    const path = dir ? `${dir}/${entry.name}` : entry.name;
    if (path === 'assets/partials' || path === 'lessons') return [];
    if (entry.isDirectory()) return expectedHtml(path);
    return entry.isFile() && path.endsWith('.html') ? [path] : [];
  }).sort();
}

const validHtml = '<!DOCTYPE html><html lang="en"><head><title>Fixture</title></head><body><p>Valid</p></body></html>';
const invalidHtml = '<!DOCTYPE html><html lang="en"><head></head><body><p>Invalid</p></body></html>';

test('direct tooling dependencies are exact and match the lockfile and installation', () => {
  for (const [name, version] of Object.entries(pkg.devDependencies)) {
    assert.match(version, /^\d+\.\d+\.\d+$/, `${name}: use an exact stable version`);
    assert.equal(lock.packages[''].devDependencies[name], version, name);
    assert.equal(lock.packages[`node_modules/${name}`].version, version, name);
    const installed = JSON.parse(readFileSync(join(root, 'node_modules', name, 'package.json'), 'utf8'));
    assert.equal(installed.version, version, name);
  }
  assert.equal(lock.packages[''].engines.node, pkg.engines.node);
  assert.equal(pkg.devDependencies['@eslint/js'], '10.0.1');
});

test('HTMLHint resolves the reviewed scoped glob security override', () => {
  assert.equal(pkg.overrides['htmlhint@1.9.2'].glob, '14.0.9');
  assert.equal(htmlRequire('glob/package.json').version, '14.0.9');
});

test('HTMLHint glob sync and stream APIs cover the same real HTML files and exclusions', async () => {
  const expected = expectedHtml();
  assert.ok(expected.includes('index.html'));
  assert.ok(expected.includes('demos/model-router/composition-en.html'));
  assert.ok(expected.includes('tools/og-export.html'));
  const options = { cwd: root, dot: false, nodir: true, ignore: ignores };
  assert.deepEqual(glob.globSync('**/*.html', options).sort(), expected);
  const streamed = [];
  for await (const file of glob.globStream('**/*.html', options)) streamed.push(file);
  assert.deepEqual(streamed.sort(), expected);
});

test('the actual lint:html command scans every expected HTML file', () => {
  // Read the committed command rather than maintaining a second CLI ignore list.
  const command = pkg.scripts['lint:html'].match(/^htmlhint "([^"]+)" --ignore "([^"]+)"$/);
  assert.ok(command, 'Review this regression when changing the lint:html command shape');
  const result = run('htmlhint/bin/htmlhint', [command[1], '--ignore', command[2], '--nocolor']);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  const scanned = result.stdout.match(/Scanned (\d+) files/);
  assert.ok(scanned, result.stdout);
  assert.equal(Number(scanned[1]), expectedHtml().length);
});

for (const windowsPathsNoEscape of [false, true]) {
  test(`glob preserves absolute ignores with braces in cwd (windowsPathsNoEscape=${windowsPathsNoEscape})`, t => {
    const f = fixture(t);
    f.write('keep.html', validHtml);
    f.write('skip.html', invalidHtml);
    const matches = glob.globSync('/*.html', {
      cwd: f.dir, root: f.dir, nodir: true, ignore: ['/skip.html'], windowsPathsNoEscape,
    });
    assert.deepEqual(matches.map(file => file.split(/[\\/]/).pop()), ['keep.html']);
  });
}

test('HTMLHint CLI accepts valid HTML and preserves ignore behavior', t => {
  const f = fixture(t);
  f.write('keep.html', validHtml);
  f.write('skip.html', invalidHtml);
  const result = run('htmlhint/bin/htmlhint', [
    '**/*.html', '--config', join(root, '.htmlhintrc'), '--ignore', 'skip.html', '--nocolor',
  ], { cwd: f.dir });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Scanned 1 files/);
});

test('HTMLHint CLI still fails on invalid HTML', t => {
  const f = fixture(t);
  f.write('invalid.html', invalidHtml);
  const result = run('htmlhint/bin/htmlhint', [
    '**/*.html', '--config', join(root, '.htmlhintrc'), '--nocolor',
  ], { cwd: f.dir });
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /title-require/);
});

test('ESLint accepts browser globals and rejects an undeclared identifier', () => {
  const args = ['--stdin', '--stdin-filename', join(root, 'assets/js/toolchain-fixture.js')];
  const valid = run('eslint/bin/eslint.js', args, { input: 'document.title = "Fixture";\n' });
  assert.equal(valid.status, 0, valid.stdout + valid.stderr);
  const invalid = run('eslint/bin/eslint.js', args, { input: 'unknownToolchainFixture();\n' });
  assert.equal(invalid.status, 1, invalid.stdout + invalid.stderr);
  assert.match(invalid.stdout, /no-undef/);
});

test('Stylelint accepts valid CSS and rejects an unknown property', () => {
  const args = ['--stdin', '--stdin-filename', join(root, 'assets/css/toolchain-fixture.css')];
  const valid = run('stylelint/bin/stylelint.mjs', args, { input: 'a { color: #123456; }\n' });
  assert.equal(valid.status, 0, valid.stdout + valid.stderr);
  const invalid = run('stylelint/bin/stylelint.mjs', args, { input: 'a { colr: red; }\n' });
  assert.equal(invalid.status, 2, invalid.stdout + invalid.stderr);
  assert.match(invalid.stdout + invalid.stderr, /property-no-unknown/);
});

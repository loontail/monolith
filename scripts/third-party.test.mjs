// Tests of the licences' file (no network, no cargo, no pnpm): node --test scripts/*.test.mjs

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  consoleHost,
  licenseFilesUnder,
  licenseTexts,
  render,
  shippedCrates,
  shippedPackages,
} from './third-party.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const temp = mkdtempSync(join(tmpdir(), 'monolith-third-party-'));
after(() => rmSync(temp, { recursive: true, force: true }));

const crate = (id) => ({
  id,
  name: id,
  version: '1.0.0',
  license: 'MIT',
  license_file: null,
  repository: null,
  homepage: null,
  manifest_path: join(temp, id, 'Cargo.toml'),
});
const dep = (pkg, ...kinds) => ({ pkg, dep_kinds: kinds.map((kind) => ({ kind, target: null })) });

test('what ships is what the app and the relay reach without build and development dependencies', () => {
  const metadata = {
    workspace_members: ['app', 'relay', 'core', 'fake'],
    packages: ['app', 'relay', 'core', 'fake', 'a', 'b', 'c', 'built', 'tested', 'faked'].map(crate),
    resolve: {
      nodes: [
        { id: 'app', deps: [dep('core', null), dep('built', 'build'), dep('tested', 'dev'), dep('b', 'build', null)] },
        { id: 'relay', deps: [dep('c', null)] },
        { id: 'core', deps: [dep('a', null)] },
        { id: 'fake', deps: [dep('faked', null)] },
        { id: 'built', deps: [dep('tested', null)] },
        ...['a', 'b', 'c', 'tested', 'faked'].map((id) => ({ id, deps: [] })),
      ],
    },
  };
  assert.deepEqual(
    shippedCrates(metadata, ['app', 'relay']).map((c) => c.name),
    ['a', 'b', 'c'],
  );
  assert.throws(() => shippedCrates(metadata, ['app', 'gone']), /does not have all of/);
});

test('npm packages come with their licence, version and folder', () => {
  const report = {
    MIT: [{ name: 'b', versions: ['1.0.0', '2.0.0'], paths: ['/b1', '/b2'], license: 'MIT', homepage: 'https://b' }],
    ISC: [{ name: 'a', versions: ['3.0.0'], paths: ['/a'], license: 'ISC' }],
  };
  assert.deepEqual(shippedPackages(report), [
    { name: 'a', version: '3.0.0', license: 'ISC', home: '', folder: '/a' },
    { name: 'b', version: '1.0.0, 2.0.0', license: 'MIT', home: 'https://b', folder: '/b1' },
  ]);
});

test('licence files are found by their names', () => {
  const folder = join(temp, 'pkg');
  mkdirSync(join(folder, 'deep'), { recursive: true });
  const files = ['license.md', 'LICENCE-MIT', 'COPYING', 'NOTICE.txt', 'License_APACHE'];
  for (const name of [...files, 'README.md', 'licenses.rs', 'LICENSE.rs', 'licensed', 'deep/LICENSE'])
    writeFileSync(join(folder, name), `text of ${name}`);
  writeFileSync(join(folder, 'COPYRIGHT'), '  \n');
  assert.deepEqual(licenseTexts(folder).sort(), files.map((name) => `text of ${name}`).sort());
  assert.deepEqual(licenseTexts(join(temp, 'none')), []);
  assert.ok(licenseFilesUnder(folder).some((path) => path.endsWith(join('deep', 'LICENSE'))));
  // Pictures of a licence or a copyright sign are no licence (static/file-icons, static/emoji).
  for (const name of ['license.svg', 'copyright.webp', 'deep/unlicense.svg']) writeFileSync(join(folder, name), '<svg/>');
  assert.equal(licenseFilesUnder(folder).filter((path) => /\.(?:svg|webp)$/.test(path)).length, 0);
});

test('a text that several share stands once, with their names', () => {
  const entry = (name, texts, license = 'MIT') => ({ name, version: '1.0.0', license, home: '', texts });
  const text = render(
    'Monolith 0.1.0',
    [
      { title: 'Rust crates', entries: [entry('a', ['Same\r\ntext']), entry('b', ['Same\n  text ', 'Other'])] },
      { title: 'npm packages', entries: [entry('c', [])] },
    ],
    [{ title: 'More', text: 'Notes.' }],
  );
  assert.match(text, /^Third-party licenses of Monolith 0\.1\.0\n=+\n/);
  assert.match(text, /\na 1\.0\.0: MIT \[1\]\nb 1\.0\.0: MIT \[1\] \[2\]\n/);
  assert.match(text, /\nc 1\.0\.0: MIT\n/);
  assert.match(text, /\nMore\n----\n\nNotes\.\n/);
  assert.match(text, /\n\[1\] a 1\.0\.0, b 1\.0\.0\n\nSame\ntext\n/);
  assert.match(text, /\n\[2\] b 1\.0\.0\n\nOther\n/);
  assert.equal(text.match(/Same/g).length, 1);
  assert.throws(() => render('x', [{ title: 't', entries: [entry('bare', [], '')] }]), /bare 1\.0\.0 has no licence/);
});

test('the console host is named with its version, and a change of it is noticed', () => {
  const pins = JSON.parse(readFileSync(join(root, 'scripts', 'lib', 'conpty-pins.json'), 'utf8'));
  const host = consoleHost(pins);
  assert.match(host.version, /^\d+\.\d+\.\d+$/);
  assert.equal(host.license, 'MIT');
  assert.throws(() => consoleHost({ ...pins, license: 'other' }), /which console host/);
  assert.throws(() => consoleHost({ ...pins, package: 'Other' }), /which console host/);
});

test('the installer has it, and its build writes it first', () => {
  const conf = JSON.parse(readFileSync(join(root, 'apps', 'desktop', 'src-tauri', 'tauri.bundle.conf.json'), 'utf8'));
  assert.equal(conf.bundle.resources['native/THIRD-PARTY.txt'], 'THIRD-PARTY.txt');
  assert.match(conf.build.beforeBuildCommand, /pnpm build && node \.\.\/\.\.\/scripts\/third-party\.mjs$/);
});

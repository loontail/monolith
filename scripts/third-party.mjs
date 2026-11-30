// The licences of what ships with Monolith, as one text file (Settings, About, "Third-party
// licenses"): the crates of the app and the relay
// (`cargo metadata`, the Windows target, without build and development dependencies), the npm
// packages of the UI and the viewer pages with their fonts (`pnpm licenses`), what the viewer pages
// carry besides (src-viewers/THIRD-PARTY.md and its licence files), the files the UI serves as they
// are with their licences (apps/desktop/static, the file-type icons), the credit of the Git hosts'
// marks the UI draws, and the bundled console host. A text several packages share stands once.
//
// Usage: node scripts/third-party.mjs [--out <file>] [--pnpm <path>]
// It writes apps/desktop/src-tauri/native/THIRD-PARTY.txt, which tauri.bundle.conf.json puts beside
// the app; the installer's build runs it after the UI and the viewers were built, and fails without
// it. Nothing is downloaded: the packages are where cargo and pnpm already put them.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runPnpm } from './check-npm-licenses.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const viewers = join(repoRoot, 'apps', 'desktop', 'src-viewers');
const uiStatic = join(repoRoot, 'apps', 'desktop', 'static');
/** What of the workspace ships, and for which target (the Tauri CLI names it). */
const SHIPPED = ['monolith-desktop', 'monolith-relay'];
const TARGET = process.env.TAURI_ENV_TARGET_TRIPLE || 'x86_64-pc-windows-msvc';

const LICENSE_FILE = /^(?:licen[cs]e|copying|copyright|notice|unlicense)(?:[-_.].*)?$/i;

/** The Git hosts' marks the UI draws (apps/desktop/src/lib/components/ui/icons/hosts.ts). */
export const HOST_MARKS = [
  'The GitHub, GitLab, Gitea and Bitbucket logos are the shapes of Simple Icons',
  '(https://github.com/simple-icons/simple-icons), CC0 1.0 Universal: no rights reserved.',
  "The Forgejo logo is the Forgejo authors' (https://codeberg.org/forgejo/meta), as Simple Icons",
  'carries it, under Creative Commons Attribution-ShareAlike 4.0 International',
  '(https://creativecommons.org/licenses/by-sa/4.0/). The marks only name the hosts an integration',
  'connects to; their owners neither made nor endorse Monolith.',
].join('\n');

/** The licence files of a folder: their texts, in order of their names. */
export function licenseTexts(folder) {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile() && LICENSE_FILE.test(entry.name) && !/\.(?:rs|js|ts|json|html)$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .map((name) => readFileSync(join(folder, name), 'utf8'))
    .filter((text) => text.trim() !== '');
}

/** Every licence file under a folder, for what a build copied out of its packages. */
export function licenseFilesUnder(folder) {
  if (!existsSync(folder)) return [];
  const out = [];
  for (const entry of readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) out.push(...licenseFilesUnder(path));
    else if (LICENSE_FILE.test(entry.name)) out.push(path);
  }
  return out;
}

/**
 * The crates that ship, of `cargo metadata`: everything `roots` reach through normal dependencies,
 * without the workspace's own.
 */
export function shippedCrates(metadata, roots = SHIPPED) {
  const packages = new Map(metadata.packages.map((p) => [p.id, p]));
  const nodes = new Map(metadata.resolve.nodes.map((n) => [n.id, n]));
  const own = new Set(metadata.workspace_members);
  const todo = metadata.packages.filter((p) => own.has(p.id) && roots.includes(p.name)).map((p) => p.id);
  if (todo.length !== roots.length) throw new Error(`the workspace does not have all of: ${roots.join(', ')}`);
  const seen = new Set(todo);
  while (todo.length > 0) {
    for (const dep of nodes.get(todo.pop())?.deps ?? []) {
      if (!dep.dep_kinds.some((k) => k.kind === null) || seen.has(dep.pkg)) continue;
      seen.add(dep.pkg);
      todo.push(dep.pkg);
    }
  }
  return [...seen]
    .filter((id) => !own.has(id))
    .map((id) => packages.get(id))
    .map((p) => ({
      name: p.name,
      version: p.version,
      license: p.license ?? (p.license_file ? `see ${p.license_file}` : ''),
      home: p.repository ?? p.homepage ?? '',
      folder: dirname(p.manifest_path),
    }))
    .sort(byName);
}

/** The npm packages of a `pnpm licenses list --json` report. */
export function shippedPackages(report) {
  return Object.values(report)
    .flat()
    .map((p) => ({
      name: p.name,
      version: p.versions.join(', '),
      license: p.license,
      home: p.homepage ?? '',
      folder: p.paths[0] ?? '',
    }))
    .sort(byName);
}

const byName = (a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version);

/** The console host's version and licence (scripts/lib/ConptyPins.psm1). */
export function consoleHost(pins) {
  const version = /^\$script:Version = '([^']+)'/m.exec(pins)?.[1];
  if (!version || !pins.includes('Microsoft.Windows.Console.ConPTY (MIT)'))
    throw new Error('scripts/lib/ConptyPins.psm1 does not say which console host ships, and its licence');
  return {
    name: 'Microsoft.Windows.Console.ConPTY (conpty.dll, OpenConsole.exe)',
    version,
    license: 'MIT',
    home: 'https://github.com/microsoft/terminal',
    texts: [
      [
        'Copyright (c) Microsoft Corporation. All rights reserved.',
        '',
        'MIT License',
        '',
        'Permission is hereby granted, free of charge, to any person obtaining a copy',
        'of this software and associated documentation files (the "Software"), to deal',
        'in the Software without restriction, including without limitation the rights',
        'to use, copy, modify, merge, publish, distribute, sublicense, and/or sell',
        'copies of the Software, and to permit persons to whom the Software is',
        'furnished to do so, subject to the following conditions:',
        '',
        'The above copyright notice and this permission notice shall be included in all',
        'copies or substantial portions of the Software.',
        '',
        'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR',
        'IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,',
        'FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE',
        'AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER',
        'LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,',
        'OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE',
        'SOFTWARE.',
      ].join('\n'),
    ],
  };
}

/** One spelling of a text, so that the same words are the same text. */
const plain = (text) =>
  text
    .replace(/^﻿/u, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim();
const key = (text) => plain(text).replace(/\s+/g, ' ');

/**
 * The file. `sections`: `{ title, entries: { name, version, license, home, texts }[] }[]`; `notes`:
 * more text, each `{ title, text }`. Throws for an entry with neither a licence nor a text.
 */
export function render(product, sections, notes = []) {
  const texts = [];
  const numbers = new Map();
  const number = (text, of) => {
    const k = key(text);
    if (!numbers.has(k)) {
      numbers.set(k, texts.length);
      texts.push({ text: plain(text), of: [] });
    }
    const at = numbers.get(k);
    if (!texts[at].of.includes(of)) texts[at].of.push(of);
    return at + 1;
  };
  const rule = (title, line = '=') => [title, line.repeat(title.length), ''];
  const out = [...rule(`Third-party licenses of ${product}`)];
  for (const { title, entries } of sections) {
    out.push(...rule(title, '-'));
    for (const e of entries) {
      const name = [e.name, e.version].filter(Boolean).join(' ');
      if (!e.license && e.texts.length === 0) throw new Error(`${name} has no licence`);
      const refs = e.texts.map((text) => `[${number(text, name)}]`);
      out.push(`${name}: ${[e.license, ...refs].filter(Boolean).join(' ')}`);
      if (e.home) out.push(`    ${e.home}`);
    }
    out.push('');
  }
  for (const { title, text } of notes) out.push(...rule(title, '-'), plain(text), '');
  out.push(...rule('Texts', '-'));
  texts.forEach(({ text, of }, i) => {
    out.push(`[${i + 1}] ${of.join(', ')}`, '', text, '', '-'.repeat(80), '');
  });
  return `${out.join('\n').trimEnd()}\n`;
}

function main(argv) {
  let out = join(repoRoot, 'apps', 'desktop', 'src-tauri', 'native', 'THIRD-PARTY.txt');
  let pnpm = 'pnpm';
  for (let i = 0; i < argv.length; i += 2) {
    if (argv[i] === '--out' && argv[i + 1]) out = resolve(argv[i + 1]);
    else if (argv[i] === '--pnpm' && argv[i + 1]) pnpm = argv[i + 1];
    else {
      console.error('Usage: node scripts/third-party.mjs [--out <file>] [--pnpm <path>]');
      return 1;
    }
  }
  const metadata = JSON.parse(
    execFileSync('cargo', ['metadata', '--format-version', '1', '--locked', '--filter-platform', TARGET], {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'inherit'],
    }),
  );
  const withTexts = (entries) => entries.map((e) => ({ ...e, texts: licenseTexts(e.folder) }));
  const crates = withTexts(shippedCrates(metadata));
  const packages = withTexts(shippedPackages(runPnpm(pnpm, ['-r', 'licenses', 'list', '--prod', '--json'])));
  const pins = readFileSync(join(repoRoot, 'scripts', 'lib', 'ConptyPins.psm1'), 'utf8');
  const dist = join(viewers, 'dist');
  const carried = licenseFilesUnder(dist);
  if (carried.length === 0) throw new Error('the viewer pages are not built (pnpm -C apps/desktop/src-viewers build)');
  const served = licenseFilesUnder(uiStatic);
  if (served.length === 0) throw new Error('apps/desktop/static has lost the licence of its file-type icons');
  const { version } = JSON.parse(readFileSync(join(repoRoot, 'apps', 'desktop', 'package.json'), 'utf8'));
  const text = render(
    `Monolith ${version}`,
    [
      { title: 'Programs', entries: [consoleHost(pins)] },
      { title: 'Rust crates', entries: crates },
      { title: 'npm packages', entries: packages },
      {
        title: 'Files of the UI',
        entries: served.map((path) => ({
          name: relative(uiStatic, path).replaceAll('\\', '/'),
          version: '',
          license: '',
          home: '',
          texts: [readFileSync(path, 'utf8')],
        })),
      },
      {
        title: 'Files of the viewer pages',
        entries: carried.map((path) => ({
          name: relative(dist, path).replaceAll('\\', '/'),
          version: '',
          license: '',
          home: '',
          texts: [readFileSync(path, 'utf8')],
        })),
      },
    ],
    [
      { title: 'What the viewer pages carry', text: readFileSync(join(viewers, 'THIRD-PARTY.md'), 'utf8') },
      { title: 'Marks of Git hosts', text: HOST_MARKS },
    ],
  );
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, text);
  console.log(
    `third-party: ${relative(repoRoot, out)} (${crates.length} crates, ${packages.length} npm packages, ` +
      `${Math.round(text.length / 1024)} KB)`,
  );
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(`third-party: ${error.message}`);
    process.exitCode = 1;
  }
}

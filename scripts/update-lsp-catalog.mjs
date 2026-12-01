#!/usr/bin/env node
// DEV ONLY, real network, not part of the gate: proposes updates to Monolith's language-server
// catalog (crates/monolith-lsp-manager/catalog/servers.toml) for review.
//
//   node scripts/update-lsp-catalog.mjs [--only=<id>,<id>...] [--lockfiles]
//
// For every entry with an `updates` source it asks the publisher (GitHub `releases/latest`, the
// npm registry's `latest`, nodejs.org's `index.json`, the Go module proxy's `@latest`) and writes
// target/lsp-catalog/report.md:
// the newest version, and for each of the entry's assets (every platform: Windows and macOS) the
// name, URL, exact size and the publisher's own SHA-256 or npm integrity, with the format and
// the kept name the catalog has now, as TOML to paste into the catalog after review. It never downloads a server: sizes and digests come from the publishers' records
// (an npm tarball's size from a one-byte range request). An asset without a published digest
// is reported as such; its hash needs a reviewed download. A Go server has no asset: `go install`
// checks its modules against the Go checksum database, so only the version is proposed.
//
// --lockfiles regenerates catalog/npm/<id>/package-lock.json for the lockfile installs with
// `npm install --package-lock-only --ignore-scripts` in a temporary folder (metadata only, no
// tarball, no script), then lists every package whose licence is outside deny.toml's allow list
// (the entry's `dependency_licences`), any `resolved` URL off the registry and any package
// with an install script (which never runs: Monolith fetches, verifies and unpacks the lockfile's
// packages itself, without npm).
//
// The catalog changes only through a reviewed commit: this script writes nothing under
// crates/ except the lockfiles with --lockfiles.

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createAllowSet, evaluateLicense, readDenyAllowList } from './check-npm-licenses.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CATALOG = join(root, 'crates', 'monolith-lsp-manager', 'catalog');
const UA = 'monolith-lsp-catalog-dev';

// ---------------------------------------------------------------------------------------
// Reading the catalog (a light reader for the fields this script needs; the Rust loader is
// the real parser and validator).

function value(line, key) {
  const m = new RegExp(`^${key}\\s*=\\s*"([^"]*)"`).exec(line.trim());
  return m ? m[1] : null;
}

function inlineField(text, key) {
  const m = new RegExp(`${key}\\s*=\\s*"([^"]*)"`).exec(text);
  return m ? m[1] : null;
}

/**
 * The catalog's entries: `{ id, version, updates: { kind, url, tag } | null, npm: boolean,
 * assets: [{ platform, name, url, format, file }] }`.
 */
export function parseCatalog(text) {
  const entries = [];
  let entry = null;
  let asset = null;
  let table = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('#') || line === '') continue;
    if (line === '[[server]]') {
      entry = { id: null, version: null, updates: null, npm: false, assets: [] };
      entries.push(entry);
      asset = null;
      table = 'server';
      continue;
    }
    if (line === '[[server.asset]]' && entry) {
      asset = { platform: null, name: null, url: null, format: null, file: null };
      entry.assets.push(asset);
      table = 'asset';
      continue;
    }
    if (line.startsWith('[')) {
      table = line;
      continue;
    }
    if (!entry) continue;
    if (table === 'server') {
      entry.id ??= value(line, 'id');
      entry.version ??= value(line, 'version');
      if (line.startsWith('updates')) {
        entry.updates = { kind: inlineField(line, 'kind'), url: inlineField(line, 'url'), tag: inlineField(line, 'tag') };
      }
      if (line.startsWith('npm ')) entry.npm = true;
    } else if (table === 'asset' && asset) {
      asset.platform ??= value(line, 'platform');
      asset.name ??= value(line, 'name');
      asset.url ??= value(line, 'url');
      asset.format ??= value(line, 'format');
      asset.file ??= value(line, 'file');
    }
  }
  return entries;
}

/** A catalog name or URL with the old tag and version replaced by the new ones. */
export function bump(text, oldTag, newTag, oldVersion, newVersion) {
  const t = oldTag ? text.split(oldTag).join(newTag) : text;
  return t.split(oldVersion).join(newVersion);
}

/**
 * What a lockfile brings that needs review: off-list licences, URLs off the registry, install
 * scripts. `lock` is the parsed package-lock.json (v3).
 */
export function reviewLockfile(lock, allowSet, registry = 'https://registry.npmjs.org/') {
  const offList = new Set();
  const offRegistry = [];
  const scripts = [];
  for (const [path, pkg] of Object.entries(lock.packages ?? {})) {
    if (path === '') continue;
    if (!pkg.license || !evaluateLicense(pkg.license, allowSet).allowed) offList.add(pkg.license ?? '(none)');
    if (!pkg.resolved?.startsWith(registry)) offRegistry.push(path);
    if (pkg.hasInstallScript) scripts.push(path);
  }
  return { offList: [...offList].sort(), offRegistry, scripts };
}

// ---------------------------------------------------------------------------------------
// The network part (main only).

async function json(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

async function text(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.text();
}

/** A file's size from a one-byte range request (nothing else is downloaded). */
async function size(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Range: 'bytes=0-0' }, redirect: 'follow' });
  await res.body?.cancel();
  const range = res.headers.get('content-range');
  return range ? Number(range.split('/').pop()) : Number(res.headers.get('content-length') ?? 0);
}

async function propose(entry) {
  const u = entry.updates;
  const assets = entry.assets;
  if (u.kind === 'githubLatest') {
    const rel = await json(u.url);
    const [prefix, suffix] = (u.tag ?? '{version}').split('{version}');
    const newTag = rel.tag_name;
    const version = newTag.slice(prefix.length, newTag.length - (suffix?.length ?? 0));
    const oldTag = (u.tag ?? '{version}').replace('{version}', entry.version);
    const proposed = assets.map((a) => {
      const name = bump(a.name, oldTag, newTag, entry.version, version);
      const found = rel.assets.find((x) => x.name === name);
      return { ...kept(a), name, url: found?.browser_download_url, size: found?.size, sha256: found?.digest?.replace(/^sha256:/, '') ?? null };
    });
    return { version, assets: proposed };
  }
  if (u.kind === 'npmLatest') {
    const rec = await json(u.url);
    const deps = Object.keys(rec.dependencies ?? {}).length;
    const asset = { platform: 'any', name: rec.dist.tarball.split('/').pop(), url: rec.dist.tarball, integrity: rec.dist.integrity, size: await size(rec.dist.tarball) };
    return { version: rec.version, assets: [asset], note: deps ? `has ${deps} dependencies: needs a reviewed lockfile` : null };
  }
  if (u.kind === 'nodeIndex') {
    const index = await json(u.url);
    const lts = index.find((r) => r.lts);
    const version = lts.version.replace(/^v/, '');
    const sums = await text(`https://nodejs.org/dist/${lts.version}/SHASUMS256.txt`);
    const proposed = await Promise.all(
      assets.map(async (a) => {
        const name = bump(a.name, '', '', entry.version, version);
        const url = bump(a.url, '', '', entry.version, version);
        const line = sums.split('\n').find((l) => l.trim().endsWith(`  ${name}`));
        return { ...kept(a), name, url, size: await size(url), sha256: line?.split(/\s+/)[0] ?? null };
      }),
    );
    return { version, assets: proposed };
  }
  if (u.kind === 'goProxy') {
    const rec = await json(u.url);
    return { version: rec.Version.replace(/^v/, ''), assets: [], note: 'Built by `go install`: no asset.' };
  }
  return null;
}

/** What a proposal keeps of the catalog's asset: its platform, format and kept name. */
export function kept(asset) {
  return { platform: asset.platform, format: asset.format ?? null, file: asset.file ?? null };
}

export function toml(asset) {
  const lines = [`[[server.asset]]`, `platform = "${asset.platform}"`, `name = "${asset.name}"`, `url = "${asset.url}"`, `size = ${asset.size}`];
  if (asset.sha256) lines.push(`sha256 = "${asset.sha256}"`);
  if (asset.integrity) lines.push(`integrity = "${asset.integrity}"`);
  if (asset.format) lines.push(`format = "${asset.format}"`);
  if (asset.file) lines.push(`file = "${asset.file}"`);
  if (!asset.sha256 && !asset.integrity) lines.push('# NO PUBLISHED DIGEST: needs a reviewed download');
  return lines.join('\n');
}

function lockfiles(entries, allowSet) {
  const out = [];
  for (const e of entries.filter((x) => x.npm)) {
    const dir = join(CATALOG, 'npm', e.id);
    const tmp = mkdtempSync(join(tmpdir(), 'monolith-lsp-lock-'));
    try {
      copyFileSync(join(dir, 'package.json'), join(tmp, 'package.json'));
      const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
      const r = spawnSync(npm, ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org/'], { cwd: tmp, encoding: 'utf8', shell: process.platform === 'win32' });
      if (r.status !== 0) throw new Error(`${e.id}: npm failed: ${r.stderr}`);
      const lock = readFileSync(join(tmp, 'package-lock.json'), 'utf8');
      writeFileSync(join(dir, 'package-lock.json'), lock);
      out.push({ id: e.id, ...reviewLockfile(JSON.parse(lock), allowSet) });
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  }
  return out;
}

async function main(args) {
  const only = args.find((a) => a.startsWith('--only='))?.slice(7).split(',') ?? null;
  const entries = parseCatalog(readFileSync(join(CATALOG, 'servers.toml'), 'utf8')).filter((e) => !only || only.includes(e.id));
  const allowSet = createAllowSet(readDenyAllowList(readFileSync(join(root, 'deny.toml'), 'utf8')));
  const report = [`# Language-server catalog: proposed updates (${new Date().toISOString().slice(0, 10)})`, ''];
  for (const e of entries) {
    if (!e.updates) {
      report.push(`## ${e.id} ${e.version}`, '', 'No update source: check the publisher by hand.', '');
      continue;
    }
    try {
      const p = await propose(e);
      const same = p.version === e.version;
      report.push(`## ${e.id}: ${e.version} → ${p.version}${same ? ' (current)' : ''}`, '');
      if (p.note) report.push(p.note, '');
      if (!same && p.assets.length > 0) report.push('```toml', ...p.assets.map(toml), '```', '');
    } catch (err) {
      report.push(`## ${e.id}`, '', `Failed: ${err.message}`, '');
    }
  }
  if (args.includes('--lockfiles')) {
    report.push('# Lockfiles', '');
    for (const l of lockfiles(entries, allowSet)) {
      report.push(`## ${l.id}`, '', `- off-list licences (dependency_licences): ${l.offList.join(', ') || 'none'}`, `- resolved off the registry: ${l.offRegistry.join(', ') || 'none'}`, `- install scripts (never run): ${l.scripts.join(', ') || 'none'}`, '');
    }
  }
  const outDir = join(root, 'target', 'lsp-catalog');
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'report.md'), report.join('\n'));
  console.log(`update-lsp-catalog: wrote ${join('target', 'lsp-catalog', 'report.md')} (${entries.length} entries)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`update-lsp-catalog: ${err.message}`);
    process.exitCode = 1;
  });
}

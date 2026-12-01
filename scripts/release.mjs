#!/usr/bin/env node
// The release's own steps, for .github/workflows/release.yml (one implementation for its Windows
// and macOS jobs):
//
//   version [--run <n>]
//       The release's version: major.minor of apps/desktop/src-tauri/tauri.conf.json, and the
//       workflow's run number (GITHUB_RUN_NUMBER) as the patch. Each run of the workflow has a
//       higher number, so every release is newer than the one before by semver, as the updater
//       compares them; a commit that raises the minor (0.2.0) starts the next line above them all.
//   config --version <v> --out <file>
//       The `tauri build --config` file of the release: the version (the bundle's, the binary's and
//       the one the updater compares, build.rs) and the update packages with their minisign
//       signatures (TAURI_SIGNING_PRIVATE_KEY must be set). With APPLE_SIGNING_IDENTITY set, the
//       macOS bundle is signed with that identity instead of ad hoc. Refused while the updater's
//       public key in tauri.conf.json is still the placeholder: those apps could never update.
//   collect --version <v> --target <triple> --out <dir>
//       Copies what `tauri build --target <triple>` made under target/<triple>/release/bundle to
//       <dir> under names with the version (the installer or disk image, the update package and its
//       .sig), and writes <dir>/feed-<triple>.json: the update's entry of the feed.
//   feed --version <v> --repo <owner/name> --out <file> <feed-*.json...>
//       latest.json, the feed the apps read (`plugins.updater.endpoints`): the version, its date and
//       each platform's package address in the release `v<v>` of the repository, with its signature.

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isMainModule } from './lib/main-module.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const TAURI_CONF = join(root, 'apps', 'desktop', 'src-tauri', 'tauri.conf.json');

/**
 * What each target ships: the folder and name of its update package under the bundle folder, the
 * installer for a first install, and the feed's keys for it (`{os}-{arch}` and, the updater's first
 * pick, `{os}-{arch}-{installer}`).
 */
export const TARGETS = {
  'aarch64-apple-darwin': {
    keys: ['darwin-aarch64', 'darwin-aarch64-app'],
    update: (v) => ({ dir: 'macos', file: 'Monolith.app.tar.gz', asset: `Monolith_${v}_aarch64.app.tar.gz` }),
    installer: (v) => ({ dir: 'dmg', file: `Monolith_${v}_aarch64.dmg`, asset: `Monolith_${v}_aarch64.dmg` }),
  },
  'x86_64-pc-windows-msvc': {
    keys: ['windows-x86_64', 'windows-x86_64-nsis'],
    // The NSIS installer is the update package too: the updater runs it in passive mode.
    update: (v) => ({ dir: 'nsis', file: `Monolith_${v}_x64-setup.exe`, asset: `Monolith_${v}_x64-setup.exe` }),
    installer: null,
  },
};

const PLAIN = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,8})$/;

/** The release's version for run `run` over the base version of tauri.conf.json. */
export function releaseVersion(base, run) {
  const parts = PLAIN.exec(base);
  if (!parts) throw new Error(`tauri.conf.json's version ${JSON.stringify(base)} is not major.minor.patch`);
  const patch = String(run ?? '').trim();
  if (!/^[1-9]\d{0,8}$/.test(patch)) throw new Error(`the run number ${JSON.stringify(run)} is not a positive number`);
  return `${parts[1]}.${parts[2]}.${patch}`;
}

/** A plain version, as the release passes it. */
export function checkVersion(version) {
  if (!PLAIN.test(version ?? '')) throw new Error(`${JSON.stringify(version)} is not a major.minor.patch version`);
  return version;
}

/**
 * The updater's public key as tauri.conf.json holds it: base64 of `tauri signer generate`'s .key.pub,
 * an untrusted comment and an Ed25519 key (`Ed`, its id, 32 bytes). The same rule as
 * `updates::is_key` (apps/desktop/src-tauri/src/updates.rs).
 */
export function isUpdaterKey(text) {
  const decode = (s) => Buffer.from(s.trim(), 'base64');
  if (typeof text !== 'string' || !/^[A-Za-z0-9+/=\s]+$/.test(text)) return false;
  const [comment = '', key = ''] = decode(text).toString('utf8').split(/\r?\n/u);
  if (!/^[A-Za-z0-9+/=]+$/.test(key.trim())) return false;
  const bytes = decode(key);
  return comment.startsWith('untrusted comment:') && bytes.length === 42 && bytes.subarray(0, 2).toString() === 'Ed';
}

/** The `tauri build --config` of the release. */
export function buildConfig(version, { conf, env }) {
  checkVersion(version);
  if (!isUpdaterKey(conf?.plugins?.updater?.pubkey))
    throw new Error(
      "the updater's public key in apps/desktop/src-tauri/tauri.conf.json (plugins.updater.pubkey) is still " +
        'the placeholder: put the base64 .key.pub of `pnpm -C apps/desktop tauri signer generate` there',
    );
  if (!env.TAURI_SIGNING_PRIVATE_KEY)
    throw new Error('TAURI_SIGNING_PRIVATE_KEY is not set: the update packages cannot be signed');
  const config = { version, bundle: { createUpdaterArtifacts: true } };
  if (env.APPLE_SIGNING_IDENTITY) config.bundle.macOS = { signingIdentity: env.APPLE_SIGNING_IDENTITY };
  return config;
}

/** Copies `target`'s bundles for the release; returns its feed entry. */
export function collect(version, target, bundleDir, out) {
  checkVersion(version);
  const spec = TARGETS[target];
  if (!spec) throw new Error(`no release is set up for ${target}; known: ${Object.keys(TARGETS).join(', ')}`);
  mkdirSync(out, { recursive: true });
  const copy = (from, asset) => {
    if (!existsSync(from)) {
      const dir = dirname(from);
      const there = existsSync(dir) ? readdirSync(dir).join(', ') || 'nothing' : 'no such folder';
      throw new Error(`${from} is missing (${basename(dir)} holds: ${there})`);
    }
    copyFileSync(from, join(out, asset));
  };
  const update = spec.update(version);
  const pkg = join(bundleDir, update.dir, update.file);
  copy(pkg, update.asset);
  copy(`${pkg}.sig`, `${update.asset}.sig`);
  const signature = readFileSync(`${pkg}.sig`, 'utf8').trim();
  if (!signature) throw new Error(`${pkg}.sig is empty`);
  if (spec.installer) {
    const installer = spec.installer(version);
    copy(join(bundleDir, installer.dir, installer.file), installer.asset);
  }
  const entry = { version, target, keys: spec.keys, asset: update.asset, signature };
  writeFileSync(join(out, `feed-${target}.json`), `${JSON.stringify(entry, null, 2)}\n`);
  return entry;
}

/** latest.json from the targets' entries. */
export function feed(version, repo, entries, now = new Date()) {
  checkVersion(version);
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo ?? '')) throw new Error(`${JSON.stringify(repo)} is not owner/name`);
  if (entries.length === 0) throw new Error('no platform to put in the feed');
  const platforms = {};
  for (const entry of entries) {
    if (entry.version !== version) throw new Error(`${entry.target} was built as ${entry.version}, not ${version}`);
    const url = `https://github.com/${repo}/releases/download/v${version}/${encodeURIComponent(entry.asset)}`;
    for (const key of entry.keys) {
      if (platforms[key]) throw new Error(`two packages for ${key}`);
      platforms[key] = { signature: entry.signature, url };
    }
  }
  return { version, notes: `Monolith ${version}`, pub_date: now.toISOString(), platforms };
}

/** `--name value` pairs and the rest. */
function parse(args) {
  const named = {};
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const value = args[i + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`${a} needs a value`);
      named[a.slice(2)] = value;
      i++;
    } else rest.push(a);
  }
  return { named, rest };
}

const need = (named, name) => {
  if (!named[name]) throw new Error(`--${name} is missing`);
  return named[name];
};

export function main(argv, env = process.env) {
  const [command, ...args] = argv;
  const { named, rest } = parse(args);
  const conf = () => JSON.parse(readFileSync(TAURI_CONF, 'utf8'));
  switch (command) {
    case 'version':
      return releaseVersion(conf().version, named.run ?? env.GITHUB_RUN_NUMBER);
    case 'config': {
      const config = buildConfig(need(named, 'version'), { conf: conf(), env });
      writeFileSync(need(named, 'out'), `${JSON.stringify(config, null, 2)}\n`);
      return need(named, 'out');
    }
    case 'collect': {
      const target = need(named, 'target');
      const bundleDir = join(env.CARGO_TARGET_DIR || join(root, 'target'), target, 'release', 'bundle');
      const entry = collect(need(named, 'version'), target, bundleDir, need(named, 'out'));
      return `${entry.asset} (${entry.keys.join(', ')})`;
    }
    case 'feed': {
      const entries = rest.map((file) => JSON.parse(readFileSync(file, 'utf8')));
      const latest = feed(need(named, 'version'), need(named, 'repo'), entries);
      writeFileSync(need(named, 'out'), `${JSON.stringify(latest, null, 2)}\n`);
      return Object.keys(latest.platforms).join(', ');
    }
    default:
      throw new Error('usage: node scripts/release.mjs version|config|collect|feed [options]');
  }
}

if (isMainModule(import.meta)) {
  try {
    console.log(main(process.argv.slice(2)));
  } catch (e) {
    console.error(`release: ${e.message}`);
    process.exit(1);
  }
}

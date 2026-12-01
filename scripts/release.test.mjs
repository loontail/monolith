// Unit tests for scripts/release.mjs (the release workflow's steps) and the updater's config they
// rely on. Run: node --test scripts/
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildConfig, collect, feed, isUpdaterKey, releaseVersion, TARGETS } from './release.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const conf = JSON.parse(readFileSync(join(root, 'apps', 'desktop', 'src-tauri', 'tauri.conf.json'), 'utf8'));
const temp = mkdtempSync(join(tmpdir(), 'monolith-release-'));
after(() => rmSync(temp, { recursive: true, force: true }));

/** A public key as `tauri signer generate` writes it (a made-up id and key). */
const KEY = Buffer.from(
  `untrusted comment: minisign public key: 0123456789ABCDEF\n${Buffer.concat([Buffer.from('Ed'), Buffer.alloc(40, 7)]).toString('base64')}\n`,
).toString('base64');
const keyed = { ...conf, plugins: { updater: { ...conf.plugins.updater, pubkey: KEY } } };
const unkeyed = { ...conf, plugins: { updater: { ...conf.plugins.updater, pubkey: 'NOT SET' } } };

describe('the version', () => {
  it('is major.minor of the config and the run number, so every run is newer', () => {
    assert.equal(releaseVersion('0.1.0', '57'), '0.1.57');
    assert.equal(releaseVersion('1.4.9', 3), '1.4.3');
    // By semver 0.1.10 is newer than 0.1.9, and a raised minor is newer than every run before it.
    assert.equal(releaseVersion('0.2.0', '12'), '0.2.12');
    for (const run of ['', '0', '-1', '1.5', 'abc', undefined]) assert.throws(() => releaseVersion('0.1.0', run), /run number/);
    for (const base of ['0.1', 'v0.1.0', '0.1.0-beta', '01.1.0']) assert.throws(() => releaseVersion(base, '5'), /not major/);
  });
});

describe('the build config', () => {
  it('sets the version and the signed update packages', () => {
    const config = buildConfig('0.1.57', { conf: keyed, env: { TAURI_SIGNING_PRIVATE_KEY: 'k' } });
    assert.deepEqual(config, { version: '0.1.57', bundle: { createUpdaterArtifacts: true } });
  });

  it('signs the macOS bundle with a Developer ID only when one is given', () => {
    const env = { TAURI_SIGNING_PRIVATE_KEY: 'k', APPLE_SIGNING_IDENTITY: 'Developer ID Application: X (TEAM)' };
    const config = buildConfig('0.1.57', { conf: keyed, env });
    assert.equal(config.bundle.macOS.signingIdentity, 'Developer ID Application: X (TEAM)');
  });

  it('refuses a release the apps could never update from, or that cannot sign its packages', () => {
    assert.throws(() => buildConfig('0.1.57', { conf: unkeyed, env: { TAURI_SIGNING_PRIVATE_KEY: 'k' } }), /placeholder/);
    assert.throws(() => buildConfig('0.1.57', { conf: keyed, env: {} }), /TAURI_SIGNING_PRIVATE_KEY/);
    assert.throws(() => buildConfig('0.1', { conf: keyed, env: { TAURI_SIGNING_PRIVATE_KEY: 'k' } }), /version/);
  });

  it('knows a minisign public key from the placeholder', () => {
    assert.ok(isUpdaterKey(KEY));
    // The shipped config holds the release key.
    const shipped = conf.plugins.updater.pubkey;
    assert.ok(isUpdaterKey(shipped), shipped);
    for (const not of ['', 'NOT SET', null, Buffer.from('untrusted comment: x\nRWQ=\n').toString('base64')])
      assert.ok(!isUpdaterKey(not), String(not));
  });
});

describe('the updater', () => {
  it('reads the feed of the latest release, checks the signed version and installs in passive mode', () => {
    const updater = conf.plugins.updater;
    assert.deepEqual(updater.endpoints, ['https://github.com/loontail/monolith/releases/latest/download/latest.json']);
    assert.equal(updater.requireSignedVersion, true);
    assert.equal(updater.windows.installMode, 'passive');
  });

  it('runs on a macOS that the bundle names, under the hardened runtime with its entitlements', () => {
    const mac = JSON.parse(
      readFileSync(join(root, 'apps', 'desktop', 'src-tauri', 'tauri.bundle.macos.conf.json'), 'utf8'),
    ).bundle.macOS;
    assert.equal(mac.minimumSystemVersion, '14.0');
    assert.equal(mac.hardenedRuntime, true);
    // Ad hoc unless the release passes a Developer ID (buildConfig).
    assert.equal(mac.signingIdentity, '-');
    const entitlements = readFileSync(join(root, 'apps', 'desktop', 'src-tauri', mac.entitlements), 'utf8');
    for (const key of ['com.apple.security.device.camera', 'com.apple.security.device.audio-input'])
      assert.match(entitlements, new RegExp(`<key>${key.replaceAll('.', '\\.')}</key>\\s*<true/>`));
    assert.doesNotMatch(entitlements, /app-sandbox/);
  });
});

describe('collect and feed', () => {
  /** What `tauri build --target <triple>` leaves in its bundle folder. */
  function built(target, version) {
    const dir = join(temp, target, 'bundle');
    const spec = TARGETS[target];
    const update = spec.update(version);
    mkdirSync(join(dir, update.dir), { recursive: true });
    writeFileSync(join(dir, update.dir, update.file), 'package');
    writeFileSync(join(dir, update.dir, `${update.file}.sig`), `sig-of-${target}\n`);
    if (spec.installer) {
      const installer = spec.installer(version);
      mkdirSync(join(dir, installer.dir), { recursive: true });
      writeFileSync(join(dir, installer.dir, installer.file), 'installer');
    }
    return dir;
  }

  it('makes one feed of both platforms, each package in the release of its version', () => {
    const out = join(temp, 'out');
    const mac = collect('0.1.57', 'aarch64-apple-darwin', built('aarch64-apple-darwin', '0.1.57'), out);
    const win = collect('0.1.57', 'x86_64-pc-windows-msvc', built('x86_64-pc-windows-msvc', '0.1.57'), out);
    assert.deepEqual(readFileSync(join(out, 'Monolith_0.1.57_aarch64.app.tar.gz'), 'utf8'), 'package');
    assert.deepEqual(readFileSync(join(out, 'Monolith_0.1.57_aarch64.dmg'), 'utf8'), 'installer');
    assert.equal(readFileSync(join(out, 'Monolith_0.1.57_x64-setup.exe.sig'), 'utf8'), 'sig-of-x86_64-pc-windows-msvc\n');
    const entries = ['aarch64-apple-darwin', 'x86_64-pc-windows-msvc'].map((t) =>
      JSON.parse(readFileSync(join(out, `feed-${t}.json`), 'utf8')),
    );
    assert.deepEqual(entries, [mac, win]);
    const latest = feed('0.1.57', 'loontail/monolith', entries, new Date('2026-12-02T10:00:00Z'));
    assert.equal(latest.version, '0.1.57');
    assert.equal(latest.pub_date, '2026-12-02T10:00:00.000Z');
    assert.deepEqual(Object.keys(latest.platforms).sort(), [
      'darwin-aarch64',
      'darwin-aarch64-app',
      'windows-x86_64',
      'windows-x86_64-nsis',
    ]);
    const base = 'https://github.com/loontail/monolith/releases/download/v0.1.57';
    assert.deepEqual(latest.platforms['darwin-aarch64-app'], {
      signature: 'sig-of-aarch64-apple-darwin',
      url: `${base}/Monolith_0.1.57_aarch64.app.tar.gz`,
    });
    assert.equal(latest.platforms['windows-x86_64'].url, `${base}/Monolith_0.1.57_x64-setup.exe`);
  });

  it('refuses what is missing, built for another version, or twice', () => {
    assert.throws(() => collect('0.1.58', 'aarch64-apple-darwin', join(temp, 'none'), join(temp, 'o2')), /missing/);
    assert.throws(() => collect('0.1.57', 'x86_64-apple-darwin', join(temp, 'none'), join(temp, 'o2')), /no release/);
    const entry = { version: '0.1.57', target: 't', keys: ['windows-x86_64'], asset: 'a.exe', signature: 's' };
    assert.throws(() => feed('0.1.58', 'loontail/monolith', [entry]), /built as 0\.1\.57/);
    assert.throws(() => feed('0.1.57', 'loontail/monolith', [entry, entry]), /two packages/);
    assert.throws(() => feed('0.1.57', 'not a repo', [entry]), /owner\/name/);
    assert.throws(() => feed('0.1.57', 'loontail/monolith', []), /no platform/);
  });
});

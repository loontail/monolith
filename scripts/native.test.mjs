// The native helpers' scripts: the ConPTY pins and their cache (scripts/lib/conpty.mjs,
// fetch-conpty.mjs) and the machine checks of prepare-native.mjs. Nothing is downloaded.
// Run: node --test scripts/
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

import { conptyPin, fetchBytes, fetchConpty, packageUrl, pins, zipEntries, zipEntryData } from './lib/conpty.mjs';
import { machineOf, TARGETS, targetOf } from './prepare-native.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'monolith-native-'));
after(() => rmSync(dir, { recursive: true, force: true }));

test('the pins name one package, its licence and four files by SHA-256', () => {
  assert.equal(pins.package, 'Microsoft.Windows.Console.ConPTY');
  assert.equal(pins.license, 'MIT');
  assert.match(pins.version, /^\d+\.\d+\.\d+$/);
  assert.match(pins.packageSha256, /^[0-9A-F]{64}$/);
  assert.deepEqual(
    pins.files.map((f) => [f.path, f.optional]),
    [
      ['conpty.dll', false],
      ['x64/OpenConsole.exe', false],
      ['arm64/OpenConsole.exe', false],
      ['win-arm64/conpty.dll', true],
    ],
  );
  for (const f of pins.files) assert.match(f.sha256, /^[0-9A-F]{64}$/, f.path);
  assert.equal(conptyPin('win-arm64\\conpty.dll').entry, 'runtimes/win-arm64/native/conpty.dll');
  assert.throws(() => conptyPin('other.dll'), /No ConPTY pin/);
  assert.equal(packageUrl('1.2.3'), 'https://api.nuget.org/v3-flatcontainer/microsoft.windows.console.conpty/1.2.3/microsoft.windows.console.conpty.1.2.3.nupkg');
});

/** A zip archive of `files` (name -> Buffer), the first stored and the others deflated. */
function zip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [index, [name, data]] of Object.entries(files).entries()) {
    const method = index === 0 ? 0 : 8;
    const body = method === 0 ? data : deflateRawSync(data);
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, body);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + body.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

test('zip entries, stored and deflated, are read and checked', () => {
  const archive = zip({ 'a/stored.txt': Buffer.from('plain'), 'b/deflated.bin': Buffer.alloc(5000, 7) });
  const entries = zipEntries(archive);
  assert.deepEqual([...entries.keys()], ['a/stored.txt', 'b/deflated.bin']);
  assert.equal(zipEntryData(archive, entries.get('a/stored.txt')).toString(), 'plain');
  assert.deepEqual(zipEntryData(archive, entries.get('b/deflated.bin')), Buffer.alloc(5000, 7));
  assert.throws(() => zipEntryData(archive, { ...entries.get('a/stored.txt'), crc: 1 }), /CRC-32/);
  assert.throws(() => zipEntries(Buffer.from('not a zip at all, just text....')), /not a zip archive/);
});

test('the cache: offline is code 2, a wrong package or a broken cache code 3', async () => {
  const quiet = { say: () => {} };
  const offline = await fetchConpty(join(dir, 'offline'), { ...quiet, download: async () => { throw new Error('no network'); } });
  assert.equal(offline.code, 2);
  const wrong = await fetchConpty(join(dir, 'wrong'), { ...quiet, download: async () => zip({ x: Buffer.from('x') }) });
  assert.equal(wrong.code, 3);
  const broken = join(dir, 'broken');
  mkdirSync(broken);
  writeFileSync(join(broken, pins.version), 'a file where the folder goes');
  const said = [];
  const notFolder = await fetchConpty(broken, { say: (t) => said.push(t), download: async () => assert.fail('no download') });
  assert.equal(notFolder.code, 3);
  assert.match(said[0], /is not a folder/);
});

test("the package comes through Node's fetch, and on Windows through curl.exe when that fails", async () => {
  const bytes = Buffer.from('package');
  const fails = (why) => async () => {
    throw new Error(why);
  };
  const never = async () => assert.fail('curl.exe is not needed');
  assert.equal(await fetchBytes(packageUrl(), { fetchWithNode: async () => bytes, fetchWithCurl: never, platform: 'win32' }), bytes);
  assert.equal(await fetchBytes(packageUrl(), { fetchWithNode: fails('self-signed certificate in chain'), fetchWithCurl: () => bytes, platform: 'win32' }), bytes);
  await assert.rejects(
    fetchBytes(packageUrl(), { fetchWithNode: fails('fetch failed'), fetchWithCurl: fails('curl.exe exited with 6'), platform: 'win32' }),
    /^Error: fetch failed; with curl\.exe: curl\.exe exited with 6$/,
  );
  await assert.rejects(fetchBytes(packageUrl(), { fetchWithNode: fails('fetch failed'), fetchWithCurl: never, platform: 'darwin' }), /^Error: fetch failed$/);
});

test('fetch-conpty needs an absolute cache root', () => {
  const r = spawnSync(process.execPath, [join(root, 'scripts', 'fetch-conpty.mjs'), '--cache-root', 'relative'], { encoding: 'utf8' });
  assert.equal(r.status, 4);
  assert.match(r.stderr, /--cache-root <absolute folder> is required/);
});

/** The first bytes of a PE, 64-bit Mach-O or ELF executable for `machine`. */
function header(format, machine) {
  const head = Buffer.alloc(0x100);
  if (format === 'pe') {
    head.writeUInt16LE(0x5a4d, 0);
    head.writeUInt32LE(0x80, 0x3c);
    head.writeUInt32LE(0x00004550, 0x80);
    head.writeUInt16LE(machine, 0x84);
  } else if (format === 'macho') {
    head.writeUInt32LE(0xfeedfacf, 0);
    head.writeUInt32LE(machine, 4);
  } else {
    head.writeUInt32BE(0x7f454c46, 0);
    head[5] = 1;
    head.writeUInt16LE(machine, 18);
  }
  return head;
}

test('every supported target is told by its binaries\' header', () => {
  for (const [triple, target] of Object.entries(TARGETS)) {
    assert.deepEqual(machineOf(header(target.format, target.machine)), { format: target.format, machine: target.machine }, triple);
  }
  assert.equal(targetOf('aarch64-apple-darwin', 'target').os, 'macos');
  assert.equal(targetOf('x86_64-pc-windows-msvc', 'target').conptyDll, 'conpty.dll');
  assert.throws(() => targetOf('riscv64gc-unknown-linux-gnu', 'target'), /unsupported target/);
  assert.throws(() => machineOf(Buffer.from('#!/bin/sh\n'.padEnd(64))), /not a PE, 64-bit Mach-O or ELF/);
  const badPe = header('pe', 0x8664);
  badPe.writeUInt32LE(0, 0x80);
  assert.throws(() => machineOf(badPe), /no PE signature/);
});

test('the app builds start prepare-native through node, never PowerShell', () => {
  const dev = JSON.parse(readFileSync(join(root, 'apps', 'desktop', 'src-tauri', 'tauri.conf.json'), 'utf8'));
  const bundle = JSON.parse(readFileSync(join(root, 'apps', 'desktop', 'src-tauri', 'tauri.bundle.conf.json'), 'utf8'));
  assert.match(dev.build.beforeDevCommand, /^node \.\.\/\.\.\/scripts\/prepare-native\.mjs && /);
  assert.match(bundle.build.beforeBuildCommand, /^node \.\.\/\.\.\/scripts\/prepare-native\.mjs --release --bundle && /);
  assert.deepEqual(bundle.bundle.externalBin, ['binaries/monolith-relay']);
  for (const text of [dev.build.beforeDevCommand, bundle.build.beforeBuildCommand]) {
    assert.doesNotMatch(text, /powershell|pwsh|\.ps1/i, text);
  }
});

// The bundled ConPTY's files: the NuGet package Microsoft.Windows.Console.ConPTY (MIT) at the
// version pinned in conpty-pins.json, fetched into a cache and checked against the pinned
// SHA-256 of the package and of every file it gives. Shared by scripts/fetch-conpty.mjs (and
// through it the monolith-pty tests) and scripts/prepare-native.mjs, which hashes every copy
// again. A pinned SHA-256 names a file's exact bytes: the Microsoft signature of those bytes is
// checked when the pins are recorded (crates/monolith-pty/README.md, bump steps).

import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { crc32, inflateRawSync } from 'node:zlib';

import { system32 } from './windows.mjs';

/** { package, license, version, packageSha256, files: [{ path, entry, sha256, optional }] }. */
export const pins = JSON.parse(readFileSync(new URL('./conpty-pins.json', import.meta.url), 'utf8'));

/** Where NuGet serves the pinned package. */
export const packageUrl = (version = pins.version) =>
  `https://api.nuget.org/v3-flatcontainer/microsoft.windows.console.conpty/${version}/microsoft.windows.console.conpty.${version}.nupkg`;

/** The pin of one cache path, e.g. 'win-arm64/conpty.dll'. */
export function conptyPin(path) {
  const pin = pins.files.find((f) => f.path === path.replace(/\\/g, '/'));
  if (!pin) throw new Error(`No ConPTY pin for '${path}'.`);
  return pin;
}

/** The SHA-256 of bytes or of a file, in upper-case hex (as the pins hold it). */
export function sha256(bytesOrPath) {
  const bytes = typeof bytesOrPath === 'string' ? readFileSync(bytesOrPath) : bytesOrPath;
  return createHash('sha256').update(bytes).digest('hex').toUpperCase();
}

/** Null when `dir`/<path> matches its pin, else what is wrong. */
export function fileProblem(dir, file) {
  const path = join(dir, file.path);
  if (!existsSync(path) || !statSync(path).isFile()) return `missing ${file.path}`;
  const hash = sha256(path);
  return hash === file.sha256 ? null : `SHA-256 mismatch for ${file.path}: ${hash}`;
}

/** Null when every file of `list` in `dir` matches its pin, else the first problem. */
export function problemOf(dir, list) {
  for (const file of list) {
    const problem = fileProblem(dir, file);
    if (problem) return problem;
  }
  return null;
}

/** The entries of a zip archive's central directory: name -> { method, crc, compressed, size, local }. */
export function zipEntries(zip) {
  const min = Math.max(0, zip.length - 0xffff - 22);
  let eocd = -1;
  for (let i = zip.length - 22; i >= min; i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a zip archive (no end of central directory)');
  const count = zip.readUInt16LE(eocd + 10);
  let at = zip.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (at + 46 > zip.length || zip.readUInt32LE(at) !== 0x02014b50) throw new Error('broken zip central directory');
    const nameLength = zip.readUInt16LE(at + 28);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    entries.set(name, {
      method: zip.readUInt16LE(at + 10),
      crc: zip.readUInt32LE(at + 16),
      compressed: zip.readUInt32LE(at + 20),
      size: zip.readUInt32LE(at + 24),
      local: zip.readUInt32LE(at + 42),
    });
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return entries;
}

/** The bytes of one entry (stored or deflated), checked against its size and CRC-32. */
export function zipEntryData(zip, entry) {
  if ([entry.compressed, entry.size, entry.local].includes(0xffffffff)) throw new Error('zip64 entries are not supported');
  if (zip.readUInt32LE(entry.local) !== 0x04034b50) throw new Error('broken zip local header');
  const start = entry.local + 30 + zip.readUInt16LE(entry.local + 26) + zip.readUInt16LE(entry.local + 28);
  const raw = zip.subarray(start, start + entry.compressed);
  let data;
  if (entry.method === 0) data = Buffer.from(raw);
  else if (entry.method === 8) data = inflateRawSync(raw);
  else throw new Error(`zip compression method ${entry.method} is not supported`);
  if (data.length !== entry.size || crc32(data) !== entry.crc) throw new Error('a zip entry does not match its size or CRC-32');
  return data;
}

const verified = (dir) => ({ code: 0, dir, conptyDll: join(dir, 'conpty.dll') });

/**
 * Verifies the cache <cacheRoot>/<version>/ and fills in what it lacks. Resolves to { code, dir,
 * conptyDll }: 0 verified; 2 the download failed (offline): the tests skip; 3 verification
 * failed (wrong hash, or a broken cache): the tests fail. `say` gets the problems and warnings.
 *
 * A cache that is already there is verified, not downloaded again; a file in it that is present
 * but fails is a verification failure. Files missing from an otherwise valid cache (for example
 * win-arm64/conpty.dll in a cache from an older version of this script) are filled in: the
 * package is downloaded and verified, only the missing entries are extracted to a staging
 * folder and verified, and only then moved in. A new download goes to a staging folder first
 * and is moved into place only after it passed, so a half-finished run never leaves an
 * unverified file in the cache. Offline with a cache that lacks only win-arm64/conpty.dll the
 * run still succeeds, with a warning: only arm64 builds need that file.
 */
export async function fetchConpty(cacheRoot, { say = (text) => console.error(`fetch-conpty: ${text}`), download } = {}) {
  const files = pins.files;
  const final = join(cacheRoot, pins.version);
  let missing = files;
  if (existsSync(final)) {
    if (!statSync(final).isDirectory()) {
      say(`the cache ${final} is not a folder. Delete it to download the files again.`);
      return { code: 3 };
    }
    missing = [];
    for (const file of files) {
      if (!existsSync(join(final, file.path))) {
        missing.push(file);
        continue;
      }
      const problem = fileProblem(final, file);
      if (problem) {
        say(`the cache ${final} failed verification: ${problem}. Delete the folder to download it again.`);
        return { code: 3 };
      }
    }
    if (missing.length === 0) return verified(final);
  }
  const missingNames = missing.map((f) => f.path).join(', ');

  mkdirSync(cacheRoot, { recursive: true });
  const staging = join(cacheRoot, `.staging-${randomUUID().replace(/-/g, '')}`);
  mkdirSync(staging);
  try {
    let nupkg;
    try {
      nupkg = await (download ?? fetchBytes)(packageUrl());
    } catch (e) {
      if (existsSync(final) && missing.every((f) => f.optional)) {
        // Everything x64 builds need is there and verified above.
        say(`WARNING: could not download the package to add ${missingNames} (${e.message}); only arm64 builds need it.`);
        return verified(final);
      }
      say(`download failed: ${e.message}`);
      return { code: 2 };
    }
    const hash = sha256(nupkg);
    if (hash !== pins.packageSha256) {
      say(`package SHA-256 mismatch: ${hash}`);
      return { code: 3 };
    }
    let entries;
    try {
      entries = zipEntries(nupkg);
      for (const file of missing) {
        const entry = entries.get(file.entry);
        if (!entry) {
          say(`the package has no ${file.entry}`);
          return { code: 3 };
        }
        const dest = join(staging, file.path);
        mkdirSync(dirname(dest), { recursive: true });
        writeFileSync(dest, zipEntryData(nupkg, entry));
      }
    } catch (e) {
      say(`the package could not be read: ${e.message}`);
      return { code: 3 };
    }
    const problem = problemOf(staging, missing);
    if (problem) {
      say(`the downloaded files failed verification: ${problem}`);
      return { code: 3 };
    }

    // Move the verified files in: the whole folder for a new cache, else file by file.
    if (!existsSync(final)) {
      try {
        renameSync(staging, final);
      } catch (e) {
        // Another run created the cache first; fill in from staging what it lacks.
        if (!existsSync(final)) throw e;
      }
    }
    if (existsSync(staging)) {
      for (const file of missing) {
        const dest = join(final, file.path);
        if (existsSync(dest)) continue;
        mkdirSync(dirname(dest), { recursive: true });
        try {
          renameSync(join(staging, file.path), dest);
        } catch (e) {
          // Another run moved its copy in first; it is verified below.
          if (!existsSync(dest)) throw e;
        }
      }
    }
    const after = problemOf(final, files);
    if (after) {
      say(`the cache ${final} failed verification: ${after}`);
      return { code: 3 };
    }
    return verified(final);
  } finally {
    removeStaging(staging, say);
  }
}

/**
 * Removes the staging folder. An antivirus scanning a new file can hold it for a moment, so the
 * removal is retried; a failure is reported and never replaces the run's result.
 */
function removeStaging(dir, say) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (e) {
    say(`WARNING: could not remove ${dir}: ${e.message}`);
  }
}

async function nodeFetch(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`);
  return Buffer.from(await response.arrayBuffer());
}

/**
 * The bytes at `url` through Windows' own curl.exe (Windows 10 1803 and later): it trusts the
 * Windows certificate store, where a company's TLS-inspecting proxy puts its root, and takes
 * HTTPS_PROXY. HTTPS only, redirects included.
 */
export function curlFetch(url) {
  const curl = system32('curl.exe');
  if (!existsSync(curl)) throw new Error(`${curl} is not there`);
  const r = spawnSync(curl, ['--fail', '--silent', '--show-error', '--location', '--proto', '=https', '--proto-redir', '=https', '--max-time', '120', url], {
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 150_000,
    windowsHide: true,
  });
  if (r.error) throw new Error(`cannot run ${curl}: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`curl.exe exited with ${r.status}: ${r.stderr.toString('utf8').trim()}`);
  return r.stdout;
}

/**
 * The bytes at `url`: Node's fetch, and on Windows curl.exe when that fails (Node's fetch knows
 * neither the Windows certificate store nor a proxy). What either returns is checked against the
 * pins all the same. The parameters after `url` are for tests.
 */
export async function fetchBytes(url, { fetchWithNode = nodeFetch, fetchWithCurl = curlFetch, platform = process.platform } = {}) {
  try {
    return await fetchWithNode(url);
  } catch (e) {
    if (platform !== 'win32') throw e;
    try {
      return await fetchWithCurl(url);
    } catch (curlError) {
      throw new Error(`${e.message}; with curl.exe: ${curlError.message}`);
    }
  }
}

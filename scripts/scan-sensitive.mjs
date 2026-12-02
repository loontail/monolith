#!/usr/bin/env node
// Fails when tracked or staged files contain personal data.
//
// Without --staged: checks the working-tree content of every tracked file.
// With --staged (the pre-commit hook): checks the staged blobs, read from the index
// (GIT_INDEX_FILE is honored), so the check sees exactly what the commit records.
// Submodule entries (gitlinks) are skipped.
//
// Rules:
//   - docs/, fixtures/ and top-level *.md files: e-mail addresses (reserved example domains,
//     SSH remotes such as git@host: or ssh://git@host/ and @2x-style asset names are allowed);
//     C:\Users\<name>, /Users/<name> and sanitized C--Users-<name> paths whose user segment is
//     not the placeholder <user>; UTF-16 text (save it as UTF-8: git and gitleaks treat it as
//     binary); binary content other than images and fonts (PDFs and other binaries cannot be
//     checked reliably). Images and fonts are scanned for the same rules in their raw bytes
//     (metadata).
//   - every file: the current user's name, home folder name and the machine's host and
//     computer names, read at run time and never stored in the repository. Binary files are
//     checked in their raw bytes.
// Prints file:line (or file) and the rule for each hit. Exit code 1 when anything is found.
//
// Usage: node scripts/scan-sensitive.mjs [--staged]

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { extname, join } from 'node:path';

import { repoRoot } from './lib/dev-paths.mjs';
import { which } from './lib/dev-process.mjs';
import { isMainModule } from './lib/main-module.mjs';

/** Kind (utf8 | utf16 | binary) and text of a file's bytes. */
export function decodeBytes(bytes) {
  const n = bytes.length;
  if (n >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return { kind: 'utf16', text: new TextDecoder('utf-16le').decode(bytes.subarray(2)) };
  if (n >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return { kind: 'utf16', text: new TextDecoder('utf-16be').decode(bytes.subarray(2)) };
  const probe = Math.min(n, 8192);
  let evenZeros = 0;
  let oddZeros = 0;
  let zeroPairs = 0;
  for (let k = 0; k < probe; k++) {
    if (bytes[k] !== 0) continue;
    if (k % 2 === 1) oddZeros++;
    else evenZeros++;
    if (k % 2 === 0 && k + 1 < probe && bytes[k + 1] === 0) zeroPairs++;
  }
  const zeros = evenZeros + oddZeros;
  if (zeros > 0) {
    // BOM-less UTF-16: NULs on one parity only, and few aligned 00 00 pairs.
    const fewPairs = zeroPairs <= Math.max(1, Math.floor(probe / 2) * 0.05);
    if (fewPairs && oddZeros >= 0.9 * zeros && zeros >= 2) return { kind: 'utf16', text: new TextDecoder('utf-16le').decode(bytes) };
    if (fewPairs && evenZeros >= 0.9 * zeros && zeros >= 2) return { kind: 'utf16', text: new TextDecoder('utf-16be').decode(bytes) };
    return { kind: 'binary', text: '' };
  }
  const offset = n >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  return { kind: 'utf8', text: new TextDecoder('utf-8').decode(bytes.subarray(offset)) };
}

const EMAIL = /(?<![A-Za-z0-9._%+-])([A-Za-z0-9._%+-]+)@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/gu;
const WINDOWS_USER = /(?<![\p{L}\p{N}])[a-z]:(?:\\{1,4}|\/)+users(?:\\{1,4}|\/)+([\p{L}\p{N}][^\\/\s"'<>`*|:]*)/giu;
const MAC_USER = /\/Users\/([\p{L}\p{N}][^/\s"'<>`*|:]*)/gu;
const SANITIZED_USER = /(?<![\p{L}\p{N}])[a-z]--users-([\p{L}\p{N}]+)/giu;
const ALLOWED_SEGMENTS = ['public', 'default', 'all'];
const BINARY_OK = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.icns', '.bmp', '.woff', '.woff2', '.ttf', '.otf'];
// `runner` and `runneradmin`: the users of GitHub's hosted runners (macOS and Linux, Windows), where
// the gate runs too; "runner" is also an ordinary word of the code (runner.os, RUNNER_TEMP). The
// bare model names: a Mac's host name when a network gives it none of its own ("Mac"); a name
// with the owner's in it ("<name>s-MacBook-Pro") is still this machine's.
const GENERIC = [
  'user', 'users', 'admin', 'administrator', 'owner', 'dev', 'test', 'home', 'root', 'guest', 'default', 'public', 'desktop', 'pc', 'localhost',
  'runner', 'runneradmin',
  'mac', 'imac', 'macbook', 'macbook-air', 'macbook-pro', 'mac-mini', 'mac-studio', 'mac-pro',
];

/** Only http(s) URLs with a host are exempt; file:// and editor URLs are not. */
function insideHttpUrl(line, index) {
  let start = -1;
  for (let k = Math.max(0, index - 1); k >= 0; k--) {
    if (' \t"\'(<['.includes(line[k])) {
      start = k;
      break;
    }
  }
  return /^https?:\/\/[^/]+/i.test(line.slice(start + 1, index));
}

/** Rule descriptions for e-mail addresses and user paths in one line. */
export function strictHits(line) {
  const found = [];
  for (const m of line.matchAll(EMAIL)) {
    const domain = m[2].toLowerCase();
    const after = m.index + m[0].length;
    const before = line.slice(0, m.index);
    const isGit = m[1] === 'git';
    const sshRemote = isGit && ((after < line.length && line[after] === ':') || /(^|[^A-Za-z0-9+.-])(git\+)?ssh(\+git)?:\/\/$/i.test(before));
    const reserved = /(^|\.)example\.(com|org|net)$/.test(domain);
    const scaleSuffix = /^\d+(\.\d+)?x\.[a-z0-9]+$/.test(domain);
    if (!(sshRemote || reserved || scaleSuffix)) found.push(`e-mail address: ${m[0]}`);
  }
  for (const m of line.matchAll(WINDOWS_USER)) {
    if (!ALLOWED_SEGMENTS.includes(m[1].toLowerCase())) found.push(`user path without the <user> placeholder: ${m[0]}`);
  }
  for (const m of line.matchAll(MAC_USER)) {
    if (!ALLOWED_SEGMENTS.includes(m[1].toLowerCase()) && !insideHttpUrl(line, m.index)) {
      found.push(`user path without the <user> placeholder: ${m[0]}`);
    }
  }
  for (const m of line.matchAll(SANITIZED_USER)) {
    if (!ALLOWED_SEGMENTS.includes(m[1].toLowerCase())) found.push(`sanitized user path without the placeholder: ${m[0]}`);
  }
  return found;
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The names that identify this user and machine, each 3 characters or longer and not generic. */
export function identityValues({ env = process.env, user = userInfo(), host = hostname() } = {}) {
  const leaf = (path) => (path ? path.split(/[\\/]/).filter(Boolean).pop() : null);
  const candidates = [env.USERNAME, env.COMPUTERNAME, user.username, leaf(env.USERPROFILE), leaf(user.homedir)];
  // A host whose first label is generic ("MacBook-Pro.local") is generic as a whole.
  if (host && !GENERIC.includes(host.split('.')[0].toLowerCase())) {
    candidates.push(host);
    if (host.includes('.')) candidates.push(host.split('.')[0]);
  }
  const values = [];
  for (const value of candidates) {
    if (!value || value.length < 3 || GENERIC.includes(value.toLowerCase())) continue;
    if (values.some((v) => v.toLowerCase() === value.toLowerCase())) continue;
    values.push(value);
  }
  return values;
}

/** Regular expressions that find any of `values` as a whole word, ignoring case. */
export const identityPatterns = (values) => values.map((v) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(v)}(?![\\p{L}\\p{N}])`, 'iu'));

/** The hits of one file: `rel` (its repository path) with `bytes` (its content). */
export function scanFile(rel, bytes, identities) {
  const hits = [];
  const strict = /^(docs|fixtures)\//.test(rel) || /^[^/]+\.md$/.test(rel);
  const identity = (text) => identities.some((re) => re.test(text));
  const decoded = decodeBytes(bytes);
  if (decoded.kind === 'binary') {
    if (strict && !BINARY_OK.includes(extname(rel).toLowerCase())) {
      hits.push(`${rel}: binary content in docs/ or fixtures/ cannot be scanned; store text as UTF-8`);
      return hits;
    }
    // Raw-byte views catch metadata (PNG text chunks, EXIF/XMP, font names).
    const views = [Buffer.from(bytes).toString('latin1'), new TextDecoder('utf-16le').decode(bytes), new TextDecoder('utf-16be').decode(bytes)];
    for (const view of views) {
      if (strict) for (const h of strictHits(view)) hits.push(`${rel}: (binary metadata) ${h}`);
      if (identity(view)) hits.push(`${rel}: (binary) contains this machine's user or computer name`);
    }
    return hits;
  }
  if (decoded.kind === 'utf16' && strict) hits.push(`${rel}: UTF-16 text; save it as UTF-8 (git and gitleaks treat UTF-16 as binary)`);
  const lines = decoded.text.split('\n');
  for (let n = 0; n < lines.length; n++) {
    if (strict) for (const h of strictHits(lines[n])) hits.push(`${rel}:${n + 1}: ${h}`);
    if (identity(lines[n])) hits.push(`${rel}:${n + 1}: contains this machine's user or computer name`);
  }
  return hits;
}

function git(gitExe, args, encoding = 'utf8') {
  const r = spawnSync(gitExe, ['-C', repoRoot, '-c', 'core.quotepath=false', ...args], {
    encoding,
    maxBuffer: 1024 * 1024 * 1024,
    windowsHide: true,
  });
  if (r.error) throw new Error(`cannot run git: ${r.error.message}`);
  return r;
}

/** The repository paths to scan: the staged ones (not gitlinks), or every tracked one. */
function listFiles(gitExe, staged) {
  if (staged) {
    const r = git(gitExe, ['diff', '--cached', '--raw', '-z', '--no-renames', '--diff-filter=ACM']);
    if (r.status !== 0) throw new Error('git failed to list staged files.');
    const parts = r.stdout.split('\0');
    const files = [];
    for (let k = 0; k + 1 < parts.length; k += 2) {
      const meta = parts[k].trim();
      const path = parts[k + 1];
      if (!meta || !path) continue;
      const fields = meta.replace(/^:/, '').split(' ');
      if (fields.length >= 2 && fields[1] === '160000') continue;
      files.push(path);
    }
    return files;
  }
  const r = git(gitExe, ['ls-files', '-z']);
  if (r.status !== 0) throw new Error('git failed to list files.');
  return r.stdout.split('\0').filter(Boolean);
}

function main(argv) {
  const staged = argv.some((a) => a === '--staged');
  // git from PATH only: a bare name given to spawn would also search the current folder.
  const gitExe = which('git');
  if (!gitExe) throw new Error('git was not found on PATH.');
  const files = listFiles(gitExe, staged);
  const identities = identityPatterns(identityValues());
  const hits = [];
  for (const rel of files) {
    const relUnix = rel.replace(/\\/g, '/');
    let bytes;
    if (staged) {
      const r = git(gitExe, ['cat-file', 'blob', `:${relUnix}`], 'buffer');
      if (r.status !== 0) throw new Error(`git cat-file failed for ${relUnix}: ${r.stderr.toString('utf8')}`);
      bytes = r.stdout;
    } else {
      const path = join(repoRoot, rel);
      if (!existsSync(path) || !statSync(path).isFile()) continue;
      bytes = readFileSync(path);
    }
    hits.push(...scanFile(relUnix, bytes, identities));
  }
  const unique = [...new Set(hits)];
  if (unique.length > 0) {
    for (const hit of unique) console.log(hit);
    console.log(`scan-sensitive: ${unique.length} finding(s). Replace personal data with placeholders such as <user>.`);
    return 1;
  }
  console.log(`scan-sensitive: OK (${files.length} files).`);
  return 0;
}

if (isMainModule(import.meta)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(`scan-sensitive: ${e.message}`);
    process.exitCode = 1;
  }
}

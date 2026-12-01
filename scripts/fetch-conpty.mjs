#!/usr/bin/env node
// Fetches and verifies the bundled ConPTY files (the monolith-pty tests, scripts/prepare-native.mjs).
// Windows builds use them; the script itself runs on any OS.
//
// Puts conpty.dll (win-x64), x64/OpenConsole.exe, arm64/OpenConsole.exe and win-arm64/conpty.dll
// from the NuGet package Microsoft.Windows.Console.ConPTY (MIT, the version pinned in
// scripts/lib/conpty-pins.json) into <cache root>/<version>/. The first three use the layout
// Monolith ships next to an x64 monolith.exe; the win-arm64 conpty.dll is kept apart for arm64
// builds (scripts/prepare-native.mjs stages it as conpty.dll there).
//
// The package is downloaded with Node's fetch; on Windows, when that fails, with Windows'
// curl.exe, which trusts the Windows certificate store and takes HTTPS_PROXY. It is checked
// against its pinned SHA-256 before anything is extracted, and every file against its own
// (scripts/lib/conpty.mjs says how a cache is verified and filled in).
//
// On success the last output line is CONPTY=<absolute path of the win-x64 conpty.dll>.
//
// Exit codes: 0 verified; 2 the download failed (offline): the tests skip; 3 verification
// failed (wrong hash, or a broken cache): the tests fail; 4 usage error.
//
// Usage: node scripts/fetch-conpty.mjs --cache-root <absolute folder>
// The tests and scripts/prepare-native.mjs pass <dev root>/cache/conpty (or MONOLITH_CONPTY_CACHE).
// When the package version changes, update scripts/lib/conpty-pins.json (the version and every
// hash) and re-run the ConPTY tests in crates/monolith-pty.

import { isAbsolute } from 'node:path';

import { fetchConpty } from './lib/conpty.mjs';
import { isMainModule } from './lib/main-module.mjs';

async function main(argv) {
  let cacheRoot = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--cache-root' && i + 1 < argv.length) cacheRoot = argv[++i];
    else if (argv[i].startsWith('--cache-root=')) cacheRoot = argv[i].slice('--cache-root='.length);
    else cacheRoot = '';
  }
  if (!cacheRoot || !isAbsolute(cacheRoot)) {
    console.error('fetch-conpty: --cache-root <absolute folder> is required');
    return 4;
  }
  const result = await fetchConpty(cacheRoot);
  if (result.code === 0) console.log(`CONPTY=${result.conptyDll}`);
  return result.code;
}

if (isMainModule(import.meta)) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      console.error(`fetch-conpty: ${e.message}`);
      process.exitCode = 3;
    },
  );
}

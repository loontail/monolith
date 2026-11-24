#!/usr/bin/env node
// Builds the viewer pages into dist/ (W4-01): one Vite build per page (`pdf/`, `html/`,
// `model/`), then pdf.js's worker, cmaps, standard fonts, wasm decoders, ICC profiles and
// annotation icons and the model page's licences from the reviewed lists in assets.mjs, then
// the checks of `verifyDist`. The app embeds dist/ (src-tauri/build.rs) and serves each folder
// with its own CSP (src-tauri/src/viewproto.rs).
//
//   node scripts/build.mjs

import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { PDFJS_VERSION, PINNED, modelLicences, pdfjsAssets, verifyDist } from './assets.mjs';
import { vendor } from './vendor.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const require = createRequire(join(root, 'package.json'));
const pkg = dirname(require.resolve('pdfjs-dist/package.json'));

const installed = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8')).version;
if (installed !== PDFJS_VERSION) {
  console.error(`viewers: pdfjs-dist ${installed} is installed; the reviewed version is ${PDFJS_VERSION}`);
  process.exit(1);
}

for (const [name, version] of Object.entries(PINNED)) {
  const found = JSON.parse(readFileSync(join(root, 'node_modules', name, 'package.json'), 'utf8')).version;
  if (found !== version) {
    console.error(`viewers: ${name} ${found} is installed; the reviewed version is ${version}`);
    process.exit(1);
  }
}

// One build per page, each into its own folder (each folder has its own CSP). No source maps,
// no inlined assets, no dev server: the pages only run inside the app, from the embedded build.
for (const page of ['pdf', 'html', 'model']) {
  await build({
    configFile: false,
    plugins: [vendor()],
    worker: { format: 'es', plugins: () => [vendor()] },
    root: join(root, page),
    base: `/${page}/`,
    publicDir: false,
    logLevel: 'warn',
    build: {
      outDir: join(dist, page),
      emptyOutDir: true,
      sourcemap: false,
      assetsInlineLimit: 0,
      modulePreload: { polyfill: false },
      target: 'es2023',
      chunkSizeWarningLimit: 2048,
    },
  });
}

const assets = pdfjsAssets(pkg);
for (const [from, to] of assets) {
  const target = join(dist, 'pdf', 'pdfjs', to);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(join(pkg, from), target);
}

for (const [from, to] of modelLicences(root)) {
  const target = join(dist, 'model', 'licences', to);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(from, target);
}

const problems = verifyDist(dist);
if (problems.length > 0) {
  for (const p of problems) console.error(`viewers: ${p}`);
  process.exit(1);
}
console.log(
  `viewers: built dist/pdf, dist/html and dist/model (pdf.js ${PDFJS_VERSION}, ${assets.length} pdf.js files; three ${PINNED.three})`,
);

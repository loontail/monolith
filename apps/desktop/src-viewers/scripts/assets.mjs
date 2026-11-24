// The files the viewer build ships beside its pages (W4-01; brief 12.4: bundled files are
// reviewed by hand, and this list is that review), and the checks on the finished build.
// THIRD-PARTY.md names each one with its licence.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

/** The pinned pdf.js (package.json pins it exactly; the build refuses any other). */
export const PDFJS_VERSION = '6.5.438';

/**
 * What goes from pdfjs-dist into dist/pdf/pdfjs/, as [from, to] relative paths. Not shipped:
 * `standard_fonts/Liberation*` and `LICENSE_LIBERATION` (GPL-2.0 with a font exception, L12),
 * `wasm/quickjs-eval.*` and `build/pdf.sandbox*` (PDF scripting, never run), source maps,
 * the legacy build and the image decoders package.
 * @param {string} pkg the pdfjs-dist folder
 * @returns {[string, string][]}
 */
export function pdfjsAssets(pkg) {
  const files = [
    ['LICENSE', 'LICENSE'],
    ['build/pdf.worker.min.mjs', 'pdf.worker.min.mjs'],
  ];
  const folder = (dir, keep) => {
    for (const name of readdirSync(join(pkg, dir)).sort()) {
      if (keep(name)) files.push([`${dir}/${name}`, `${dir}/${name}`]);
    }
  };
  folder('cmaps', (n) => n.endsWith('.bcmap') || n === 'LICENSE');
  folder('standard_fonts', (n) => /^Foxit[A-Za-z]*\.pfb$/u.test(n) || n === 'LICENSE_FOXIT');
  folder('wasm', (n) =>
    [
      'openjpeg.wasm',
      'openjpeg_nowasm_fallback.js',
      'jbig2.wasm',
      'jbig2_nowasm_fallback.js',
      'qcms_bg.wasm',
      'LICENSE_OPENJPEG',
      'LICENSE_PDFJS_OPENJPEG',
      'LICENSE_JBIG2',
      'LICENSE_PDFJS_JBIG2',
      'LICENSE_QCMS',
      'LICENSE_PDFJS_QCMS',
    ].includes(n),
  );
  folder('iccs', (n) => n.endsWith('.icc') || n === 'LICENSE');
  // The annotation layer's icons (`imageResourcesPath`).
  folder('web/images', (n) => n.startsWith('annotation-') && n.endsWith('.svg'));
  return files.map(([from, to]) => [from, to.replace(/^web\//u, '')]);
}

/** The model page's pinned packages (package.json pins them exactly; W5-04). */
export const PINNED = { three: '0.187.0', fflate: '0.8.3' };

/**
 * The licences of what the model page bundles, as [from, to]: three (MIT), fflate (MIT),
 * meshoptimizer's decoder (MIT; three's copy carries only the notice), Draco's and Basis
 * Universal's wasm (Apache-2.0; three's README for each names its source and licence).
 * @param {string} root the viewers' folder
 * @returns {[string, string][]}
 */
export function modelLicences(root) {
  const three = join(root, 'node_modules', 'three');
  const libs = join(three, 'examples', 'jsm', 'libs');
  return [
    [join(three, 'LICENSE'), 'LICENSE-three.txt'],
    [join(root, 'node_modules', 'fflate', 'LICENSE'), 'LICENSE-fflate.txt'],
    [join(root, 'model', 'licences', 'LICENSE-meshoptimizer.txt'), 'LICENSE-meshoptimizer.txt'],
    [join(root, '..', '..', '..', 'LICENSE-APACHE'), 'LICENSE-Apache-2.0.txt'],
    [join(libs, 'draco', 'README.md'), 'README-draco.txt'],
    [join(libs, 'basis', 'README.md'), 'README-basis.txt'],
    [join(root, 'model', 'licences', 'CHANGES-basis.txt'), 'CHANGES-basis.txt'],
  ];
}

/** The wasm the model page may hold: Draco's glTF decoder and Basis Universal's transcoder. */
const MODEL_WASM = /^model\/assets\/(draco_decoder|basis_transcoder)-[\w-]+\.wasm$/u;

/** Every file under `dir`, relative, with `/`. */
export function listFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(relative(dir, p).split(sep).join('/'));
    }
  };
  walk(dir);
  return out.sort();
}

/**
 * The checks on a finished dist/: only the pages' folders; no Liberation fonts, no PDF
 * scripting, no source maps; no inline script in the pages; no eval or `new Function` in any
 * script (the pages' CSP has no 'unsafe-eval', and pdf.js 6 must not need it); in the model
 * page only the two reviewed wasm files, and no address of a server (three's examples name
 * CDNs for their decoders).
 * @returns {string[]} the problems
 */
export function verifyDist(dist) {
  const problems = [];
  const files = listFiles(dist);
  for (const page of [
    'pdf/index.html',
    'html/index.html',
    'pdf/pdfjs/pdf.worker.min.mjs',
    'pdf/pdfjs/LICENSE',
    'model/index.html',
    'model/licences/LICENSE-three.txt',
    'model/licences/LICENSE-fflate.txt',
    'model/licences/LICENSE-meshoptimizer.txt',
    'model/licences/LICENSE-Apache-2.0.txt',
  ]) {
    if (!files.includes(page)) problems.push(`missing ${page}`);
  }
  for (const f of files) {
    const lower = f.toLowerCase();
    if (!/^(pdf|html|model)\//u.test(f)) problems.push(`${f}: outside the page folders`);
    if (lower.includes('liberation'))
      problems.push(`${f}: Liberation fonts are GPL-2.0 with a font exception (L12)`);
    if (lower.includes('quickjs') || lower.includes('sandbox'))
      problems.push(`${f}: PDF scripting is not shipped`);
    if (lower.endsWith('.map')) problems.push(`${f}: no source maps`);
    if (f.startsWith('html/') && (lower.endsWith('.wasm') || lower.includes('pdfjs')))
      problems.push(`${f}: the HTML page has no wasm and no pdf.js`);
    if (f.startsWith('model/') && lower.endsWith('.wasm') && !MODEL_WASM.test(f))
      problems.push(`${f}: not a reviewed wasm file`);
    if (/\.(m?js)$/u.test(lower)) {
      const text = readFileSync(join(dist, f), 'utf8');
      if (/\bnew\s+Function\s*\(/u.test(text)) problems.push(`${f}: new Function`);
      // Emscripten's embind passes Function itself along: newFunc(Function, params).
      if (/[(,]\s*Function\s*,|\breturn\s+Function\b/u.test(text))
        problems.push(`${f}: code from text (Function as a value)`);
      if (/(^|[^\w$])eval\s*\(/mu.test(text)) problems.push(`${f}: eval(`);
      const cdn = f.startsWith('model/')
        ? /https?:\/\/[\w.-]*(jsdelivr|unpkg|gstatic|cloudflare|googleapis|threejs)[\w.-]*/iu.exec(text)
        : null;
      if (cdn) problems.push(`${f}: names a server, ${cdn[0]}`);
    }
    if (lower.endsWith('.html')) {
      const text = readFileSync(join(dist, f), 'utf8');
      for (const m of text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/giu)) {
        if (!/\bsrc=/u.test(m[1]) || m[2].trim() !== '') problems.push(`${f}: an inline script`);
      }
      if (/\son[a-z]+\s*=/iu.test(text)) problems.push(`${f}: an inline event handler`);
    }
  }
  return problems;
}

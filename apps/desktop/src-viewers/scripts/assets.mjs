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
 * The checks on a finished dist/: only the two pages' folders; no Liberation fonts, no PDF
 * scripting, no source maps; no inline script in the pages; no eval or `new Function` in any
 * script (the pages' CSP has no 'unsafe-eval', and pdf.js 6 must not need it).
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
  ]) {
    if (!files.includes(page)) problems.push(`missing ${page}`);
  }
  for (const f of files) {
    const lower = f.toLowerCase();
    if (!f.startsWith('pdf/') && !f.startsWith('html/')) problems.push(`${f}: outside the page folders`);
    if (lower.includes('liberation'))
      problems.push(`${f}: Liberation fonts are GPL-2.0 with a font exception (L12)`);
    if (lower.includes('quickjs') || lower.includes('sandbox'))
      problems.push(`${f}: PDF scripting is not shipped`);
    if (lower.endsWith('.map')) problems.push(`${f}: no source maps`);
    if (f.startsWith('html/') && (lower.endsWith('.wasm') || lower.includes('pdfjs')))
      problems.push(`${f}: the HTML page has no wasm and no pdf.js`);
    if (/\.(m?js)$/u.test(lower)) {
      const text = readFileSync(join(dist, f), 'utf8');
      if (/\bnew\s+Function\s*\(/u.test(text)) problems.push(`${f}: new Function`);
      if (/(^|[^\w$])eval\s*\(/mu.test(text)) problems.push(`${f}: eval(`);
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

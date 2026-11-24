// The reviewed list of bundled pdf.js files and the checks on a finished build (W4-01; brief
// 12.4; L12).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { PDFJS_VERSION, pdfjsAssets, verifyDist } from './assets.mjs';

const require = createRequire(import.meta.url);
const pkg = dirname(require.resolve('pdfjs-dist/package.json'));

let tmp: string | null = null;
afterEach(() => {
  if (tmp) rmSync(tmp, { recursive: true, force: true });
  tmp = null;
});

function dist(files: Record<string, string>): string {
  tmp = mkdtempSync(join(tmpdir(), 'dardanus-viewers-'));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(tmp, path)), { recursive: true });
    writeFileSync(join(tmp, path), text);
  }
  return tmp;
}

const GOOD = {
  'pdf/index.html': '<script type="module" crossorigin src="/pdf/assets/a.js"></script>',
  'html/index.html': '<script type="module" src="/html/assets/b.js"></script>',
  'pdf/pdfjs/pdf.worker.min.mjs': 'self.x = 1;',
  'pdf/pdfjs/LICENSE': 'Apache',
  'pdf/assets/a.js': 'const evaluate = 1; obj.eval2 = 2;',
};

describe('the bundled pdf.js files', () => {
  it('is the pinned version', async () => {
    const manifest = (await import('../package.json', { with: { type: 'json' } })).default as {
      dependencies: Record<string, string>;
    };
    expect(manifest.dependencies['pdfjs-dist']).toBe(PDFJS_VERSION);
    expect(require('pdfjs-dist/package.json').version).toBe(PDFJS_VERSION);
  });

  it('leaves out Liberation fonts, PDF scripting and source maps', () => {
    const assets = pdfjsAssets(pkg);
    const to = assets.map(([, t]) => t);
    expect(to).toContain('pdf.worker.min.mjs');
    expect(to).toContain('LICENSE');
    expect(to).toContain('standard_fonts/LICENSE_FOXIT');
    expect(to).toContain('cmaps/LICENSE');
    expect(to.some((t) => t.startsWith('wasm/openjpeg'))).toBe(true);
    for (const t of to) {
      expect(t.toLowerCase(), t).not.toMatch(/liberation|quickjs|sandbox|\.map$/u);
    }
    // Every shipped licence file of pdfjs-dist that applies to a shipped file is there.
    for (const lic of ['wasm/LICENSE_OPENJPEG', 'wasm/LICENSE_JBIG2', 'wasm/LICENSE_QCMS', 'iccs/LICENSE']) {
      expect(to, lic).toContain(lic);
    }
  });

  it('checks a finished build', () => {
    expect(verifyDist(dist(GOOD))).toEqual([]);
    const bad = verifyDist(
      dist({
        ...GOOD,
        'pdf/pdfjs/standard_fonts/LiberationSans-Regular.ttf': 'x',
        'pdf/pdfjs/wasm/quickjs-eval.wasm': 'x',
        'pdf/assets/a.js.map': '{}',
        'pdf/assets/c.js': 'const f = new Function("return 1");',
        'pdf/assets/d.js': 'window.eval("1")',
        'html/assets/e.wasm': 'x',
        'other/x.js': 'x',
        'html/index.html': '<script>alert(1)</script><body onload="x()">',
      }),
    );
    for (const needle of [
      'Liberation',
      'quickjs',
      'source maps',
      'new Function',
      'eval(',
      'no wasm',
      'outside the page folders',
      'inline script',
      'inline event handler',
    ]) {
      expect(
        bad.some((p) => p.includes(needle)),
        needle,
      ).toBe(true);
    }
  });
});

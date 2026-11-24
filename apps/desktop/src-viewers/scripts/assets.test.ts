// The reviewed lists of bundled files (pdf.js; the 3D page's libraries and licences, W5-04)
// and the checks on a finished build (W4-01; brief 12.4; L12).

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { PDFJS_VERSION, PINNED, modelLicences, pdfjsAssets, verifyDist } from './assets.mjs';
import { vendor, withoutFunction } from './vendor.mjs';

const require = createRequire(import.meta.url);
const pkg = dirname(require.resolve('pdfjs-dist/package.json'));

let tmp: string | null = null;
afterEach(() => {
  if (tmp) rmSync(tmp, { recursive: true, force: true });
  tmp = null;
});

function dist(files: Record<string, string>): string {
  tmp = mkdtempSync(join(tmpdir(), 'monolith-viewers-'));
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
  'model/index.html': '<script type="module" src="/model/assets/m.js"></script>',
  'model/assets/m.js': 'new Worker("/model/assets/w.js")',
  'model/assets/draco_decoder-Z1_iN-Ht.wasm': 'x',
  'model/assets/basis_transcoder-VXdx5NbI.wasm': 'x',
  'model/licences/LICENSE-three.txt': 'MIT',
  'model/licences/LICENSE-fflate.txt': 'MIT',
  'model/licences/LICENSE-meshoptimizer.txt': 'MIT',
  'model/licences/LICENSE-Apache-2.0.txt': 'Apache',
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
        'model/assets/other-1234.wasm': 'x',
        'model/assets/o.js': 'x(Function, params)',
        'model/assets/n.js': 'fetch("https://www.gstatic.com/draco/v1/decoder.wasm")',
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
      'not a reviewed wasm file',
      'names a server',
      'code from text',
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

describe('the 3D page’s libraries', () => {
  it('are the pinned versions, under licences on the allow list', async () => {
    const manifest = (await import('../package.json', { with: { type: 'json' } })).default as {
      dependencies: Record<string, string>;
    };
    for (const [name, version] of Object.entries(PINNED)) {
      expect(manifest.dependencies[name], name).toBe(version);
      const installed = JSON.parse(
        readFileSync(new URL(`../node_modules/${name}/package.json`, import.meta.url), 'utf8'),
      ) as { version: string; license: string; scripts?: Record<string, string> };
      expect(installed.version, name).toBe(version);
      expect(installed.license, name).toBe('MIT');
      for (const hook of ['preinstall', 'install', 'postinstall'])
        expect(installed.scripts?.[hook], `${name} ${hook}`).toBeUndefined();
    }
  });

  it('ship their licence texts', () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const found = Object.fromEntries(
      modelLicences(root).map(([from, to]) => [to, existsSync(from) ? readFileSync(from, 'utf8') : '']),
    );
    expect(found['LICENSE-three.txt']).toContain('three.js authors');
    expect(found['LICENSE-fflate.txt']).toContain('Arjun Barrett');
    expect(found['LICENSE-meshoptimizer.txt']).toContain('Arseny Kapoulkine');
    expect(found['LICENSE-Apache-2.0.txt']).toContain('Apache License');
    expect(found['README-draco.txt']).toContain('Apache License 2.0');
    expect(found['README-basis.txt']).toContain('Apache License 2.0');
    expect(found['CHANGES-basis.txt']).toContain('changed by');
  });

  it('are built as modules: a default export, no CommonJS, no Node branches', () => {
    const plugin = vendor() as unknown as {
      transform(code: string, id: string): { code: string } | null;
      resolveId(source: string, importer: string): string | null;
    };
    const libs = new URL('../node_modules/three/examples/jsm/libs/', import.meta.url);
    for (const [file, name] of [
      ['draco/gltf/draco_wasm_wrapper.js', 'DracoDecoderModule'],
      ['basis/basis_transcoder.js', 'BASIS'],
    ] as const) {
      const code = readFileSync(new URL(file, libs), 'utf8');
      const out = plugin.transform(code, `C:/x/three/examples/jsm/libs/${file}`)?.code ?? '';
      expect(out, file).toContain(`export default ${name};`);
      expect(out, file).not.toContain('module.exports');
      expect(out, file).not.toMatch(/require\(["']fs/u);
      expect(out, file).not.toMatch(/new Function|[^\w$]eval\(|[(,]Function,|return Function/u);
    }
    // A Basis module of another build stops ours, rather than losing the closures silently.
    expect(() => withoutFunction('var BASIS = 1;')).toThrow(/changed/u);
    // FBXLoader inflates under the page's caps.
    const loader = 'C:/x/three/examples/jsm/loaders/FBXLoader.js';
    expect(plugin.resolveId('../libs/fflate.module.js', loader)?.replaceAll('\\', '/')).toMatch(
      /model\/inflate\.ts$/u,
    );
    expect(plugin.resolveId('fflate', loader)).toBeNull();
  });
});

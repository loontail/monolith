// How the model page's build (and its tests) take three's bundled libraries (W5-04).
//
// - The Emscripten modules are scripts that set a global or a CommonJS export; as modules of
//   the bundle they get a default export instead, and lose their Node branches.
// - FBXLoader's own copy of fflate becomes model/inflate.ts, so its arrays inflate under caps.

import { fileURLToPath } from 'node:url';

/** @type {[RegExp, string][]} */
const EXPORTS = [
  [/three\/examples\/jsm\/libs\/draco\/gltf\/draco_wasm_wrapper\.js$/u, 'DracoDecoderModule'],
  [/three\/examples\/jsm\/libs\/basis\/basis_transcoder\.js$/u, 'BASIS'],
];
/** Their last statement: CommonJS, AMD or a global. */
const UMD =
  /(if \(typeof exports === 'object' && typeof module === 'object'\)[\s\S]*|"object"===typeof exports&&"object"===typeof module\?[\s\S]*)$/u;
const NODE_REQUIRE = /\brequire\((["'])(fs|path|crypto)\1\)/gu;
const FFLATE = /(^|\/)libs\/fflate\.module\.js$/u;
const CAPPED = fileURLToPath(new URL('../model/inflate.ts', import.meta.url));

/**
 * The Vite plugin.
 * @returns {import('vite').Plugin}
 */
export function vendor() {
  return {
    name: 'dardanus-vendor',
    enforce: 'pre',
    resolveId(source, importer) {
      const from = importer?.replaceAll('\\', '/') ?? '';
      return FFLATE.test(source) && from.includes('/three/examples/jsm/') ? CAPPED : null;
    },
    transform(code, id) {
      if (id.includes('?')) return null;
      const path = id.replaceAll('\\', '/');
      const found = EXPORTS.find(([pattern]) => pattern.test(path));
      if (!found) return null;
      const body = code.replace(UMD, '').replace(NODE_REQUIRE, '({})');
      return { code: `${body}\nexport default ${found[1]};\n`, map: null };
    },
  };
}

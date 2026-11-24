// How the model page's build (and its tests) take three's bundled libraries (W5-04).
//
// - The Emscripten modules are scripts that set a global or a CommonJS export; as modules of
//   the bundle they get a default export instead, and lose their Node branches.
// - Basis Universal's one builds its call wrappers from text with `Function`, which the page's
//   policy forbids ('wasm-unsafe-eval' is not 'unsafe-eval'): the two places become the closures
//   Emscripten itself writes under -sDYNAMIC_EXECUTION=0 (licences/CHANGES-basis.txt).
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

/** [what, in place of] in the Basis module, each found exactly once or the build fails. */
const BASIS_CLOSURES = [
  [
    /let\[args,invokerFnBody\]=createJsInvoker\([^;]*\);args\.push\(invokerFnBody\);var invokerFn=newFunc\(Function,args\)\(\.\.\.closureArgs\);/gu,
    `var invokerFn=function(...given){
      if(given.length!==argCount-2)throwBindingError("function "+humanName+" called with "+given.length+" arguments, expected "+(argCount-2));
      var destructors=needsDestructorStack?[]:null;
      var wired=[];
      if(isClassMethodFunc)wired.push(argTypes[1]["toWireType"](destructors,this));
      for(var i=0;i<argCount-2;++i)wired.push(argTypes[i+2]["toWireType"](destructors,given[i]));
      var rv=cppInvokerFunc(cppTargetFunc,...wired);
      if(needsDestructorStack)runDestructors(destructors);
      else{
        var first=isClassMethodFunc?1:2;
        for(var i=first;i<argTypes.length;++i)if(argTypes[i].destructorFunction!==null)argTypes[i].destructorFunction(wired[i-first]);
      }
      if(returns)return argTypes[0]["fromWireType"](rv);
    };`,
  ],
  [
    /var functionBody=`return function \(obj, func, destructorsRef, args\) \{\\n`;[\s\S]*?var invokerFunction=newFunc\(Function,params\)\(\.\.\.args\);/gu,
    `var invokerFunction=(obj,func,destructorsRef,args)=>{
      var given=[];
      var offset=0;
      for(var i=0;i<argCount;++i){given.push(types[i].readValueFromPointer(args+offset));offset+=types[i]["argPackAdvance"]}
      var rv=kind===1?Reflect.construct(func,given):kind===0?func.call(obj,...given):func.call(...given);
      if(!retType.isVoid)return emval_returnValue(retType,destructorsRef,rv);
    };`,
  ],
  [
    /var emval_get_global=\(\)=>\{if\(typeof globalThis=="object"\)\{return globalThis\}return function\(\)\{return Function\}\(\)\("return this"\)\(\)\};/gu,
    'var emval_get_global=()=>globalThis;',
  ],
];

/** @param {string} code */
export function withoutFunction(code) {
  let out = code;
  for (const [pattern, closure] of BASIS_CLOSURES) {
    const found = out.match(pattern)?.length ?? 0;
    if (found !== 1)
      throw new Error(`basis_transcoder.js changed: ${found} of ${String(pattern).slice(0, 60)}`);
    out = out.replace(pattern, () => closure);
  }
  return out;
}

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
      const own = found[1] === 'BASIS' ? withoutFunction(code) : code;
      const body = own.replace(UMD, '').replace(NODE_REQUIRE, '({})');
      return { code: `${body}\nexport default ${found[1]};\n`, map: null };
    },
  };
}

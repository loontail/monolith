// The Emscripten modules in three's examples/jsm/libs, as scripts/vendor.mjs exports them.

declare module 'three/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js' {
  import type { DracoModule } from './draco';
  const factory: (options: {
    wasmBinary: ArrayBuffer;
    onModuleLoaded?: (module: DracoModule) => void;
  }) => unknown;
  export default factory;
}

declare module 'three/examples/jsm/libs/basis/basis_transcoder.js' {
  import type { BasisModule } from './ktx2';
  const factory: (options: BasisModule) => unknown;
  export default factory;
}

declare module '*.wasm?url' {
  const url: string;
  export default url;
}

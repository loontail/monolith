# Bundled third-party files of the viewer pages

Reviewed by hand (brief 12.4, W4-01, W5-04, ADR 0022). `scripts/assets.mjs` is the list the build
follows, `scripts/build.mjs` refuses any other pdf.js, three or fflate version, and `verifyDist` fails the build
on anything outside this table. Every licence is on the allow list of `deny.toml`.

| Files in `dist/pdf/`                                                                                                       | From                                  | Licence                  | Licence file                                            |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | ------------------------ | ------------------------------------------------------- |
| `assets/*.js`, `assets/*.css`, `pdfjs/pdf.worker.min.mjs`, `assets/*.svg`, `assets/*.gif`, `pdfjs/images/annotation-*.svg` | `pdfjs-dist` 6.5.438                  | Apache-2.0               | `pdfjs/LICENSE`                                         |
| `pdfjs/cmaps/*.bcmap`                                                                                                      | Adobe CMap resources, in `pdfjs-dist` | BSD-3-Clause             | `pdfjs/cmaps/LICENSE`                                   |
| `pdfjs/standard_fonts/Foxit*.pfb`                                                                                          | PDFium, in `pdfjs-dist`               | BSD-3-Clause             | `pdfjs/standard_fonts/LICENSE_FOXIT`                    |
| `pdfjs/wasm/openjpeg.wasm`, `openjpeg_nowasm_fallback.js`                                                                  | OpenJPEG, built by Mozilla            | BSD-2-Clause             | `pdfjs/wasm/LICENSE_OPENJPEG`, `LICENSE_PDFJS_OPENJPEG` |
| `pdfjs/wasm/jbig2.wasm`, `jbig2_nowasm_fallback.js`                                                                        | PDFium's decoder, built by Mozilla    | BSD-3-Clause, Apache-2.0 | `pdfjs/wasm/LICENSE_JBIG2`, `LICENSE_PDFJS_JBIG2`       |
| `pdfjs/wasm/qcms_bg.wasm`                                                                                                  | qcms, built by Mozilla                | MIT                      | `pdfjs/wasm/LICENSE_QCMS`, `LICENSE_PDFJS_QCMS`         |
| `pdfjs/iccs/CGATS001Compat-v2-micro.icc`                                                                                   | a colour profile, in `pdfjs-dist`     | CC0-1.0                  | `pdfjs/iccs/LICENSE`                                    |

`dist/html/` holds only Monolith's own code.

| Files in `dist/model/`                                                                                                                                                                      | From                                                            | Licence    | Licence file                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ---------- | ----------------------------------------------------- |
| `assets/worker-*.js` (three's core, `GLTFLoader`, `OBJLoader`, `MTLLoader`, `STLLoader`, `PLYLoader`, `FBXLoader`, `TGALoader`, `RoomEnvironment` and what they import from `examples/jsm`) | `three` 0.187.0                                                 | MIT        | `licences/LICENSE-three.txt`                          |
| `assets/worker-*.js` (inflating)                                                                                                                                                            | `fflate` 0.8.3                                                  | MIT        | `licences/LICENSE-fflate.txt`                         |
| `assets/worker-*.js` (`meshopt_decoder.module.js`, its wasm inside)                                                                                                                         | meshoptimizer 1.1, in `three`                                   | MIT        | `licences/LICENSE-meshoptimizer.txt`                  |
| `assets/draco_wasm_wrapper-*.js`, `assets/draco_decoder-*.wasm`                                                                                                                             | Draco (glTF build), in `three` (`examples/jsm/libs/draco/gltf`) | Apache-2.0 | `licences/LICENSE-Apache-2.0.txt`, `README-draco.txt` |
| `assets/basis_transcoder-*.js`, `assets/basis_transcoder-*.wasm`                                                                                                                            | Basis Universal, in `three` (`examples/jsm/libs/basis`)         | Apache-2.0 | `licences/LICENSE-Apache-2.0.txt`, `README-basis.txt` |

`FBXLoader` also carries two MIT helpers from `examples/jsm/curves` (NURBS). `three`'s own copy
of `fflate` is not shipped: `scripts/vendor.mjs` maps it to `model/inflate.ts`.

Left out on purpose:

| Files                                                       | Why                                                                                                  |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `standard_fonts/LiberationSans-*.ttf`, `LICENSE_LIBERATION` | GPL-2.0 with a font exception (L12). pdf.js falls back to the system's fonts for Helvetica and Arial |
| `wasm/quickjs-eval.*`, `build/pdf.sandbox*`                 | PDF scripting, which never runs here                                                                 |
| `build/*.map`, `legacy/`, `image_decoders/`, `types/`       | not needed at run time                                                                               |
| `@napi-rs/canvas` (pdfjs-dist's optional dependency)        | a native Node module; ignored in `pnpm-workspace.yaml`                                               |
| `DRACOLoader`, `KTX2Loader`, `3MFLoader` (three)            | they make workers from blobs or need a DOM; `model/draco.ts`, `ktx2.ts`, `formats/threemf.ts` do     |
| OCCT (STEP, IGES, BREP)                                     | LGPL-2.1 (U5): the user's own FreeCAD, only detected                                                 |

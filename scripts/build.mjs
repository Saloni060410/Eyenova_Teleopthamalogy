/* Builds dist/, the folder that is served: the web app plus the libraries and the eye model it loads. */
import { cp, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url), path = p => fileURLToPath(new URL(p, root));
const copy = async (from, to) => { await mkdir(fileURLToPath(new URL('.', new URL(to, root))), { recursive: true }); await cp(path(from), path(to), { recursive: true }); };

await rm(path('dist'), { recursive: true, force: true });
await copy('web', 'dist');
await copy('pipeline/rules_config.json', 'dist/step2/rules_config.json');
await copy('results/eye_finder_small.onnx', 'dist/step2/eye_finder.onnx');
for (const f of ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'])
  await copy('node_modules/onnxruntime-web/dist/' + f, 'dist/vendor/ort/' + f);
await copy('node_modules/@techstark/opencv-js/dist/opencv.js', 'dist/vendor/opencv/opencv.js');
await copy('node_modules/onnxruntime-web/dist/ort.wasm.min.js', 'dist/ai/ort.wasm.min.js');
console.log('Built dist/');

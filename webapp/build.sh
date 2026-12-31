#!/bin/sh
# Builds the phone test page into webapp/dist (run from webapp/, after npm ci).
# The model and the rules come straight from the repo, so the page always uses
# the same model (eye_finder_small.onnx) and rules_config.json as the Python pipeline.
set -e
rm -rf dist && mkdir -p dist/step2 dist/vendor/ort dist/vendor/opencv dist/ai
cp eyenova_step2_test.html dist/index.html
cp step2/*.js dist/step2/ && cp sw.js dist/
cp ../pipeline/rules_config.json dist/step2/
cp ../results/eye_finder_small.onnx dist/step2/eye_finder.onnx      # the smaller copy, see training/shrink_model.py
M=node_modules
cp $M/onnxruntime-web/dist/ort.wasm.min.mjs $M/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs $M/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm dist/vendor/ort/
cp $M/@techstark/opencv-js/dist/opencv.js dist/vendor/opencv/
# the computer suggestion on the close-up (sir's model); it uses the engine files in vendor/ort
cp ai/eye-check-1.onnx dist/ai/
cp $M/onnxruntime-web/dist/ort.wasm.min.js dist/ai/
echo "built dist/ ($(du -sh dist | cut -f1))"

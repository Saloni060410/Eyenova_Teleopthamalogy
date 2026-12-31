/* Loads the three libraries the photo check needs. All files are served by this site, so after
 * the first visit they come from the phone's cache and the check works without internet. */
import * as ortModule from '../vendor/ort/ort.wasm.min.mjs';

export const BASE = new URL('../', import.meta.url).href;   // site root
export const ort = ortModule;
export let cv = null;

ort.env.wasm.wasmPaths = BASE + 'vendor/ort/';
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

// Note: OpenCV.js's module object has a .then(), so it must never be passed to resolve().
let cvLoading = null;      // the checker is started early, so a photo can ask while it is still loading
export function loadOpenCV() {
  if (cv) return Promise.resolve();
  return cvLoading = cvLoading || new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = BASE + 'vendor/opencv/opencv.js';
    s.onerror = () => reject(new Error('OpenCV.js could not be loaded.'));
    s.onload = () => {
      const ready = () => { cv = self.cv; resolve(); };
      if (self.cv.Mat) ready(); else self.cv.onRuntimeInitialized = ready;
    };
    document.head.appendChild(s);
  }).catch(e => { cvLoading = null; throw e; });
}


let cfg = null;
export async function loadConfig() {
  if (!cfg) cfg = await (await fetch(BASE + 'step2/rules_config.json', { cache: 'no-cache' })).json();
  return cfg;
}

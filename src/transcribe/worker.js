// 曲の解析は重いので別スレッドで行う
import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { analyzeSong } from './inference.js';

ort.env.wasm.numThreads = 1; // GitHub Pages では複数スレッドが使えない
ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href };

self.onmessage = async (e) => {
  try {
    const result = await analyzeSong(ort, e.data, (p, guitar) => self.postMessage({ type: 'progress', p, guitar }));
    self.postMessage({ type: 'done', ...result });
  } catch (err) {
    self.postMessage({ type: 'error', message: err.message });
  }
};

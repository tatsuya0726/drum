// 曲の解析は重いので別スレッドで行う
import * as ort from 'onnxruntime-web/wasm';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { analyzeAudio, estimateTempo, trackBeats } from './core.js';
import { guitarEvents } from './guitar.js';
import { aiFeatures, runInChunks } from './adtof.js';

ort.env.wasm.numThreads = 1; // GitHub Pages では複数スレッドが使えない
ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.href).href };

async function listen(mono44, modelUrl, progress) {
  const session = await ort.InferenceSession.create(modelUrl, { executionProviders: ['wasm'] });
  try {
    const feat = aiFeatures(mono44, (p) => progress(p * 0.3));
    return await runInChunks(
      feat,
      async (data, frames, bands) => {
        const x = new ort.Tensor('float32', data, [1, frames, bands, 1]);
        const { y } = await session.run({ x });
        const out = Float32Array.from(y.data);
        x.dispose();
        y.dispose();
        return out;
      },
      (p) => progress(0.3 + p * 0.7),
    );
  } finally {
    await session.release();
  }
}

async function listenGuitar(samples, modelUrl, progress) {
  const session = await ort.InferenceSession.create(modelUrl, { executionProviders: ['wasm'] });
  try {
    return await guitarEvents(samples, async input => {
      const x = new ort.Tensor('float32', input, [1, input.length, 1]);
      const output = await session.run({ [session.inputNames[0]]: x });
      const notes = output['StatefulPartitionedCall:1'].data.slice();
      const attacks = output['StatefulPartitionedCall:2'].data.slice();
      x.dispose();
      for (const tensor of Object.values(output)) tensor.dispose();
      return { notes, attacks };
    }, progress);
  } finally {
    await session.release();
  }
}

self.onmessage = async (e) => {
  try {
    const { mono, mono44, modelUrl, guitarUrl, guitarMono } = e.data;
    const step = p => self.postMessage({ type: 'progress', p: p * 0.55 });
    const feat = analyzeAudio(mono, (p) => step(p * 0.3));
    const bpm = estimateTempo(feat.onset, feat.fps);
    const beats = trackBeats(feat.onset, feat.fps, bpm);
    // AI を読み込めないとき (通信が切れているなど) は、簡易的な読み取りだけで続ける
    let act = null;
    let aiError = '';
    try {
      act = await listen(mono44, modelUrl, (p) => step(0.3 + p * 0.7));
    } catch (err) {
      aiError = err.message || String(err);
    }
    let guitar = [], guitarError = '';
    try {
      guitar = await listenGuitar(guitarMono ?? mono, guitarUrl, p =>
        self.postMessage({ type: 'progress', p: 0.55 + p * 0.45, guitar: true }));
    } catch (err) {
      guitarError = err.message || String(err);
    }
    self.postMessage({ type: 'done', feat, bpm, beats, act, aiError, guitar, guitarError });
  } catch (err) {
    self.postMessage({ type: 'error', message: err.message });
  }
};

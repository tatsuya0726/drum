// 配布 ZIP 内の同じ WASM と ONNX を使い、PC の一時フォルダで採譜する。
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import * as ort from './ort.wasm.bundle.min.mjs';
import { analyzeSong } from './src/transcribe/inference.js';
import { analyzeMotion } from './src/transcribe/motion.js';
import { autoTempo, makeBars } from './src/transcribe/score.js';
import { barsBpm } from './src/transcribe/core.js';
import { suggestTuning, TUNINGS } from './src/transcribe/guitar.js';
import { writeGp5 } from './src/export/gp5.js';

const asset = name => new URL('./web/' + name, import.meta.url);
const wasm = readdirSync(asset('assets/')).find(file => /^ort-wasm-simd-threaded-[\w-]+\.wasm$/.test(file));
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmBinary = new Uint8Array(readFileSync(asset('assets/' + wasm)));
function samples(name) {
  const data = readFileSync(name);
  return new Float32Array(data.buffer, data.byteOffset, data.length / 4);
}
const { title, split, motion: visual } = JSON.parse(readFileSync('input.json', 'utf8'));
const result = await analyzeSong(ort, {
  visual, mono: samples('mix.raw'), mono44: samples('drums.raw'),
  guitarMono: split ? samples('guitar.raw') : null,
  modelUrl: new Uint8Array(readFileSync(asset('models/adtof/adtof.onnx'))),
  guitarUrl: new Uint8Array(readFileSync(asset('models/basic-pitch/nmp.onnx'))),
});
if (result.aiError || result.guitarError) throw new Error('採譜モデルを読み込めませんでした。');
const map = autoTempo(result);
const tuning = TUNINGS[suggestTuning(result.guitar)];
const cameras = visual && JSON.parse(readFileSync('cameras.json', 'utf8'));
const motion = visual && analyzeMotion(readFileSync('motion.bin'), result.act, cameras, result.toms);
const { bars, guitar, stats } = makeBars({ ...result, motion, beats: map.beats, guitarEvents: result.guitar, tuning }, map);
if (visual) writeFileSync('stats.json', JSON.stringify({ views: 0, changedBars: [], ...stats }));
if (!bars.length) throw new Error('楽器の音を検出できませんでした。');
writeFileSync('output.gp5', writeGp5({ title, bpm: barsBpm(bars), bars, guitar, tuning }), { flag: 'wx' });

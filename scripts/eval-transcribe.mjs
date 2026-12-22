// 「曲から作る」の精度を、正解つきの曲 (MDB Drums) で測る。
//   git clone --depth 1 https://github.com/CarlSouthall/MDBDrums <どこか>   (約3GB, CC BY-NC-SA 4.0。リポジトリには入れない)
//   node scripts/eval-transcribe.mjs "<どこか>/MDB Drums" [曲名の一部 ...]      (ffmpeg が必要)
// 値は F値 (1.00 が満点、±50ms 以内を正解とする)。アプリと同じ処理 (拍に合わせた後) で測る。
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import * as ort from 'onnxruntime-web/wasm';
import { aiFeatures, pickHits, runInChunks } from '../src/transcribe/adtof.js';
import { scoreFromHits } from '../src/transcribe/ai-score.js';
import { SR, analyzeAudio, barsBpm, estimateTempo, trackBeats } from '../src/transcribe/core.js';

const [root, ...filter] = process.argv.slice(2);
if (!root) throw new Error('MDB Drums のフォルダを指定してください');
ort.env.wasm.numThreads = 1;
const session = await ort.InferenceSession.create(readFileSync(new URL('../public/models/adtof/adtof.onnx', import.meta.url)));
const JAZZ = /Jazz/;
const LABEL = { kick: 'KD', snare: 'SD', tom2: 'TT', hhc: 'HH', crash: 'HH', ride: 'HH' }; // ハイハットとシンバルはまとめて数える

function decode(file, rate) {
  const b = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(rate), '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
}
const uniq = (list) => list.sort((a, b) => a - b).filter((t, i, l) => !i || t - l[i - 1] > 0.03);
function matches(a, b) {
  let i = 0;
  let j = 0;
  let n = 0;
  while (i < a.length && j < b.length) {
    const d = b[j] - a[i];
    if (Math.abs(d) <= 0.05) n++, i++, j++;
    else if (d < 0) j++;
    else i++;
  }
  return n;
}
const F = ([m, r, e]) => (r + e ? (2 * m) / (r + e) : NaN).toFixed(2);

const total = { 'ロック・ポップス': {}, ジャズ: {} };
for (const f of readdirSync(`${root}/audio/full_mix`).sort()) {
  const name = f.replace('_MIX.wav', '');
  if (filter.length && !filter.some((x) => name.includes(x))) continue;
  const feat = analyzeAudio(decode(`${root}/audio/full_mix/${f}`, SR));
  const beats = trackBeats(feat.onset, feat.fps, estimateTempo(feat.onset, feat.fps));
  const act = await runInChunks(aiFeatures(decode(`${root}/audio/full_mix/${f}`, 44100)), async (data, frames, bands) => {
    const { y } = await session.run({ x: new ort.Tensor('float32', data, [1, frames, bands, 1]) });
    return y.data;
  });
  const { bars } = scoreFromHits(pickHits(act), beats, feat);
  const est = { KD: [], SD: [], TT: [], HH: [] };
  const list = Array.from(beats);
  for (const bar of bars) {
    const i = list.indexOf(bar.start);
    const at = (k) => (i >= 0 && list[i + k] != null ? list[i + k] : bar.start + ((bar.end - bar.start) * k) / 4);
    for (const n of bar.notes) {
      const k = Math.floor(n.tick / 240);
      est[LABEL[n.inst]].push(at(k) + ((n.tick % 240) / 240) * (at(k + 1) - at(k)));
    }
  }
  const ref = { KD: [], SD: [], TT: [], HH: [] };
  for (const line of readFileSync(`${root}/annotations/class/${name}_class.txt`, 'utf8').split('\n')) {
    const [t, c] = line.trim().split(/\s+/);
    ref[c === 'CY' ? 'HH' : c]?.push(Number(t));
  }
  const t = total[JAZZ.test(name) ? 'ジャズ' : 'ロック・ポップス'];
  const out = [];
  for (const c of Object.keys(ref)) {
    const r = uniq(ref[c]);
    const e = uniq(est[c]);
    const v = [matches(r, e), r.length, e.length];
    t[c] = (t[c] ?? [0, 0, 0]).map((x, i) => x + v[i]);
    out.push(`${c}=${F(v)}`);
  }
  console.log(name.padEnd(26), out.join(' '), `♩=${Math.round(barsBpm(bars))}`);
}
for (const [k, t] of Object.entries(total)) if (Object.keys(t).length) console.log(k, Object.entries(t).map(([c, v]) => `${c}=${F(v)}`).join(' '));

// 公開 AI「ADTOF」でドラムの音を聞き取る。前処理 (スペクトル) と、AI の出力から叩いた時刻を拾う所
// モデルの出典とライセンス (CC BY-NC-SA 4.0・非営利) は public/models/adtof/README.md を参照

export const AI_SR = 44100;
export const AI_FPS = 100;
const HOP = AI_SR / AI_FPS;
const N = 2048;
export const CLASSES = ['kick', 'snare', 'tom', 'hat', 'cymbal'];
// タムは間違って拾いやすいので、元の値 (0.32) より厳しくしている
const THRESHOLDS = [0.22, 0.24, 0.45, 0.22, 0.3];

/** 1オクターブ12個の三角フィルタ (20Hz〜20kHz) */
function filterbank() {
  const bins = [];
  for (let f = 20; f <= 20000 * (1 + 1e-12); f *= 2 ** (1 / 12)) {
    const b = Math.min(N / 2 - 1, Math.round((f * N) / AI_SR));
    if (!bins.length || b > bins[bins.length - 1]) bins.push(b);
  }
  const bank = [];
  for (let i = 0; i + 2 < bins.length; i++) {
    const [lo, mid, hi] = [bins[i], bins[i + 1], bins[i + 2]];
    const w = [];
    for (let b = lo; b < hi; b++) w.push(b < mid ? (b - lo) / (mid - lo) : (hi - b) / (hi - mid));
    const sum = w.reduce((a, b) => a + b, 0);
    bank.push({ lo, w: w.map((v) => v / sum) });
  }
  return bank;
}

/** 44.1kHz モノラル → AI に渡すスペクトル [frames × bands] */
export function aiFeatures(x, progress) {
  const bank = filterbank();
  const frames = 1 + Math.floor(x.length / HOP);
  const bands = bank.length;
  const data = new Float32Array(frames * bands);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const mag = new Float64Array(N / 2);
  const win = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1)));
  const cos = Float64Array.from({ length: N / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / N));
  const sin = Float64Array.from({ length: N / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / N));
  const bits = Math.log2(N);
  const rev = Uint16Array.from({ length: N }, (_, i) => {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    return r;
  });
  for (let t = 0; t < frames; t++) {
    const o = t * HOP - N / 2;
    for (let i = 0; i < N; i++) {
      re[rev[i]] = (x[o + i] || 0) * win[i];
      im[i] = 0;
    }
    for (let size = 2; size <= N; size *= 2) {
      const half = size / 2;
      const step = N / size;
      for (let i = 0; i < N; i += size) {
        for (let j = 0; j < half; j++) {
          const a = i + j;
          const b = a + half;
          const c = cos[j * step];
          const s = sin[j * step];
          const u = re[b] * c - im[b] * s;
          const v = re[b] * s + im[b] * c;
          re[b] = re[a] - u;
          im[b] = im[a] - v;
          re[a] += u;
          im[a] += v;
        }
      }
    }
    for (let i = 0; i < N / 2; i++) mag[i] = Math.hypot(re[i], im[i]);
    for (let k = 0; k < bands; k++) {
      const { lo, w } = bank[k];
      let sum = 0;
      for (let i = 0; i < w.length; i++) sum += mag[lo + i] * w[i];
      data[t * bands + k] = Math.log10(1 + sum);
    }
    if (progress && t % 500 === 0) progress(t / frames);
  }
  return { data, frames, bands };
}

/**
 * 長い曲でもメモリを使いすぎないよう、30秒ずつ (前後3秒を重ねて) AI にかける
 * @param {(data: Float32Array, frames: number, bands: number) => Promise<Float32Array>} run
 */
export async function runInChunks({ data, frames, bands }, run, progress, { size = 3000, pad = 300 } = {}) {
  const C = CLASSES.length;
  const out = new Float32Array(frames * C);
  for (let s = 0; s < frames; s += size) {
    const e = Math.min(frames, s + size);
    const a = Math.max(0, s - pad);
    const b = Math.min(frames, e + pad);
    const y = await run(data.slice(a * bands, b * bands), b - a, bands);
    out.set(y.subarray((s - a) * C, (e - a) * C), s * C);
    progress?.(e / frames);
  }
  return out;
}

/** AI の出力 (楽器ごとの「叩いた」らしさ) の山を拾って、叩いた時刻にする */
export function pickHits(act, sensitivity = 0.5) {
  const C = CLASSES.length;
  const n = act.length / C;
  const k = 2 ** ((0.5 - sensitivity) * 2);
  const hits = {};
  CLASSES.forEach((name, c) => {
    const at = (i) => act[Math.max(0, Math.min(n - 1, i)) * C + c];
    // まわり (前 0.1秒〜後 0.01秒) の平均より、どれだけ高いか
    const v = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let j = -10; j <= 1; j++) sum += at(i + j);
      v[i] = Math.max(0, at(i) - sum / 12);
    }
    const thr = Math.min(0.85, THRESHOLDS[c] * k);
    const list = [];
    let last = -10;
    for (let i = 0; i < n; i++) {
      if (v[i] < thr || v[i] < (v[i - 1] ?? 0) || v[i] < (v[i - 2] ?? 0) || v[i] < (v[i + 1] ?? 0)) continue;
      if (i - last <= 2) {
        if (v[i] > list[list.length - 1].strength) list[list.length - 1] = { time: i / AI_FPS, strength: v[i] };
      } else list.push({ time: i / AI_FPS, strength: v[i] });
      last = i;
    }
    hits[name] = list;
  });
  return hits;
}

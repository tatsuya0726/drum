import { AI_SR, pickHits } from './adtof.js';

// 打音の前後で強くなった低域のピークを測る。持続するベース音を差し引く。
// 100 ms の窓で約 5 Hz ごとに Goertzel 法で測定。音高だけで打面は決めない。
const stride = 9, n = Math.round(AI_SR * 0.1 / stride);
const window = Float32Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)));
function peak(samples, time) {
  function segment(start) {
    const first = Math.round(start * AI_SR);
    const data = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let j = 0; j < stride; j++) sum += samples[first + i * stride + j] ?? 0;
      data[i] = sum * window[i];
    }
    return data;
  }
  function power(data, c) {
    let a = 0, b = 0;
    for (let i = 0; i < n; i++) {
      const next = c * a - b + data[i];
      b = a;
      a = next;
    }
    return a * a + b * b - c * a * b;
  }
  const before = segment(time - 0.11), after = segment(time + 0.01);
  let hz, best = 0, total = 0;
  for (let f = 65; f <= 245; f += 5) {
    const c = 2 * Math.cos(2 * Math.PI * f * stride / AI_SR);
    const p = Math.max(0, power(after, c) - power(before, c));
    total += p;
    if (p > best) { hz = f; best = p; }
  }
  return best > total * 0.12 && hz > 70 && hz < 245 ? hz : null;
}

export function tomPitches(samples, act) {
  const hits = pickHits(act);
  const kicks = new Set(hits.kick.flatMap(h => {
    const t = Math.round(h.time * 100);
    return Array.from({ length: 11 }, (_, i) => t - 5 + i);
  }));
  const clusters = [];
  for (const { time } of hits.tom) {
    if (kicks.has(Math.round(time * 100))) continue;
    const f = peak(samples, time);
    if (!f) continue;
    let group = clusters.find(g => Math.abs(f - g.mean) < g.mean * 0.10);
    if (!group) {
      group = { mean: f, times: [] };
      clusters.push(group);
    }
    group.times.push(time);
    group.mean += (f - group.mean) / group.times.length;
  }
  const stable = clusters.filter(g => g.times.length >= 3).sort((a, b) => a.mean - b.mean);
  if (stable.length < 2 || stable.length > 3 || stable.at(-1).mean < stable[0].mean * 1.32) return {};
  if (stable.some((g, i) => i && g.mean < stable[i - 1].mean * 1.15)) return {};
  const groups = { tom1: stable.at(-1).times, tom3: stable[0].times };
  if (stable.length === 3) groups.tom2 = stable[1].times;
  return groups;
}

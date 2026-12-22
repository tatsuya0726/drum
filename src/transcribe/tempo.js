import { barsBpm } from './core.js';
import { scoreFromHits } from './ai-score.js';

// 半分の速さで認識すると、連打が16分の同じマスに重なる。
// 1拍の1/8間隔の連打が繰り返され、倍テンポで実際に失われる音が減る場合だけ切り替える。
export function resolveTempo(hits, beats, feat) {
  if (beats.length < 9) return null;
  const period = (beats.at(-1) - beats[0]) / (beats.length - 1);
  if (period < 60 / 125 || period > 60 / 65) return null;
  let rapid = 0;
  for (const list of [hits.kick, hits.snare]) {
    let run = 0;
    for (let i = 1; i < list.length; i++) {
      const ratio = (list[i].time - list[i - 1].time) * 8 / period;
      run = Math.abs(ratio - 1) < 0.19 ? run + 1 : 0;
      if (run >= 2) rapid++;
    }
  }
  if (rapid < 4) return null;
  const fast = beats.flatMap((t, i) => i ? [(beats[i - 1] + t) / 2, t] : [t]);
  const duration = feat.onset.length / feat.fps;
  if (fast.at(-1) + period / 2 < duration) fast.push(fast.at(-1) + period / 2);
  const slowBars = scoreFromHits(hits, beats, feat, { allow32: false }).bars;
  const fastBars = scoreFromHits(hits, fast, feat, { allow32: false }).bars;
  const count = bars => bars.reduce((n, bar) => n + bar.notes.filter(e => e.inst === 'kick' || e.inst === 'snare').length, 0);
  if (count(fastBars) - count(slowBars) < Math.max(3, count(slowBars) * 0.025)) return null;
  const bpm = barsBpm(fastBars);
  // 一定テンポの曲では細かい揺れを抑える。全体が候補の拍に合うときだけ固定。
  const rounded = Math.round(bpm);
  const fixed = fixedBeats(fast, rounded, duration);
  const offset = Math.round((fast[0] - fixed[0]) * rounded / 60);
  const aligned = fast.filter((t, i) => Math.abs(t - fixed[i + offset]) < 0.024);
  if (aligned.length >= fast.length * 0.9 && count(scoreFromHits(hits, fixed, feat, { allow32: false }).bars) >= count(fastBars)) {
    return { beats: fixed, bpm: rounded };
  }
  return { beats: fast, bpm };
}

// BPM を明示した時は拍が曲の途中でずれないように、検出済みの拍に位相だけを合わせる。
export function fixedBeats(beats, bpm, duration) {
  if (!Number.isFinite(bpm) || bpm < 30 || bpm > 300) throw new Error('30〜300 BPM で指定してください');
  const period = 60 / bpm;
  const first = beats[0] ?? 0;
  const offsets = beats.slice(0, 16).map(t => {
    const delta = (t - first) / period;
    return (delta - Math.round(delta)) * period;
  }).sort((a, b) => a - b);
  let start = first + (offsets[Math.floor(offsets.length / 2)] ?? 0);
  while (start > period * 0.95) start -= period;
  const result = [];
  for (let t = start; t < duration; t += period) result.push(t);
  return result;
}

// 8秒ごとに音の位置が拍・8分・16分にそろう度合いを測る。2秒間隔で投票する。
function localTempo(times) {
  if (times.length < 16) return null;
  let best = 0, tempo = 0;
  for (let bpm = 95; bpm <= 240; bpm++) {
    let x = 0, y = 0, x2 = 0, y2 = 0, x4 = 0, y4 = 0;
    for (const time of times) {
      const phase = time * bpm * Math.PI / 30;
      const c = Math.cos(phase), s = Math.sin(phase);
      const cc = c * c - s * s, ss = 2 * c * s;
      x += c; y += s;
      x2 += cc; y2 += ss;
      x4 += cc * cc - ss * ss; y4 += 2 * cc * ss;
    }
    const sixteenth = Math.hypot(x4, y4);
    const score = (0.30 * Math.hypot(x, y) + 0.25 * Math.hypot(x2, y2) + 0.45 * sixteenth) / times.length;
    if (score > best && sixteenth > 0.65 * times.length) {
      best = score;
      tempo = bpm;
    }
  }
  return best >= 0.46 ? tempo : null;
}

function alignment(times, at, left, right) {
  let sum = 0;
  for (const time of times) {
    const pos = (time - at) * (time < at ? left : right) / 60;
    const distance = Math.abs(pos * 4 - Math.round(pos * 4));
    sum += Math.exp(-40 * distance ** 2);
    if (Math.abs(pos - Math.round(pos)) < 0.05) sum += 0.2;
  }
  return sum / times.length;
}

// テンポが明確に変わる区間だけ採用。隣り合う境界は必ず4拍の整数倍だけ離す。
export function tempoMap(hits, duration, baseBpm) {
  if (duration < 16) return null;
  const times = Object.values(hits).flat().map(e => e.time).sort((a, b) => a - b);
  const runs = [];
  let lo = 0, hi = 0;
  for (let t = 2; t < duration; t += 2) {
    while (times[lo] < t - 4) lo++;
    while (times[hi] < t + 4) hi++;
    const bpm = localTempo(times.slice(lo, hi));
    if (!bpm) continue;
    const run = runs.at(-1);
    if (run && Math.abs(run.bpm - bpm) <= 1 && t - run.end <= 6) {
      run.end = t;
      run.count++;
    } else runs.push({ bpm, start: t, end: t, count: 1 });
  }
  const parts = [];
  for (const run of runs.filter(r => r.count >= 3)) {
    const prev = parts.at(-1);
    if (prev && Math.abs(prev.bpm - run.bpm) <= 2) prev.end = run.end;
    else parts.push(run);
  }
  if (parts.length < 2 || parts[0].start > times[0] + 6 || parts.at(-1).end < times.at(-1) - 7) return null;
  if (!parts.some(r => Math.abs(r.bpm - baseBpm) < 4 || Math.abs(r.bpm - 2 * baseBpm) < 4)) return null;
  let anchor;
  for (let i = 1; i < parts.length; i++) {
    const a = parts[i - 1], b = parts[i];
    if (b.start - a.end > 10 || Math.abs(a.bpm - b.bpm) < 6) return null;
    const center = (b.start + a.end) / 2;
    const local = times.filter(t => Math.abs(t - center) < 10);
    let best = 0;
    const bar = 240 / a.bpm;
    const start = i === 1 ? center - 4 : a.at + Math.max(1, Math.ceil((center - 4 - a.at) / bar)) * bar;
    for (let t = start; t <= center + 4; t += i === 1 ? 0.002 : bar) {
      const score = alignment(local, t, a.bpm, b.bpm);
      if (score > best) {
        best = score;
        b.at = t;
      }
    }
    if (best < 0.56) return null;
    if (i === 1) anchor = b.at;
  }
  const beats = [];
  const period = 60 / parts[0].bpm;
  const before = Math.ceil(anchor / period);
  for (let i = before; i > 0; i--) beats.push(anchor - i * period);
  for (let i = 1; i < parts.length; i++) {
    const end = parts[i + 1]?.at ?? duration;
    for (let t = parts[i].at; t < end - 0.0001; t += 60 / parts[i].bpm) beats.push(t);
  }
  return { beats, bpm: parts[0].bpm, downbeat: before % 4, parts };
}

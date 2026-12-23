// AI が拾った「叩いた時刻」を、拍に合わせて小節ごとの譜面にする
import { PPQ } from '../drums.js';
import { valueAt } from './core.js';

/** シンバルのうち、近く (0.8拍以内) に2つ以上続くものはライド、単発はクラッシュとみなす */
function cymbalKind(list, i, beat) {
  let near = 0;
  for (let j = i - 1; j >= 0 && list[i].time - list[j].time < 0.8 * beat; j--) near++;
  for (let j = i + 1; j < list.length && list[j].time - list[i].time < 0.8 * beat; j++) near++;
  return near >= 2 ? 'ride' : 'crash';
}

/**
 * @param {ReturnType<import('./adtof.js').pickHits>} hits
 * @param {ArrayLike<number>} beats 拍の時刻
 * @param {{harm: ArrayLike<number>, fps: number}} feat 小節の頭を探すのに使う和音の変わり目
 */
export function scoreFromHits(hits, beats, feat, { shift = 0, anchor, allow32 = true, includeEdges = false } = {}) {
  const n = beats.length;
  if (n < 5) return { bars: [], downbeat: 0 };
  const beatEnd = (b) => (b + 1 < n ? beats[b + 1] : beats[b] + (beats[b] - beats[b - 1]));

  // 音ごとに「何拍目の、拍の中のどこか」を求める。次の拍の直前 (0.9 以降) は次の拍の頭とみなす
  const events = [];
  const add = (time, inst) => {
    let b = 0;
    let hi = n - 1;
    while (b < hi) {
      const m = (b + hi + 1) >> 1;
      if (beats[m] <= time) b = m;
      else hi = m - 1;
    }
    let pos = (time - beats[b]) / (beatEnd(b) - beats[b]);
    if (pos > 0.9) {
      b++;
      pos = 0;
    }
    if (pos < -0.15 || pos > 1 || b >= n) return;
    events.push({ b, pos: Math.max(0, pos), inst });
  };
  for (const h of hits.kick) add(h.time, 'kick');
  for (const h of hits.snare) add(h.time, 'snare');
  for (const h of hits.tom) add(h.time, h.inst ?? 'tom2');
  for (const h of hits.hat) add(h.time, 'hhc');
  const beatLen = (beats[n - 1] - beats[0]) / (n - 1);
  hits.cymbal.forEach((h, i) => add(h.time, h.inst ?? cymbalKind(hits.cymbal, i, beatLen)));

  // 小節の頭: 1・3拍目のバスドラム、2・4拍目のスネア、クラッシュ、和音の変わり目から決める
  const on = Array.from({ length: n }, () => new Set());
  for (const e of events) if (e.pos < 0.12) on[e.b].add(e.inst);
  let downbeat = 0;
  let best = -Infinity;
  for (let p = 0; p < 4; p++) {
    let sc = 0;
    for (let b = 0; b < n; b++) {
      const r = (((b - p) % 4) + 4) % 4;
      const k = on[b].has('kick') ? 1 : 0;
      const s = on[b].has('snare') ? 1 : 0;
      const harm = valueAt(feat.harm, feat.fps, beats[b] + 3 / feat.fps, 4);
      if (r === 0) sc += k - 0.5 * s + harm + (on[b].has('crash') ? 2 : 0);
      else if (r === 2) sc += 0.5 * k + 0.3 * harm;
      else sc += s - 0.3 * k;
    }
    if (sc > best) {
      best = sc;
      downbeat = p;
    }
  }
  downbeat = ((((anchor ?? downbeat) + shift) % 4) + 4) % 4;

  const byBeat = Array.from({ length: n }, () => []);
  for (const e of events) byBeat[e.b].push(e);
  const bars = [];
  // 最初の小節の頭より前 (弱起) に音があれば、その分も前の小節として残す
  const from = (includeEdges && downbeat > 0) || byBeat.slice(0, downbeat).some((l) => l.length) ? downbeat - 4 : downbeat;
  for (let b0 = from; b0 + 4 <= n || (b0 < n && (includeEdges || byBeat.slice(b0).some((l) => l.length))); b0 += 4) {
    const list = [];
    for (let b = Math.max(0, b0); b < Math.min(n, b0 + 4); b++) list.push(...byBeat[b]);
    // 16分と 3連の、ずれが小さい方で書く (迷うときは 16分)
    const err = (g) => list.reduce((s, e) => s + Math.abs(e.pos - Math.min(g - 1, Math.round(e.pos * g)) / g), 0) / (list.length || 1);
    let grid = err(3) + 0.02 < err(4) ? 3 : 4;
    // 16分より速いキックやスネアの連打だけ、32分まで細かくする。
    if (allow32 && grid === 4 && err(8) + 0.009 < err(4)) {
      const rapid = ['kick', 'snare'].some(inst => {
        const slots = list.filter(e => e.inst === inst).map(e => e.b * 8 + Math.round(e.pos * 8));
        return slots.some((x, i) => x === slots[i - 1] + 1 && x === slots[i - 2] + 2);
      });
      if (rapid) grid = 8;
    }
    const seen = new Map();
    for (const e of list) {
      const tick = (e.b - b0) * PPQ + (Math.min(grid - 1, Math.round(e.pos * grid)) * PPQ) / grid;
      seen.set(`${tick}:${e.inst}`, { tick, inst: e.inst, vel: 1 });
    }
    const notes = [...seen.values()].sort((a, b) => a.tick - b.tick);
    const timeOf = (b) => (b < 0 ? beats[0] + b * (beats[1] - beats[0]) : b < n ? beats[b] : beatEnd(n - 1) + (b - n) * (beats[n - 1] - beats[n - 2]));
    bars.push({ start: timeOf(b0), end: timeOf(b0 + 4), grid, notes });
  }
  return { bars, downbeat };
}

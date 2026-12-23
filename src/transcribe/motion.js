// 連続した映像の輝度差を 32×20 のマスに平均したもの。1枚目は時刻 1/30 秒。
import { CLASSES, pickHits } from './adtof.js';

export const COLS = 32, ROWS = 20, RATE = 30;
const SIZE = COLS * ROWS;
export const GROUPS = {
  kick: ['kick'], snare: ['snare'], hat: ['hhc'],
  tom: ['tom1', 'tom2', 'tom3'], cymbal: ['crash', 'ride'],
};

export function frameDifference(prev, curr) {
  const sums = new Uint16Array(SIZE);
  for (let y = 0; y < ROWS * 4; y++) {
    for (let x = 0; x < COLS * 4; x++) {
      const i = (y * COLS * 4 + x) * 4;
      const delta = 3 * (prev[i] - curr[i]) + 6 * (prev[i + 1] - curr[i + 1]) + prev[i + 2] - curr[i + 2];
      sums[(y >> 2) * COLS + (x >> 2)] += Math.abs(delta);
    }
  }
  return Uint8Array.from(sums, n => Math.round(n / 160));
}

const frame = t => Math.round(t * RATE) - 1;
const cell = p => Math.min(ROWS - 1, Math.floor(p.y * ROWS)) * COLS + Math.min(COLS - 1, Math.floor(p.x * COLS));
const point = i => ({ x: (i % COLS + 0.5) / COLS, y: (Math.floor(i / COLS) + 0.5) / ROWS });

// 画面全体が動いたときとその前後は使わない。背景の小さな変化も引く。
function background(data) {
  const base = new Float32Array(data.length / SIZE);
  for (let f = 0; f < base.length; f++) {
    let sum = 0, moving = 0;
    for (let j = f * SIZE; j < (f + 1) * SIZE; j++) {
      sum += data[j];
      if (data[j] > 12) moving++;
    }
    base[f] = moving > SIZE * 0.38 || sum > 13 * SIZE ? 255 : sum / SIZE;
  }
  const blocked = new Uint8Array(base.length);
  for (let f = 0; f < base.length; f++) {
    if (base[f] === 255) blocked.fill(1, Math.max(0, f - 3), f + 4);
  }
  return { base, blocked };
}

// 各楽器の強い打音に合わせて、近傍のフレームと比べた動きの増分を測る。
// 前半・後半の両方で同じ場所に繰り返し動きが現れる場合だけ推定を採用する。
export function analyzeMotion(data, act) {
  if (!act || !data?.length || data.length % SIZE || data.length > 900 * RATE * SIZE) return null;
  const { base, blocked } = background(data);
  const valid = f => f >= 5 && f + 5 < base.length && !blocked[f];
  const value = (f, i) => Math.max(0, data[f * SIZE + i] - base[f] - 2);
  function contrast(f, i) {
    const now = Math.max(value(f - 1, i), value(f, i), value(f + 1, i));
    const other = (value(f - 4, i) + value(f - 3, i) + value(f + 3, i) + value(f + 4, i)) / 4;
    return Math.min(50, now - other);
  }
  const clear = pickHits(act, 0.38);
  const zones = {};
  for (const name of CLASSES) {
    const times = clear[name].map(h => frame(h.time)).filter(valid);
    if (times.length < 6) continue;
    const cut = Math.floor(times.length / 2);
    let best = 6;
    // 規則的に同時打ちする別の楽器を学習しないよう、その楽器が鳴らない時刻とも比較。
    const known = new Set(times.flatMap(f => [f - 1, f, f + 1]));
    const negatives = CLASSES.filter(k => k !== name).flatMap(k => clear[k])
      .map(h => frame(h.time)).filter(f => valid(f) && !known.has(f));
    if (negatives.length < 3) continue;
    const step = Math.max(1, Math.ceil(negatives.length / 160));
    for (let i = 0; i < SIZE; i++) {
      let a = 0, b = 0, n = 0;
      for (let j = 0; j < times.length; j++) {
        const d = contrast(times[j], i);
        if (j < cut) a += d;
        else b += d;
        if (d >= 6) n++;
      }
      const signal = Math.min(a / cut, b / (times.length - cut));
      if (n < times.length * 0.55 || signal <= best) continue;
      let noise = 0;
      for (let j = 0; j < negatives.length; j += step) noise += Math.max(0, contrast(negatives[j], i));
      const score = signal - noise / Math.ceil(negatives.length / step);
      if (score > best) {
        best = score;
        zones[name] = { ...point(i), score };
      }
    }
  }
  // 同じ動きに2つの楽器を割り当てない。
  for (const p of Object.values(zones)) {
    if (Object.values(zones).some(q => q !== p && Math.hypot((p.x - q.x) * COLS, (p.y - q.y) * ROWS) < 3)) {
      p.ambiguous = true;
    }
  }
  for (const key of Object.keys(zones)) if (zones[key].ambiguous) delete zones[key];

  function energy(f, p) {
    if (!valid(f)) return 0;
    const center = cell(p);
    let max = 0, second = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = center % COLS + dx, i = center + dy * COLS + dx;
      if (x < 0 || x >= COLS || i < 0 || i >= SIZE) continue;
      const d = contrast(f, i);
      if (d > max) { second = max; max = d; }
      else if (d > second) second = d;
    }
    return (max + second) / 2;
  }
  return { zones, energy };
}

// 位置指定がある楽器は自動推定より優先。映像だけで音符や時刻は作らない。
export function visualHits(act, sensitivity, motion, points = {}, offsetMs = 0) {
  const hits = pickHits(act, sensitivity);
  const matches = [];
  const stats = { added: 0, located: 0, confirmed: 0 };
  if (!motion) return { hits, stats, matches };
  const candidates = pickHits(act, Math.min(1, sensitivity + 0.18));
  for (const name of CLASSES) {
    const manual = GROUPS[name].filter(inst => points[inst]);
    if (!manual.length && !motion.zones[name]) continue;
    function match(hit) {
      const f = frame(hit.time + offsetMs / 1000);
      if (!manual.length) return motion.energy(f, motion.zones[name]) >= 10 ? { score: true } : null;
      const ranked = manual.map(inst => ({ inst, score: motion.energy(f, points[inst]) })).sort((a, b) => b.score - a.score);
      return ranked[0].score >= 10 && ranked[0].score > 1.4 * (ranked[1]?.score ?? 0) ? ranked[0] : null;
    }
    for (const h of hits[name]) {
      const result = match(h);
      if (!result) continue;
      matches.push({ time: h.time, key: result.inst ?? name });
      stats.confirmed++;
      if (result.inst && (name === 'tom' || name === 'cymbal')) {
        h.inst = result.inst;
        stats.located++;
      }
    }
    const occupied = new Set();
    function occupy(t) {
      const center = Math.round(t * 100);
      for (let k = center - 6; k <= center + 6; k++) occupied.add(k);
    }
    for (const hit of hits[name]) occupy(hit.time);
    for (const h of candidates[name]) {
      if (occupied.has(Math.round(h.time * 100))) continue;
      const result = match(h);
      if (!result) continue;
      if (result.inst) h.inst = result.inst;
      hits[name].push(h);
      occupy(h.time);
      matches.push({ time: h.time, key: result.inst ?? name });
      stats.added++;
    }
    hits[name].sort((a, b) => a.time - b.time);
  }
  return { hits, stats, matches };
}

// Basic Pitch の音高別の確率を、曲の位置を追うためのギター TAB にする。
import { PPQ } from '../drums.js';
import { SR } from './core.js';

export const TUNINGS = {
  Standard: [64, 59, 55, 50, 45, 40],
  'Drop D': [64, 59, 55, 50, 45, 38],
  'Drop C': [62, 57, 53, 48, 43, 36],
  'Drop B': [61, 56, 52, 47, 42, 35],
  'Drop A': [59, 54, 50, 45, 40, 33],
};

// 誤検出した低音1、2個で調弦が変わらないよう、低い方から3番目の音を目安にする。
export function suggestTuning(events) {
  const lows = events.filter(e => e.midi < 40).map(e => e.midi).sort((a, b) => a - b);
  return Object.keys(TUNINGS).find(name => TUNINGS[name].at(-1) <= (lows[2] ?? 40)) ?? 'Standard';
}

// 2秒弱ずつ推論し、前後に余白をつけてつなぎ目の二重検出を避ける。
export async function guitarEvents(mono, infer, progress) {
  const pad = 15, frames = 172 - 2 * pad, hop = 256;
  const events = [];
  const last = new Map();
  for (let base = 0; base < mono.length; base += frames * hop) {
    const input = new Float32Array(43844);
    const first = base - pad * hop;
    input.set(mono.subarray(Math.max(0, first), first + input.length), Math.max(0, -first));
    const { notes, attacks } = await infer(input);
    for (let f = pad; f < pad + frames; f++) {
      const sample = base + (f - pad) * hop;
      if (sample >= mono.length) break;
      for (let midi = 33; midi <= 88; midi++) {
        const i = f * 88 + midi - 21;
        if (attacks[i] < 0.38 || attacks[i] < attacks[i - 88] || attacks[i] <= attacks[i + 88]) continue;
        let power = 0;
        for (let j = 0; j < 6; j++) power += notes[i + j * 88];
        power /= 6;
        if (power < 0.26 || sample - (last.get(midi) ?? -SR) < SR * 0.055) continue;
        events.push({ time: sample / SR, midi, strength: power * attacks[i] });
        last.set(midi, sample);
      }
    }
    progress?.(Math.min(1, (base + frames * hop) / mono.length));
  }
  return events;
}

// 同じ音は複数の弦で弾ける。低いポジションと前の音に近いフレットを優先。
export function guitarBars(bars, events, tuning) {
  let k = 0, position = 3;
  return bars.map(bar => {
    const grid = bar.grid === 3 ? 3 : 4;
    const step = (bar.end - bar.start) / (4 * grid);
    const slots = new Map();
    while (k < events.length && events[k].time < bar.end - step / 2) {
      const e = events[k++];
      const index = Math.round((e.time - bar.start) / step);
      if (index < 0 || e.midi < tuning.at(-1) || e.midi > tuning[0] + 24) continue;
      if (!slots.has(index)) slots.set(index, []);
      slots.get(index).push(e);
    }
    const notes = [];
    for (const [index, chord] of slots) {
      const used = new Set(), pitches = new Set();
      chord.sort((a, b) => b.strength - a.strength);
      for (const e of chord) {
        if (used.size >= 4 || e.strength < chord[0].strength * 0.45 || pitches.has(e.midi)) continue;
        const best = tuning.map((open, i) => ({ string: i + 1, fret: e.midi - open }))
          .filter(p => p.fret >= 0 && p.fret <= 24 && !used.has(p.string))
          .sort((a, b) => cost(a) - cost(b))[0];
        if (!best) continue;
        used.add(best.string);
        pitches.add(e.midi);
        if (best.fret > 0) position = best.fret;
        notes.push({ tick: index * PPQ / grid, ...best });
      }
    }
    return { grid, notes };
  });
  function cost(p) {
    return p.fret === 0 ? 0 : p.fret * 0.5 + Math.abs(position - p.fret);
  }
}

import { describe, expect, it } from 'vitest';
import { barToBeats, writeGp5 } from '../src/export/gp5.js';
import { pickHits, runInChunks, CLASSES } from '../src/transcribe/adtof.js';
import { scoreFromHits } from '../src/transcribe/ai-score.js';
import { trimBars } from '../src/game/song-import.js';

const n = (tick, inst, vel = 1) => ({ tick, inst, vel });
const LEN = { 0: 240, 1: 120, 2: 60, 3: 30, '-2': 960 };
const ticks = (b) => (LEN[b.value] * (b.dotted ? 1.5 : 1) * (b.tuplet ? 2 : 3)) / 3;

describe('Guitar Pro 形式', () => {
  it('どの小節も長さの合計が 4拍になる', () => {
    for (const grid of [3, 4, 8]) {
      for (let mask = 0; mask < 1 << grid; mask++) {
        const notes = [];
        for (let i = 0; i < grid; i++) if (mask & (1 << i)) notes.push(n(240 + (i * 240) / grid, 'snare'));
        const beats = barToBeats({ grid, notes });
        expect(beats.reduce((s, b) => s + ticks(b), 0)).toBeCloseTo(960);
        expect(beats.reduce((s, b) => s + b.notes.length, 0)).toBe(notes.length);
      }
    }
  });

  it('ヘッダーと、日本語を除いた曲名を書く', () => {
    const out = writeGp5({ title: '練習 Song', bpm: 120, bars: [{ grid: 4, notes: [n(0, 'kick')] }] });
    const text = String.fromCharCode(...out);
    expect(text.slice(1, 25)).toBe('FICHIER GUITAR PRO v5.10');
    expect(text.slice(36, 40)).toBe('Song');
  });
});

describe('AI の出力から譜面へ', () => {
  const C = CLASSES.length;
  const beats = Array.from({ length: 17 }, (_, i) => 1 + i * 0.5);
  const hit = (time) => ({ time, strength: 1 });
  const feat = { harm: new Float32Array(2000), fps: 86 };

  it('山を1つずつ拾い、感度を下げると弱い音は拾わない', () => {
    const act = new Float32Array(300 * C);
    act[100 * C] = 0.9;
    act[101 * C] = 0.7;
    act[200 * C] = 0.4;
    expect(pickHits(act).kick.map((h) => h.time)).toEqual([1, 2]);
    expect(pickHits(act, 0).kick.map((h) => h.time)).toEqual([1]);
  });

  it('分けて処理しても順番とつなぎ目が変わらない', async () => {
    const frames = 1050;
    const data = Float32Array.from({ length: frames * 2 }, (_, i) => i);
    const run = async (d, f) => Float32Array.from({ length: f * C }, (_, i) => d[Math.floor(i / C) * 2]);
    const out = await runInChunks({ data, frames, bands: 2 }, run, null, { size: 200, pad: 30 });
    for (let t = 0; t < frames; t++) expect(out[t * C]).toBe(t * 2);
  });

  it('小節の頭を見つけ、少しずれた音も拍に合わせる', () => {
    const at = (list) => list.map(([b, p]) => hit(beats[b] + p * 0.5 + 0.012));
    const hits = {
      kick: at([[1, 0], [3, 0], [5, 0], [7, 0], [9, 0], [11, 0], [12, 0.75]]),
      snare: at([[2, 0], [4, 0], [6, 0], [8, 0], [10, 0], [12, 0]]),
      tom: at([[12, 0.5]]),
      hat: [hit(beats[6] - 0.01)],
      cymbal: at([[1, 0]]),
    };
    const { bars, downbeat } = scoreFromHits(hits, beats, feat);
    expect(downbeat).toBe(1);
    expect(bars[0].notes).toContainEqual(n(0, 'crash'));
    expect(bars[1].notes).toContainEqual(n(240, 'hhc'));
    expect(bars[2].notes).toContainEqual(n(720 + 120, 'tom2'));
    expect(bars[2].notes).toContainEqual(n(720 + 180, 'kick'));
  });

  it('前後の空の小節を除く', () => {
    const e = { notes: [] };
    const f = { notes: [n(0, 'kick')] };
    expect(trimBars([e, f, e, f, e])).toEqual([f, e, f]);
    expect(trimBars([e])).toEqual([]);
  });
});

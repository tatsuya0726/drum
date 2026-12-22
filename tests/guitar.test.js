import { describe, expect, it } from 'vitest';
import { guitarBars, guitarEvents, suggestTuning, TUNINGS } from '../src/transcribe/guitar.js';
import { fixedBeats, resolveTempo, tempoMap } from '../src/transcribe/tempo.js';
import { scoreFromHits } from '../src/transcribe/ai-score.js';
import { splitPhrases, trimBars } from '../src/game/song-import.js';
import { writeGp5 } from '../src/export/gp5.js';

const feat = { onset: new Float32Array(800), harm: new Float32Array(800), fps: 100 };
const blank = () => ({ kick: [], hat: [], snare: [], tom: [], cymbal: [] });

describe('高速連打とテンポ変更', () => {
  it('連打がつぶれる時は倍速を選び、ゆっくりした曲はそのままにする', () => {
    const beats = fixedBeats([0], 90, 8);
    const hits = blank();
    hits.kick = beats.map(time => ({ time }));
    expect(resolveTempo(hits, beats, feat)).toBeNull();
    hits.kick = Array.from({ length: 32 }, (_, i) => ({ time: i / 12 }));
    expect(resolveTempo(hits, beats, feat).bpm).toBeCloseTo(180);
    const { bars } = scoreFromHits(hits, beats, feat, { anchor: 0 });
    expect(bars[0].grid).toBe(8);
    expect(bars[0].notes).toHaveLength(32);
    expect(() => fixedBeats(beats, 0, 8)).toThrow();
  });

  it('途中のテンポ変更を拍と小節の境にそろえる', () => {
    const hits = blank();
    let time = 0;
    for (const [tempo, count] of [[180, 12], [150, 10], [180, 12]]) {
      const beat = 60 / tempo;
      for (let i = 0; i < count; i++) {
        for (const b of [0, 0.25, 0.5, 1.5, 2, 2.75]) hits.kick.push({ time: time + beat * b });
        for (const b of [1, 3]) hits.snare.push({ time: time + beat * b });
        for (const b of [0, 1, 2, 3]) hits.hat.push({ time: time + beat * b });
        time += beat * 4;
      }
      if (time < 17) expect(tempoMap(hits, time, 180)).toBeNull();
    }
    const map = tempoMap(hits, time, 180);
    expect(map.parts.map(p => p.bpm)).toEqual([180, 150, 180]);
    for (const [i, t] of [16, 32].entries()) {
      const j = map.beats.findIndex(b => Math.abs(b - t) < 0.01);
      expect(j % 4).toBe(map.downbeat);
      expect(map.parts[i + 1].at).toBeCloseTo(t, 2);
    }
  });
});

describe('曲の位置を追うギター TAB', () => {
  it('少数の低音を無視し、残った最低音が弾ける調弦を選ぶ', () => {
    const events = [33, 34, 38, 38, 45].map(midi => ({ midi }));
    expect(suggestTuning(events)).toBe('Drop D');
    expect(suggestTuning(events.slice(0, 2))).toBe('Standard');
  });

  it('解析区間の境目にまたがる同音を重ねない', async () => {
    let window = 0;
    const events = await guitarEvents(new Float32Array(150 * 256), async input => {
      expect(input.length).toBe(43844);
      const attacks = new Float32Array(172 * 88), notes = attacks.slice();
      const pos = (window++ ? 15 : 156) * 88 + 40 - 21;
      attacks[pos] = 0.8;
      notes.fill(1, pos, pos + 6 * 88);
      return { attacks, notes };
    });
    expect(window).toBe(2);
    expect(events.map(e => e.midi)).toEqual([40]);
  });

  it('和音の弦を分け、ドラムが休みでもギターのある小節を残す', () => {
    const tuning = TUNINGS['Drop A'];
    const bars = [0, 1, 2].map(i => ({ start: i, end: i + 1, grid: 4, notes: [], tempo: i ? 150 : 180 }));
    const guitar = guitarBars(bars, [33, 40, 45, 45].map(midi => ({ time: 0, midi, strength: 1 })), tuning);
    expect(guitar[0].notes.map(n => n.string)).toEqual([6, 5, 4]);
    expect(guitar[0].notes.every(n => n.fret === 0)).toBe(true);
    bars[0].guitar = guitar[0];
    bars[2].notes.push({ tick: 0, inst: 'kick' });
    expect(trimBars(bars)).toHaveLength(3);
    expect(splitPhrases(bars, 4).map(p => [p.from, p.to])).toEqual([[1, 1], [2, 3]]);
    const song = { title: 'Test', bpm: 180, bars, tuning };
    const text = g => String.fromCharCode(...writeGp5({ ...song, guitar: g }));
    expect(text(guitar)).toContain('Guitar Guide');
    expect(text()).not.toContain('Guitar Guide');
    expect(() => text(guitar.slice(0, 1))).toThrow();
  });
});

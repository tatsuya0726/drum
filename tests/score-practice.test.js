import { it, expect, vi, afterEach } from 'vitest';
import { writeGp5 } from '../src/export/gp5.js';
import { readGp5, MAX_GP5 } from '../src/game/read-gp5.js';
import { importPracticeScore, practiceDocs } from '../src/game/practice-score.js';
import { scoreFileName, writeScoreFile } from '../src/game/score-folder.js';
import { listDocs, loadDoc } from '../src/library.js';

const song = {
  title: 'Practice',
  bpm: 180,
  bars: [
    { grid: 8, notes: [{ tick: 30, inst: 'kick' }, { tick: 30, inst: 'hhc' }], tempo: 180 },
    { grid: 3, notes: [{ tick: 80, inst: 'snare', vel: 0.4 }], tempo: 180 },
    { grid: 4, notes: [], tempo: 135 },
    { grid: 4, notes: [{ tick: 0, inst: 'crash' }], tempo: 180 },
  ],
  tuning: [59, 54, 50, 45, 40, 33],
  guitar: [
    { grid: 4, notes: [] },
    { grid: 3, notes: [{ tick: 80, string: 6, fret: 0 }] },
    { grid: 4, notes: [{ tick: 120, string: 2, fret: 9 }, { tick: 120, string: 4, fret: 12 }] },
    { grid: 4, notes: [] },
  ],
};

it('アプリの .gp5 の連打、弱音、ギターだけの小節とテンポ変更を復元する', () => {
  const score = readGp5(writeGp5(song));
  expect(score.title).toBe(song.title);
  expect(score.tuning).toEqual(song.tuning);
  expect(score.bars.map(b => b.guitar)).toEqual(song.guitar);
  expect(score.bars[0].grid).toBe(8);
  expect(score.bars[0].notes.map(n => n.inst).sort()).toEqual(['hhc', 'kick']);
  expect(score.bars[1].notes).toEqual(song.bars[1].notes);
  const docs = practiceDocs(score, '見本');
  expect(docs.map(d => d.bpm)).toEqual([180, 135, 180]);
  expect(docs.map(d => d.order)).toEqual([1, 3, 4]);
  expect(docs[1].sourceBars[0].start).toBeCloseTo(8 / 3);
  expect(docs[0].section).not.toBe(docs[2].section);
});

it('ドラムのみの譜面でも4小節ごとに分ける', () => {
  const score = readGp5(writeGp5({ ...song, guitar: null, bars: Array(9).fill(song.bars[0]) }));
  const docs = practiceDocs(score, '見本');
  expect(docs.map(d => d.measures.length)).toEqual([4, 4, 1]);
  expect(docs[1].guitar).toBeUndefined();
});

it('壊れたファイルや大きすぎる入力を拒否する', async () => {
  const bytes = writeGp5(song);
  for (const n of [0, 31, 108, 1500, bytes.length - 1]) expect(() => readGp5(bytes.slice(0, n))).toThrow();
  bytes[1] = 0;
  expect(() => readGp5(bytes)).toThrow();
  await expect(importPracticeScore({ size: MAX_GP5 + 1 }, 'bad')).rejects.toThrow(/2 MB/);
});

afterEach(() => vi.unstubAllGlobals());
it('同じ譜面は練習記録のIDを維持し、別の版は別名にする', async () => {
  const store = new Map();
  vi.stubGlobal('localStorage', { getItem: k => store.get(k), setItem: (k, v) => store.set(k, v) });
  const blob = new Blob([writeGp5(song)]);
  const a = await importPracticeScore(blob, '曲.gp5');
  expect((await importPracticeScore(blob, '曲.gp5')).id).toBe(a.id);
  const b = await importPracticeScore(new Blob([writeGp5({ ...song, guitar: null })]), '曲.gp5');
  expect(b.group).toBe('曲 (2)');
  expect(listDocs()).toHaveLength(6);
  expect(loadDoc(a.id).guitar).toHaveLength(2);
});

it('フォルダに同じファイルを二重保存せず、同名の別の譜面は残す', async () => {
  const saved = new Map();
  const folder = {
    getFileHandle: async (key, opts) => {
      if (!saved.has(key) && !opts?.create) throw new DOMException('missing', 'NotFoundError');
      return {
        getFile: async () => saved.get(key) ?? new Blob(),
        createWritable: async () => ({ write: async blob => saved.set(key, blob), close: async () => {} }),
      };
    },
  };
  expect(scoreFileName(' ../foo:bar')).toBe('_foo_bar');
  expect(scoreFileName('CON')).toBe('_CON');
  const save = str => writeScoreFile(folder, 'デモ', new Blob([str]));
  expect(await save('abc')).toBe('デモ.gp5');
  expect(await save('abc')).toBe('デモ.gp5');
  expect(await save('xyz')).toBe('デモ (2).gp5');
  expect(await saved.get('デモ.gp5').text()).toBe('abc');
  await expect(writeScoreFile({ getFileHandle: async () => { throw new Error('停止'); } }, 'x', new Blob())).rejects.toThrow('停止');
});

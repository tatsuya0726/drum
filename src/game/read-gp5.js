// このアプリが出力した GP5.10 のみ。未対応の拍子・声部・効果は読み飛ばさない。
import { DRUMS } from '../export/gp5.js';
import { PPQ, gridForTicks } from '../drums.js';

const instruments = new Map(Object.entries(DRUMS).map(([inst, [pitch]]) => [pitch, inst]));
const error = 'このアプリで作った .gp5 を選んでください。ファイルが壊れているか、未対応の形式です。';
export const MAX_GP5 = 2 * 1024 * 1024;

export function readGp5(bytes) {
  const check = ok => { if (!ok) throw new Error(error); };
  check(bytes.length <= MAX_GP5);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 0;
  function take(n) {
    check(pos + n <= bytes.length);
    pos += n;
    return pos - n;
  }
  const u8 = () => view.getUint8(take(1));
  const int = () => view.getInt32(take(4), true);
  function fixed(size) {
    const len = u8();
    check(len <= size);
    const start = take(size);
    return String.fromCharCode(...bytes.subarray(start, start + len));
  }
  function string() {
    const len = int() - 1;
    check(len >= 0 && len <= 255);
    return fixed(len);
  }
  function tempo() {
    const value = int();
    check(value >= 30 && value <= 300);
    return value;
  }
  check(fixed(30) === 'FICHIER GUITAR PRO v5.10');
  const title = string();
  for (let i = 0; i < 8; i++) string();
  check(int() === 0 && int() === 0); // メモと歌詞なし
  for (let i = 0; i < 5; i++) check(int() === 1 && int() === 0);
  take(19 + 30); // 音量・イコライザー、用紙
  for (let i = 0; i < 11; i++) string();
  let bpm = tempo();
  take(6 + 64 * 12 + 19 * 2 + 4); // 調、MIDI、記号、リバーブ
  const count = int(), tracks = int();
  check(count >= 1 && count <= 2048 && (tracks === 1 || tracks === 2));
  check(u8() === 0x43 && u8() === 4 && u8() === 4);
  take(8);
  for (let i = 1; i < count; i++) check(int() === 0);
  check(u8() === 0);
  let tuning;
  for (let t = 0; t < tracks; t++) {
    check(u8() === (t ? 0x88 : 9) && fixed(40) === (t ? 'Guitar Guide' : 'Drums'));
    check(int() === 6);
    const pitches = Array.from({ length: 6 }, int);
    if (t) {
      check(pitches.every(n => n >= 0 && n <= 104));
      tuning = pitches;
    }
    take(4 + 20 + 4 + 5 + 12 + 12 + 16 + 4);
    string();
    string();
  }
  check(u8() === 0);

  function measure(guitar) {
    const n = int(), notes = [];
    check(n >= 1 && n <= 32);
    let tick = 0;
    for (let i = 0; i < n; i++) {
      const flags = u8();
      check(!(flags & ~0x71));
      if (flags & 0x40) check(u8() === 2);
      const value = view.getInt8(take(1));
      check(value === -2 || (value >= 0 && value <= 3));
      let duration = PPQ * (flags & 1 ? 1.5 : 1) / 2 ** value;
      if (flags & 0x20) {
        check(int() === 3);
        duration *= 2 / 3;
      }
      if (flags & 0x10) {
        check(!guitar && i === 0);
        take(1 + 16 + 6);
        string();
        bpm = tempo();
        take(4);
        string();
        string();
      }
      const mask = u8();
      check(!(mask & 0x81) && (mask === 0) === Boolean(flags & 0x40));
      for (let s = 1; s <= 6; s++) {
        if (!(mask & (1 << (7 - s)))) continue;
        const kind = u8();
        check((kind === 0x20 || kind === 0x34) && u8() === 1);
        if (kind === 0x34) u8();
        const pitch = u8();
        check(u8() === 0);
        if (guitar) {
          check(pitch <= 24);
          notes.push({ tick, string: s, fret: pitch });
        } else {
          check(instruments.has(pitch));
          notes.push({ tick, inst: instruments.get(pitch), vel: kind === 0x34 ? 0.4 : 1 });
        }
      }
      check(u8() === 0 && u8() === 0);
      tick += duration;
    }
    check(tick === 4 * PPQ && int() === 0 && u8() === 0);
    return { grid: gridForTicks(notes.map(note => note.tick)), notes };
  }

  let start = 0;
  const bars = Array.from({ length: count }, () => {
    const drums = measure(false);
    const guitar = tracks === 2 ? measure(true) : undefined;
    const bar = { ...drums, guitar, tempo: bpm, start, end: start + 240 / bpm };
    start = bar.end;
    return bar;
  });
  check(pos === bytes.length);
  return { title, bars, tuning };
}

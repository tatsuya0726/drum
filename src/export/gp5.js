// ドラム譜を Guitar Pro 5 形式 (.gp5, v5.10) で書き出す。Guitar Pro 5 以降や TuxGuitar で開ける
import { PPQ } from '../drums.js';

// 楽器 → [MIDI の音番号, 使いたい弦]。ドラムトラックではフレット番号が MIDI の音番号になる
export const DRUMS = {
  crash: [49, 1],
  ride: [51, 1],
  hhc: [42, 2],
  hho: [46, 2],
  tom1: [48, 3],
  tom2: [45, 3],
  snare: [38, 4],
  rim: [37, 4],
  tom3: [43, 5],
  kick: [36, 6],
  hhp: [44, 6],
};

class Writer {
  bytes = [];
  u8(v) {
    this.bytes.push(v & 255);
  }
  i16(v) {
    this.u8(v);
    this.u8(v >> 8);
  }
  i32(v) {
    this.i16(v);
    this.i16(v >> 16);
  }
  zeros(n) {
    for (let i = 0; i < n; i++) this.u8(0);
  }
  /** 長さ(1) + 固定長の文字列 */
  fixed(s, n) {
    const b = latin(s).slice(0, n);
    this.u8(b.length);
    for (let i = 0; i < n; i++) this.u8(b[i] ?? 0);
  }
  /** 長さ+1 (4) + 長さ(1) + 文字列 */
  str(s) {
    const b = latin(s).slice(0, 255);
    this.i32(b.length + 1);
    this.u8(b.length);
    b.forEach((c) => this.u8(c));
  }
}

/** .gp5 の文字は欧文だけなので、日本語などは除く (文字化けを防ぐ) */
function latin(s) {
  return [...String(s ?? '').normalize('NFKC')].map((c) => c.codePointAt(0)).filter((c) => (c >= 32 && c < 127) || (c >= 0xa0 && c < 0x100));
}
const latinText = (s) => String.fromCharCode(...latin(s)).trim();

// 拍の中の長さ (1マス = 16分 または 3連8分) → [音価, 付点, 3連]。音価: 0=4分, 1=8分, 2=16分
const LENGTHS = {
  8: { 1: [3, false], 2: [2, false], 3: [2, true], 4: [1, false], 6: [1, true], 8: [0, false] },
  4: { 1: [2, false], 2: [1, false], 3: [1, true], 4: [0, false] },
  3: { 1: [1, false, 3], 2: [0, false, 3], 3: [0, false] },
};

/** 1小節の音 → 順番に並んだ [長さ, 同時に鳴る音] */
export function barToBeats(bar) {
  const grid = LENGTHS[bar.grid] ? bar.grid : 4;
  if (!bar.notes.length) return [{ value: -2, notes: [] }]; // 全休符
  const slots = new Map();
  for (const n of bar.notes) {
    const i = Math.min(4 * grid - 1, Math.round((n.tick * grid) / PPQ));
    if (!slots.has(i)) slots.set(i, new Map());
    slots.get(i).set(n.string ?? n.inst, n);
  }
  const out = [];
  for (let b = 0; b < 4; b++) {
    let pos = 0;
    while (pos < grid) {
      let next = pos + 1;
      while (next < grid && !slots.has(b * grid + next)) next++;
      while (!LENGTHS[grid][next - pos]) next--;
      const [value, dotted, tuplet] = LENGTHS[grid][next - pos];
      out.push({ value, dotted, tuplet, notes: [...(slots.get(b * grid + pos)?.values() ?? [])] });
      pos = next;
    }
  }
  return out;
}

function writeBeat(w, beat, tempo) {
  const strings = new Map();
  for (const n of [...beat.notes].sort((a, b) => (DRUMS[a.inst]?.[1] ?? 9) - (DRUMS[b.inst]?.[1] ?? 9))) {
    if (n.string) {
      strings.set(n.string, { midi: n.fret, ghost: false });
      continue;
    }
    const d = DRUMS[n.inst];
    if (!d) continue;
    // 1本の弦には1音しか置けないので、ふさがっていたら空いている弦を使う
    const s = [d[1], 1, 2, 3, 4, 5, 6].find((i) => !strings.has(i));
    if (s) strings.set(s, { midi: d[0], ghost: (n.vel ?? 1) < 0.6 });
  }
  const rest = !strings.size;
  w.u8((tempo ? 0x10 : 0) | (beat.dotted ? 1 : 0) | (beat.tuplet ? 0x20 : 0) | (rest ? 0x40 : 0));
  if (rest) w.u8(2);
  w.u8(beat.value);
  if (beat.tuplet) w.i32(beat.tuplet);
  if (tempo) {
    // GP5.10 のミキサー変更。テンポ以外は変更しない。
    w.u8(-1);
    for (const v of [-1, 0, -1, -1]) w.i32(v);
    for (let i = 0; i < 6; i++) w.u8(-1);
    w.str('');
    w.i32(tempo);
    w.zeros(3);
    w.u8(-1);
    w.str('');
    w.str('');
  }
  let mask = 0;
  for (const s of strings.keys()) mask |= 1 << (7 - s);
  w.u8(mask);
  for (const [, n] of [...strings].sort((a, b) => a[0] - b[0])) {
    w.u8(0x20 | (n.ghost ? 0x14 : 0));
    w.u8(1); // ふつうの音
    if (n.ghost) w.u8(3); // 弱く (p)
    w.u8(n.midi);
    w.u8(0);
  }
  w.i16(0);
}

/**
 * @param {{title: string, bpm: number, bars: {grid: number, notes: {tick: number, inst: string, vel?: number}[]}[]}} song 4/4拍子
 * @returns {Uint8Array}
 */
export function writeGp5({ title, bpm, bars, guitar, tuning }) {
  const includeGuitar = !!guitar?.some(bar => bar.notes.length);
  if (includeGuitar && (guitar.length !== bars.length || tuning?.length !== 6)) throw new Error('ギターの小節数または調弦が不正です');
  const w = new Writer();
  w.fixed('FICHIER GUITAR PRO v5.10', 30);
  w.str(latinText(title) || 'Drums');
  for (let i = 0; i < 8; i++) w.str(''); // 副題・作者など
  w.i32(0); // メモ
  // 歌詞
  w.i32(0);
  for (let i = 0; i < 5; i++) {
    w.i32(1);
    w.i32(0);
  }
  // 全体の音量とイコライザー
  w.i32(100);
  w.i32(0);
  w.zeros(11);
  // 用紙 (A4)
  for (const v of [210, 297, 10, 10, 15, 10, 100]) w.i32(v);
  w.u8(0xff);
  w.u8(1);
  for (const s of ['%TITLE%', '%SUBTITLE%', '%ARTIST%', '%ALBUM%', 'Words by %WORDS%', 'Music by %MUSIC%', 'Words & Music by %WORDSMUSIC%', 'Copyright %COPYRIGHT%', 'All Rights Reserved - International Copyright Secured', 'Page %N%/%P%']) w.str(s);
  w.str(''); // テンポの名前
  w.i32(bars[0]?.tempo ?? Math.round(bpm));
  w.u8(0);
  w.u8(0); // 調
  w.i32(0);
  // MIDI チャンネル (10番目 = ドラム)
  for (let c = 0; c < 64; c++) {
    w.i32(c % 16 === 9 ? -1 : 25);
    for (const v of [13, 8, 0, 0, 0, 0]) w.u8(v);
    w.i16(0);
  }
  for (let i = 0; i < 19; i++) w.i16(-1); // コーダなどの記号は無し
  w.i32(0); // リバーブ
  w.i32(bars.length);
  w.i32(includeGuitar ? 2 : 1); // トラック数
  bars.forEach((_, i) => {
    if (i) w.u8(0);
    w.u8(i ? 0 : 0x43); // 最初の小節だけ拍子と調 (ハ長調) を書く
    if (!i) {
      w.u8(4);
      w.u8(4);
      w.i16(0);
      for (let b = 0; b < 4; b++) w.u8(2); // 連桁のまとまり
    }
    w.u8(0);
    w.u8(0);
  });
  w.u8(0); // 5.10 は先頭のトラックだけにこの1バイトがある
  writeTrack(w);
  if (includeGuitar) writeTrack(w, tuning);
  w.u8(0);
  for (let i = 0; i < bars.length; i++) {
    const change = i && bars[i].tempo !== bars[i - 1].tempo ? bars[i].tempo : null;
    writeMeasure(w, bars[i], change);
    if (includeGuitar) writeMeasure(w, guitar[i]);
  }
  return Uint8Array.from(w.bytes);
}

function writeMeasure(w, bar, tempo) {
  const beats = barToBeats(bar);
  w.i32(beats.length);
  beats.forEach((beat, i) => writeBeat(w, beat, i === 0 ? tempo : null));
  w.i32(0); // 2つ目の声部
  w.u8(0);
}

function writeTrack(w, tuning) {
  w.u8(tuning ? 0x88 : 0x09);
  w.fixed(tuning ? 'Guitar Guide' : 'Drums', 40);
  w.i32(6);
  for (let i = 0; i < 7; i++) w.i32(tuning?.[i] ?? 0);
  w.i32(1);
  w.i32(tuning ? 1 : 10);
  w.i32(tuning ? 2 : 10);
  w.i32(tuning ? 24 : 87);
  w.i32(0);
  for (const v of tuning ? [40, 100, 230, 0] : [255, 0, 0, 0]) w.u8(v);
  w.i16(0x03); // タブ譜と五線譜の両方を表示
  w.u8(0);
  w.u8(0);
  w.u8(0);
  w.i32(0);
  w.i32(0);
  w.i32(100);
  w.zeros(12);
  for (const v of [-1, 0, -1, -1]) w.i32(v);
  w.zeros(4);
  w.str('');
  w.str('');
}

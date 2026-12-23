import { it, expect } from 'vitest';
import { CLASSES, pickHits } from '../src/transcribe/adtof.js';
import { analyzeMotion, frameDifference, visualHits, RATE, COLS, ROWS } from '../src/transcribe/motion.js';

const size = COLS * ROWS;
const point = x => ({ x: (x + 0.5) / COLS, y: 0.52 });
function example() {
  const act = new Float32Array(10 * 100 * CLASSES.length);
  const data = new Uint8Array(10 * RATE * size);
  function sound(t, name, strength = 0.9) {
    act[Math.round(t * 100) * CLASSES.length + CLASSES.indexOf(name)] = strength;
  }
  function move(t, x) {
    const start = (Math.round(t * RATE) - 1) * size + 10 * COLS + x;
    data.fill(40, start, start + 2);
  }
  return { act, data, sound, move };
}

it('小さな画像の変化を対応するマスに集計する', () => {
  const prev = new Uint8Array(size * 4 * 16);
  const curr = prev.slice();
  for (let i = 0; i < 4; i++) curr.fill(125, i * COLS * 16, i * COLS * 16 + 16);
  const delta = frameDifference(prev, curr);
  expect(delta[0]).toBe(125);
  expect(delta.slice(1).every(n => n === 0)).toBe(true);
});

it('繰り返し同じ位置で鳴る楽器を推定し、一致した弱い打音だけを補う', () => {
  const { act, data, sound, move } = example();
  for (let i = 0; i < 7; i++) {
    sound(i + 0.5, 'snare');
    move(i + 0.5, 5);
    sound(i + 1, 'kick');
    move(i + 1, 16);
  }
  sound(7.5, 'snare', 0.22);
  move(7.5, 5);
  sound(8, 'snare', 0.22);
  move(8, 16);
  move(8.5, 5);
  const motion = analyzeMotion(data, act);
  expect(motion.zones.snare.x).toBeCloseTo(point(5).x);
  const { hits, stats, matches } = visualHits(act, 0.5, motion);
  expect(hits.snare.map(h => h.time)).toEqual([0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5]);
  expect(stats).toEqual({ added: 1, confirmed: 14, located: 0 });
  expect(matches).toContainEqual({ time: 7.5, key: 'snare' });
  expect(visualHits(act, 0.5, null).hits).toEqual(pickHits(act));
});

it('指定位置でタムとシンバルを区別し、同程度に動くときや画面の切り替わりでは保留する', () => {
  const { act, data, sound, move } = example();
  for (const t of [1, 2, 3, 4]) sound(t, 'tom');
  for (const t of [5, 6]) sound(t, 'cymbal');
  move(1, 3);
  move(2, 10);
  move(3, 3);
  move(3, 10);
  move(4, 3);
  data.fill(60, (4 * RATE + 1) * size, (4 * RATE + 2) * size);
  move(5, 17);
  move(6, 26);
  const points = { tom1: point(3), tom3: point(10), ride: point(17), crash: point(26) };
  const { hits, stats } = visualHits(act, 0.5, analyzeMotion(data, act), points);
  expect(hits.tom.map(h => h.inst)).toEqual(['tom1', 'tom3', undefined, undefined]);
  expect(hits.cymbal.map(h => h.inst)).toEqual(['ride', 'crash']);
  expect(stats.located).toBe(4);
});

it('映像の遅れを補正しても音符の時刻を変えない', () => {
  const { act, data, sound, move } = example();
  sound(1, 'tom');
  move(1.1, 9);
  const motion = analyzeMotion(data, act);
  const points = { tom1: point(9) };
  expect(visualHits(act, 0.5, motion, points).stats.confirmed).toBe(0);
  expect(visualHits(act, 0.5, motion, points, 100).hits.tom[0]).toMatchObject({ time: 1, inst: 'tom1' });
  expect(analyzeMotion(data.slice(1), act)).toBeNull();
});

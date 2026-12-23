import { it, expect } from 'vitest';
import { cameraTracker, STEP } from '../src/transcribe/cameras.js';
import { tomPitches } from '../src/transcribe/tom-pitch.js';
import { makeBars } from '../src/transcribe/score.js';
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
  expect(motion.views[0].zones.snare.x).toBeCloseTo(point(5).x);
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
  const { hits, stats } = visualHits(act, 0.5, analyzeMotion(data, act), [points, points]);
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
  expect(visualHits(act, 0.5, motion, [points]).stats.confirmed).toBe(0);
  expect(visualHits(act, 0.5, motion, [points], 100).hits.tom[0]).toMatchObject({ time: 1, inst: 'tom1' });
  expect(analyzeMotion(data.slice(1), act)).toBeNull();
});

const picture = (band, offset = 0) => Uint8Array.from({ length: size }, (_, i) => (i & band ? 140 : 40) + offset);

it('照明の変化や一瞬の横切りを無視し、同じ構図に戻ると以前の画角を再利用する', () => {
  const camera = cameraTracker();
  const a = picture(8), b = picture(64);
  [a, a, a, picture(8, 50), b, a, b, b, b, a, a, a].forEach((image, i) => camera.add(i * STEP, image));
  expect(camera.posters).toEqual([2 * STEP, 8 * STEP]);
  expect(camera.shots.map(s => [s.view, s.start])).toEqual([[0, 0], [1, 36], [0, 54]]);
});

it('構図が定まらない区間では直前の画角の位置を使わない', () => {
  const camera = cameraTracker();
  [8, 8, 8, 4, 16, 32, 2, 64, 64, 64].forEach((band, i) => camera.add(i * STEP, picture(band)));
  expect(camera.shots.map(s => s.view)).toEqual([0, -1, 1]);
});

it('短いカットを同じ画角ごとに集め、異なる座標の弱いスネアを補い、カット直後の候補を除く', () => {
  const { act, data, sound, move } = example();
  const camera = cameraTracker();
  for (let f = 0; f < 300; f += STEP) camera.add(f, picture(Math.floor(f / 60) % 2 ? 8 : 4));
  for (let i = 0; i < 10; i++) {
    const x = Math.floor(i / 2) % 2 ? 22 : 4;
    sound(i + 0.25, 'kick');
    move(i + 0.25, 13);
    sound(i + 0.5, 'snare', i === 7 || i === 9 ? 0.22 : 0.9);
    move(i + 0.5, x);
  }
  sound(2.01, 'snare', 0.22);
  move(2.01, 22);
  sound(8.8, 'snare', 0.22);
  move(8.8, 22);
  const motion = analyzeMotion(data, act, camera);
  expect(motion.views.map(v => v.ranges.length)).toEqual([3, 2]);
  expect(motion.views.map(v => v.zones.snare.x)).toEqual([point(4).x, point(22).x]);
  const { hits, stats } = visualHits(act, 0.5, motion);
  expect(stats.added).toBe(2);
  expect(hits.snare.map(h => h.time)).toEqual(Array.from({ length: 10 }, (_, i) => i + 0.5));
});

it('カメラごとに手動指定を分け、譜面に反映された小節だけを数える', () => {
  const { act, data, sound, move } = example();
  const camera = cameraTracker();
  for (let f = 0; f < 300; f += STEP) camera.add(f, picture(f >= 120 && f < 240 ? 8 : 4));
  for (const t of [1, 5, 9]) {
    sound(t, 'tom');
    move(t, 8);
  }
  const motion = analyzeMotion(data, act, camera);
  const beats = Array.from({ length: 20 }, (_, i) => i / 2);
  const feat = { harm: new Float32Array(1000), fps: 100 };
  const input = { feat, act, beats, motion };
  const neutral = makeBars({ ...input, points: [{ tom2: point(8) }] }, { downbeat: 0 });
  expect(neutral.stats.changedBars).toEqual([]);
  const score = makeBars({ ...input, points: [{ tom3: point(8) }, { tom1: point(8) }] }, { downbeat: 0 });
  expect(score.stats.changedBars).toEqual([1, 3, 5]);
  expect(score.bars.flatMap(b => b.notes.map(n => n.inst))).toEqual(['tom3', 'tom1', 'tom3']);
});

it('左右が逆になるカメラでも異なる高さと打面の動きが一致したタムを自動分類する', () => {
  const { act, data, sound, move } = example();
  const camera = cameraTracker();
  for (let f = 0; f < 300; f += STEP) camera.add(f, picture(f < 150 ? 8 : 4));
  const samples = new Float32Array(441000);
  for (let i = 0; i < 16; i++) {
    const t = 0.75 + i * 0.5;
    const high = i % 2 === 0;
    const hz = high ? 180 : 105;
    sound(t, 'tom');
    move(t, high === (t < 5) ? 3 : 24);
    for (let k = 0; k < 4410; k++) samples[Math.round(t * 44100) + k] = Math.sin(2 * Math.PI * hz * k / 44100);
  }
  const toms = tomPitches(samples, act);
  expect(toms.tom1).toHaveLength(8);
  const motion = analyzeMotion(data, act, camera, toms);
  const { hits } = visualHits(act, 0.5, motion);
  expect(hits.tom.map(h => h.inst)).toEqual(Array.from({ length: 16 }, (_, i) => i % 2 ? 'tom3' : 'tom1'));
  const silent = analyzeMotion(new Uint8Array(data.length), act, camera, toms);
  expect(visualHits(act, 0.5, silent).stats.located).toBe(0);
});

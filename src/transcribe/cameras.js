// 30 fps の映像を 6 枚おきに比較。画面の明るさ・コントラストの変化を抑え、
// 似た構図に戻ったときは、前のカットで見つけた楽器の位置を再利用する。
export const STEP = 6;
const MAX_VIEWS = 24;
const SIZE = 32 * 20;

export function thumbnail(pixels) {
  const sums = new Uint16Array(SIZE);
  for (let y = 0; y < 80; y++) for (let x = 0; x < 128; x++) {
    const i = (y * 128 + x) * 4;
    sums[(y >> 2) * 32 + (x >> 2)] += 3 * pixels[i] + 6 * pixels[i + 1] + pixels[i + 2];
  }
  return Uint8Array.from(sums, n => Math.round(n / 160));
}

function signature(image) {
  let sum = 0, square = 0;
  for (const v of image) {
    sum += v;
    square += v * v;
  }
  const mean = sum / SIZE;
  const scale = Math.sqrt(Math.max(100, square / SIZE - mean * mean));
  return Float32Array.from(image, v => (v - mean) / scale);
}

function distance(a, b) {
  let d = 0;
  for (let i = 0; i < SIZE; i++) d += Math.min(6, (a[i] - b[i]) ** 2);
  return d / SIZE;
}

export function cameraTracker() {
  const references = [], shots = [], posters = [];
  let current = -1, pending, last = 0, unstable;
  function add(frame, image) {
    const sample = signature(image);
    const previous = last;
    last = frame;
    if (current >= 0 && distance(sample, references[current]) < 0.44) {
      pending = unstable = null;
      return;
    }
    // 構図が変わり続けるパン・ズーム中に直前の位置を使わない。
    unstable ??= { start: frame, previous };
    if (current >= 0 && frame - unstable.start > STEP * 2) {
      shots.push({ ...unstable, view: -1 });
      current = -1;
    }
    // 一瞬の照明・腕の横切りで画角を増やさない。新しい構図が約0.4秒続いたら採用。
    if (!pending || distance(sample, pending.sample) > 0.44) {
      pending = { first: frame, previous, sample, count: 1 };
      return;
    }
    if (++pending.count < 3) return;
    let best = 0.40, view = -1;
    for (let i = 0; i < references.length; i++) {
      const d = (distance(sample, references[i]) + distance(pending.sample, references[i])) / 2;
      if (d < best) { best = d; view = i; }
    }
    let created;
    if (view < 0 && references.length < MAX_VIEWS) {
      view = references.length;
      references.push(sample);
      posters.push(frame);
      created = view;
    }
    if (view !== current) {
      shots.push({ start: pending.first, previous: pending.previous, view });
      current = view;
    }
    pending = unstable = null;
    return created;
  }
  return { add, shots, posters };
}

// カットの境界を低頻度の構図比較から、実際に映像が大きく動いたフレームに寄せる。
// 各フレームの番号は輝度差の添字（0 が 1/30 秒）。未判定区間は -1。
export function mapCameras(base, blocked, cameras) {
  const shots = [];
  if (cameras) {
    for (const shot of cameras.shots) {
      const end = Math.min(base.length, shot.start);
      let start = Math.max(0, end - 1);
      for (let i = shot.previous; i < end; i++) if (base[i] > base[start]) start = i;
      if (start < STEP && !shots.length) start = 0;
      shots.push({ start, view: shot.view });
    }
  } else {
    // 構図データのない入力では強いカットごとに解析し、別の場面に位置を引き継がない。
    shots.push({ start: 0, view: 0 });
    for (let f = 0; f < base.length; f++) {
      if (base[f] !== 255 || f - shots.at(-1).start < 15 || base.length - f < 15) continue;
      shots.push({ start: f, view: shots.length < MAX_VIEWS ? shots.length : -1 });
      while (base[f + 1] === 255) f++;
    }
  }
  const ids = new Int8Array(base.length).fill(-1);
  const views = [];
  for (let i = 0; i < shots.length; i++) {
    const { start, view } = shots[i];
    const end = shots[i + 1]?.start ?? base.length;
    if (start > 0) blocked.fill(1, Math.max(0, start - 4), start + 5);
    if (view < 0 || view >= MAX_VIEWS) continue;
    ids.fill(view, start, end);
    views[view] ??= { id: view, zones: {}, ranges: [] };
    views[view].ranges.push({ start, end });
  }
  return { ids, views };
}

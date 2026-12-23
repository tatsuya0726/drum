import { cameraTracker, STEP, thumbnail } from '../transcribe/cameras.js';
import { COLS, ROWS, RATE, frameDifference } from '../transcribe/motion.js';

// 各画角の見本と前の画像との変化量だけを一時保持。画面上の位置は縦横比に依存しない。
export function motionSampler(duration) {
  const small = document.createElement('canvas');
  small.width = COLS * 4;
  small.height = ROWS * 4;
  const ctx = small.getContext('2d', { willReadFrequently: true });
  const data = new Uint8Array(Math.ceil(Math.min(900, duration) * RATE) * COLS * ROWS);
  const tracker = cameraTracker(), kits = [];
  let previous, last = -1, next = 0, count = 0;
  function add(image, time, width, height, crop) {
    const index = Math.round(time * RATE);
    if (index < 0 || index <= last || index * COLS * ROWS > data.length) return;
    function draw(context, target) {
      if (crop) context.drawImage(image, crop.x, crop.y, width, height, 0, 0, target.width, target.height);
      else context.drawImage(image, 0, 0, target.width, target.height);
    }
    draw(ctx, small);
    const pixels = ctx.getImageData(0, 0, small.width, small.height).data;
    if (previous && index - last <= 3) {
      data.set(frameDifference(previous, pixels), (index - 1) * COLS * ROWS);
      count++;
    }
    previous = pixels;
    last = index;
    if (index >= next) {
      next = (Math.floor(index / STEP) + 1) * STEP;
      const id = tracker.add(index, thumbnail(pixels));
      if (id == null) return;
      const poster = document.createElement('canvas');
      const scale = Math.min(560 / width, 640 / height);
      poster.width = Math.round(width * scale);
      poster.height = Math.round(height * scale);
      draw(poster.getContext('2d'), poster);
      kits[id] = new Promise(resolve => poster.toBlob(resolve, 'image/jpeg', 0.88));
    }
  }
  return {
    add,
    async result() {
      if (count < 15) return null;
      return { data: data.subarray(0, last * COLS * ROWS), cameras: { shots: tracker.shots }, kits: await Promise.all(kits) };
    },
  };
}

// タブ共有は明示的にオンにしたときだけ映像を扱う。録音の一時停止分は差し引く。
export function sampleTab(track, player) {
  const video = document.createElement('video');
  if (!track || !video.requestVideoFrameCallback) return null;
  video.muted = video.playsInline = true;
  video.srcObject = new MediaStream([track]);
  const sampler = motionSampler(900);
  const start = performance.now();
  let pausedAt = null, paused = 0, handle;
  function read() {
    if (pausedAt == null && video.videoWidth) {
      try {
        // このタブの共有では再生枠だけを切り出す。周囲のボタンや余白を画角判定に含めない。
        const rect = player?.getBoundingClientRect();
        const sx = video.videoWidth / innerWidth, sy = video.videoHeight / innerHeight;
        const time = (performance.now() - start - paused) / 1000;
        if (!rect) sampler.add(video, time, video.videoWidth, video.videoHeight);
        else if (rect.width && rect.height) {
          sampler.add(video, time, rect.width * sx, rect.height * sy, { x: rect.left * sx, y: rect.top * sy });
        }
      } catch {
        // 録音は続け、途中までの映像を使う。
        return;
      }
    }
    handle = video.requestVideoFrameCallback(read);
  }
  handle = video.requestVideoFrameCallback(read);
  video.play().catch(() => {});
  return {
    pause(on) {
      if (on && pausedAt == null) pausedAt = performance.now();
      if (!on && pausedAt != null) {
        paused += performance.now() - pausedAt;
        pausedAt = null;
      }
    },
    stop() {
      video.cancelVideoFrameCallback(handle);
      video.srcObject = null;
      return sampler.result();
    },
  };
}

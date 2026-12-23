import { COLS, ROWS, RATE, frameDifference } from '../transcribe/motion.js';

// フレームは残さず、前の画像との変化量だけを保持。画面上の位置は縦横比に依存しない。
export function motionSampler(duration) {
  const small = document.createElement('canvas');
  small.width = COLS * 4;
  small.height = ROWS * 4;
  const ctx = small.getContext('2d', { willReadFrequently: true });
  const data = new Uint8Array(Math.ceil(Math.min(900, duration) * RATE) * COLS * ROWS);
  let previous, last = -1, kit, count = 0;
  function add(image, time, width, height) {
    const index = Math.round(time * RATE);
    if (index < 0 || index <= last || index * COLS * ROWS > data.length) return;
    ctx.drawImage(image, 0, 0, small.width, small.height);
    const pixels = ctx.getImageData(0, 0, small.width, small.height).data;
    if (previous && index - last <= 3) {
      data.set(frameDifference(previous, pixels), (index - 1) * COLS * ROWS);
      count++;
    }
    previous = pixels;
    last = index;
    if (!kit && time >= Math.min(2, duration / 3)) {
      const poster = document.createElement('canvas');
      const scale = Math.min(560 / width, 640 / height);
      poster.width = Math.round(width * scale);
      poster.height = Math.round(height * scale);
      poster.getContext('2d').drawImage(image, 0, 0, poster.width, poster.height);
      kit = new Promise(resolve => poster.toBlob(resolve, 'image/jpeg', 0.88));
    }
  }
  return {
    add,
    async result() {
      if (count < 15) return null;
      return { data: data.subarray(0, last * COLS * ROWS), kit: await kit };
    },
  };
}

// タブ共有は明示的にオンにしたときだけ映像を扱う。録音の一時停止分は差し引く。
export function sampleTab(track) {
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
        sampler.add(video, (performance.now() - start - paused) / 1000, video.videoWidth, video.videoHeight);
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

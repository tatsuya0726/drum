import { sampleTab } from './video-motion.js';
import { youtubeAudio } from './youtube.js';

// 対応する Chrome では、別のタブを誤って選んだときに録音前に止める。
let handle;
export function identifyTab() {
  if (!navigator.mediaDevices?.setCaptureHandleConfig) return;
  try {
    const id = crypto.randomUUID();
    navigator.mediaDevices.setCaptureHandleConfig({ handle: id, permittedOrigins: [location.origin] });
    handle = id;
  } catch {
    // 埋め込み表示などではタブの識別を利用できない。
  }
}

// 共有の映像は録画せず、タブの音声だけを端末内に保持する。
export async function recordTab(onReady, signal, mode = 'other', onMotion = null) {
  const current = mode === 'current';
  const source = mode === 'extension' ? await youtubeAudio(signal) : null;
  const stream = source?.stream ?? await navigator.mediaDevices.getDisplayMedia({
    video: { displaySurface: 'browser' }, audio: { suppressLocalAudioPlayback: false }, systemAudio: 'exclude',
    surfaceSwitching: 'exclude',
    preferCurrentTab: current, selfBrowserSurface: current ? 'include' : 'exclude',
  });
  try {
    if (signal.aborted) return;
    const [video] = stream.getVideoTracks();
    const [audio] = stream.getAudioTracks();
    if (!audio || (!source && video?.getSettings().displaySurface !== 'browser')) {
      if (current) throw new Error('このタブを選び、音声の共有をオンにしてください');
      throw new Error('YouTube のタブを選び、タブの音声も共有してください');
    }
    if (current && handle && video.getCaptureHandle && video.getCaptureHandle()?.handle !== handle) {
      throw new Error('共有先にこのアプリのタブを選んでください');
    }
    const recorder = new MediaRecorder(new MediaStream([audio]));
    const chunks = [];
    const stop = () => {
      if (recorder.state !== 'inactive') recorder.stop();
    };
    let sampler;
    const pause = paused => {
      sampler?.pause(paused);
      if (paused && recorder.state === 'recording') recorder.pause();
      if (!paused && recorder.state === 'paused') recorder.resume();
    };
    const done = new Promise((resolve, reject) => {
      recorder.ondataavailable = e => chunks.push(e.data);
      recorder.onerror = () => reject(new Error('録音できませんでした'));
      recorder.onstop = resolve;
    });
    if (video) video.onended = stop;
    audio.onended = stop;
    signal.addEventListener('abort', stop, { once: true });
    recorder.start();
    if (onMotion) {
      try {
        sampler = sampleTab(video, current ? document.getElementById('si-youtube-frame') : null);
      } catch { /* 映像非対応なら録音だけ続ける */ }
    }
    const timer = setTimeout(stop, 895000);
    try {
      onReady({ stop, pause });
      source?.play().catch(() => {
        if (recorder.state === 'recording') onReady({ stop, pause, manual: true });
      });
      await done;
    } finally {
      clearTimeout(timer);
      if (sampler) {
        try { onMotion(await sampler.stop()); } catch { onMotion(null); }
      }
      signal.removeEventListener('abort', stop);
    }
    if (!signal.aborted) return new File(chunks, source?.title || 'YouTube', { type: recorder.mimeType });
  } finally {
    source?.close();
    stream.getTracks().forEach(track => track.stop());
  }
}

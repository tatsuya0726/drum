import { youtubeAudio } from './youtube.js';
// 共有の映像は録画せず、タブの音声だけを端末内に保持する。
export async function recordTab(onReady, signal, mode = 'other') {
  const current = mode === 'current';
  const source = mode === 'extension' ? await youtubeAudio(signal) : null;
  const stream = source?.stream ?? await navigator.mediaDevices.getDisplayMedia({
    video: { displaySurface: 'browser' }, audio: { suppressLocalAudioPlayback: false }, systemAudio: 'exclude',
    preferCurrentTab: current, selfBrowserSurface: current ? 'include' : 'exclude',
  });
  try {
    if (signal.aborted) return;
    const [video] = stream.getVideoTracks();
    const [audio] = stream.getAudioTracks();
    if (!audio || (!source && video.getSettings().displaySurface !== 'browser')) {
      if (current) throw new Error('このタブを選び、音声の共有をオンにしてください');
      throw new Error('YouTube のタブを選び、タブの音声も共有してください');
    }
    const recorder = new MediaRecorder(new MediaStream([audio]));
    const chunks = [];
    const stop = () => {
      if (recorder.state !== 'inactive') recorder.stop();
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
    const timer = setTimeout(stop, 895000);
    try {
      onReady(stop);
      source?.play().catch(() => {
        if (recorder.state === 'recording') onReady(stop, true);
      });
      await done;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
    }
    if (!signal.aborted) return new File(chunks, source ? (source.title || 'YouTube') + '.weba' : 'YouTube', { type: recorder.mimeType });
  } finally {
    source?.close();
    stream.getTracks().forEach(track => track.stop());
  }
}

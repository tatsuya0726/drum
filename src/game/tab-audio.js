// 共有の映像は録画せず、タブの音声だけを端末内に保持する。
export async function recordTab(onReady, signal) {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { displaySurface: 'browser' }, audio: true, selfBrowserSurface: 'exclude', systemAudio: 'exclude',
  });
  try {
    if (signal.aborted) return;
    const [video] = stream.getVideoTracks();
    const [audio] = stream.getAudioTracks();
    if (!audio || video.getSettings().displaySurface !== 'browser') {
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
    video.onended = audio.onended = stop;
    signal.addEventListener('abort', stop, { once: true });
    recorder.start();
    const timer = setTimeout(stop, 895000);
    try {
      onReady(stop);
      await done;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
    }
    if (!signal.aborted) return new File(chunks, 'YouTube', { type: recorder.mimeType });
  } finally {
    stream.getTracks().forEach(track => track.stop());
  }
}

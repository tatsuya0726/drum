function request(action) {
  return new Promise((resolve, reject) => {
    const event = 'drum-' + action;
    const timer = setTimeout(() => finish(), 8000);
    function finish(e) {
      clearTimeout(timer);
      window.removeEventListener(event + '-result', finish);
      if (!e?.detail || e.detail.error) reject(new Error('YouTube の動画を開き、拡張機能を押し直してください'));
      else resolve(e.detail);
    }
    window.addEventListener(event + '-result', finish);
    window.dispatchEvent(new Event(event));
  });
}

export async function youtubeAudio(signal) {
  // タブ音声の取り込み中は Chrome が元の出力を止めるので、ここで鳴らす。
  const ctx = new AudioContext();
  let stream;
  function close() {
    stream?.getTracks().forEach(track => track.stop());
    if (ctx.state !== 'closed') ctx.close();
  }
  try {
    const { id, title } = await request('start');
    signal.throwIfAborted();
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: id } },
      video: false,
    });
    signal.throwIfAborted();
    ctx.createMediaStreamSource(stream).connect(ctx.destination);
    return { stream, title, close, play: () => request('play') };
  } catch (err) {
    close();
    throw err;
  }
}

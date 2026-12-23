// PC 版の画面と同じ場所だけに接続する。接続キーは公開サイトに送らない。
const local = typeof document !== 'undefined' && !!document.querySelector('meta[name="drum-pc"]');
let key = '';

async function request(action, body = {}, signal) {
  const res = await fetch('/pc/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new Error('PC 版を開き直してください。スマホでは新しい QR コードを読み取ってください。');
  return res;
}

export async function connectPC() {
  if (!local) return null;
  const match = /^#pc=([\w-]{43})$/.exec(location.hash);
  if (match) {
    key = match[1];
    history.replaceState(null, '', location.pathname);
    sessionStorage.setItem('drum-pc', key);
  } else {
    key = sessionStorage.getItem('drum-pc');
  }
  const info = await (await request('info')).json();
  if (info.wifi) info.qr = URL.createObjectURL(await (await request('qr')).blob());
  return info;
}

export async function fetchSong(src, split, signal, progress, visual = false) {
  const url = new URL(src);
  const id = url.pathname.split('/').pop();
  const start = Number(url.searchParams.get('start'));
  if (start >= 900) throw new Error('開始位置は15分より前にしてください。');
  const started = await (await request('start', { id, start, split, visual })).json();
  if (started.error) throw new Error(started.error);
  const job = started.job;
  const cancel = () => request('cancel', { job }).catch(() => {});
  if (signal.aborted) return cancel();
  signal.addEventListener('abort', cancel, { once: true });
  try {
    while (!signal.aborted) {
      const res = await request('result', { job }, signal);
      if (res.headers.get('Content-Type') === 'application/zip') {
        progress('音声を読み込んでいます…');
        const { unzipSync, strFromU8 } = await import('fflate');
        const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
        const { title } = JSON.parse(strFromU8(files['meta.json']));
        const audio = name => new File([files[name]], name, { type: 'audio/mpeg' });
        const result = { title, mix: audio('mix.mp3') };
        if (visual) {
          result.motion = files['motion.bin'] ?? null;
          if (files['cameras.json']) {
            result.cameras = JSON.parse(strFromU8(files['cameras.json']));
            result.kits = result.cameras.posters.map((_, i) => {
              const image = files['kit-' + i + '.jpg'];
              return image ? new Blob([image], { type: 'image/jpeg' }) : null;
            });
          }
        }
        if (files['drums.mp3']) {
          result.drums = audio('drums.mp3');
          if (files['guitar.mp3']) result.guitar = audio('guitar.mp3');
          result.backing = audio('backing.mp3');
        }
        return result;
      }
      const state = await res.json();
      if (state.error) throw new Error(state.error);
      progress(state.status);
      await new Promise(resolve => setTimeout(resolve, 1200));
    }
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}

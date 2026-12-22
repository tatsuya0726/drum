// 公式 IFrame API はユーザーが動画を開いたときだけ読み込む。
let api;
function loadApi() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  api ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    window.onYouTubeIframeAPIReady = () => resolve(window.YT);
    script.onerror = () => {
      api = null;
      script.remove();
      reject(new Error('YouTube の自動再生を準備できませんでした'));
    };
    document.head.append(script);
  });
  return api;
}

export function embedPlayer(container, src) {
  const frame = document.createElement('iframe');
  const url = new URL(src);
  url.searchParams.set('enablejsapi', '1');
  url.searchParams.set('origin', location.origin);
  frame.id = 'si-youtube-frame';
  frame.src = url.href;
  frame.title = 'YouTube 動画';
  frame.referrerPolicy = 'strict-origin-when-cross-origin';
  frame.allow = 'autoplay; encrypted-media; picture-in-picture';
  container.replaceChildren(frame);

  let player, ready = false, failed = false, closed = false;
  let session, timeout, playing = false;
  const manual = () => {
    if (closed || playing) return;
    // 自動再生だけが拒否された場合は再生イベントまで待つ。
    // API 自体が利用できない場合は手動で開始・終了できるようにする。
    session?.pause(ready);
    session?.status('動画の再生ボタンを押してください。自動停止しない場合は「録音を終えて譜面を作る」を押してください。');
  };
  function begin() {
    if (!session || closed) return;
    if (failed) {
      session.error();
      return;
    }
    if (!ready) return;
    session.pause(false);
    try {
      player.playVideo();
      if (player.getPlayerState() === 1) stateChanged(1);
    } catch {
      ready = false;
      manual();
    }
  }
  function stateChanged(state) {
    if (!session || closed) return;
    if (state === 1) {
      clearTimeout(timeout);
      playing = true;
      session.pause(false);
      session.status('録音中です。動画の終了後に音声を保存し、譜面を作ります。');
    } else if (state === 0 && playing) {
      session.stop();
    } else if (state === 2 && playing) {
      session.pause(true);
      session.status('一時停止中です。動画を再生すると録音を再開します。');
    }
  }
  loadApi().then(YT => {
    if (closed) return;
    player = new YT.Player(frame, {
      host: url.origin,
      events: {
        onReady() { ready = true; begin(); },
        onStateChange: e => stateChanged(e.data),
        onAutoplayBlocked: manual,
        onError() {
          failed = true;
          if (playing) session?.stop();
          else session?.error();
        },
      },
    });
  }).catch(manual);
  return {
    start(controls) {
      session = controls;
      session.pause(true);
      session.status('YouTube の再生を準備しています…');
      timeout = setTimeout(manual, 8000);
      begin();
    },
    title() {
      return player?.getVideoData?.()?.title || 'YouTube';
    },
    destroy() {
      closed = true;
      session = null;
      clearTimeout(timeout);
      player?.destroy();
      container.replaceChildren();
    },
  };
}

// 拡張機能から開いた採譜画面だけで、音声の利用に必要な一時 ID を渡す。
if (location.hash === '#youtube-tab') {
  for (const action of ['start', 'play']) {
    window.addEventListener('drum-' + action, async () => {
      let detail;
      try {
        detail = await chrome.runtime.sendMessage(action);
      } catch {
        detail = { error: true };
      }
      window.dispatchEvent(new CustomEvent('drum-' + action + '-result', { detail }));
    });
  }
}

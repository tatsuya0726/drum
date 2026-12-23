import { youtubeEmbed } from './youtube-link.js';
import { download } from './capture-library.js';

// PC には動画 ID・開始秒・映像解析の有無だけを伝える。元の共有リンクの追跡用パラメータは含めない。
export function requestUrl(value, visual = false) {
  const src = youtubeEmbed(value);
  if (!src) throw new Error('YouTube の動画リンクを確認してください。');
  const url = new URL(src);
  const start = Number(url.searchParams.get('start'));
  if (start >= 900) throw new Error('開始位置は15分より前にしてください。');
  return 'https://www.youtube.com/watch?v=' + url.pathname.split('/').pop() + '&t=' + start + (visual ? '&visual=1' : '');
}

export function initRemoteRequest({ fromRequest, close }) {
  const $ = id => document.getElementById(id);
  const status = $('rq-status');
  const field = $('rq-url');
  const supported = !!navigator.canShare?.({ files: [new File(['test'], 'drum.txt', { type: 'text/plain' })] });
  $('rq-share').classList.toggle('hidden', !supported);
  $('rq-download').classList.toggle('btn-accent', !supported);
  if (!$('gp-drive').classList.contains('hidden')) {
    $('rq-drive').href = $('gp-drive').href;
    $('rq-drive').classList.remove('hidden');
  }
  let ticket;
  field.oninput = () => {
    ticket = null;
    status.textContent = '';
  };
  $('rq-visual').onchange = field.oninput;
  $('rq-new').onclick = () => {
    field.value = '';
    field.oninput();
    field.focus();
  };
  $('rq-form').onsubmit = async event => {
    event.preventDefault();
    try {
      const url = requestUrl(field.value, $('rq-visual').checked);
      if (!ticket || ticket.url !== url) {
        const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), n => n.toString(16).padStart(2, '0')).join('');
        const file = new File([url + '\n'], 'drum-' + id + '.txt', { type: 'text/plain' });
        ticket = { url, id, file };
      }
      const { id, file } = ticket;
      const share = supported && event.submitter !== $('rq-download');
      if (share) await navigator.share({ files: [file] });
      else download(file, file.name);
      status.textContent = (share ? '「楽譜」に保存されると依頼が届きます。' :
        'ダウンロードした ' + file.name + ' を「楽譜」に入れてください。') +
        ' 受付番号 ' + id + '。PC が受け付けると「採譜状況」に同じ番号のファイルができます。';
    } catch (err) {
      if (err.name === 'AbortError') return;
      status.textContent = err.name === 'Error' ? err.message : '共有できませんでした。「依頼をダウンロード」をお試しください。';
    }
  };
  $('rq-practice').onclick = () => {
    close();
    $('gp-open').click();
  };
  if (fromRequest) {
    $('si-video').click();
    $('rq-panel').open = true;
  }
}

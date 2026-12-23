import { listCaptures, loadSong, deleteSong } from './songs.js';

export function download(blob, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_');
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

export function audioName(title, type) {
  const extension = type.includes('mpeg') ? 'mp3' : type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
  return title + '.' + extension;
}

export function newCapture(file, title) {
  return {
    id: 'yt:' + Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join(''),
    created: Date.now(),
    title: title.trim().slice(0, 120) || 'YouTube',
    blob: file,
  };
}

export function initCaptures(container, analyze, toast, practice) {
  async function refresh() {
    container.replaceChildren();
    container.classList.add('hidden');
    try {
      const rows = await listCaptures();
      if (!rows.length) return;
      const label = document.createElement('h3');
      label.textContent = 'この端末に保存した音声と譜面';
      container.replaceChildren(label);
      for (const row of rows) {
        const item = document.createElement('section');
        const name = document.createElement('strong');
        name.textContent = row.title;
        const date = document.createElement('div');
        date.className = 'note';
        date.textContent = new Date(row.created).toLocaleString('ja-JP');
        const actions = document.createElement('div');
        actions.className = 'si-btns';
        function button(text, run) {
          const b = document.createElement('button');
          b.className = 'btn small';
          b.textContent = text;
          b.onclick = async () => {
            b.disabled = true;
            try {
              const entry = await loadSong(row.id);
              if (!entry) return refresh();
              await run(entry);
            } catch {
              toast('保存したデータを操作できませんでした', 4000);
            } finally {
              b.disabled = false;
            }
          };
          actions.append(b);
        }
        if (row.scored && practice) button('練習', practice);
        if (row.scored) button('譜面 .gp5', entry => download(entry.gp5, entry.title + '.gp5'));
        button('音声を保存', entry => download(entry.blob, audioName(entry.title, entry.blob.type)));
        if (row.drums) button('ドラムを保存', entry => download(entry.drums, entry.title + '-drums.mp3'));
        button('音声だけで再採譜', analyze);
        button('削除', async () => {
          if (!confirm('「' + row.title + '」の音声と譜面をアプリから削除しますか？')) return;
          await deleteSong(row.id);
          await refresh();
        });
        item.append(name, date, actions);
        container.append(item);
      }
      container.classList.remove('hidden');
    } catch {
      container.textContent = '端末の保存データを読み込めませんでした。';
      container.classList.remove('hidden');
    }
  }
  return refresh;
}

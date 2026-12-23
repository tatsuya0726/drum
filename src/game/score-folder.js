// Google ドライブは PC の同期フォルダ経由で使う。公開サイトに認証情報は置かない。
import { saveSong, loadSong, deleteSong } from './songs.js';

const KEY = 'settings:gp5-directory';
const LINK = 'drum-practice:drive-folder';
const mode = { mode: 'readwrite' };

export function scoreFileName(title) {
  const base = title.replace(/\.gp5$/i, '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .trim().replace(/^[. ]+|[. ]+$/g, '');
  const safe = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])([.]|$)/i.test(base) ? '_' + base : base;
  return [...safe].slice(0, 60).join('') || 'drums';
}

export async function writeScoreFile(folder, title, blob) {
  const base = scoreFileName(title);
  for (let i = 1; i <= 100; i++) {
    const name = base + (i === 1 ? '' : ' (' + i + ')') + '.gp5';
    try {
      const existing = await (await folder.getFileHandle(name)).getFile();
      if (existing.size === blob.size) {
        const a = new Uint8Array(await existing.arrayBuffer());
        const b = new Uint8Array(await blob.arrayBuffer());
        if (a.every((value, j) => b[j] === value)) return name;
      }
      continue;
    } catch (e) {
      if (e.name !== 'NotFoundError') throw e;
    }
    const file = await folder.getFileHandle(name, { create: true });
    if ((await file.getFile()).size) continue;
    const stream = await file.createWritable();
    try {
      await stream.write(blob);
      await stream.close();
    } catch (e) {
      await stream.abort().catch(() => {});
      throw e;
    }
    return name;
  }
  throw new Error('同名の譜面が多すぎます');
}

export function initScoreFolder(toast) {
  const $ = id => document.getElementById(id);
  const supported = typeof window.showDirectoryPicker === 'function';
  let folder = null, queue = Promise.resolve();
  const hash = location.hash.match(/^#(drive|request)=([\w-]{10,100})$/);
  const fromRequest = location.hash === '#request' || hash?.[1] === 'request';
  let link = hash?.[2];
  try {
    if (link) localStorage.setItem(LINK, link);
    else link = localStorage.getItem(LINK);
  } catch { /* この画面だけで使う */ }
  if (hash) history.replaceState(null, '', location.pathname + location.search + (fromRequest ? '#request' : ''));
  if (link && /^[\w-]{10,100}$/.test(link)) {
    $('gp-drive').href = 'https://drive.google.com/drive/folders/' + link;
    $('gp-drive').classList.remove('hidden');
  }
  function show() {
    $('si-folder-status').textContent = '';
    for (const el of document.querySelectorAll('[data-choose-folder]')) {
      el.classList.toggle('hidden', !supported);
      el.textContent = folder ? '保存先を変更' : '自動保存先を選ぶ';
    }
    for (const el of document.querySelectorAll('[data-folder-name]')) {
      el.textContent = folder ? '保存先「' + folder.name + '」 · 採譜後に .gp5 を自動保存' :
        supported ? 'Google ドライブの同期フォルダ「楽譜」を選ぶと、譜面だけを自動保存します。' :
        'スマホでは採譜後に「共有」またはダウンロードから Google ドライブの「楽譜」に保存できます。';
    }
    $('gp-disconnect').classList.toggle('hidden', !folder);
    $('si-download-score').classList.toggle('hidden', !folder);
    $('si-save').textContent = folder ? '保存先に書き出す (.gp5)' : 'Guitar Pro 用 (.gp5) に保存';
  }
  show();
  const ready = supported ? loadSong(KEY).then(row => {
    if (row?.handle) folder = row.handle;
    show();
  }).catch(() => {}) : Promise.resolve();
  for (const el of document.querySelectorAll('[data-choose-folder]')) {
    el.onclick = async () => {
      try {
        const picked = await window.showDirectoryPicker({ ...mode, id: 'score-folder' });
        await ready;
        folder = picked;
        show();
        await saveSong({ id: KEY, handle: picked });
        toast('保存先を「' + picked.name + '」に設定しました', 3500);
      } catch (e) {
        if (e.name !== 'AbortError') toast('保存先を記憶できませんでした。フォルダの権限を確認してください。', 4500);
      }
    };
  }
  $('gp-disconnect').onclick = async () => {
    folder = null;
    show();
    try { await deleteSong(KEY); } catch { toast('解除を記憶できませんでした'); }
  };
  async function save(blob, title, manual = false) {
    await ready;
    const dir = folder;
    if (!dir) return null;
    if (await dir.queryPermission(mode) !== 'granted' &&
        (!manual || await dir.requestPermission(mode) !== 'granted')) {
      throw new Error('保存先の許可が必要です。「保存先に書き出す」を押してください。');
    }
    const write = () => writeScoreFile(dir, title, blob);
    const result = queue.then(write, write);
    queue = result.catch(() => {});
    const name = await result;
    return '「' + dir.name + '」に ' + name + ' を保存しました。';
  }
  return { save, fromLink: hash?.[1] === 'drive', fromRequest };
}

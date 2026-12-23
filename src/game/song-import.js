import { initKitView } from './kit-view.js';
import { initRemoteRequest } from './remote-request.js';
import { scoreFileName } from './score-folder.js';
import { renderGuitarTab } from './guitar-tab.js';
import { suggestTuning, TUNINGS } from '../transcribe/guitar.js';
import { fixedBeats } from '../transcribe/tempo.js';
import { connectPC, fetchSong } from './pc-import.js';
import { youtubeEmbed } from './youtube-link.js';
import { audioName, download, initCaptures, newCapture } from './capture-library.js';
import { saveSong, attachScore } from './songs.js';
import { embedPlayer } from './youtube-player.js';
import { identifyTab, recordTab } from './tab-audio.js';
// 曲のファイルからドラム譜を作る画面: 読み込み → 解析 (別スレッド) → テンポや小節の頭を確かめる → Guitar Pro 形式で保存
import { FPS, SR, barsBpm, estimateTempo, trackBeats } from '../transcribe/core.js';
import { AI_SR } from '../transcribe/adtof.js';
import { autoTempo, makeBars } from '../transcribe/score.js';
import { writeGp5 } from '../export/gp5.js';

const $ = (id) => document.getElementById(id);
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** 曲のファイル → モノラル (テンポ用の 22050Hz と、AI 用の 44100Hz) */
async function decodeToMono(file, drums, guitar) {
  const data = await file.arrayBuffer();
  const Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const decoded = await new Off(1, 1, AI_SR).decodeAudioData(data);
  if (decoded.duration > 15 * 60) throw new Error('15分より長い曲は読み込めません');
  const render = async (rate, buffer) => {
    const off = new Off(1, Math.ceil(buffer.duration * rate), rate);
    const src = off.createBufferSource();
    src.buffer = buffer;
    src.connect(off.destination); // ステレオはここで 1チャンネルにまとまる
    src.start();
    return (await off.startRendering()).getChannelData(0);
  };
  // テンポは原曲から求め、ドラムとギターの採譜には分離した音を優先する。
  const mono = await render(SR, decoded);
  const hits = drums ? await new Off(1, 1, AI_SR).decodeAudioData(await drums.arrayBuffer()) : decoded;
  const mono44 = await render(AI_SR, hits);
  const guitarMono = guitar ? await render(SR, await new Off(1, 1, SR).decodeAudioData(await guitar.arrayBuffer())) : null;
  return { mono, mono44, guitarMono };
}

function analyzeInWorker({ mono, mono44, guitarMono, visual }, onProgress, signal) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('../transcribe/worker.js', import.meta.url), { type: 'module' });
    signal.addEventListener('abort', () => {
      w.terminate();
      reject(signal.reason);
    }, { once: true });
    w.onmessage = (e) => {
      if (e.data.type === 'progress') onProgress(e.data.p, e.data.guitar);
      else {
        w.terminate();
        if (e.data.type === 'done') resolve(e.data);
        else reject(new Error(e.data.message));
      }
    };
    w.onerror = (e) => {
      w.terminate();
      reject(new Error(e.message || '解析できませんでした'));
    };
    const modelUrl = new URL('models/adtof/adtof.onnx', document.baseURI).href;
    const guitarUrl = new URL('models/basic-pitch/nmp.onnx', document.baseURI).href;
    const buffers = [mono.buffer, mono44.buffer];
    if (guitarMono) buffers.push(guitarMono.buffer);
    w.postMessage({ mono, mono44, modelUrl, guitarUrl, guitarMono, visual }, buffers);
  });
}

// ドラムが休みの区間も残し、GP5 の小節番号とギター TAB をそろえる。
export function splitPhrases(bars, len) {
  const out = [];
  for (let i = 0; i < bars.length;) {
    let end = i + 1;
    while (end < bars.length && end < i + len && bars[end].tempo === bars[i].tempo) end++;
    const chunk = bars.slice(i, end);
    out.push({ from: i + 1, to: end, bars: chunk });
    i = end;
  }
  return out;
}

export { trimBars } from '../transcribe/score.js';

const PREVIEW_BARS = 4;

export function initSongImport({ player, toast, renderScore, scoreFolder, practiceScore }) {
  const st = { file: null, feat: null, act: null, bpm: 120, beats: [], shift: 0, sens: 0.5, phrases: [], view: 0, auditing: false };
  const dlg = $('songimp');

  identifyTab();
  let video, pc, analysis, visualScan;
  const kit = initKitView(recompute, bar => {
    const i = st.phrases.findIndex(ph => ph.from <= bar && bar <= ph.to);
    if (i >= 0) {
      showPreview(i);
      $('si-prev-label').scrollIntoView({ block: 'center' });
    }
  });
  $('kit-skip').onclick = () => visualScan?.abort();
  for (const name of Object.keys(TUNINGS)) $('si-tuning').add(new Option(name, name));
  const canShare = !!(navigator.mediaDevices?.getDisplayMedia && window.MediaRecorder);
  function showModes() {
    $('si-share').classList.toggle('hidden', !pc && !canShare);
    $('si-unsupported').classList.toggle('hidden', !!pc || canShare);
    $('si-other').classList.toggle('hidden', !canShare);
    $('si-share-tip').classList.toggle('hidden', !!pc);
    $('si-connected').classList.toggle('hidden', !pc);
    $('si-setup').classList.toggle('hidden', !!pc);
    $('si-split-row').classList.toggle('hidden', !pc?.split);
    $('si-split-help').classList.toggle('hidden', !pc || pc.split);
  }
  connectPC().then(info => {
    if (!info) return;
    pc = info;
    if (pc.qr) {
      $('si-pair').querySelector('img').src = pc.qr;
      $('si-pair').classList.remove('hidden');
      $('si-pair').open = true;
    }
    $('si-video').click();
  }).catch(() => {
    $('si-video').click();
    $('si-warning').textContent = 'PC 版を起動し直して、新しいリンクまたは QR コードから開いてください。';
  });
  const refreshCaptures = initCaptures($('si-library'), entry => {
    if (!$('si-source').classList.contains('hidden')) return importSong(entry.blob, entry);
  }, toast, entry => practiceScore(entry.gp5, entry.title, close));

  function open() {
    dlg.classList.remove('hidden');
    document.body.classList.add('modal-open');
  }
  function clearVideo() {
    video?.destroy();
    video = null;
    $('si-embedded').classList.add('hidden');
  }
  $('si-link').onsubmit = e => {
    e.preventDefault();
    const src = youtubeEmbed($('si-url').value);
    if (!src) {
      $('si-warning').textContent = 'YouTube の動画リンクを確認してください';
      return;
    }
    if (pc) {
      importFromPC(src);
      return;
    }
    video = embedPlayer($('si-player'), src);
    $('si-source').classList.add('hidden');
    $('si-embedded').classList.remove('hidden');
    $('si-controls').classList.remove('hidden');
    $('si-current-error').textContent = '';
    $('si-warning').textContent = '';
    dlg.scrollTop = 0;
    startRecording('current');
  };
  $('si-back').onclick = () => {
    clearVideo();
    $('si-source').classList.remove('hidden');
  };
  let capture;
  function close() {
    capture?.abort();
    analysis?.abort();
    visualScan?.abort();
    kit.reset();
    $('kit-skip').classList.add('hidden');
    clearVideo();
    $('si-stop').classList.add('hidden');
    $('si-source').classList.add('hidden');
    stopAudition();
    dlg.classList.add('hidden');
    document.body.classList.remove('modal-open');
    st.feat = null;
    st.act = null;
    st.file = null;
    st.entry = null;
    st.guitarEvents = null;
    $('si-stored').classList.add('hidden');
    st.buffer = null;
  }
  $('si-close').addEventListener('click', close);

  $('si-video').onclick = () => {
    refreshCaptures();
    $('si-file').textContent = '';
    $('si-warning').textContent = '';
    $('si-result').classList.add('hidden');
    $('si-progress').classList.add('hidden');
    $('si-source').classList.remove('hidden');
    showModes();
    open();
  };
  $('si-pick').onclick = () => $('song-input').click();
  initRemoteRequest({ fromRequest: scoreFolder.fromRequest, close });
  const direct = location.hash === '#youtube-tab';
  if (direct || location.hash === '#youtube-help') {
    $('si-video').click();
    if (direct) {
      $('si-direct').classList.remove('hidden');
      $('si-share').classList.add('hidden');
    } else {
      $('si-warning').textContent = 'YouTube で動画を開いてから拡張機能を押してください';
    }
  }
  $('si-direct').onclick = () => startRecording('extension');
  $('si-record').onclick = () => startRecording('other');
  $('si-current').onclick = () => startRecording('current');
  async function startRecording(mode) {
    const current = mode === 'current';
    if (current) $('si-controls').classList.add('hidden');
    capture = new AbortController();
    const { signal } = capture;
    $('si-source').classList.add('hidden');
    let playbackError = false;
    const status = text => {
      if (!signal.aborted) $('si-file').textContent = text;
    };
    try {
      const captureMotion = mode !== 'extension' && $('si-visual').checked;
      let visual = captureMotion ? null : undefined;
      const file = await recordTab(({ stop, pause, manual }) => {
        $('si-stop').onclick = stop;
        $('si-stop').classList.remove('hidden');
        if (current) {
          video.start({ stop, pause, status, error: () => { playbackError = true; stop(); } });
        } else {
          status(mode === 'extension' && !manual
            ? '録音中です。曲が終わったら上のボタンを押してください。約15分で自動停止します。'
            : '録音中… YouTube を再生してください。約15分で自動停止します。');
        }
      }, signal, mode, captureMotion ? data => { visual = data; } : null);
      if (!file || signal.aborted) return;
      if (playbackError || !file.size) {
        clearVideo();
        $('si-source').classList.remove('hidden');
        status('');
        $('si-warning').textContent = playbackError
          ? '再生できませんでした。「アプリ内で再生できないとき」から別タブで録音できます。'
          : '音声が録音されませんでした。音声を共有してやり直してください。';
        return;
      }
      const entry = newCapture(file, video?.title() || file.name);
      clearVideo();
      $('si-direct').classList.add('hidden');
      $('si-stop').classList.add('hidden');
      await saveAndAnalyze(entry, current, signal, visual);
    } catch (err) {
      if (signal.aborted) return;
      if (current && !$('si-stop').classList.contains('hidden')) {
        clearVideo();
        $('si-source').classList.remove('hidden');
        $('si-warning').textContent = '録音できませんでした。もう一度試してください。';
        status('');
        return;
      }
      $('si-file').textContent = '';
      $(current ? 'si-controls' : 'si-source').classList.remove('hidden');
      $(current ? 'si-current-error' : 'si-warning').textContent = err instanceof DOMException ? '共有を開始できませんでした' : err.message;
    } finally {
      if (!signal.aborted) $('si-stop').classList.add('hidden');
    }
  }

  async function importFromPC(src) {
    capture = new AbortController();
    const { signal } = capture;
    const split = pc.split && $('si-split').checked;
    $('si-source').classList.add('hidden');
    $('si-progress').classList.remove('hidden');
    setProgress(0, 'PC に接続しています…');
    dlg.scrollTop = 0;
    try {
      const useVideo = $('si-visual').checked;
      const result = await fetchSong(src, split, signal, text => setProgress(0, text), useVideo);
      if (signal.aborted) return;
      const entry = newCapture(result.mix, result.title);
      if (result.drums) {
        entry.drums = result.drums;
        entry.backing = result.backing;
        entry.guitar = result.guitar;
      }
      if (split && !entry.drums) entry.splitFailed = true;
      await saveAndAnalyze(entry, true, signal, useVideo ? { data: result.motion, cameras: result.cameras, kits: result.kits } : undefined);
    } catch (err) {
      if (signal.aborted) return;
      $('si-progress').classList.add('hidden');
      $('si-source').classList.remove('hidden');
      $('si-warning').textContent = err instanceof TypeError
        ? 'PC と接続できません。PC 版が起動中か、同じ Wi-Fi かを確認してください。' : err.message;
    }
  }

  async function saveAndAnalyze(entry, autoDownload, signal, visual) {
    $('si-file').textContent = '音声を端末に保存しています…';
    try {
      await saveSong(entry);
    } catch {
      entry.unsaved = true;
    }
    if (signal.aborted) return;
    if (autoDownload && $('si-download').checked) {
      try {
        download(entry.blob, audioName(entry.title, entry.blob.type));
      } catch {
        toast('音声は「音声を保存」から取り出してください', 4000);
      }
    }
    await importSong(entry.blob, entry, visual);
  }

  $('song-input').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) importSong(file);
  });

  $('si-drums').onclick = () => {
    if (st.entry?.drums) download(st.entry.drums, st.entry.title + '-drums.mp3');
  };
  $('si-audio').onclick = () => {
    const entry = st.entry;
    if (entry) download(entry.blob, audioName(entry.title, entry.blob.type));
  };

  async function importSong(file, entry = null, visual) {
    kit.reset();
    st.entry = entry;
    $('si-folder-status').textContent = '';
    $('si-drums').classList.toggle('hidden', !entry?.drums);
    $('si-stored').classList.toggle('hidden', !entry);
    if (entry) {
      $('si-storage').textContent = entry.unsaved
        ? 'アプリに保存できませんでした。「音声を保存」で取り出してください。'
        : '音声をアプリ内に保存済み';
    }
    $('si-source').classList.add('hidden');
    st.file = file;
    st.shift = 0;
    st.view = 0;
    $('si-file').textContent = entry?.title ?? file.name;
    if (entry?.splitFailed) $('si-file').textContent += ' · ドラム分離ができなかったため、原曲で採譜します。';
    if (entry?.drums) $('si-file').textContent += ' · ドラム分離済み';
    $('si-name').value = entry?.title ?? file.name.replace(/\.[^.]+$/, '');
    $('si-result').classList.add('hidden');
    $('si-progress').classList.remove('hidden');
    setProgress(0, '曲を読み込んでいます…');
    open();
    try {
      if (!entry && !file.type.startsWith('audio/') && (/^video\//.test(file.type) || /\.(mp4|mov|webm|m4v)$/i.test(file.name))) {
        setProgress(0, '動画から音声を取り出しています…');
        const { extractAudio, readMotion } = await import('./video-audio.js');
        const sound = await extractAudio(file);
        if (st.file !== file) return;
        const scan = visualScan = new AbortController();
        $('kit-skip').classList.remove('hidden');
        setProgress(0, '画角の切り替わりと打面の動きを調べています…');
        try {
          visual = await readMotion(file, p => setProgress(p * 0.35, '画角の切り替わりと打面の動きを調べています…'), scan.signal);
        } catch {
          visual = null;
        } finally {
          if (scan === visualScan) $('kit-skip').classList.add('hidden');
        }
        if (st.file !== file) return;
        if (scan.signal.aborted) visual = undefined;
        st.file = file = sound;
      }
      const audio = await decodeToMono(file, entry?.drums, entry?.guitar);
      if (st.file !== file) return;
      const begin = visual?.data ? 0.35 : 0.05;
      setProgress(begin, 'ドラムの音を探しています…');
      analysis = new AbortController();
      const res = await analyzeInWorker({ ...audio, visual: !!visual?.data }, (p, guitar) => {
        if (st.file === file) setProgress(begin + p * (0.95 - begin), guitar ? 'ギターの音を探しています…' : 'ドラムの音を探しています…');
      }, analysis.signal);
      if (st.file !== file) return; // 途中で閉じられた
      st.feat = res.feat;
      st.act = res.act;
      kit.load(visual, res.act, res.toms);
      if (res.aiError) console.error('AI を使えませんでした:', res.aiError);
      st.auto = autoTempo(res);
      st.bpm = st.auto.bpm;
      st.beats = st.auto.beats;
      st.guitarEvents = res.guitar;
      if (res.guitarError) console.warn('ギターを採譜できませんでした', res.guitarError);
      $('si-guitar-controls').classList.toggle('hidden', !res.guitar.length);
      $('si-guitar-on').checked = !!res.guitar.length;
      $('si-tuning').value = suggestTuning(res.guitar);
      $('si-guitar-status').textContent = res.guitarError ? 'ギターの解析に失敗しました。ドラムだけで続けます。'
        : !res.guitar.length ? 'ギターの音を検出できませんでした。'
        : (entry?.guitar ? '分離したギター' : '原曲全体') + 'から推定した目安です。歌やベースが混ざることがあります。弦とフレットは推定です。調弦は変更できます。';
      setProgress(1, '');
      $('si-progress').classList.add('hidden');
      $('si-result').classList.remove('hidden');
      recompute();
      if (!st.phrases.length) return;
      const title = $('si-name').value || 'drums';
      const gp5 = makeScore(title);
      if (entry && !entry.unsaved) {
        try {
          const saved = await attachScore(entry.id, gp5);
          if (st.file === file) $('si-storage').textContent = saved
            ? '音声と自動採譜した .gp5 をアプリ内に保存しました。'
            : 'この録音は削除されています。';
        } catch {
          if (st.file === file) $('si-storage').textContent = '音声は保存済みです。譜面は下のボタンから保存してください。';
        }
      }
      if (st.file === file) await saveToFolder(gp5, title, false);
    } catch (err) {
      if (st.file !== file) return;
      console.error(err);
      setProgress(0, `読み込めませんでした: ${err.message?.includes('decode') || err.name === 'EncodingError' ? 'この形式の音声ファイルには対応していません (mp3 / m4a / wav などを使ってください)' : err.message}`);
    }
  }

  function setProgress(p, text) {
    $('si-bar').style.width = `${Math.round(p * 100)}%`;
    if (text != null) $('si-status').textContent = text;
  }

  $('si-lock').onsubmit = e => {
    e.preventDefault();
    st.bpm = $('si-exact').valueAsNumber;
    st.beats = fixedBeats(st.auto.beats, st.bpm, st.feat.onset.length / FPS);
    recompute();
  };
  $('si-auto').onclick = () => {
    st.bpm = st.auto.bpm;
    st.beats = st.auto.beats;
    st.shift = 0;
    recompute();
  };
  $('si-tuning').onchange = recompute;
  $('si-guitar-on').onchange = recompute;

  function retrack(bpm) {
    st.bpm = estimateTempo(st.feat.onset, FPS, { near: bpm });
    st.beats = trackBeats(st.feat.onset, FPS, st.bpm);
    recompute();
  }
  $('si-half').addEventListener('click', () => retrack(st.bpm / 2));
  $('si-double').addEventListener('click', () => retrack(st.bpm * 2));
  $('si-shift-l').addEventListener('click', () => {
    st.shift--;
    recompute();
  });
  $('si-shift-r').addEventListener('click', () => {
    st.shift++;
    recompute();
  });
  $('si-sens').addEventListener('change', (e) => {
    st.sens = Number(e.target.value);
    recompute();
  });
  $('si-prev-prev').addEventListener('click', () => showPreview(st.view - 1));
  $('si-prev-next').addEventListener('click', () => showPreview(st.view + 1));

  function recompute() {
    stopAudition();
    $('si-folder-status').textContent = '';
    const map = st.beats === st.auto.beats && st.auto.parts ? st.auto : null;
    st.tuning = $('si-guitar-on').checked ? TUNINGS[$('si-tuning').value] : null;
    const score = makeBars({ ...st, ...kit.settings() }, map);
    st.bars = score.bars;
    st.guitar = score.guitar;
    kit.update(score.stats, score.matches);
    st.phrases = splitPhrases(st.bars, PREVIEW_BARS);
    const bpm = barsBpm(st.bars);
    $('si-exact').value = Math.round(bpm);
    $('si-bpm').textContent = map ? '♩ ' + map.parts.map(p => p.bpm).join(' → ') : `♩≒${Math.round(bpm)}`;
    const notes = st.bars.reduce((n, b) => n + b.notes.length, 0);
    $('si-summary').textContent = st.phrases.length
      ? `${st.bars.length}小節 · ドラム ${notes}音${st.guitar ? " · ギター " + st.guitar.reduce((n, b) => n + b.notes.length, 0) + "音" : ""}${st.act ? '' : ' (AI を読み込めなかったので、簡易的な読み取りです。通信を確かめてやり直してください)'}`
      : 'ドラムの音が見つかりませんでした。感度を上げてみてください';
    for (const id of ['si-save', 'si-download-score', 'si-practice', 'si-share-score']) $(id).disabled = !st.phrases.length;
    $('si-share-score').classList.toggle('hidden', !navigator.canShare?.({
      files: [new File(['gp5'], 'drums.gp5', { type: 'application/octet-stream' })],
    }));
    $('si-repeat').classList.toggle('hidden', !st.phrases.length);
    $('si-repeat').textContent = st.entry?.backing ? 'ドラムなしの伴奏で反復練習' : '原曲で反復練習';
    showPreview(Math.min(st.view, Math.max(0, st.phrases.length - 1)));
  }

  function showPreview(i) {
    if (!st.phrases.length) {
      $('si-guitar').replaceChildren();
      $('si-notation').innerHTML = '';
      $('si-prev-label').textContent = '';
      return;
    }
    stopAudition();
    st.view = Math.max(0, Math.min(st.phrases.length - 1, i));
    const ph = st.phrases[st.view];
    if (ph.bars[0].tempo) $('si-exact').value = ph.bars[0].tempo;
    renderGuitarTab($('si-guitar'), ph, st.guitar?.slice(ph.from - 1, ph.to), st.tuning, mmss);
    $('si-prev-label').textContent = `${ph.from}〜${ph.to}小節 (${mmss(Math.max(0, ph.bars[0].start))}〜) ${st.view + 1}/${st.phrases.length}`;
    $('si-prev-prev').disabled = st.view === 0;
    $('si-prev-next').disabled = st.view >= st.phrases.length - 1;
    const el = $('si-notation');
    try {
      renderScore(el, { timeSig: { beats: 4, beatUnit: 4 }, measures: ph.bars.map((b) => ({ grid: b.grid, notes: b.notes })) }, { width: el.clientWidth || 600 });
    } catch (err) {
      el.textContent = `譜面を表示できませんでした (${err.message})`;
    }
  }

  // 試聴: 原曲のその区間と、読み取ったドラムを重ねて鳴らす
  let audition = null;
  function stopAudition() {
    if (!audition) return;
    audition.src?.stop();
    if (player.playing) player.stop();
    if (audition.frame) cancelAnimationFrame(audition.frame);
    $('si-guitar').querySelector('.playing')?.classList.remove('playing');
    kit.highlight(null);
    $('kit-play').textContent = '打った位置を試聴で確認';
    audition.button.textContent = audition.label;
    audition = null;
  }

  async function auditionPart(repeat) {
    const button = $(repeat ? 'si-repeat' : 'si-play');
    const stopping = audition?.button === button;
    stopAudition();
    const ph = st.phrases[st.view];
    if (stopping || !ph) return;
    const current = { button, label: button.textContent };
    audition = current;
    button.textContent = '止める';
    if (!repeat) $('kit-play').textContent = '止める';
    try {
      player.ensureContext();
      player.resume();
      const ctx = player.ctx;
      const file = (repeat && st.entry?.backing) || st.file;
      if (st.buffer?.file !== file) {
        st.buffer = null;
        const buf = await ctx.decodeAudioData(await file.arrayBuffer());
        if (audition !== current) return;
        st.buffer = { file, buf };
      }
      const buf = st.buffer.buf;
      const start = Math.max(0, ph.bars[0].start);
      const end = Math.min(buf.duration, ph.bars.at(-1).end);
      if (end <= start) throw new Error();
      if (!repeat) {
        await Promise.race([player.preload(), new Promise(r => setTimeout(r, 2000))]);
        if (audition !== current) return;
        player.setScore({ timeSig: { beats: 4, beatUnit: 4 }, measures: ph.bars.map(b => ({ grid: b.grid, notes: b.notes })) });
        player.seq.bpm = barsBpm(ph.bars);
        player.seq.metronome = false;
        player.seq.loop = { enabled: false, start: 0, end: 0 };
        player.countIn = false;
        player.drumsMuted = false;
        player.play(0);
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const g = ctx.createGain();
      g.gain.value = 0.8;
      src.connect(g);
      g.connect(player.synth.master);
      src.onended = () => {
        g.disconnect();
        if (audition === current) stopAudition();
      };
      if (repeat) {
        src.loop = true;
        src.loopStart = start;
        src.loopEnd = end;
        src.start(0, start);
      } else {
        src.start(player.startTime + start - ph.bars[0].start, start, end - start);
      }
      current.src = src;
      const origin = repeat ? ctx.currentTime : player.startTime + start - ph.bars[0].start;
      function highlight() {
        if (audition !== current) return;
        const elapsed = Math.max(0, ctx.currentTime - origin);
        const now = start + (repeat ? elapsed % (end - start) : elapsed);
        kit.highlight(now);
        const blocks = $('si-guitar').children;
        for (let i = 0; i < blocks.length; i++) {
          const bar = ph.bars[i];
          blocks[i].classList.toggle('playing', bar.start <= now && now < bar.end);
        }
        current.frame = requestAnimationFrame(highlight);
      }
      if (st.guitar || !$('kit-play').disabled) highlight();
    } catch {
      if (audition === current) {
        stopAudition();
        toast('この区間を再生できませんでした', 3500);
      }
    }
  }
  $('kit-play').onclick = $('si-play').onclick = () => auditionPart(false);
  $('si-repeat').onclick = () => auditionPart(true);

  function makeScore(name) {
    const bytes = writeGp5({ title: name, bpm: barsBpm(st.bars), bars: st.bars, guitar: st.guitar, tuning: st.tuning });
    return new Blob([bytes], { type: 'application/octet-stream' });
  }

  const scoreName = () => $('si-name').value.trim() || 'drums';
  async function saveToFolder(blob, name, manual) {
    const file = st.file;
    try {
      const result = await scoreFolder.save(blob, name, manual);
      if (st.file !== file) return;
      if (result) {
        $('si-folder-status').textContent = result;
        toast(result, 3500);
      } else if (manual) {
        download(blob, scoreFileName(name) + '.gp5');
        toast('譜面のダウンロードを開始しました', 3500);
      }
    } catch (err) {
      if (st.file !== file) return;
      const message = err.name === 'Error' ? err.message : 'フォルダに保存できませんでした。保存先を選び直すか、ダウンロードしてください。';
      $('si-folder-status').textContent = message;
      toast(message, 5500);
    }
  }

  function bind(id, run) {
    $(id).onclick = async () => {
      const name = scoreName();
      try {
        await run(makeScore(name), name);
      } catch (err) {
        if (err.name !== 'AbortError') toast('楽譜を処理できませんでした。' + err.message, 5000);
      }
    };
  }
  bind('si-save', (blob, name) => saveToFolder(blob, name, true));
  bind('si-download-score', (blob, name) => download(blob, scoreFileName(name) + '.gp5'));
  bind('si-practice', (blob, name) => practiceScore(blob, name, close));
  bind('si-share-score', (blob, name) => navigator.share({
    files: [new File([blob], scoreFileName(name) + '.gp5', { type: 'application/octet-stream' })],
  }));
}

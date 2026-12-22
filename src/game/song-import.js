import { youtubeEmbed } from './youtube-link.js';
import { audioName, download, initCaptures, newCapture } from './capture-library.js';
import { saveSong, attachScore } from './songs.js';
import { embedPlayer } from './youtube-player.js';
import { identifyTab, recordTab } from './tab-audio.js';
// 曲のファイルからドラム譜を作る画面: 読み込み → 解析 (別スレッド) → テンポや小節の頭を確かめる → Guitar Pro 形式で保存
import { FPS, SR, barsBpm, estimateTempo, trackBeats, transcribe } from '../transcribe/core.js';
import { AI_SR, pickHits } from '../transcribe/adtof.js';
import { scoreFromHits } from '../transcribe/ai-score.js';
import { writeGp5 } from '../export/gp5.js';

const $ = (id) => document.getElementById(id);
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** 曲のファイル → モノラル (テンポ用の 22050Hz と、AI 用の 44100Hz) */
async function decodeToMono(file) {
  const data = await file.arrayBuffer();
  const Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const decoded = await new Off(1, 1, AI_SR).decodeAudioData(data);
  if (decoded.duration > 15 * 60) throw new Error('15分より長い曲は読み込めません');
  const render = async (rate) => {
    const off = new Off(1, Math.ceil(decoded.duration * rate), rate);
    const src = off.createBufferSource();
    src.buffer = decoded;
    src.connect(off.destination); // ステレオはここで 1チャンネルにまとまる
    src.start();
    return (await off.startRendering()).getChannelData(0);
  };
  return { mono: await render(SR), mono44: await render(AI_SR) };
}

function analyzeInWorker({ mono, mono44 }, onProgress) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('../transcribe/worker.js', import.meta.url), { type: 'module' });
    w.onmessage = (e) => {
      if (e.data.type === 'progress') onProgress(e.data.p);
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
    w.postMessage({ mono, mono44, modelUrl }, [mono.buffer, mono44.buffer]);
  });
}

/** プレビュー用に len 小節ずつに分ける (ドラムがほとんど無い所は飛ばす) */
export function splitPhrases(bars, len) {
  const first = bars.findIndex((b) => b.notes.length >= 2);
  if (first < 0) return [];
  const out = [];
  for (let i = first; i < bars.length; i += len) {
    const chunk = bars.slice(i, i + len);
    if (chunk.length < len && chunk.length < 2) break;
    const notes = chunk.reduce((n, b) => n + b.notes.length, 0);
    if (notes < chunk.length * 2) continue;
    out.push({ from: i - first + 1, to: i - first + chunk.length, bars: chunk });
  }
  return out;
}

/** 前後の、ドラムが鳴っていない小節を除く */
export function trimBars(bars) {
  const has = (b) => b.notes.length > 0;
  const first = bars.findIndex(has);
  return first < 0 ? [] : bars.slice(first, bars.findLastIndex(has) + 1);
}

const PREVIEW_BARS = 4;

export function initSongImport({ player, toast, renderScore }) {
  const st = { file: null, feat: null, act: null, bpm: 120, beats: [], shift: 0, sens: 0.5, result: null, phrases: [], view: 0, auditing: false };
  const dlg = $('songimp');

  identifyTab();
  let video;
  const refreshCaptures = initCaptures($('si-library'), entry => {
    if (!$('si-source').classList.contains('hidden')) return importSong(entry.blob, entry);
  }, toast);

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
    const canShare = !!(navigator.mediaDevices?.getDisplayMedia && window.MediaRecorder);
    $('si-share').classList.toggle('hidden', !canShare);
    $('si-unsupported').classList.toggle('hidden', canShare);
    open();
  };
  $('si-pick').onclick = () => $('song-input').click();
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
      }, signal, mode);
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
      status('録音した音声を端末に保存しています…');
      try {
        await saveSong(entry);
      } catch {
        entry.unsaved = true;
      }
      if (signal.aborted) return;
      if (current && $('si-download').checked) {
        try {
          download(file, audioName(entry.title, file.type));
        } catch {
          toast('音声は「音声を保存」から取り出してください', 4000);
        }
      }
      importSong(file, entry);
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

  $('song-input').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) importSong(file);
  });

  $('si-audio').onclick = () => {
    const entry = st.entry;
    if (entry) download(entry.blob, audioName(entry.title, entry.blob.type));
  };

  async function importSong(file, entry = null) {
    st.entry = entry;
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
    $('si-name').value = entry?.title ?? file.name.replace(/\.[^.]+$/, '');
    $('si-result').classList.add('hidden');
    $('si-progress').classList.remove('hidden');
    setProgress(0, '曲を読み込んでいます…');
    open();
    try {
      if (!entry && !file.type.startsWith('audio/') && (/^video\//.test(file.type) || /\.(mp4|mov|webm|m4v)$/i.test(file.name))) {
        setProgress(0, '動画から音声を取り出しています…');
        const { extractAudio } = await import('./video-audio.js');
        const sound = await extractAudio(file);
        if (st.file !== file) return;
        st.file = file = sound;
      }
      const audio = await decodeToMono(file);
      if (st.file !== file) return;
      setProgress(0.05, 'ドラムの音を探しています…');
      const res = await analyzeInWorker(audio, (p) => st.file === file && setProgress(0.05 + p * 0.9, 'ドラムの音を探しています…'));
      if (st.file !== file) return; // 途中で閉じられた
      st.feat = res.feat;
      st.act = res.act;
      if (res.aiError) console.error('AI を使えませんでした:', res.aiError);
      st.bpm = res.bpm;
      st.beats = res.beats;
      setProgress(1, '');
      $('si-progress').classList.add('hidden');
      $('si-result').classList.remove('hidden');
      recompute();
      if (entry && !entry.unsaved && st.phrases.length) {
        try {
          const saved = await attachScore(entry.id, makeScore(entry.title));
          if (st.file === file) $('si-storage').textContent = saved
            ? '音声と自動採譜した .gp5 をアプリ内に保存しました。'
            : 'この録音は削除されています。';
        } catch {
          if (st.file === file) $('si-storage').textContent = '音声は保存済みです。譜面は下のボタンから保存してください。';
        }
      }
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
    st.result = st.act
      ? scoreFromHits(pickHits(st.act, st.sens), st.beats, st.feat, { shift: st.shift })
      : transcribe(st.feat, st.beats, { shift: st.shift, sensitivity: st.sens });
    st.bars = trimBars(st.result.bars);
    st.phrases = splitPhrases(st.bars, PREVIEW_BARS);
    const bpm = barsBpm(st.bars);
    $('si-bpm').textContent = `♩≒${Math.round(bpm)}`;
    const notes = st.bars.reduce((n, b) => n + b.notes.length, 0);
    $('si-summary').textContent = st.phrases.length
      ? `${st.bars.length}小節 · ${notes}音${st.act ? '' : ' (AI を読み込めなかったので、簡易的な読み取りです。通信を確かめてやり直してください)'}`
      : 'ドラムの音が見つかりませんでした。感度を上げてみてください';
    $('si-save').disabled = !st.phrases.length;
    showPreview(Math.min(st.view, Math.max(0, st.phrases.length - 1)));
  }

  function showPreview(i) {
    if (!st.phrases.length) {
      $('si-notation').innerHTML = '';
      $('si-prev-label').textContent = '';
      return;
    }
    stopAudition();
    st.view = Math.max(0, Math.min(st.phrases.length - 1, i));
    const ph = st.phrases[st.view];
    $('si-prev-label').textContent = `${ph.from}〜${ph.to}小節 (${mmss(ph.bars[0].start)}〜) ${st.view + 1}/${st.phrases.length}`;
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
    try {
      audition.src.stop();
    } catch {
      // 無視
    }
    if (player.playing) player.stop();
    audition = null;
    $('si-play').textContent = '原曲と重ねて試聴';
  }
  $('si-play').addEventListener('click', async () => {
    if (audition) {
      stopAudition();
      return;
    }
    const ph = st.phrases[st.view];
    if (!ph) return;
    player.ensureContext();
    player.resume();
    const ctx = player.ctx;
    const buf = st.buffer?.file === st.file ? st.buffer.buf : await ctx.decodeAudioData(await st.file.arrayBuffer());
    st.buffer = { file: st.file, buf };
    const bpm = barsBpm(ph.bars);
    player.setScore({ timeSig: { beats: 4, beatUnit: 4 }, measures: ph.bars.map((b) => ({ grid: b.grid, notes: b.notes })) });
    player.seq.bpm = bpm;
    player.seq.metronome = false;
    player.seq.loop = { enabled: false, start: 0, end: 0 };
    player.countIn = false;
    player.drumsMuted = false;
    await Promise.race([player.preload(), new Promise((r) => setTimeout(r, 2000))]);
    player.play(0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const g = ctx.createGain();
    g.gain.value = 0.8;
    src.connect(g);
    g.connect(player.synth.master);
    src.start(player.startTime, ph.bars[0].start, ph.bars[ph.bars.length - 1].end - ph.bars[0].start);
    audition = { src };
    $('si-play').textContent = '止める';
    src.onended = () => {
      if (audition?.src === src) stopAudition();
    };
  });

  function makeScore(name) {
    const bytes = writeGp5({ title: name, bpm: barsBpm(st.bars), bars: st.bars });
    return new Blob([bytes], { type: 'application/octet-stream' });
  }

  $('si-save').addEventListener('click', () => {
    const name = $('si-name').value.trim() || 'drums';
    try {
      download(makeScore(name), name + '.gp5');
      toast('譜面のダウンロードを開始しました', 3500);
    } catch (err) {
      console.error(err);
      toast(`保存できませんでした: ${err.message}`, 6000);
    }
  });
}

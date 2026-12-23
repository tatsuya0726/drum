import { instrumentById } from '../drums.js';
import { analyzeMotion, GROUPS } from '../transcribe/motion.js';

const $ = id => document.getElementById(id);
const labels = { kick: 'BD', hat: 'HH', snare: 'SD', cymbal: 'CY', tom: 'T' };

export function initKitView(recompute) {
  const selector = $('kit-inst');
  const panel = $('kit-panel');
  const board = $('kit-map');
  const enabled = $('kit-enabled');
  let motion, url, points = {};
  const flashes = new Map();
  for (const inst of ['tom1', 'tom2', 'tom3', 'crash', 'ride', 'snare', 'hhc', 'kick']) {
    selector.add(new Option(instrumentById[inst].name, inst));
  }
  function mark(p, key, label, manual) {
    const tag = document.createElement('span');
    tag.textContent = label;
    tag.dataset.key = key;
    tag.className = manual ? 'assigned' : '';
    tag.style.left = p.x * 100 + '%';
    tag.style.top = p.y * 100 + '%';
    board.appendChild(tag);
  }
  function paint() {
    board.querySelectorAll('span').forEach(el => el.remove());
    if (!motion) return;
    for (const [key, p] of Object.entries(motion.zones)) {
      if (!GROUPS[key].some(inst => points[inst])) mark(p, key, labels[key], false);
    }
    for (const [inst, p] of Object.entries(points)) mark(p, inst, instrumentById[inst].short, true);
    $('kit-clear').disabled = !points[selector.value];
  }
  selector.onchange = paint;
  board.onclick = event => {
    const rect = board.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    points[selector.value] = { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
    enabled.checked = true;
    paint();
    recompute();
  };
  $('kit-clear').onclick = () => {
    delete points[selector.value];
    paint();
    recompute();
  };
  $('kit-offset').onchange = enabled.onchange = recompute;

  function reset() {
    if (url) URL.revokeObjectURL(url);
    url = motion = null;
    flashes.clear();
    paint();
    points = {};
    selector.selectedIndex = 0;
    $('kit-offset').value = '0';
    $('kit-image').removeAttribute('src');
    $('kit-edit').open = false;
    panel.classList.add('hidden');
  }
  return {
    reset,
    load(visual, act) {
      reset();
      if (visual === undefined) return;
      motion = analyzeMotion(visual?.data, act);
      panel.classList.remove('hidden');
      enabled.checked = !!motion;
      enabled.disabled = !motion;
      $('kit-edit').classList.toggle('hidden', !motion || !visual?.kit);
      if (visual?.kit) {
        url = URL.createObjectURL(visual.kit);
        $('kit-image').src = url;
      }
      paint();
    },
    settings() {
      return { motion: enabled.checked ? motion : null, points, offsetMs: Number($('kit-offset').value) };
    },
    highlight(time) {
      if (time != null && (!$('kit-edit').open || !flashes.size)) return;
      const active = time == null ? null : flashes.get(Math.floor(time * 30));
      for (const tag of board.querySelectorAll('span')) {
        tag.classList.toggle('struck', !!active?.has(tag.dataset.key));
      }
    },
    update(stats, matches = []) {
      flashes.clear();
      // 試聴中は音と動きの両方が検出された位置だけを約0.13秒点灯。
      for (const { time, key } of matches) {
        const first = Math.round(time * 30);
        for (let f = first; f < first + 4; f++) {
          if (!flashes.has(f)) flashes.set(f, new Set());
          flashes.get(f).add(key);
        }
      }
      $('kit-play').disabled = !matches.length;
      if (panel.classList.contains('hidden')) return;
      $('kit-status').textContent = !motion ? '映像または打音を解析できなかったため、音声だけで採譜しました。'
        : !enabled.checked ? '音声だけの譜面を表示中です。'
        : !stats?.confirmed && !stats?.added ? '動きとの一致が不十分なため、音声の判定を使いました。位置を指定して試せます。'
        : '音と動きの一致 ' + stats.confirmed + '打 · 分類 ' + stats.located + '打 · 追加 ' + stats.added + '打';
    },
  };
}

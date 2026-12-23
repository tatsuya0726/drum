import { instrumentById } from '../drums.js';
import { analyzeMotion, GROUPS, RATE } from '../transcribe/motion.js';

const $ = id => document.getElementById(id);
const labels = { kick: 'BD', hat: 'HH', snare: 'SD', cymbal: 'CY', tom: 'T' };
const timeLabel = f => Math.floor(f / RATE / 60) + ':' + String(Math.floor(f / RATE) % 60).padStart(2, '0');

export function initKitView(recompute, jump) {
  const selector = $('kit-inst');
  const panel = $('kit-panel');
  const board = $('kit-map');
  const enabled = $('kit-enabled');
  const camera = $('kit-camera');
  const changes = $('kit-bars');
  let motion, urls = [], points = [], current = -1;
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
    const view = motion?.views[current];
    if (!view) return;
    const manual = points[current];
    for (const [key, p] of Object.entries(view.zones)) {
      if (!(GROUPS[key] ?? GROUPS.tom).some(inst => manual[inst])) {
        mark(p, key, labels[key] ?? instrumentById[key].short, false);
      }
    }
    for (const [inst, p] of Object.entries(manual)) mark(p, inst, instrumentById[inst].short, true);
    $('kit-clear').disabled = !manual[selector.value];
  }
  function selectView(id) {
    if (id === current) return;
    current = id;
    camera.value = String(id);
    const ranges = motion?.views[id]?.ranges ?? [];
    $('kit-ranges').textContent = ranges.length
      ? ranges.slice(0, 4).map(r => timeLabel(r.start) + '〜' + timeLabel(r.end + 1)).join('、') +
        (ranges.length > 4 ? ' ほか' + (ranges.length - 4) + '区間' : '')
      : 'この区間では画角を判定できません。';
    board.classList.toggle('hidden', !urls[id]);
    if (urls[id]) $('kit-image').src = urls[id];
    $('kit-clear').disabled = true;
    paint();
  }
  camera.onchange = () => selectView(Number(camera.value));
  changes.onchange = () => {
    if (changes.value) jump(Number(changes.value));
    changes.selectedIndex = 0;
  };
  selector.onchange = paint;
  board.onclick = event => {
    const rect = board.getBoundingClientRect();
    if (!rect.width || !rect.height || !points[current]) return;
    points[current][selector.value] = { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height };
    enabled.checked = true;
    paint();
    recompute();
  };
  $('kit-clear').onclick = () => {
    delete points[current][selector.value];
    paint();
    recompute();
  };
  $('kit-offset').onchange = enabled.onchange = recompute;

  function reset() {
    for (const url of urls) if (url) URL.revokeObjectURL(url);
    urls = [];
    motion = null;
    current = -1;
    camera.replaceChildren();
    flashes.clear();
    paint();
    points = [];
    selector.selectedIndex = 0;
    $('kit-offset').value = '0';
    $('kit-image').removeAttribute('src');
    $('kit-edit').open = false;
    panel.classList.add('hidden');
  }
  return {
    reset,
    load(visual, act, toms) {
      reset();
      if (visual === undefined) return;
      motion = analyzeMotion(visual?.data, act, visual?.cameras, toms);
      panel.classList.remove('hidden');
      enabled.checked = !!motion;
      enabled.disabled = !motion;
      urls = (visual?.kits ?? []).map(kit => kit ? URL.createObjectURL(kit) : null);
      $('kit-edit').classList.toggle('hidden', !motion || !urls.some(Boolean));
      if (!motion) return;
      for (const { id, ranges } of motion.views) {
        points[id] = {};
        camera.add(new Option('画角 ' + (id + 1) + '（' + ranges.length + '区間）', id));
      }
      $('kit-camera-row').classList.toggle('hidden', motion.views.length === 1);
      selectView(0);
    },
    settings() {
      return { motion: enabled.checked ? motion : null, points, offsetMs: Number($('kit-offset').value) };
    },
    highlight(time) {
      if (time != null) {
        if (!motion || !$('kit-edit').open || !enabled.checked) return;
        const f = Math.round((time + Number($('kit-offset').value) / 1000) * RATE) - 1;
        const next = motion.ids[Math.max(0, f)] ?? -1;
        if (next !== current) selectView(next);
      }
      const active = time == null ? null : flashes.get(Math.floor(time * RATE));
      for (const tag of board.querySelectorAll('span')) {
        tag.classList.toggle('struck', !!active?.has(tag.dataset.key));
      }
    },
    update(stats, matches = []) {
      flashes.clear();
      for (const { time, key } of matches) {
        const first = Math.round(time * RATE);
        for (let f = first; f < first + 4; f++) {
          if (!flashes.has(f)) flashes.set(f, new Set());
          flashes.get(f).add(key);
        }
      }
      $('kit-play').disabled = !motion || !enabled.checked;
      if (panel.classList.contains('hidden')) return;
      const bars = stats?.changedBars ?? [];
      $('kit-diff').classList.toggle('hidden', !bars.length);
      changes.replaceChildren(new Option('小節を選択', ''));
      for (const n of bars) changes.add(new Option('第' + n + '小節', n));
      const shots = motion?.views.reduce((n, v) => n + v.ranges.length, 0);
      $('kit-status').textContent = !motion ? '映像または打音を解析できなかったため、音声だけで採譜しました。'
        : !enabled.checked ? '音声だけの譜面を表示中です。'
        : '画角 ' + stats.views + '種類・' + shots + '区間。音と動きが一致した打音 ' + (stats.confirmed + stats.added) + '件。' +
          (bars.length ? '音声のみと比べて' + bars.length + '小節を補正しました。'
            : '音声のみの譜面と同じです。打面の位置を指定して試せます。');
    },
  };
}

import { visualHits } from './motion.js';
import { FPS, transcribe } from './core.js';
import { pickHits } from './adtof.js';
import { scoreFromHits } from './ai-score.js';
import { resolveTempo, tempoMap } from './tempo.js';
import { guitarBars } from './guitar.js';

/** 前後の、ドラムもギターも鳴っていない小節を除く */
export function trimBars(bars) {
  const has = (b) => b.notes.length > 0 || b.guitar?.notes.length > 0;
  const first = bars.findIndex(has);
  return first < 0 ? [] : bars.slice(first, bars.findLastIndex(has) + 1);
}

export function autoTempo(res) {
  const hits = res.act && pickHits(res.act);
  const fast = hits && resolveTempo(hits, res.beats, res.feat);
  const map = hits && tempoMap(hits, res.feat.onset.length / FPS, fast?.bpm ?? res.bpm);
  return map || fast || { bpm: res.bpm, beats: res.beats };
}

export function makeBars({ feat, act, beats, shift = 0, sens = 0.5, guitarEvents, tuning, motion, points, offsetMs }, map) {
  const guide = !!tuning && !!guitarEvents?.length;
  const visual = act && visualHits(act, sens, motion, points, offsetMs);
  const options = { shift, anchor: map?.downbeat, includeEdges: guide };
  const baseline = motion && act && scoreFromHits(pickHits(act, sens), beats, feat, options);
  // 同じ拍・同じ小節の頭で比較し、丸め後に同一の音符になった候補は差分に数えない。
  if (baseline) options.anchor = baseline.downbeat - shift;
  const { bars } = act
    ? scoreFromHits(visual.hits, beats, feat, options)
    : transcribe(feat, beats, { shift, sensitivity: sens });
  if (map?.parts) {
    for (const bar of bars) bar.tempo = Math.round(240 / (bar.end - bar.start));
  }
  if (guide) {
    const parts = guitarBars(bars, guitarEvents, tuning);
    bars.forEach((bar, i) => { bar.guitar = parts[i]; });
  }
  const trimmed = trimBars(bars);
  if (baseline) {
    const originals = new Map(baseline.bars.map(bar => [bar.start, bar.notes]));
    const changedBars = [];
    trimmed.forEach((bar, i) => {
      const notes = originals.get(bar.start) ?? [];
      if (notes.length !== bar.notes.length ||
        bar.notes.some(n => !notes.some(m => n.tick === m.tick && n.inst === m.inst))) changedBars.push(i + 1);
    });
    Object.assign(visual.stats, { changedBars, views: motion.views.length });
  }
  return { bars: trimmed, stats: visual?.stats, matches: visual?.matches, guitar: guide ? trimmed.map(bar => bar.guitar) : null };
}

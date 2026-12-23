import { listDocs, makeDoc, saveDocs, loadDoc, deleteDocs } from '../library.js';
import { MAX_GP5, readGp5 } from './read-gp5.js';

export function practiceDocs(score, group) {
  const docs = [];
  let section;
  for (let i = 0; i < score.bars.length;) {
    const first = score.bars[i];
    let end = i + 1;
    while (end < score.bars.length && end < i + 4 && score.bars[end].tempo === first.tempo) end++;
    const part = score.bars.slice(i, end);
    const time = Math.round(first.start * 10) / 10;
    const label = Math.floor(time / 60) + ':' + (time % 60).toFixed(1).padStart(4, '0');
    const range = i + 1 === end ? end : (i + 1) + '〜' + end;
    if (first.tempo !== score.bars[i - 1]?.tempo) section = (i + 1) + '小節〜 · ♩ ' + first.tempo;
    const doc = makeDoc({
      title: range + '小節 · ' + label, timeSig: { beats: 4, beatUnit: 4 },
      bpm: first.tempo, group, kind: '楽譜', order: i + 1,
      section, measures: part,
    });
    doc.id = 'gp5-' + doc.id;
    doc.sourceBars = part.map(b => ({ start: b.start, end: b.end, tempo: b.tempo }));
    if (score.tuning) {
      doc.guitar = part.map(b => b.guitar);
      doc.tuning = score.tuning;
    }
    docs.push(doc);
    i = end;
  }
  return docs;
}

export async function importPracticeScore(blob, name) {
  if (blob.size > MAX_GP5) throw new Error('2 MB 以内の .gp5 を選んでください。');
  const score = readGp5(new Uint8Array(await blob.arrayBuffer()));
  const base = (name || '').replace(/\.gp5$/i, '').trim().slice(0, 120) || score.title || '楽譜';
  const all = listDocs();
  let group = base;
  const docs = practiceDocs(score, group);
  // 同じ曲の再読み込みは記録をそのまま使う。別の版・同名の教本は上書きしない。
  for (let n = 2; ; n++) {
    const prior = all.filter(d => d.group === group).sort((a, b) => a.order - b.order);
    if (!prior.length) break;
    if (prior.length === docs.length && prior.every((d, i) => {
      if (!d.id.startsWith('gp5-')) return false;
      const saved = loadDoc(d.id);
      return saved && ['measures', 'sourceBars', 'tuning', 'guitar'].every(k =>
        JSON.stringify(saved[k]) === JSON.stringify(docs[i][k]));
    })) return prior[0];
    group = base + ' (' + n + ')';
  }
  for (const doc of docs) doc.group = group;
  const written = saveDocs(docs);
  if (written !== docs.length) {
    if (written) deleteDocs(docs.slice(0, written).map(d => d.id));
    throw new Error('端末に空きが足りません。空き容量を増やしてからもう一度お試しください。');
  }
  return docs[0];
}

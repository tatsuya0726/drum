import { PPQ } from '../drums.js';

// 4小節を連結した画像にせず、小節ごとに折り返して時刻とフレットを対応させる。
export function renderGuitarTab(container, phrase, guitar, tuning, mmss) {
  container.replaceChildren();
  if (!guitar) return;
  for (const [i, bar] of phrase.bars.entries()) {
    const number = phrase.from + i;
    const part = guitar[number - 1];
    const figure = document.createElement('div');
    const label = document.createElement('b');
    const time = Math.max(0, bar.start);
    label.textContent = number + ' 小節　' + mmss(time) + '.' + Math.floor(time * 10) % 10 +
      (bar.tempo ? '　♩ ' + bar.tempo : '');
    const board = document.createElement('div');
    board.className = 'si-frets';
    board.style.setProperty('--steps', 4 * part.grid);
    tuning.forEach((pitch, index) => {
      const name = document.createElement('span');
      name.textContent = ['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'][pitch % 12];
      name.style.gridArea = (index + 1) + ' / 1';
      board.append(name);
    });
    for (const note of part.notes) {
      const fret = document.createElement('strong');
      fret.textContent = note.fret;
      fret.style.gridArea = note.string + ' / ' + (2 + Math.round(note.tick * part.grid / PPQ));
      board.append(fret);
    }
    figure.append(label, board);
    container.append(figure);
  }
}

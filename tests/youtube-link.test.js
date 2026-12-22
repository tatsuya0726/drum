import { expect, test } from 'vitest';
import { youtubeEmbed } from '../src/game/youtube-link.js';

const id = 'abCD-123_45';
const base = 'https://www.youtube-nocookie.com/embed/' + id + '?playsinline=1';
test('YouTube の各形式と再生開始位置に対応し、共有用の識別子は渡さない', () => {
  for (const prefix of ['www.youtube.com/watch?v=', 'https://m.youtube.com/shorts/', 'youtube.com/live/', 'music.youtube.com/watch?v=', 'www.youtube-nocookie.com/embed/']) {
    expect(youtubeEmbed(prefix + id)).toBe(base);
  }
  expect(youtubeEmbed('https://youtu.be/' + id + '?si=abc&t=1m32s')).toBe(base + '&start=92');
  expect(youtubeEmbed('youtube.com/watch?v=' + id + '&start=75')).toBe(base + '&start=75');
});
test('動画以外や別サイトのリンクを拒否する', () => {
  for (const url of ['', 'youtu.be/bad', 'youtube.com/playlist?list=' + id, 'youtube.com.example.org/watch?v=' + id, 'https://youtu.be@evil.com/' + id]) {
    expect(youtubeEmbed(url)).toBeNull();
  }
});

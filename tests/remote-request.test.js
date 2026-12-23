import { it, expect } from 'vitest';
import { requestUrl } from '../src/game/remote-request.js';

it('依頼の内容は動画IDと開始秒だけにする', () => {
  expect(requestUrl('https://youtu.be/abCD-123_45?si=tracking&t=1m5s'))
    .toBe('https://www.youtube.com/watch?v=abCD-123_45&t=65');
  expect(requestUrl('https://m.youtube.com/watch?v=abCD-123_45&list=demo'))
    .toBe('https://www.youtube.com/watch?v=abCD-123_45&t=0');
  expect(() => requestUrl('https://youtu.be/abCD-123_45?t=15m')).toThrow(/15分/);
  expect(() => requestUrl('https://example.com/watch?v=abCD-123_45')).toThrow();
});

it('映像解析はチェックを付けた依頼だけに指定する', () => {
  const url = 'https://youtu.be/abCD-123_45?t=2&visual=1';
  expect(requestUrl(url)).toBe('https://www.youtube.com/watch?v=abCD-123_45&t=2');
  expect(requestUrl(url, true)).toBe(requestUrl(url) + '&visual=1');
});

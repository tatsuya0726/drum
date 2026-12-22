import { afterEach, expect, test, vi } from 'vitest';
import { embedPlayer } from '../src/game/youtube-player.js';
import { audioName, newCapture } from '../src/game/capture-library.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function setup() {
  vi.useFakeTimers();
  let events;
  const player = { playVideo: vi.fn(), getPlayerState: () => -1, destroy: vi.fn() };
  class Player {
    constructor(frame, options) {
      events = options.events;
      return player;
    }
  }
  vi.stubGlobal('window', { YT: { Player } });
  vi.stubGlobal('location', { origin: 'https://example.org' });
  vi.stubGlobal('document', { createElement: () => ({}) });
  const video = embedPlayer({ replaceChildren: vi.fn() }, 'https://www.youtube-nocookie.com/embed/12345678901');
  const controls = { pause: vi.fn(), stop: vi.fn(), error: vi.fn(), status: vi.fn() };
  await Promise.resolve();
  return { video, player, events, controls };
}

test('共有の許可とプレーヤーの準備が両方揃ってから再生し、終了で録音を止める', async () => {
  const { video, player, events, controls } = await setup();
  events.onReady();
  expect(player.playVideo).not.toHaveBeenCalled();
  video.start(controls);
  expect(player.playVideo).toHaveBeenCalledTimes(1);
  events.onStateChange({ data: 0 });
  expect(controls.stop).not.toHaveBeenCalled();
  events.onStateChange({ data: 1 });
  events.onStateChange({ data: 2 });
  expect(controls.pause).toHaveBeenLastCalledWith(true);
  events.onStateChange({ data: 1 });
  expect(controls.pause).toHaveBeenLastCalledWith(false);
  events.onStateChange({ data: 0 });
  expect(controls.stop).toHaveBeenCalledTimes(1);
  video.destroy();
  events.onStateChange({ data: 0 });
  expect(controls.stop).toHaveBeenCalledTimes(1);
});

test('自動再生が拒否されたら手動再生を待ち、閉じた後は何もしない', async () => {
  const { video, events, controls } = await setup();
  video.start(controls);
  expect(controls.pause).toHaveBeenLastCalledWith(true);
  events.onReady();
  events.onAutoplayBlocked();
  expect(controls.pause).toHaveBeenLastCalledWith(true);
  expect(controls.status).toHaveBeenLastCalledWith(expect.stringContaining('再生ボタン'));
  video.destroy();
  controls.status.mockClear();
  vi.advanceTimersByTime(10000);
  expect(controls.status).not.toHaveBeenCalled();
});

test('埋め込み不可のときは自動再生や保存に進めない', async () => {
  const { video, player, events, controls } = await setup();
  events.onError();
  video.start(controls);
  expect(controls.error).toHaveBeenCalled();
  expect(player.playVideo).not.toHaveBeenCalled();
  video.destroy();
});

test('同名の録音を別々に保存し、録音形式に合わせた拡張子にする', () => {
  const audio = new Blob(['sample'], { type: 'audio/webm;codecs=opus' });
  const a = newCapture(audio, '練習');
  expect(a.id).toMatch(/^yt:/);
  expect(a.id).not.toBe(newCapture(audio, '練習').id);
  expect(audioName(a.title, a.blob.type)).toBe('練習.webm');
  expect(audioName(a.title, 'audio/mp4')).toBe('練習.m4a');
});

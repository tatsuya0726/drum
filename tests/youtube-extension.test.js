import { expect, test, vi } from 'vitest';

test('YouTube で選んだタブの音声だけを、新しく開いた採譜タブに渡す', async () => {
  const app = 'https://tatsuya0726.github.io/drum/#youtube-tab';
  const source = { id: 11, url: 'https://www.youtube.com/watch?v=test', title: '曲名' };
  const data = {};
  const capture = vi.fn(async () => 'stream');
  let click, message;
  vi.stubGlobal('chrome', {
    action: { onClicked: { addListener: f => click = f } },
    tabs: {
      create: async () => ({ id: 22 }), update: vi.fn(), get: async () => source,
      onRemoved: { addListener: vi.fn() },
    },
    storage: { session: {
      get: async () => data, set: async obj => Object.assign(data, obj), remove: key => delete data[key],
    } },
    runtime: { onMessage: { addListener: f => message = f } },
    tabCapture: { getMediaStreamId: capture },
    scripting: { executeScript: async () => [{ result: true }] },
  });
  try {
    await import('../extension/worker.js');
    const send = (action, id = 22) => new Promise(resolve =>
      message(action, { tab: { id }, frameId: 0, url: app }, resolve));
    await click({ ...source, url: 'https://example.org/' });
    expect(await send('start')).toEqual({ error: true });
    await click(source);
    expect(await send('start', 33)).toEqual({ error: true });
    expect(capture).not.toHaveBeenCalled();
    expect(await send('start')).toEqual({ id: 'stream', title: '曲名' });
    expect(capture).toHaveBeenCalledWith({ targetTabId: 11, consumerTabId: 22 });
    await send('play');
    expect(await send('start')).toEqual({ error: true });
    await click(source);
    source.url = 'https://example.org/';
    expect(await send('start')).toEqual({ error: true });
  } finally {
    vi.unstubAllGlobals();
  }
});

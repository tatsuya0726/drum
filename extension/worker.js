const app = 'https://tatsuya0726.github.io/drum/';

chrome.action.onClicked.addListener(async tab => {
  if (!/^https:\/\/(www\.|music\.|m\.)?youtube\.com\/(watch\?|shorts\/)/.test(tab.url)) {
    await chrome.tabs.create({ url: app + '#youtube-help' });
    return;
  }
  const dest = await chrome.tabs.create({ url: 'about:blank' });
  await chrome.storage.session.set({ [dest.id]: { id: tab.id, url: tab.url, title: tab.title } });
  await chrome.tabs.update(dest.id, { url: app + '#youtube-tab' });
});

chrome.tabs.onRemoved.addListener(id => chrome.storage.session.remove(String(id)));

async function handle(action, dest) {
  const source = (await chrome.storage.session.get(String(dest)))[dest];
  if (!source || (await chrome.tabs.get(source.id)).url !== source.url) throw Error();
  if (action === 'start') {
    const id = await chrome.tabCapture.getMediaStreamId({ targetTabId: source.id, consumerTabId: dest });
    return { id, title: source.title };
  }
  if (action === 'play') {
    await chrome.storage.session.remove(String(dest));
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: source.id },
      func: async () => {
        const video = document.querySelector('video.html5-main-video') || document.querySelector('video');
        if (!video) return false;
        await video.play();
        return true;
      },
    });
    if (!result.result) throw Error();
  }
  return { ok: true };
}

chrome.runtime.onMessage.addListener((action, sender, respond) => {
  if (sender.url.split('#')[0] !== app || sender.frameId !== 0) return;
  handle(action, sender.tab.id).then(respond, () => respond({ error: true }));
  return true;
});

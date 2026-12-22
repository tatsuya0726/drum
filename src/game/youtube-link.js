// 共有リンクから動画 ID と開始位置だけを取り出す。
export function youtubeEmbed(value) {
  const text = value.trim();
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : 'https://' + text);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, '');
  const [, path, part] = url.pathname.split('/');
  let id;
  if (host === 'youtu.be') id = path;
  else if (['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com'].includes(host)) {
    if (path === 'watch') id = url.searchParams.get('v');
    else if (['shorts', 'embed', 'live'].includes(path)) id = part;
  }
  if (!id || !/^[\w-]{11}$/.test(id)) return null;
  const time = url.searchParams.get('t') || url.searchParams.get('start') || '';
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(time);
  const start = match && ((+match[1] || 0) * 3600 + (+match[2] || 0) * 60 + (+match[3] || 0));
  return 'https://www.youtube-nocookie.com/embed/' + id + '?playsinline=1' +
    (Number.isSafeInteger(start) && start > 0 ? '&start=' + start : '');
}

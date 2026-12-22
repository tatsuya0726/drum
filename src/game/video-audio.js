import { Input, BlobSource, MP4, QTFF, WEBM, Conversion, Output, BufferTarget, Mp4OutputFormat, WebMOutputFormat } from 'mediabunny';

// 映像を展開せず、試聴にも使える音声ファイルに詰め直す。
export async function extractAudio(file) {
  const input = new Input({ source: new BlobSource(file), formats: [MP4, QTFF, WEBM] });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new Error('動画に音声がありません');
    if (await track.computeDuration() > 900) throw new Error('15分以内の動画を選んでください');
    const webm = await input.getFormat() === WEBM;
    const target = new BufferTarget();
    const output = new Output({ target, format: webm ? new WebMOutputFormat() : new Mp4OutputFormat() });
    const job = await Conversion.init({ input, output, tracks: 'primary', video: { discard: true } });
    if (!job.isValid) throw new Error('この動画の音声形式には対応していません');
    await job.execute();
    return new Blob([target.buffer], { type: webm ? 'audio/webm' : 'audio/mp4' });
  } finally {
    input.dispose();
  }
}

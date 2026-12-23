// FFmpeg で 6 フレームおきに縮小した映像を、ブラウザ版と同じ方法で分類する。
import { existsSync, readFileSync } from 'node:fs';

const root = existsSync(new URL('./src/', import.meta.url)) ? './' : '../';
const { cameraTracker, STEP } = await import(root + 'src/transcribe/cameras.js');
const tracker = cameraTracker();
const data = readFileSync('views.bin');
for (let i = 0; i + 640 <= data.length; i += 640) {
  tracker.add(i / 640 * STEP, data.subarray(i, i + 640));
}
console.log(JSON.stringify({ shots: tracker.shots, posters: tracker.posters }));

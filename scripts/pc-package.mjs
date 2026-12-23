// PC 版にはドラムアプリだけを同梱。仮想環境や作業中の音声は含めない。
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { zipSync, strToU8 } from 'fflate';

const files = {};
for (const name of ['README.txt', 'Start.bat', 'Watch.bat', 'CheckRequests.bat', 'start.py', 'audio.py', 'server.py', 'watch.py', 'cameras.mjs', 'transcribe.mjs', 'requirements.txt', 'drums.txt']) {
  const content = readFileSync('pc/' + name);
  files[name] = name.endsWith('.bat') ? strToU8(content.toString().replace(/\r?\n/g, '\r\n')) : content;
}
files['package.json'] = strToU8('{"type":"module"}');
files['ort.wasm.bundle.min.mjs'] = readFileSync('node_modules/onnxruntime-web/dist/ort.wasm.bundle.min.mjs');
for (const module of ['drums', 'export/gp5', 'transcribe/core', 'transcribe/adtof', 'transcribe/guitar',
  'transcribe/ai-score', 'transcribe/tempo', 'transcribe/inference', 'transcribe/score', 'transcribe/motion', 'transcribe/cameras', 'transcribe/tom-pitch']) {
  const name = 'src/' + module + '.js';
  files[name] = readFileSync(name);
}
function bundle(folder) {
  for (const child of readdirSync('dist/' + folder, { withFileTypes: true })) {
    const path = folder + '/' + child.name;
    if (child.isDirectory()) bundle(path);
    else if (child.isFile()) files['web/' + path] = readFileSync('dist/' + path);
  }
}
for (const folder of ['assets', 'models', 'samples', 'sounds', 'worklets']) bundle(folder);
files['web/index.html'] = strToU8(readFileSync('dist/index.html', 'utf8')
  .replace('<head>', '<head>\n    <meta name="drum-pc" content="local" />'));
writeFileSync('dist/drum-pc.zip', zipSync(files, { level: 5 }));

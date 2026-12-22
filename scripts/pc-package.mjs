// PC 版にはドラムアプリだけを同梱。仮想環境や作業中の音声は含めない。
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { zipSync, strToU8 } from 'fflate';

const files = {};
for (const name of ['README.txt', 'Start.bat', 'start.py', 'audio.py', 'server.py', 'requirements.txt', 'drums.txt']) {
  files[name] = readFileSync('pc/' + name);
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

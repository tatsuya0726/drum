import { readFileSync, writeFileSync } from 'node:fs';
import { zipSync } from 'fflate';

const files = ['manifest.json', 'worker.js', 'bridge.js'];
writeFileSync('dist/drum-youtube.zip', zipSync(Object.fromEntries(
  files.map(name => [name, readFileSync('extension/' + name)])
)));

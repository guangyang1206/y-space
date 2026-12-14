import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const require = createRequire(import.meta.url);
const root = dirname(fileURLToPath(import.meta.url));
const ffmpeg = require('ffmpeg-static');
const ffprobe = require('ffprobe-static').path;
const lang = process.argv[2] ?? 'zh';
if (!['zh', 'en'].includes(lang)) throw new Error('Use zh or en');
const cli = join(root, 'node_modules/hyperframes/bin/hyperframes.mjs');
const args = [cli, 'render', root, '--composition', `composition-${lang}.html`, '--output', join(root, `router-flow-${lang}.mp4`), '--fps', '30', '--workers', '1', '--quality', 'standard', '--strict', '--no-best-effort', '--no-browser-gpu', '--experimental-fast-capture=false'];
// Set HYPERFRAMES_BROWSER_PATH outside this script if a browser override is needed.
const child = spawn(process.execPath, args, { stdio: 'inherit', env: { ...process.env, DO_NOT_TRACK: '1', HYPERFRAMES_FFMPEG_PATH: ffmpeg, HYPERFRAMES_FFPROBE_PATH: ffprobe } });
child.on('error', error => { console.error(error.message); process.exitCode = 1; });
child.on('exit', code => { process.exitCode = code ?? 1; });

// Rendu final : images 1920×1080 à 30 i/s depuis le compositeur, mixage voix + nappe (ducking), encodage H.264 + AAC.
// Usage : node render.mjs [--from s] [--to s] [--fps 30]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? +process.argv[i + 1] : d; };
const TL = JSON.parse(fs.readFileSync('build/timeline.json'));
const FPS = arg('fps', 30), FROM = arg('from', 0), TO = arg('to', TL.duration);
// --ranges a-b,c-d : retouche plusieurs plages d'un rendu complet existant (implique --patch) ; --no-voice : nappe seule, sans voix off
const ri = process.argv.indexOf('--ranges'), RANGES = ri > 0 ? process.argv[ri + 1].split(',').map(r => r.split('-').map(Number)) : null;
const NOVOICE = process.argv.includes('--no-voice'), ENCODE_ONLY = process.argv.includes('--encode-only');
// --patch : ne recalcule que les images de [--from, --to] dans un rendu complet existant, puis ré-encode toute la vidéo
const PATCH = process.argv.includes('--patch') || !!RANGES || ENCODE_ONLY;
const FR = path.resolve('build/frames'); if (!PATCH) fs.rmSync(FR, { recursive: true, force: true }); fs.mkdirSync(FR, { recursive: true });

// ---------- son
const PY = process.env.PY || '/private/tmp/claude-502/-Users-ghalidairi-48h-event-UIR/2f244c19-d818-421c-956a-20c2b4fda9b3/scratchpad/venv/bin/python';
const list = TL.scenes.map(s => `file '${path.resolve('build/audio', s.id + '.wav')}'`).join('\n');
fs.writeFileSync('build/audio/list.txt', list);
execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', 'build/audio/list.txt', '-c', 'copy', 'build/narration.wav']);
// nappe musicale : nécessite numpy + scipy (venv de travail, sinon python3) ; à défaut, silence
let music = false;
for (const py of [PY, 'python3']) { try { execFileSync(py, ['music.py', String(TL.duration + 1), 'build/music.wav'], { stdio: 'inherit' }); music = true; break; } catch { /* essai suivant */ } }
if (!music) { console.log('nappe musicale indisponible (numpy/scipy absents) : vidéo sans musique'); execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', String(TL.duration + 1), 'build/music.wav']); }
// nappe à −24 dB sous la voix, compressée par la voix (sidechain), puis normalisation à −16 LUFS (diffusion web)
execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', 'build/narration.wav', '-i', 'build/music.wav', '-filter_complex',
  '[1:a]volume=0.22[m];[0:a]asplit=2[v][sc];[m][sc]sidechaincompress=threshold=0.03:ratio=6:attack=25:release=600[md];[v][md]amix=inputs=2:normalize=0:duration=first,loudnorm=I=-16:TP=-1.5:LRA=11[out]',
  '-map', '[out]', '-ar', '48000', '-ac', '2', 'build/mix.wav']);
execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', 'build/mix.wav', '-c:a', 'aac', '-b:a', '192k', 'build/narration_mix.m4a']);
if (NOVOICE) execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', 'build/music.wav', '-af', 'volume=0.9,loudnorm=I=-20:TP=-2:LRA=11', '-t', String(TL.duration), '-ar', '48000', '-ac', '2', 'build/mix.wav']);
console.log(NOVOICE ? 'son : nappe seule (sans voix)' : 'son mixé');

// ---------- images
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--force-color-profile=srgb'] });
const p = await b.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
p.on('pageerror', e => console.error('page :', e.message));
await p.goto('http://127.0.0.1:8780/stage/index.html'); await p.waitForFunction(() => window.ready, null, { timeout: 30000 });
const cdp = await p.context().newCDPSession(p);
const n0 = Math.floor(FROM * FPS), n1 = Math.ceil(TO * FPS); const t0 = Date.now();
const todo = ENCODE_ONLY ? [] : RANGES ? RANGES.flatMap(([a, z]) => Array.from({ length: Math.ceil(z * FPS) - Math.floor(a * FPS) }, (_, i) => Math.floor(a * FPS) + i)) : Array.from({ length: n1 - n0 }, (_, i) => n0 + i);
for (const k of todo) {
  await p.evaluate(t => window.seek(t), k / FPS);
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 94, optimizeForSpeed: false });
  fs.writeFileSync(path.join(FR, `f_${String(PATCH ? k : k - n0).padStart(6, '0')}.jpg`), Buffer.from(data, 'base64'));
  if ((k - n0) % 300 === 0) { const el = (Date.now() - t0) / 1000, done = (k - n0 + 1) / (n1 - n0); console.log(`${(k / FPS).toFixed(0)} s / ${TO.toFixed(0)} s · ${(done * 100).toFixed(0)} % · reste ~${Math.round(el / done - el)} s`); }
}
await b.close();

// ---------- encodage
const OUT = process.env.OUT || 'build/Bouclier2_presentation.mp4';
execFileSync('ffmpeg', ['-y', '-v', 'error', '-framerate', String(FPS), '-i', path.join(FR, 'f_%06d.jpg'), '-ss', String(PATCH ? 0 : FROM), '-t', String(PATCH ? TL.duration : TO - FROM), '-i', 'build/mix.wav',
  '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-movflags', '+faststart',
  '-c:a', 'aac', '-b:a', '192k', '-shortest', OUT], { stdio: 'inherit' });
console.log('vidéo :', OUT, (fs.statSync(OUT).size / 1e6).toFixed(1), 'Mo');

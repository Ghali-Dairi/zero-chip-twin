// Voix off neuronale (XTTS-v2, voix « Ana Florence ») : phrases regroupées pour une intonation continue, pauses courtes,
// silences de bord coupés, durée totale ajustée sous la limite. Sorties identiques à narrate.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const S = JSON.parse(fs.readFileSync('scenes.json', 'utf8')), SPEAKER = process.env.SPEAKER || 'Ana Florence';
const PY = process.env.TTS_PY || '/private/tmp/claude-502/-Users-ghalidairi-48h-event-UIR/2f244c19-d818-421c-956a-20c2b4fda9b3/scratchpad/tts/bin/python';
const OUT = path.resolve('build/audio'), RAW = path.resolve('build/xtts'); fs.mkdirSync(OUT, { recursive: true }); fs.mkdirSync(RAW, { recursive: true });
const dur = f => +execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString().trim();
const split = t => t.match(/[^.!?]+[.!?]+(\s*\[\[slnc \d+\]\])?|[^.!?]+$/g).map(s => s.trim()).filter(Boolean);
const clean = p => p.replace(/\[\[slnc \d+\]\]/g, '').trim();
// prononciation : formes vérifiées à l'écoute automatique (« deux-point-zéro » est lu juste ; le sigle ESP32 ne l'est pas)
const say = p => clean(p).replace(/deux point zéro/g, 'deux-point-zéro').replace(/L'ESP32/g, 'Le microcontrôleur').replace(/un ESP32/g, 'un microcontrôleur');
// regroupement : on enchaîne les phrases tant qu'il n'y a pas de pause voulue (≥ 300 ms) et que le bloc reste court
const plan = S.scenes.map(sc => { const parts = split(sc.text), chunks = []; let cur = null;
  parts.forEach((p, i) => { const sl = +(p.match(/\[\[slnc (\d+)\]\]/)?.[1] || 0), txt = say(p);
    if (cur && cur.text.length + txt.length + 1 <= 215) { cur.text += ' ' + txt; cur.idx.push(i); cur.len.push(txt.length); } else { cur = { text: txt, idx: [i], len: [txt.length], gap: 0 }; chunks.push(cur); }
    if (sl >= 300) { cur.gap = Math.min(0.45, sl / 1000 * 0.6); cur = null; } });
  return { sc, parts, chunks }; });
const manifest = []; plan.forEach(({ sc, chunks }) => chunks.forEach((c, k) => { c.raw = path.join(RAW, `${sc.id}_${k}.wav`); manifest.push({ file: c.raw, text: c.text }); }));
fs.writeFileSync(path.join(RAW, 'manifest.json'), JSON.stringify(manifest));
if (!process.env.REUSE) execFileSync(PY, ['tts_xtts.py', path.join(RAW, 'manifest.json'), SPEAKER], { stdio: 'inherit' });
// nettoyage : silences de bord coupés, niveau homogène
const prep = (c, tempo) => { c.wav = c.raw.replace('.wav', '.p.wav');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', c.raw, '-af', `silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.03,areverse,silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.06,areverse,${tempo !== 1 ? `atempo=${tempo.toFixed(4)},` : ''}highpass=f=70,acompressor=threshold=-20dB:ratio=2:attack=8:release=120,loudnorm=I=-17:TP=-2:LRA=9`, '-ar', '48000', '-ac', '2', c.wav]); c.d = dur(c.wav); };
const layout = tempo => { let T = 0; const scenes = [];
  for (const { sc, parts, chunks } of plan) { let t = 0.3; const cues = new Array(parts.length).fill(0);
    chunks.forEach(c => { prep(c, tempo); c.start = t; const sum = c.len.reduce((a, b) => a + b, 0); let acc = 0; c.idx.forEach((i, j) => { cues[i] = +(t + c.d * acc / sum).toFixed(3); acc += c.len[j]; }); t += c.d + 0.13 + c.gap; });
    const total = +(t + (sc.pad ?? 0.6) * 0.7).toFixed(3); scenes.push({ sc, parts, chunks, cues, start: T, total }); T += total; }
  return { T, scenes }; };
let L = layout(1); const MAX = (S.maxDuration || 300) - 4;
if (L.T > MAX) { const tempo = Math.min(1.12, L.T / MAX * 1.005); console.log(`durée ${L.T.toFixed(1)} s > ${MAX} s : tempo ×${tempo.toFixed(3)}`); L = layout(tempo); }
const ts = s => { const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = (s % 60).toFixed(3).padStart(6, '0').replace('.', ','); return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${x}`; };
const timeline = { voice: `XTTS-v2 · ${SPEAKER}`, fps: S.fps, scenes: [] }, srt = []; let n = 0;
for (const { sc, parts, chunks, cues, start, total } of L.scenes) {
  const inputs = chunks.flatMap(c => ['-i', c.wav]);
  const filt = chunks.map((c, i) => `[${i}:a]adelay=${Math.round(c.start * 1000)}|${Math.round(c.start * 1000)}[a${i}]`).join(';') + ';' + chunks.map((_, i) => `[a${i}]`).join('') + `amix=inputs=${chunks.length}:normalize=0,apad=whole_dur=${total}[out]`;
  execFileSync('ffmpeg', ['-y', '-v', 'error', ...inputs, '-filter_complex', filt, '-map', '[out]', '-ar', '48000', '-ac', '2', '-t', String(total), path.join(OUT, `${sc.id}.wav`)]);
  const sentences = parts.map(p => clean(p).replace(/deux point zéro/g, '2.0'));
  sentences.forEach((x, i) => srt.push(`${++n}\n${ts(start + cues[i])} --> ${ts(start + (cues[i + 1] ?? total - 0.4))}\n${x}\n`));
  timeline.scenes.push({ ...sc, start: +start.toFixed(3), duration: total, cues, sentences });
  console.log(sc.id.padEnd(16), total.toFixed(1) + ' s', chunks.length + ' blocs');
}
timeline.duration = +L.T.toFixed(3);
fs.writeFileSync('build/timeline.json', JSON.stringify(timeline, null, 1)); fs.writeFileSync('build/narration.srt', srt.join('\n'));
console.log('durée totale', (L.T / 60).toFixed(2), 'min', L.T <= (S.maxDuration || 300) ? 'OK' : 'TROP LONG');

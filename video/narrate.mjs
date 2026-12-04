// Voix off : synthèse phrase par phrase (voix Apple Premium si installée), horodatage de chaque phrase pour caler les visuels.
// Sortie : build/audio/<scène>.wav + build/timeline.json + build/narration.srt
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const S = JSON.parse(fs.readFileSync('scenes.json', 'utf8'));
const OUT = path.resolve('build/audio'); fs.mkdirSync(OUT, { recursive: true });
const voices = execFileSync('say', ['-v', '?']).toString().split('\n');
const pick = () => {
  if (process.env.VOICE) return process.env.VOICE;
  for (const want of [/^Audrey \(Premium\)/, /^Thomas \(Premium\)/, /^Aurélie \(Premium\)/, /^Amélie \(Premium\)/, /Premium.*fr_FR/, /Enhanced.*fr_FR/, /^Audrey/, /^Thomas/])
    { const l = voices.find(v => want.test(v) && /fr_(FR|CA)/.test(v)); if (l) return l.split(/\s{2,}|\s+fr_/)[0].trim(); }
  return 'Thomas';
};
const VOICE = pick(), PREMIUM = /Premium|Enhanced/.test(VOICE);
const RATE = process.env.RATE || (PREMIUM ? '172' : '178');
console.log('voix :', VOICE, PREMIUM ? '(premium)' : '(standard — installez une voix Premium pour un rendu naturel)', 'débit', RATE);

const dur = f => +execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString().trim();
const sentences = t => t.match(/[^.!?]+[.!?]+(\s*\[\[slnc \d+\]\])?|[^.!?]+$/g).map(s => s.trim()).filter(Boolean);
const timeline = { voice: VOICE, premium: PREMIUM, fps: S.fps, scenes: [] };
let T = 0, srt = [], n = 0;
const ts = s => { const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = (s % 60).toFixed(3).padStart(6, '0').replace('.', ','); return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${x}`; };
const human = id => ['wav', 'm4a', 'mp3', 'aiff', 'aif'].map(x => path.resolve('voix', `${id}.${x}`)).find(f => fs.existsSync(f));
let humanCount = 0;
for (const sc of S.scenes) {
  const parts = sentences(sc.text), files = [], cues = [];
  const rec = human(sc.id);
  if (rec) {     // enregistrement humain : la scène prend sa durée ; les repères de phrases sont répartis selon la longueur des phrases
    humanCount++;
    const wav = path.join(OUT, `${sc.id}.wav`), d0 = dur(rec), total = +(0.3 + d0 + (sc.pad ?? 0.6)).toFixed(3);
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', rec, '-af', `highpass=f=70,acompressor=threshold=-20dB:ratio=2.5:attack=8:release=120,loudnorm=I=-17:TP=-2:LRA=9,adelay=300|300,apad=whole_dur=${total}`, '-ar', '48000', '-ac', '2', '-t', String(total), wav]);
    const len = parts.map(p => p.replace(/\[\[slnc \d+\]\]/g, '').length), sum = len.reduce((a, b) => a + b, 0); let acc = 0;
    const clean = parts.map(p => p.replace(/\[\[slnc \d+\]\]/g, '').replace(/deux point zéro/g, '2.0').trim());
    parts.forEach((p, i) => { const t = 0.3 + d0 * acc / sum; cues.push(+t.toFixed(3)); srt.push(`${++n}\n${ts(T + t)} --> ${ts(T + 0.3 + d0 * (acc + len[i]) / sum)}\n${clean[i]}\n`); acc += len[i]; });
    timeline.scenes.push({ ...sc, start: +T.toFixed(3), duration: total, cues, sentences: clean, human: true });
    console.log(sc.id.padEnd(16), total.toFixed(1) + ' s', 'voix enregistrée'); T += total; continue;
  }
  let t = 0.35;                                               // respiration avant la première phrase
  parts.forEach((p, i) => {
    const aiff = path.join(OUT, `${sc.id}_${i}.aiff`), wav = path.join(OUT, `${sc.id}_${i}.wav`);
    execFileSync('say', ['-v', VOICE, '-r', RATE, '-o', aiff, p]);
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', aiff, '-ar', '48000', '-ac', '2', '-af', 'highpass=f=70,acompressor=threshold=-20dB:ratio=2.5:attack=8:release=120,loudnorm=I=-17:TP=-2:LRA=9', wav]);
    const d = dur(wav); cues.push(+t.toFixed(3)); files.push({ wav, start: t, d });
    const clean = p.replace(/\[\[slnc \d+\]\]/g, '').replace(/deux point zéro/g, '2.0').trim();
    srt.push(`${++n}\n${ts(T + t)} --> ${ts(T + t + d)}\n${clean}\n`);
    t += d + 0.18;
  });
  const audioDur = t, total = +(audioDur + (sc.pad ?? 0.6)).toFixed(3);
  // assemblage de la scène : chaque phrase à son instant, silence ailleurs
  const inputs = files.flatMap(f => ['-i', f.wav]);
  const filt = files.map((f, i) => `[${i}:a]adelay=${Math.round(f.start * 1000)}|${Math.round(f.start * 1000)}[a${i}]`).join(';') + ';' + files.map((_, i) => `[a${i}]`).join('') + `amix=inputs=${files.length}:normalize=0,apad=whole_dur=${total}[out]`;
  execFileSync('ffmpeg', ['-y', '-v', 'error', ...inputs, '-filter_complex', filt, '-map', '[out]', '-ar', '48000', '-ac', '2', '-t', String(total), path.join(OUT, `${sc.id}.wav`)]);
  timeline.scenes.push({ ...sc, start: +T.toFixed(3), duration: total, cues, sentences: parts.map(p => p.replace(/\[\[slnc \d+\]\]/g, '').replace(/deux point zéro/g, '2.0').trim()) });
  console.log(sc.id.padEnd(16), total.toFixed(1) + ' s', parts.length + ' phrases');
  T += total;
}
timeline.duration = +T.toFixed(3);
timeline.voice = humanCount === S.scenes.length ? 'voix enregistrée' : humanCount ? `${VOICE} + ${humanCount} scène(s) enregistrée(s)` : VOICE;
if (S.maxDuration && T > S.maxDuration) console.log(`ATTENTION : ${T.toFixed(1)} s > ${S.maxDuration} s — raccourcir le texte`); else if (S.maxDuration) console.log(`marge : ${(S.maxDuration - T).toFixed(1)} s sous la limite de ${S.maxDuration} s`);
fs.writeFileSync('build/timeline.json', JSON.stringify(timeline, null, 1));
fs.writeFileSync('build/narration.srt', srt.join('\n'));
console.log('durée totale', (T / 60).toFixed(2), 'min');

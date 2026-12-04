// Rendus Blender lancés par l'IA (scan des zones, pièce, ligne) : file de tâches, une à la fois, image servie dès qu'elle est prête.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

export class Jobs {
  constructor({ blenderBin, blenderDir, publicDir, tmpDir, onUpdate }) {
    Object.assign(this, { blenderBin, blenderDir, publicDir, tmpDir, onUpdate });
    this.genDir = path.join(publicDir, 'generated'); fs.mkdirSync(this.genDir, { recursive: true }); fs.mkdirSync(tmpDir, { recursive: true });
    this.jobs = new Map(); this.queue = []; this.running = null;
  }
  view(j) { return j && { id: j.id, kind: j.kind, caption: j.caption, state: j.state, src: j.src, error: j.error, start: j.start, end: j.end }; }
  get(id) { return this.view(this.jobs.get(id)); }
  latest(kind) { return [...this.jobs.values()].filter(j => j.kind === kind && j.state === 'done').sort((a, b) => b.end - a.end)[0]; }
  submit(kind, caption, script, args) {
    const id = randomUUID().slice(0, 8);
    const j = { id, kind, caption, script, args, state: 'queued', start: Date.now(), log: [] };
    if (!fs.existsSync(path.join(this.blenderDir, script))) { j.state = 'failed'; j.error = `blender/${script} introuvable`; }
    else if (!fs.existsSync(this.blenderBin)) { j.state = 'failed'; j.error = 'Blender introuvable sur ce poste (BLENDER_BIN)'; }
    // garde-fou : au plus 2 rendus en attente et 6 par 10 minutes (l'IHM peut être ouverte au public)
    const recent = [...this.jobs.values()].filter(x => Date.now() - x.start < 600e3).length;
    if (j.state === 'queued' && (this.queue.length >= 2 || recent >= 6)) { j.state = 'failed'; j.error = 'Trop de rendus demandés : réessayez dans quelques minutes.'; }
    this.jobs.set(id, j);
    if (j.state === 'queued') { this.queue.push(j); this.next(); }
    return { type: 'job', id, caption, state: j.state, error: j.error };
  }
  next() {
    if (this.running || !this.queue.length) return;
    const j = this.running = this.queue.shift(); j.state = 'running'; this.onUpdate?.(this.view(j));
    const p = spawn(this.blenderBin, ['-b', '-P', j.script, '--', ...j.args], { cwd: this.blenderDir });
    const grab = b => { for (const l of b.toString().split('\n')) if (l.trim()) { j.log.push(l); if (j.log.length > 200) j.log.shift(); } };
    p.stdout.on('data', grab); p.stderr.on('data', grab);
    const timer = setTimeout(() => p.kill('SIGKILL'), 180e3);
    p.on('close', code => {
      clearTimeout(timer);
      const outLine = [...j.log].reverse().find(l => l.startsWith('OUT '));
      const out = outLine?.slice(4).trim();
      if (code === 0 && out && fs.existsSync(out)) {
        const name = `${j.kind}_${Date.now()}.png`; fs.copyFileSync(out, path.join(this.genDir, name));
        j.state = 'done'; j.src = `/generated/${name}`;
      } else { j.state = 'failed'; j.error = `Blender a échoué (code ${code}) : ${j.log.filter(l => /error|erreur|Traceback/i.test(l)).slice(-2).join(' ') || j.log.slice(-1)[0] || ''}`.slice(0, 300); }
      j.end = Date.now(); this.running = null; this.onUpdate?.(this.view(j)); this.next();
    });
  }
  renderScan(zones, highlight) {
    const file = path.join(this.tmpDir, `zones_${Date.now()}.json`);
    fs.writeFileSync(file, JSON.stringify(zones.map(z => ({ id: z.id, level: z.level, centroid: z.centroid, radius: z.radius, n: z.n, points: z.points }))));
    const out = path.join(this.tmpDir, `scan_${Date.now()}.png`);
    return this.submit('scan', 'Rendu Blender de la carte des pièges (balayage IA)', 'render_scan.py',
      ['--zones', file, '--out', out, '--samples', '48', ...(highlight ? ['--highlight', highlight] : [])]);
  }
  renderAsset(script, name, caption) {
    return this.submit(name, caption, script, ['--only', name, '--out', this.tmpDir, '--samples', '64']);
  }
}

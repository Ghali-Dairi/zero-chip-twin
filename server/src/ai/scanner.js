// IA de prévention — balayage de la carte des pièges : regroupe les copeaux restés (MuJoCo, circuit réel) en zones,
// mesure la sévérité (part des copeaux, vitesse locale du lavage), relie chaque zone à ses orifices d'origine,
// teste quels traitements la vident, et tient la carte « vivante » à partir des mesures de l'ESP32.
import fs from 'node:fs';
import path from 'node:path';
import { PORTS } from '../twin/model.js';

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export class TrapScanner {
  constructor(dataDir) {
    const d = JSON.parse(fs.readFileSync(path.join(dataDir, 'trapmap_ports.json'), 'utf8'));
    this.configs = Object.fromEntries(d.configs.map(c => [c.id, c]));
    const g = d.speed_grid; this.grid = { ...g, data: Float32Array.from(g.data) };
    this.zones = []; this.scannedAt = 0;
    this.live = { portIngress: new Array(8).fill(0), drainChips: 0, parts: 0, history: [] };
  }
  speedAt(p) {                                                // vitesse relative du lavage (moyenne aux orifices = 1)
    const { origin, voxel, shape, data } = this.grid;
    const i = Math.round((p[0] - origin[0]) / voxel), j = Math.round((p[1] - origin[1]) / voxel), k = Math.round((p[2] - origin[2]) / voxel);
    let best = 0;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {   // voisinage : le copeau touche la paroi
      const ii = i + a, jj = j + b, kk = k + c;
      if (ii < 0 || jj < 0 || kk < 0 || ii >= shape[0] || jj >= shape[1] || kk >= shape[2]) continue;
      best = Math.max(best, data[(ii * shape[1] + jj) * shape[2] + kk]);
    }
    return best;
  }
  scan({ washV = 1.0, linkMm = 14 } = {}) {
    const base = this.configs.actuel, pts = base.points, n = pts.length;
    const parent = pts.map((_, i) => i), find = i => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (dist(pts[i], pts[j]) <= linkMm) parent[find(i)] = find(j);
    const groups = new Map(); pts.forEach((p, i) => { const r = find(i); (groups.get(r) || groups.set(r, []).get(r)).push(p); });
    const perPortTotal = new Array(8).fill(0); pts.forEach(p => perPortTotal[p[3]]++);
    const alt = ['debit', 'rotation'].filter(k => this.configs[k]);
    let zones = [...groups.values()].map(g => {
      const c = [0, 1, 2].map(a => g.reduce((s, p) => s + p[a], 0) / g.length);
      const radius = Math.max(8, ...g.map(p => dist(p, c))) + 6;
      const ports = new Array(8).fill(0); g.forEach(p => ports[p[3]]++);
      const pZoneGivenPort = ports.map((m, k) => (perPortTotal[k] ? m / perPortTotal[k] : 0));
      const wash = this.speedAt(c) * washV;
      const remain = Object.fromEntries(alt.map(k => [k, this.configs[k].points.filter(p => dist(p, c) <= radius + 4).length / g.length]));
      let nearest = 0, nd = 1e9; PORTS.forEach(([x, y], k) => { const dd = Math.hypot(c[0] - x, c[1] - y); if (dd < nd) { nd = dd; nearest = k; } });
      return { centroid: c.map(v => +v.toFixed(1)), radius: +radius.toFixed(1), n: g.length, share: g.length / base.chips, trappedShare: g.length / n,
        ports, pZoneGivenPort, washSpeed: +wash.toFixed(3), nearestPort: nearest + 1, depthMm: +(128 - c[2]).toFixed(0), remain, points: g.map(p => p.slice(0, 3)) };
    });
    zones = zones.filter(z => z.n >= 2).sort((a, b) => b.n - a.n);
    const maxN = Math.max(...zones.map(z => z.n), 1);
    zones.forEach((z, i) => {
      z.id = 'Z' + (i + 1);
      const slow = Math.max(0, 1 - z.washSpeed / 0.3);           // lavage lent = piège
      z.severity = +Math.min(1, 0.65 * z.n / maxN + 0.35 * slow).toFixed(2);
      z.level = z.severity >= 0.66 ? 'CRITIQUE' : z.severity >= 0.33 ? 'MAJEURE' : 'MINEURE';
      const side = z.centroid[1] >= 0 ? 'rangée y+' : 'rangée y−';
      const kind = z.washSpeed < 0.11 ? 'zone morte du lavage' : z.washSpeed < 0.3 ? 'zone de lavage lent' : 'zone de dépôt';
      z.label = `${kind}, ${z.depthMm} mm sous l'orifice ${z.nearestPort} (${side})`;
      const origin = z.ports.map((m, k) => [k + 1, m]).filter(([, m]) => m > 0).sort((a, b) => b[1] - a[1]);
      z.originPorts = origin.map(([k]) => k);
      z.treatments = this.treatments(z);
    });
    this.zones = zones; this.scannedAt = Date.now();
    return this.summary();
  }
  treatments(z) {
    const t = [];
    t.push({ kind: 'PREVENTION', title: 'Bouclier 2.0 : empêcher l\'entrée par les orifices ' + z.originPorts.join(', '),
      detail: 'Débit asservi par colonne : vitesse de sortie ≥ seuil de sécurité sur chaque orifice d\'origine pendant le passage de la fraise.' });
    const best = Object.entries(z.remain).sort((a, b) => a[1] - b[1])[0];
    if (best && best[1] <= 0.34) {
      const name = best[0] === 'rotation' ? 'Lavage orienté (4 orientations : 180°, 135°, 225° autour de X, 135° autour de Y)' : 'Débit de lavage ×3 (3 m/s)';
      t.push({ kind: 'CORRECTIF', title: name, detail: `Vide ${Math.round((1 - best[1]) * 100)} % de la zone en simulation.` });
    } else {
      t.push({ kind: 'CORRECTIF', title: `Lance ciblée dans l'orifice ${z.nearestPort} + contrôle endoscopique`,
        detail: 'Ni le débit ×3 ni le lavage orienté ne vident cette zone en simulation : traitement local nécessaire.' });
    }
    if (z.washSpeed < 0.11) t.push({ kind: 'CONCEPTION', title: 'Retour bureau d\'études', detail: 'Zone morte de l\'écoulement : rayon de raccordement ou trou de dessablage à étudier.' });
    return t;
  }
  // Carte vivante : chaque passage de pièce ajoute les copeaux attendus par orifice (jumeau) et les copeaux vus à la vidange (ESP32).
  partDone({ predictedPerPort, drainChips = 0 }) {
    const L = this.live; L.parts++;
    const a = 0.4;                                               // moyenne glissante sur ~2-3 pièces : la carte réagit vite à un changement de recette
    const tot = predictedPerPort.reduce((s, x) => s + x, 0);
    L.portIngress = L.portIngress.map((v, k) => (1 - a) * v + a * (predictedPerPort[k] + (tot > 0 ? drainChips * predictedPerPort[k] / tot : drainChips / 8)));
    L.drainChips = (1 - a) * L.drainChips + a * drainChips;
    L.history.push({ ts: Date.now(), predicted: tot, drain: drainChips }); if (L.history.length > 200) L.history.shift();
  }
  liveZones() {
    const L = this.live;
    return this.zones.map(z => {
      const load = z.pZoneGivenPort.reduce((s, p, k) => s + p * L.portIngress[k], 0);   // copeaux/pièce attendus dans la zone
      const risk = 1 - Math.exp(-load / 0.5);
      const status = L.parts < 1 ? 'NON ÉVALUÉE' : load < 0.02 ? 'NEUTRALISÉE' : load < 0.2 ? 'À SURVEILLER' : 'ACTIVE';
      return { id: z.id, load: +load.toFixed(3), risk: +risk.toFixed(3), status };
    });
  }
  summary() {
    return { scannedAt: this.scannedAt, chips: this.configs.actuel.chips, entered: this.configs.actuel.entres, trapped: this.configs.actuel.points.length,
      zones: this.zones, live: this.liveZones(), parts: this.live.parts };
  }
}

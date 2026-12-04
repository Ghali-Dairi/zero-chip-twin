// Graphiques générés par l'IA : une même spécification sert à l'IHM (SVG) et aux rapports PDF (pdfkit).
// spec = { type:'bar'|'line', title, subtitle?, unit, xLabel?, categories?, x?, series:[{name, values, color?, step?, dash?}],
//          log?, thresholds?:[{value,label,color}], highlight?:index, colors?:[par catégorie] }
import { PORTS, flowSetpoint } from '../twin/model.js';

const C = { blue: '#6f9bd8', light: '#e3e6ec', yellow: '#f0d23a', red: '#ff3b3b', orange: '#ff9a1f', green: '#43c98a', grey: '#9aa3b5', violet: '#c08cff' };
const LV = { CRITIQUE: C.red, MAJEURE: C.orange, MINEURE: C.yellow };

export const CHART_KINDS = {
  vitesses_orifices: 'Vitesse de sortie par orifice (mesure en direct)',
  courbe_entree: 'Probabilité d\'entrée d\'un copeau selon la vitesse locale (MuJoCo)',
  consigne_colonnes: 'Consigne de débit du Bouclier 2.0 le long du passage de fraise',
  strategies_bouclier: 'Bouclier 2.0 : copeaux entrés selon le réglage du débit',
  lavages: 'Carte vivante : rétention des copeaux selon le réglage du lavage (MuJoCo)',
  rincage: 'Carte vivante : part des copeaux restés que le comptage au rinçage sort',
  entonnoir: 'Entonnoir des copeaux : aujourd\'hui, chaque solution seule, les deux ensemble',
  ppm_scenarios: 'Pièces sales livrées par configuration (ppm)',
  zones: 'Copeaux par zone piège',
  debit_pression: 'Débit, consigne et pression (historian)',
  signatures: 'Écart de signature hydraulique des dernières pièces',
  copeaux_pieces: 'Copeaux vus et prévus par pièce',
  repartition_debit: 'Répartition du débit entre les orifices',
};

export function buildChart(kind, ctx, opts = {}) {
  const { twin, scanner, scen, rt, hist } = ctx, opt = ctx.getOpt ? ctx.getOpt() : ctx.opt;
  switch (kind) {
    case 'vitesses_orifices': {
      const v = rt.inst?.v_port || twin.portVelocities(rt.t?.flow_lpm || 0);
      return { type: 'bar', title: CHART_KINDS[kind], subtitle: `débit mesuré ${(rt.t?.flow_lpm ?? 0).toFixed(1)} L/min`, unit: 'm/s', categories: PORTS.map((_, i) => `orif. ${i + 1}`),
        series: [{ name: 'vitesse locale', values: v.map(x => +x.toFixed(3)) }], colors: v.map(x => (x < 0.149 ? C.red : x < 0.224 ? C.orange : C.blue)),
        thresholds: [{ value: 0.149, label: 'plus aucun copeau n\'entre', color: C.red }, { value: 0.224, label: 'cible ×1,5', color: C.green }] };
    }
    case 'courbe_entree':
      return { type: 'line', title: CHART_KINDS[kind], unit: 'P(entrée)', xLabel: 'vitesse locale de sortie (m/s)', x: twin.curve.map(p => +p[0].toFixed(3)),
        series: [{ name: 'P(entrée)', values: twin.curve.map(p => +p[1].toFixed(3)), color: C.red }], thresholds: [{ value: 0, label: '', color: C.grey }] };
    case 'consigne_colonnes': {
      const xs = [], b2 = [], cst = []; const peak = Math.max(...opt.recipe.q_cols_lpm);
      for (let x = -230; x <= 220; x += 2) { xs.push(x); b2.push(flowSetpoint(opt.recipe, x)); cst.push(peak); }
      return { type: 'line', title: CHART_KINDS[kind], unit: 'L/min', xLabel: 'position de la fraise X (mm)', x: xs,
        series: [{ name: 'Bouclier 2.0', values: b2, color: C.blue, step: true }, { name: 'débit constant sûr', values: cst, color: C.grey, dash: true }] };
    }
    case 'strategies_bouclier':
      return { type: 'bar', title: CHART_KINDS[kind], unit: 'copeaux entrés / passage', categories: opt.strategies.map(s => s.nom.split(':')[0].split('(')[0].trim()),
        series: [{ name: 'copeaux entrés', values: opt.strategies.map(s => +s.entered.toFixed(1)) }], colors: opt.strategies.map(s => (s.entered > 0.05 ? C.red : C.green)), log: true,
        highlight: opt.strategies.findIndex(s => s.id === 'b2') };
    case 'lavages': {
      const W = scen.wash.filter(w => w.r !== null);
      return { type: 'bar', title: CHART_KINDS[kind], subtitle: 'copeaux encore dans le circuit après lavage, en % des entrés', unit: '%', categories: W.map(w => w.nom.split('(')[0].trim()),
        series: [{ name: 'rétention', values: W.map(w => +(w.r * 100).toFixed(3)) }], colors: W.map(w => (w.r > 0.05 ? C.red : w.r > 0.006 ? C.orange : C.green)), log: true,
        highlight: opts.highlight ? W.findIndex(w => w.id === opts.highlight) : undefined };
    }
    case 'rincage': {
      const W = scen.wash.filter(w => w.r !== null && w.rinse && w.rinse.remaining + w.rinse.counted > 0);
      return { type: 'bar', title: CHART_KINDS[kind], unit: '% sortis', categories: W.map(w => w.nom.split('(')[0].trim()),
        series: [{ name: 'sortis et comptés au tamis', values: W.map(w => +(w.rinse.removed_frac * 100).toFixed(1)) }], colors: W.map(() => C.blue) };
    }
    case 'entonnoir': {
      const L = opts.lambda ?? 2, u = scen.ultimate({ lambda: L });
      const rows = opts.scenario ? [opts.scenario] : [u.today, u.b2alone, u.mapAlone, u.best];
      const names = opts.scenario ? ['configuration'] : ['Aujourd\'hui', 'Bouclier 2.0 seul', 'Carte vivante seule', 'Les deux ensemble'];
      return { type: 'bar', title: CHART_KINDS[kind], subtitle: 'pour 1 000 copeaux tombés dans les orifices (échelle log)', unit: 'copeaux', log: true,
        categories: ['tombés', 'entrés', 'restés après lavage', 'livrés'],
        series: rows.map((e, i) => ({ name: names[i], values: ['tombes', 'entres', 'restes', 'livres'].map(k => +e.per1000[k].toFixed(4)), color: (opts.scenario ? [C.blue] : [C.red, C.orange, C.yellow, C.green])[i] ?? C.blue })) };
    }
    case 'ppm_scenarios': {
      const L = opts.lambda ?? 2, all = scen.catalogue({ lambda: L });
      return { type: 'bar', title: CHART_KINDS[kind], subtitle: `robuste (défaillance d'une barrière comprise), ${L} copeaux tombés par pièce`, unit: 'ppm', log: true,
        categories: all.map(e => e.nom), series: [{ name: 'ppm robuste', values: all.map(e => +Math.max(0.01, e.ppm_escape_robust).toFixed(2)) }],
        colors: all.map(e => (e.ppm_escape_robust < 100 ? C.green : e.ppm_escape_robust < 10000 ? C.orange : C.red)), highlight: all.length - 1 };
    }
    case 'zones': {
      const Z = scanner.zones, live = Object.fromEntries(scanner.liveZones().map(l => [l.id, l]));
      return { type: 'bar', title: CHART_KINDS[kind], subtitle: 'copeaux restés après le lavage actuel (simulation), état de la carte vivante', unit: 'copeaux',
        categories: Z.map(z => `${z.id}${live[z.id] ? ' · ' + live[z.id].status.toLowerCase() : ''}`), series: [{ name: 'copeaux', values: Z.map(z => z.n) }],
        colors: Z.map(z => (live[z.id]?.status === 'NEUTRALISÉE' ? C.green : LV[z.level])) };
    }
    case 'debit_pression': {
      const min = opts.minutes ?? 3, d = hist.series(['flow_lpm', 'flow_sp_lpm', 'pressure_bar'], Date.now() - min * 60e3, Date.now());
      const f = d.flow_lpm || [], step = Math.max(1, Math.ceil(f.length / 300));
      const pick = a => (a || []).filter((_, i) => i % step === 0);
      return { type: 'line', title: CHART_KINDS[kind], subtitle: `${min} dernières minutes`, unit: 'L/min · bar×50', xLabel: 'temps (s)',
        x: pick(f).map(p => Math.round((p[0] - Date.now()) / 1000)),
        series: [{ name: 'débit L/min', values: pick(f).map(p => p[1]), color: C.light }, { name: 'consigne', values: pick(d.flow_sp_lpm).map(p => p[1]), color: C.blue, step: true, dash: true },
          { name: 'pression ×50 (bar)', values: pick(d.pressure_bar).map(p => +(p[1] * 50).toFixed(2)), color: C.yellow }] };
    }
    case 'signatures': {
      const P = hist.parts(20).reverse();
      return { type: 'bar', title: CHART_KINDS[kind], unit: 'écart r %', categories: P.map(p => p.sn.slice(-6)), series: [{ name: 'Δr %', values: P.map(p => p.r_dev_pct ?? 0) }],
        colors: P.map(p => (p.verdict === 'OK' ? C.blue : C.red)), thresholds: [{ value: 25, label: 'BLOCKED', color: C.red }, { value: -25, label: 'LEAK', color: C.red }] };
    }
    case 'copeaux_pieces': {
      const P = hist.parts(20).reverse();
      return { type: 'bar', title: CHART_KINDS[kind], unit: 'copeaux', categories: P.map(p => p.sn.slice(-6)),
        series: [{ name: 'vus à la vidange', values: P.map(p => p.chips ?? 0), color: C.red }, { name: 'prévus par le jumeau', values: P.map(p => +(p.pred_ingress ?? 0).toFixed(2)), color: C.orange }] };
    }
    case 'repartition_debit':
      return { type: 'bar', title: CHART_KINDS[kind], subtitle: 'vitesse relative à la moyenne (écoulement potentiel dans le circuit réel)', unit: '× moyenne',
        categories: PORTS.map((_, i) => `orif. ${i + 1}`), series: [{ name: 'part relative', values: twin.share.map(x => +x.toFixed(2)) }],
        colors: twin.share.map(x => (x < 0.6 ? C.red : x < 1 ? C.orange : C.blue)), thresholds: [{ value: 1, label: 'moyenne', color: C.grey }] };
    default: return null;
  }
}

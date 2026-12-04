// Simulateur de ligne (Monte-Carlo, calé MuJoCo) : chaque culasse traverse OP20 (empêcher) → OP30 (déloger) → OP40 (prouver).
// Produit les statistiques d'un scénario et le parcours détaillé d'un échantillon de pièces pour la relecture 3D.
const poisson = (l, rnd) => { let k = 0, p = Math.exp(-l), s = p; const u = rnd(); while (u > s && k < 500) { k++; p *= l / k; s += p; } return k; };
const binom = (n, p, rnd) => { let k = 0; for (let i = 0; i < n; i++) if (rnd() < p) k++; return k; };
function mulberry(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// Durées de station (s) pour l'animation et le débit : base + temps ajouté par la brique (scénarios)
export const STATION_BASE = { op20: 22, transfert: 4, op30: 8, op40: 4 };

export function simulateLine(scen, { prevention = 'b2', wash = 'toux_asym', control = 'rincage_traceurs', lambda = 2, parts = 1000, seed = 42, pfailScale = 1, sample = 120 } = {}) {
  const P = scen.prevention.find(x => x.id === prevention), W = scen.wash.find(x => x.id === wash && x.r !== null), C = scen.control.find(x => x.id === control);
  if (!P || !W || !C) throw new Error('combinaison inconnue');
  const none = scen.prevention[0], rnd = mulberry(seed);
  const pDefect = 0.08, pLeak = 0.04;                                       // signatures anormales (même fréquence que l'appareil virtuel)
  const S = { parts, fallen: 0, entered: 0, afterWash: 0, counted: 0, recycled: 0, retained: 0, deliveredDirty: 0, deliveredChips: 0, barrierFail: 0, clean: 0 };
  const trace = [];
  for (let i = 0; i < parts; i++) {
    const fail = rnd() < P.pfail * pfailScale; if (fail) S.barrierFail++;
    const fe = fail ? none.fe : P.fe;
    const fallen = poisson(lambda, rnd), entered = binom(fallen, fe, rnd);
    const u = rnd(), sig = u < pDefect ? 'BLOCKED' : u < pDefect + pLeak ? 'LEAK' : 'OK';
    let afterWash = binom(entered, W.r, rnd), counted = 0, stuck = afterWash, recycled = false, disposition;
    if (sig !== 'OK' && (prevention === 'b2')) { disposition = sig === 'BLOCKED' ? 'RETENUE_ENDOSCOPIE' : 'RETENUE_LAVAGE_RENFORCE'; S.retained++; stuck = 0; }
    else if (C.id === 'aucun') disposition = 'LIVREE';
    else {
      counted = binom(afterWash, W.rinse?.removed_frac ?? 0, rnd); stuck = afterWash - counted;
      if (counted > 0) { recycled = true; S.recycled++; stuck = binom(stuck, W.r, rnd); }
      disposition = recycled ? 'RECYCLEE_LIBEREE' : 'LIBEREE';
    }
    S.fallen += fallen; S.entered += entered; S.afterWash += afterWash; S.counted += counted;
    if (disposition.startsWith('LIV') || disposition.startsWith('LIB') || disposition.startsWith('RECY')) { if (stuck > 0) { S.deliveredDirty++; S.deliveredChips += stuck; } else S.clean++; }
    if (i < sample) trace.push({ i, sn: `SIM-${String(i + 1).padStart(4, '0')}`, fallen, entered, afterWash, counted, stuck, recycled, sig, fail, disposition });
  }
  const dt = (P.dt_s || 0) + (W.dt_s || 0) + (C.dt_s || 0);
  const cycle = { op20: STATION_BASE.op20 + (P.dt_s || 0), op30: STATION_BASE.op30 + (W.dt_s || 0), op40: STATION_BASE.op40 + (C.dt_s || 0) };
  const bottleneck = Object.entries(cycle).sort((a, b) => b[1] - a[1])[0];
  return {
    config: { prevention: P.id, wash: W.id, control: C.id, lambda, parts, noms: [P.nom, W.nom, C.nom] },
    stats: { ...S, ppmDirty: 1e6 * S.deliveredDirty / Math.max(1, parts - S.retained), recycledPct: 100 * S.recycled / parts },
    timing: { added_s: dt, cycle, bottleneck: { station: bottleneck[0], s: bottleneck[1] }, partsPerHour: Math.round(3600 / bottleneck[1]) },
    trace, model: { fe: P.fe, retention: W.r, rinse_removed: W.rinse?.removed_frac ?? 0, pfail: P.pfail * pfailScale },
  };
}

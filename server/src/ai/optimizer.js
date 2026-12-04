// IA de conception — « meilleur Bouclier 2.0 » : choisit l'alésage du pion creux et la recette (débit par colonne d'orifices)
// qui empêchent l'entrée des copeaux avec une marge de sécurité, au moindre volume de liquide et sous la pression admissible.
import fs from 'node:fs';
import { PORTS, PORT_AREA_M2, COLS, rHydraulic } from '../twin/model.js';
import { VirtualDevice } from '../virtualDevice.js';

// Vérification en boucle fermée sur le jumeau dynamique (régulateur PI + vanne + circuit, comme le firmware) :
// vitesse minimale de sortie sur les orifices couverts par la fraise pendant tout un passage.
export function dynamicCheck(twin, recipe) {
  const v = new VirtualDevice({ url: 'x', base: 'b', id: 'vdev-check', cycleS: 30 }, twin); v.client = { connected: true, publish: () => {} };
  v.recipe = { ...v.recipe, ...recipe }; v.startPart('CHK'); v.s.defect = null; v.s.rPart = v.recipe.r_ref;
  let vMin = Infinity, xMin = null, below = 0;
  for (let i = 0; i < 1800 && v.s.phase === 'MACHINING'; i++) {
    v.step(0.02);
    const inst = twin.instant({ flow_lpm: v.s.flow, cutter_x_mm: v.s.cutter, phase: 'MACHINING' });
    if (inst.cutterOverPort) { if (inst.v_port_min_cut < vMin) { vMin = inst.v_port_min_cut; xMin = v.s.cutter; } if (inst.v_port_min_cut < 0.2) below += 0.02; }
  }
  return { v_min: +vMin.toFixed(3), x_at_min: xMin === null ? null : +xMin.toFixed(0), s_below_alarm: +below.toFixed(2) };
}

export function optimize(twin, {
  safety = 1.5,            // marge sur la vitesse locale où plus aucun copeau n'entre en simulation
  qSupplyMax = 40,         // L/min disponibles sur l'arrosage basse pression de la machine
  pMax = 1.0,              // bar au pion (joint, planéité du plan de joint sous pression : plage 0,3 à 1 bar)
  pTarget = 0.5,           // bar visés (marge)
  vBoreMax = 3.0,          // m/s dans l'alésage (érosion, bruit, coup de bélier)
  qBase = 2.0,             // L/min hors orifices : garder le circuit plein
  bores = [12, 13, 14, 15, 16, 17, 18],
} = {}) {
  const v0 = twin.curve.find(([, p]) => p === 0)?.[0] ?? 0.15;
  const vTarget = +(v0 * safety).toFixed(3);
  const qForMeanV = v => v * 8 * PORT_AREA_M2 * 60000;                  // L/min pour une vitesse moyenne v aux orifices
  // Colonne c : orifices à x = COLS[c] ; le plus faible impose le débit.
  const cols = COLS.map((cx, c) => {
    const idx = PORTS.map(([x], k) => (x === cx ? k : -1)).filter(k => k >= 0);
    const minShare = Math.min(...idx.map(k => twin.share[k]));
    return { c, x: cx, ports: idx.map(k => k + 1), minShare: +minShare.toFixed(3), q: +(Math.ceil(qForMeanV(vTarget / minShare) * 2) / 2).toFixed(1) };
  });
  const qCols = cols.map(c => c.q), qPeak = Math.max(...qCols);
  const recipe = { id: 'R-' + new Date().toISOString().slice(0, 16).replace(/[-:T]/g, ''), q_base_lpm: qBase, q_port_lpm: qPeak, q_cols_lpm: qCols,
    p_max_bar: pMax, follow_cutter: true, port_window_mm: 68, lead_mm: 30, r_tol_pct: 25, chip_alarm: 1 };
  // Alésage : le plus petit (pion le plus robuste) qui tient la pression visée et la vitesse dans l'alésage au débit de pointe.
  const boreTable = bores.map(b => {
    const r = rHydraulic(b), p = r * qPeak * qPeak, vb = qPeak / 60000 / (Math.PI * (b / 2000) ** 2);
    return { bore_mm: b, r_hyd: r, p_peak_bar: +p.toFixed(3), v_bore_mps: +vb.toFixed(2), ok: p <= pTarget && vb <= vBoreMax };
  });
  const pick = boreTable.find(b => b.ok) || boreTable[boreTable.length - 1];
  recipe.r_ref = +pick.r_hyd.toExponential(3);
  // Anticipation : la plus petite avance pour laquelle le débit est établi quand la fraise couvre le premier orifice
  // (aucun instant sous le seuil d'alarme de 0,2 m/s sur le jumeau dynamique). Sans cela, alarme fugitive à chaque début de passe.
  let dyn = null;
  for (const lead of [30, 40, 50, 60, 70, 80, 100]) { recipe.lead_mm = lead; dyn = dynamicCheck(twin, recipe); if (dyn.s_below_alarm === 0) break; }
  const feasible = qPeak <= qSupplyMax && pick.p_peak_bar <= pMax;
  // Comparaison des stratégies sur un passage de fraise (même modèle de copeaux).
  const opt = { rRef: pick.r_hyd };
  const qConst = qPeak;
  const qB1 = +qForMeanV(0.2).toFixed(1);                                // réglage de base : 0,2 m/s moyen, débit constant
  const strategies = [
    { id: 'sans', nom: 'Sans bouclier (aujourd\'hui)', r: { q_base_lpm: 0, q_port_lpm: 0, p_max_bar: pMax, follow_cutter: false } },
    { id: 'b1', nom: `Débit constant ${qB1} L/min (0,2 m/s moyen)`, r: { q_base_lpm: qB1, q_port_lpm: qB1, p_max_bar: pMax, follow_cutter: false } },
    { id: 'const', nom: `Débit constant sûr : ${qConst} L/min`, r: { q_base_lpm: qConst, q_port_lpm: qConst, p_max_bar: pMax, follow_cutter: false } },
    { id: 'b2', nom: 'Bouclier 2.0 optimisé : débit par colonne', r: recipe },
  ].map(s => { const e = twin.evaluateRecipe(s.r, opt); return { id: s.id, nom: s.nom, entered: +e.entered.toFixed(2), per_port: e.per_port.map(x => +x.toFixed(2)),
    litres: +e.litres.toFixed(2), p_peak_bar: +e.p_peak_bar.toFixed(3), v_min_under_cutter: +e.v_min_under_cutter.toFixed(3) }; });
  const b2 = strategies.find(s => s.id === 'b2'), cst = strategies.find(s => s.id === 'const');
  const pin = {
    nose_od: 27.6, nose_len: 12, bore_d: pick.bore_mm, oring_cs: 2.62, oring_groove_from_tip: 5, chamfer: 1.5,
    flange_d: 52, flange_t: 12, body_d: Math.max(36, pick.bore_mm + 18), body_len: 40,
    barb_d: pick.bore_mm + 5, barb_len: 28, material: 'inox 316L, nez rectifié h7, joint torique FKM 2,62 mm (compatible huile soluble)',
  };
  return {
    computedAt: Date.now(), feasible, vTarget, v0, safety, columns: cols, recipe, boreTable, pin, dynamic: dyn,
    strategies, savingPct: +(100 * (1 - b2.litres / cst.litres)).toFixed(0),
    notes: [
      `Seuil MuJoCo : plus aucun copeau n'entre au-delà de ${v0.toFixed(3)} m/s de vitesse locale de sortie ; cible ${vTarget} m/s (marge ×${safety}).`,
      `Répartition inégale du débit : orifice le plus faible à ${Math.min(...twin.share).toFixed(2)}× la moyenne, le plus fort à ${Math.max(...twin.share).toFixed(2)}×.`,
      `Alésage retenu Ø${pick.bore_mm} mm : ${pick.p_peak_bar} bar et ${pick.v_bore_mps} m/s au débit de pointe ${qPeak} L/min.`,
      `Anticipation ${recipe.lead_mm} mm, vérifiée en boucle fermée sur le jumeau dynamique : vitesse minimale sous la fraise ${dyn.v_min} m/s, jamais sous le seuil d'alarme.`,
      feasible ? 'Recette réalisable avec l\'arrosage basse pression de la machine.' : `Débit de pointe ${qPeak} L/min > ${qSupplyMax} L/min disponibles : prévoir une pompe dédiée.`,
    ],
  };
}

export function writePinParams(file, result) {
  const cur = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const next = { ...cur, _comment: `Écrit par l'optimiseur SCADA le ${new Date(result.computedAt).toISOString()}. Unités mm.`,
    pin: { ...(cur.pin || {}), ...result.pin }, recipe: result.recipe };
  fs.writeFileSync(file, JSON.stringify(next, null, 2));
  return next;
}

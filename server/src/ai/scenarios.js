// Les deux solutions du produit et leurs réglages : BOUCLIER 2.0 (empêcher l'entrée à l'usinage, OP20) et
// CARTE VIVANTE DES PIÈGES (localiser les zones, guider le lavage OP30, compter au rinçage OP40, se mettre à jour).
// Chaque chiffre porte sa source : MuJoCo (simulé dans le circuit réel), jumeau (modèle dynamique de l'ESP32), ou hypothèse à qualifier par essai.
import fs from 'node:fs';
import path from 'node:path';
import { VirtualDevice } from '../virtualDevice.js';

// Jumeau dynamique : fraction des copeaux tombés dans les orifices qui entrent, pour une recette (régulation, constante de temps de vanne comprises).
function dynamicEntry(twin, recipe, reps = 4) {
  let fall = 0, pred = 0, litres = 0;
  for (let r = 0; r < reps; r++) {
    const v = new VirtualDevice({ url: 'x', base: 'b', id: 'vdev-scen', cycleS: 30 }, twin); v.client = { connected: true, publish: () => {} };
    v.recipe = { ...v.recipe, ...recipe }; v.startPart('S'); v.s.defect = null; v.s.rPart = v.recipe.r_ref;
    for (let i = 0; i < 1600 && v.s.phase === 'MACHINING'; i++) {
      v.step(0.02);
      const s = twin.instant({ flow_lpm: v.s.flow, cutter_x_mm: v.s.cutter, phase: 'MACHINING' });
      s.under.forEach((u, k) => { if (u) { fall += 0.6 * 0.02; pred += 0.6 * 0.02 * s.p_enter[k]; } });
      litres += v.s.flow / 60 * 0.02;
    }
  }
  return { fe: pred / fall, litres: litres / reps };
}

export class Scenarios {
  constructor(dataDir, twin, optRecipe) {
    this.sim = JSON.parse(fs.readFileSync(path.join(dataDir, 'scenarios_sim.json'), 'utf8'));
    const W = this.sim.washes;
    const constant = { q_base_lpm: 9.1, q_port_lpm: 9.1, follow_cutter: false, port_window_mm: 68 };
    const b1 = dynamicEntry(twin, constant), b2 = dynamicEntry(twin, optRecipe);
    // Plancher statistique : au-delà de la vitesse cible, aucun copeau n'est entré sur n essais MuJoCo → on retient (0,5)/(n+1), pas 0.
    let n0 = 0, e0 = 0; const vT = 0.224;
    for (const r of twin.sweep.sweep) r.per_port.forEach((e, k) => { if (twin.share[k] * r.v_mps >= vT) { n0 += r.chips / 8; e0 += e; } });
    this.feFloor = (e0 + 0.5) / (n0 + 1);
    b2.fe = Math.max(b2.fe, this.feFloor);
    const free = W.actuel.entered / this.sim.chips_per_run;
    // Le produit a DEUX solutions. Tout réglage ci-dessous appartient à l'une des deux :
    // ---------- solution 1 · BOUCLIER 2.0 (OP20, pendant le surfaçage) : réglages du bouclier
    this.prevention = [
      { id: 'aucune', nom: 'Sans Bouclier (aujourd\'hui)', module: 'référence', fe: free, src: 'MuJoCo', litres: 0, dt_s: 0, cout: 0, trl: 9, pfail: 0,
        note: `${W.actuel.entered} copeaux entrés sur ${this.sim.chips_per_run} tombés dans les orifices.` },
      { id: 'b1', nom: 'Bouclier, réglage de base (débit constant 9,1 L/min)', module: 'Bouclier 2.0', fe: b1.fe, src: 'jumeau + MuJoCo', litres: b1.litres, dt_s: 0, cout: 2, trl: 4, pfail: 0.01,
        note: 'Les orifices 1 à 4 restent sous le seuil : le débit se répartit trop inégalement. D\'où le débit par colonne.' },
      { id: 'b2', nom: 'Bouclier 2.0 (pion creux, débit par colonne + anticipation)', module: 'Bouclier 2.0', fe: b2.fe, src: 'jumeau + MuJoCo', litres: b2.litres, dt_s: 0, cout: 2, trl: 4, pfail: 0.01,
        note: `Plancher statistique ${(this.feFloor * 100).toFixed(3)} % (0 entrée sur ${n0} copeaux MuJoCo au-dessus de ${vT} m/s). Signature hydraulique de chaque pièce : un défaut du pion ou un passage bouché se voit.` },
    ];
    // ---------- solution 2 · CARTE VIVANTE DES PIÈGES : (a) le lavage guidé par la carte (OP30)
    // Rétention estimée (Jeffreys) : (restés + 0,5) / (entrés + 1) — un 0/946 simulé n'est pas un zéro garanti.
    const w = (id, nom, module, key, dt, cout, trl, note) => { const x = W[key]; if (!x) return null;
      return { id, nom, module, r: (x.remaining + 0.5) / (x.entered + 1), r_obs: x.retention, src: 'MuJoCo', dt_s: dt, cout, trl, rinse: x.rinse,
        note: (note ? note + ' ' : '') + `${x.remaining} restés sur ${x.entered} entrés.` }; };
    const G = 'Carte vivante · lavage guidé';
    this.wash = [
      w('actuel', 'Lavage actuel, non guidé (orifices en bas, 1 m/s)', 'référence', 'actuel', 0, 0, 9),
      w('debit_x3', 'Lavage guidé · débit ×3 (3 m/s)', G, 'debit_x3', 0, 2, 8),
      w('oriente', 'Lavage guidé · 4 orientations', G, 'oriente', 12, 2, 7),
      w('oriente_x3', 'Lavage guidé · 4 orientations à 3 m/s', G, 'oriente_x3', 12, 2, 6),
      w('toux', 'Lavage guidé · impulsions symétriques (±3 m/s, 0,1 s / 0,1 s)', G, 'toux', 14, 2, 5,
        'Réglage écarté par le jumeau : les impulsions symétriques se compensent, le copeau fait des allers-retours et s\'enfonce.'),
      w('toux_asym', 'Lavage guidé · impulsions asymétriques (aller 0,25 s / retour 0,05 s), 4 orientations', G, 'toux_asym', 14, 2, 4,
        'Réglage retenu par le jumeau : le retour court décolle le copeau, l\'aller long le transporte vers la sortie.'),
      w('toux_guidee', 'Lavage guidé · impulsions asymétriques + 3 m/s dans les orientations des zones actives', G, 'toux_asym_x3_oriente', 18, 2, 4),
    ].filter(Boolean);
    // ---------- solution 2 · CARTE VIVANTE DES PIÈGES : (b) le comptage qui met la carte à jour (OP40)
    const K = 'Carte vivante · comptage';
    this.control = [
      { id: 'aucun', nom: 'Sans comptage', module: 'référence', dt_s: 0, cout: 0, trl: 9 },
      { id: 'rincage', nom: 'Comptage au rinçage (inversé, tamis filmé, nouveau cycle si un copeau sort)', module: K, dt_s: 10, cout: 2, trl: 6, src: 'MuJoCo' },
      { id: 'rincage_traceurs', nom: 'Comptage au rinçage + traceurs-témoins par équipe', module: K, dt_s: 10, cout: 2, trl: 5, src: 'MuJoCo', proof: true },
    ];
  }
  // Une combinaison, par pièce, avec lambda copeaux tombés dans les orifices par pièce.
  evaluate(pId, wId, cId, { lambda = 2, pfailScale = 1 } = {}) {
    const P = this.prevention.find(x => x.id === pId), Wsh = this.wash.find(x => x.id === wId), C = this.control.find(x => x.id === cId);
    if (!P || !Wsh || !C || Wsh.r === null) return null;
    const none = this.prevention[0];
    const esc = fe => {
      const m = lambda * fe * Wsh.r;                                        // copeaux restés après lavage
      if (C.id === 'aucun') return { m, dirty: 1 - Math.exp(-m), escape: 1 - Math.exp(-m), delivered: m };
      const f = Wsh.rinse.removed_frac, mStuck = m * (1 - f), mCount = m * f;   // le rinçage inversé sort et compte une partie des restés
      // Rien compté : pièce libérée (sale si des copeaux sont coincés). Compté : recyclage (nouveau lavage + rinçage), coincés réduits par la même rétention.
      const pNo = Math.exp(-mCount);
      const escape = (1 - Math.exp(-mStuck)) * pNo + (1 - pNo) * (1 - Math.exp(-mStuck * Wsh.r));
      return { m, dirty: 1 - Math.exp(-m), escape, delivered: mStuck * (pNo + (1 - pNo) * Wsh.r) };
    };
    const pf = P.pfail * pfailScale;
    // Dans la signature (Bouclier 2.0), une défaillance détectée oriente la pièce vers le lavage renforcé : on la compte avec le lavage choisi.
    const ok = esc(P.fe), ko = esc(none.fe);
    const escRobust = (1 - pf) * ok.escape + pf * ko.escape;
    const dt = P.dt_s + Wsh.dt_s + C.dt_s, cost = P.cout + Wsh.cout + C.cout, trl = Math.min(P.trl, Wsh.trl, C.trl);
    const hypo = [P, Wsh, C].some(x => x.src === 'hypothèse');
    return {
      id: `${P.id}+${Wsh.id}+${C.id}`, prevention: P.id, wash: Wsh.id, control: C.id,
      noms: [P.nom, Wsh.nom, C.nom],
      per1000: { tombes: 1000, entres: 1000 * P.fe, restes: 1000 * P.fe * Wsh.r, livres: 1000 * ok.delivered / lambda },
      entered_part: lambda * P.fe, remaining_part: ok.m, ppm_dirty: 1e6 * ok.dirty, ppm_escape: 1e6 * ok.escape, ppm_escape_robust: 1e6 * escRobust,
      litres: P.litres, dt_s: dt, cost, trl, hypothese: hypo, proof: !!C.proof,
    };
  }
  all(opts) {
    const out = [];
    for (const p of this.prevention) for (const w of this.wash) for (const c of this.control) { const e = this.evaluate(p.id, w.id, c.id, opts); if (e) out.push(e); }
    return out;
  }
  // Configurations lisibles : aujourd'hui, chaque solution seule, les deux ensemble.
  catalogue(opts = {}) {
    const S = (nom, p, w, c, desc) => ({ nom, desc, ...this.evaluate(p, w, c, opts) });
    const u = this.ultimate(opts);
    return [
      S('Aujourd\'hui', 'aucune', 'actuel', 'aucun', 'Circuit vide et ouvert pendant le surfaçage, lavage actuel, pas de comptage.'),
      S('Bouclier 2.0 seul', 'b2', 'actuel', 'aucun', 'Les copeaux n\'entrent plus ; mais rien ne rattrape une défaillance du pion.'),
      { nom: 'Carte vivante seule', desc: 'Le lavage guidé et le comptage rattrapent les copeaux entrés ; mais ils entrent toujours.', ...u.mapAlone },
      { nom: 'Bouclier 2.0 + Carte vivante', desc: 'Empêcher l\'entrée, puis déloger et compter ce qui passerait quand même : chaque solution couvre la défaillance de l\'autre.', ...u.best },
    ].filter(x => x.id);
  }
  // Les deux solutions ensemble : meilleurs réglages (défaillance d'une barrière comprise), temps ajouté ≤ maxDt.
  ultimate({ lambda = 2, maxDt = 30, pfailScale = 1 } = {}) {
    const all = this.all({ lambda, pfailScale });
    const rank = (a, b) => a.ppm_escape_robust - b.ppm_escape_robust || (b.proof - a.proof) || a.dt_s - b.dt_s || a.cost - b.cost;
    const cands = all.filter(e => e.dt_s <= maxDt).sort(rank);
    const best = cands[0];
    const mapAlone = cands.filter(e => e.prevention === 'aucune' && e.wash !== 'actuel' && e.control !== 'aucun')[0];
    // Front de Pareto robustesse / temps de cycle ajouté
    const pareto = [...all].sort((a, b) => a.dt_s - b.dt_s || a.ppm_escape_robust - b.ppm_escape_robust)
      .reduce((acc, e) => { if (!acc.length || e.ppm_escape_robust < acc[acc.length - 1].ppm_escape_robust - 1e-9) acc.push(e); return acc; }, []);
    const today = this.evaluate('aucune', 'actuel', 'aucun', { lambda, pfailScale });
    const b2alone = this.evaluate('b2', 'actuel', 'aucun', { lambda, pfailScale });
    return { best, mapAlone, pareto, today, b2alone, lambda, maxDt, candidates: all.length };
  }
  describe() { return { prevention: this.prevention, wash: this.wash, control: this.control, note: this.sim.note, chips: this.sim.chips_per_run }; }
}

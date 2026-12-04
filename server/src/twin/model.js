// Jumeau numérique du Bouclier 2.0 : hydraulique du circuit + probabilité d'entrée des copeaux par orifice,
// calée sur les simulations MuJoCo (simulation/sweep_bouclier.py) dans le volume réel du circuit d'eau.
import fs from 'node:fs';
import path from 'node:path';

export const PORTS = [[-123, 64], [-123, -64], [-41, 64], [-41, -64], [41, 64], [41, -64], [123, 64], [123, -64]];
export const PORT_D_MM = 11;
export const PORT_AREA_M2 = Math.PI * (PORT_D_MM / 2000) ** 2;          // 95 mm² par orifice
export const CUTTER_R_MM = 62.5;
export const COLS = [-123, -41, 41, 123];

// Loi de consigne du firmware (INTERFACES.md §4), dupliquée ici pour que le jumeau et l'ESP32 calculent la même chose.
export function flowSetpoint(r, x) {
  const w = r.port_window_mm ?? 68;
  const colQ = c => (Array.isArray(r.q_cols_lpm) ? r.q_cols_lpm[c] : r.q_port_lpm);
  if (r.follow_cutter === false) return Array.isArray(r.q_cols_lpm) ? Math.max(...r.q_cols_lpm) : r.q_port_lpm;
  // lead_mm : anticipation côté approche de la fraise (elle avance vers +X), pour que le débit soit établi
  // avant que la fraise couvre l'orifice (constante de temps vanne + circuit ≈ 0,3–0,5 s).
  const lead = r.lead_mm ?? 0;
  let q = null;
  COLS.forEach((cx, c) => { const d = x - cx; if (d > -(w + lead) && d < w) q = Math.max(q ?? 0, colQ(c)); });
  return q ?? r.q_base_lpm;
}

// Perte de charge en aval du capteur de pression (pion creux + circuit), en bar/(L/min)².
// Pion : K ≈ 6 (entrée, alésage, sortie dans la culasse) sur la section de l'alésage ; circuit : 8 orifices en parallèle, K ≈ 1,5.
export function rHydraulic(boreMm, { kPin = 6, kCirc = 1.5 } = {}) {
  const rho = 1000, aPin = Math.PI * (boreMm / 2000) ** 2, aPorts = 8 * PORT_AREA_M2;
  const r = kPin * rho / (2 * aPin * aPin) + kCirc * rho / (2 * aPorts * aPorts);   // Pa/(m³/s)²
  return r / 1e5 / 3.6e9;
}

export class TwinModel {
  constructor(dataDir) {
    const sweep = JSON.parse(fs.readFileSync(path.join(dataDir, 'bouclier_sweep.json'), 'utf8'));
    this.sweep = sweep;
    this.share = sweep.port_share;                       // vitesse relative de chaque orifice (moyenne = 1)
    // Points (vitesse locale à l'orifice, fraction entrée) mis en commun sur les 8 orifices, puis courbe monotone.
    const pts = [];
    for (const r of sweep.sweep) {
      const perSpawn = r.chips / 8;
      r.per_port.forEach((n, i) => pts.push([this.share[i] * r.v_mps, n / perSpawn]));
    }
    pts.sort((a, b) => a[0] - b[0]);
    // Moyenne glissante par classes de 0,03 m/s puis enveloppe décroissante (plus de débit ne peut pas faire entrer plus de copeaux).
    const bins = new Map();
    for (const [v, f] of pts) { const k = Math.round(v / 0.03); const b = bins.get(k) || [0, 0, 0]; b[0] += v; b[1] += f; b[2]++; bins.set(k, b); }
    let curve = [...bins.values()].map(([sv, sf, n]) => [sv / n, Math.min(1, sf / n)]).sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < curve.length; i++) curve[i][1] = Math.min(curve[i][1], curve[i - 1][1]);
    if (curve[0][0] > 0) curve.unshift([0, curve[0][1]]);
    this.curve = curve;                                   // [[v_local m/s, P(entrée)]]
    this.pFree = curve[0][1];                             // sans bouclier
  }
  pEnter(v) {                                             // interpolation linéaire, 0 au-delà du dernier point nul
    const c = this.curve; if (v <= c[0][0]) return c[0][1];
    for (let i = 1; i < c.length; i++) if (v <= c[i][0]) { const [x0, y0] = c[i - 1], [x1, y1] = c[i]; return y0 + (y1 - y0) * (v - x0) / (x1 - x0); }
    return c[c.length - 1][1];
  }
  // Vitesses de sortie par orifice pour un débit total (L/min) ; facteurs d'équilibrage optionnels (gicleurs calibrés).
  portVelocities(qLpm, balance = null) {
    const q = qLpm / 60000;                               // m³/s
    let s = this.share.map((x, i) => x * (balance ? balance[i] : 1));
    const m = s.reduce((a, b) => a + b, 0) / s.length; s = s.map(x => x / m);
    return s.map(x => x * q / (8 * PORT_AREA_M2));
  }
  portsUnderCutter(xCutter) {
    return PORTS.map(([px]) => Math.abs(xCutter - px) < CUTTER_R_MM + PORT_D_MM / 2);
  }
  // État instantané pour la télémétrie : vitesses, risque, orifices sous la fraise.
  instant(t) {
    const v = this.portVelocities(Math.max(0, t.flow_lpm || 0), this.balance);
    const under = this.portsUnderCutter(t.cutter_x_mm ?? -999);
    const pe = v.map(x => this.pEnter(x));
    const cut = v.filter((_, i) => under[i]);
    return {
      v_port: v, p_enter: pe, under,
      v_port_min: Math.min(...v), cutterOverPort: under.some(Boolean),
      v_port_min_cut: cut.length ? Math.min(...cut) : null,
      // copeaux attendus par seconde sous la fraise : production ~ 6 copeaux/s tombant par orifice couvert (ordre de grandeur surfaçage)
      ingress_rate: t.phase === 'MACHINING' ? pe.reduce((a, p, i) => a + (under[i] ? p * 6 : 0), 0) : 0,
    };
  }
  // Évaluation d'une recette sur un passage complet de fraise (−200 → +200 mm) : copeaux entrés attendus, consommation, pression.
  evaluateRecipe(r, { rRef = 3.5e-4, feedMmS = 20, chipsPerPort = 120, balance = null } = {}) {
    const dt = 0.05; let vol = 0, pMax = 0, entered = 0, minV = Infinity; const perPort = new Array(8).fill(0);
    for (let x = -200; x <= 200; x += feedMmS * dt) {
      const under = this.portsUnderCutter(x);
      const q = flowSetpoint(r, x);
      const p = rRef * q * q; pMax = Math.max(pMax, p);
      const qEff = p > r.p_max_bar ? Math.sqrt(r.p_max_bar / rRef) : q;   // la boucle de pression limite le débit
      vol += qEff / 60 * dt;
      const v = this.portVelocities(qEff, balance);
      under.forEach((u, i) => { if (u) { minV = Math.min(minV, v[i]); const e = this.pEnter(v[i]) * chipsPerPort * dt * feedMmS / (2 * (CUTTER_R_MM + 5.5)); entered += e; perPort[i] += e; } });
    }
    return { entered, per_port: perPort, litres: vol, p_peak_bar: Math.min(pMax, r.p_max_bar), p_unlimited_bar: pMax, v_min_under_cutter: minV,
      chips_without: 8 * chipsPerPort * this.pFree };
  }
}

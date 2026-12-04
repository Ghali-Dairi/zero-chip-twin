// Appareil virtuel : ESP32 simulé qui parle exactement le protocole de INTERFACES.md (MQTT), avec un modèle d'installation
// (vanne → débit → pression), la même loi de consigne et le même calcul de signature que le firmware.
// Les copeaux qui entrent viennent du jumeau (probabilité MuJoCo par orifice) : une mauvaise recette laisse vraiment passer des copeaux.
import mqtt from 'mqtt';
import { flowSetpoint, PORTS } from './twin/model.js';

export const SPINDLE_START_S = 1.5;
const rnd = (a = 1) => (Math.random() * 2 - 1) * a;
const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const poisson = l => { let k = 0, p = Math.exp(-l), s = p, u = Math.random(); while (u > s && k < 500) { k++; p *= l / k; s += p; } return k; };

export class VirtualDevice {
  constructor({ url, username, password, base, id, cycleS }, twin) {
    this.id = id; this.topic = `${base}/${id}`; this.twin = twin; this.cycleS = cycleS;
    this.conn = { url, username, password };
    // Recette de départ = réglage de base (débit constant 0,2 m/s moyen) : la démonstration montre l'apport du débit par colonne.
    this.recipe = { id: 'R-CONSTANT', q_base_lpm: 9.1, q_port_lpm: 9.1, p_max_bar: 1.0, follow_cutter: false, port_window_mm: 68, r_ref: 3.553e-4, r_tol_pct: 25, chip_alarm: 1 };
    this.s = { mode: 'AUTO', estop: false, phase: 'IDLE', phaseT: 0, part: null, partN: 0, cutter: -250, cutterCmdAt: 0,
      valve: 0, flow: 0, pressure: 0, integ: 0, turb: 3, chipCount: 0, temp: 24, rPart: 3.553e-4, sig: [], chipsInside: 0, faults: new Set(), seq: 0 };
    this.t0 = Date.now();
  }
  start() {
    this.client = mqtt.connect(this.conn.url, { username: this.conn.username, password: this.conn.password, clientId: this.id, reconnectPeriod: 2000,
      will: { topic: `${this.topic}/status`, payload: JSON.stringify({ online: false }), qos: 1, retain: true } });
    this.client.on('connect', () => { this.client.subscribe(`${this.topic}/cmd`, { qos: 1 }); this.status(); });
    this.client.on('message', (_, buf) => this.onCmd(buf));
    this.ctl = setInterval(() => this.step(0.02), 20);          // boucle de régulation 50 Hz, comme le firmware
    this.tel = setInterval(() => this.telemetry(), 200);
    this.st = setInterval(() => this.status(), 10000);
  }
  stop() { clearInterval(this.ctl); clearInterval(this.tel); clearInterval(this.st); this.client?.publish(`${this.topic}/status`, JSON.stringify({ online: false }), { qos: 1, retain: true }); this.client?.end(); }
  pub(kind, obj, qos = 0, retain = false) { this.client?.connected && this.client.publish(`${this.topic}/${kind}`, JSON.stringify(obj), { qos, retain }); }
  status() {
    this.pub('status', { online: true, fw: '1.0.0-sim', hw: 'virtuel', ip: '127.0.0.1', rssi: -50, uptime_s: Math.round((Date.now() - this.t0) / 1000),
      mode: this.s.mode, estop: this.s.estop, sim: true, recipe_id: this.recipe.id }, 1, true);
  }
  event(type, data = {}) { this.pub('event', { ts: Date.now(), type, data }, 1); }
  onCmd(buf) {
    let c; try { c = JSON.parse(buf.toString()); } catch { return; }
    const ack = (ok, msg = '') => this.pub('cmd/ack', { id: c.id, ok, msg }, 1);
    const s = this.s;
    switch (c.cmd) {
      case 'SET_MODE': if (s.mode === 'SAFE') return ack(false, 'mode SAFE : RESET requis');
        if (!['AUTO', 'MANUAL'].includes(c.mode)) return ack(false, 'mode inconnu'); s.mode = c.mode; this.event('MODE', { mode: s.mode }); this.status(); return ack(true);
      case 'SET_RECIPE': {
        const r = c.recipe || {};
        if (!(r.q_port_lpm >= 0 && r.q_port_lpm <= 60 && r.p_max_bar > 0 && r.p_max_bar <= 3)) return ack(false, 'recette hors limites');
        if (r.q_cols_lpm && !(Array.isArray(r.q_cols_lpm) && r.q_cols_lpm.length === 4 && r.q_cols_lpm.every(q => q >= 0 && q <= 60))) return ack(false, 'q_cols_lpm invalide');
        this.recipe = { ...this.recipe, ...r }; this.status(); return ack(true, `recette ${this.recipe.id} enregistrée (NVS)`);
      }
      case 'VALVE': if (s.mode !== 'MANUAL') return ack(false, 'MANUAL requis'); s.valve = Math.max(0, Math.min(100, +c.pct || 0)); return ack(true);
      case 'START_PART': if (s.mode === 'SAFE') return ack(false, 'mode SAFE'); this.startPart(c.part_sn); return ack(true);
      case 'END_PART': if (s.phase !== 'MACHINING') return ack(false, 'pas de pièce en cours'); this.endPart(); return ack(true);
      case 'CUTTER': s.cutter = +c.x_mm; s.cutterCmdAt = Date.now(); return ack(true);
      case 'ESTOP': this.estop(true); return ack(true);
      case 'RESET': if (s.estop) { s.estop = false; s.mode = 'AUTO'; s.faults.clear(); this.event('FAULT_CLEARED', { code: 'ESTOP' }); this.status(); } return ack(true);
      default: return ack(false, 'commande inconnue');
    }
  }
  estop(on) {
    const s = this.s; s.estop = on; s.mode = 'SAFE'; s.valve = 0; s.integ = 0;
    if (s.phase === 'MACHINING') { s.phase = 'IDLE'; s.part = null; }
    this.event('FAULT', { code: 'ESTOP', msg: 'Boucle d\'arrêt d\'urgence ouverte' }); this.status();
  }
  startPart(sn) {
    const s = this.s; s.partN++;
    const d = new Date(), z = n => String(n).padStart(2, '0');   // numéro unique même après redémarrage du serveur
    s.part = sn || `CUL-${String(d.getFullYear()).slice(2)}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`;
    s.phase = 'MACHINING'; s.phaseT = 0; s.sig = []; s.chipCount = 0; s.cutter = -230; s.integ = 0; s.chipsInside = 0;   // approche hors matière
    // Pièce réelle : dispersion de la perte de charge ; parfois un reste de noyau (+45 %) ou un joint de pion qui fuit (−35 %).
    const u = Math.random();
    s.defect = u < 0.08 ? 'BLOCKED' : u < 0.12 ? 'LEAK' : null;
    s.rPart = this.recipe.r_ref * (1 + 0.04 * gauss() + (s.defect === 'BLOCKED' ? 0.45 : s.defect === 'LEAK' ? -0.35 : 0));
    this.event('PART_START', { part_sn: s.part, recipe_id: this.recipe.id });
  }
  endPart() {
    const s = this.s, sig = s.sig; if (!sig.length) return;
    const fm = sig.reduce((a, p) => a + p[1], 0) / sig.length, pm = sig.reduce((a, p) => a + p[2], 0) / sig.length;
    // r par moindres carrés sur p = r·q² (non biaisé quand le débit change d'une colonne à l'autre), comme le firmware
    const sq4 = sig.reduce((a, p) => a + p[1] ** 4, 0), spq = sig.reduce((a, p) => a + p[2] * p[1] ** 2, 0);
    const r = sq4 > 0 ? spq / sq4 : pm / Math.max(1e-9, fm * fm), dev = 100 * (r - this.recipe.r_ref) / this.recipe.r_ref, tol = this.recipe.r_tol_pct ?? 25;
    const verdict = dev > tol ? 'BLOCKED' : dev < -tol ? 'LEAK' : 'OK';
    const step = Math.max(1, Math.ceil(sig.length / 100));
    this.lastEnd = { part_sn: s.part, duration_s: +s.phaseT.toFixed(1), flow_mean_lpm: +fm.toFixed(2), p_mean_bar: +pm.toFixed(3), r_hyd: +r.toExponential(3),
      r_ref: this.recipe.r_ref, r_dev_pct: +dev.toFixed(1), verdict, chips: 0, recipe_id: this.recipe.id, curve: sig.filter((_, i) => i % step === 0) };
    s.phase = 'DRAIN'; s.phaseT = 0;
  }
  step(dt) {
    const s = this.s, r = this.recipe; s.phaseT += dt;
    // Cycle automatique : IDLE → pièce → MACHINING (passage de fraise −200 → +200 mm à 20 mm/s) → DRAIN (vidange par le pion) → IDLE
    if (s.mode === 'AUTO' && !s.estop) {
      if (s.phase === 'IDLE' && s.phaseT > Math.max(2, this.cycleS - 26)) this.startPart();
      // Mise en rotation de la broche : la fraise attend 1,5 s en position d'approche avant l'avance (le débit du bouclier s'établit pendant ce temps)
      if (s.phase === 'MACHINING' && Date.now() - s.cutterCmdAt > 2000) { if (s.phaseT > SPINDLE_START_S) s.cutter += 20 * dt; if (s.cutter > 200) this.endPart(); }
    }
    let sp = 0;
    if (s.phase === 'MACHINING') sp = flowSetpoint(r, s.cutter);
    if (s.mode === 'AUTO' && !s.estop) {
      // PI débit (Kp 2 %/(L/min), Ti 0,8 s) + limitation de pression (min-select), anti-windup par intégration conditionnelle
      const e = sp - s.flow; let u = 2.0 * e + s.integ;
      const pLim = r.p_max_bar, pErr = pLim - s.pressure; const uP = s.valve + 40 * pErr * dt * 10;
      if (s.pressure > pLim) u = Math.min(u, uP);
      if (u > 0 && u < 100) s.integ += 2.0 / 0.8 * e * dt;
      s.valve = sp <= 0 ? 0 : Math.max(0, Math.min(100, u));
    }
    // Installation : la vanne débite jusqu'à ~42 L/min sous la pression d'arrosage, réduit par la perte de charge de la pièce
    const qOpen = 42 * (s.valve / 100) * Math.sqrt(3.553e-4 / Math.max(1e-5, s.rPart));
    s.flow += (qOpen - s.flow) * Math.min(1, dt / 0.3);
    s.flow = Math.max(0, s.flow);
    const fMeas = Math.max(0, s.flow * (1 + 0.01 * gauss()));
    s.pressure = Math.max(0, s.rPart * s.flow * s.flow + 0.004 * gauss());
    s.temp += (24.5 - s.temp) * dt / 30 + 0.002 * gauss();
    s.turb += (3 + (s.phase === 'DRAIN' ? 6 * s.chipsInside : 0) - s.turb) * dt / 1.5;
    if (s.phase === 'MACHINING') {
      if (Math.random() < 0.1) s.sig.push([+s.cutter.toFixed(1), +fMeas.toFixed(2), +s.pressure.toFixed(3)]);
      // Copeaux qui tombent dans les orifices couverts par la fraise ; entrée selon la vitesse locale (jumeau MuJoCo)
      const inst = this.twin.instant({ flow_lpm: s.flow, cutter_x_mm: s.cutter, phase: 'MACHINING' });
      inst.under.forEach((u, k) => { if (u) s.chipsInside += poisson(0.6 * dt * inst.p_enter[k]); });
    }
    if (s.phase === 'DRAIN') {
      // Une partie des copeaux entrés ressort à la vidange par le pion et coupe la barrière IR
      if (s.chipsInside > 0 && Math.random() < dt * 1.2) { s.chipsInside--; if (Math.random() < 0.85) { s.chipCount++; this.event('CHIP_DETECTED', { part_sn: s.part, count: s.chipCount }); } }
      if (s.phaseT > 4) {
        if (this.lastEnd) { this.lastEnd.chips = s.chipCount; this.event('PART_END', this.lastEnd); this.lastEnd = null; }
        s.phase = 'IDLE'; s.phaseT = 0; s.part = null; s.cutter = -250;
      }
    }
    if (s.phase === 'IDLE' && s.mode !== 'MANUAL') s.valve = 0;
    this.lastFlow = fMeas; this.lastSp = sp;
  }
  telemetry() {
    const s = this.s;
    this.pub('telemetry', { ts: Date.now(), seq: ++s.seq, part_sn: s.part, phase: s.phase, cutter_x_mm: +s.cutter.toFixed(1),
      flow_lpm: +(this.lastFlow ?? 0).toFixed(2), flow_sp_lpm: +(this.lastSp ?? 0).toFixed(2), pressure_bar: +s.pressure.toFixed(3),
      valve_pct: +s.valve.toFixed(1), turbidity_ntu: +s.turb.toFixed(1), chip_count: s.chipCount, temp_c: +s.temp.toFixed(1),
      q: { flow: 'GOOD', pressure: 'GOOD', turbidity: 'GOOD' } });
  }
}
export { PORTS };

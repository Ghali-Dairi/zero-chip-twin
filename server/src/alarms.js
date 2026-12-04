// Gestion des alarmes selon ISA-18.2 / IEC 62682 : états NORMAL, UNACK (actif non acquitté), ACKED (actif acquitté),
// RTN_UNACK (revenu à la normale non acquitté), SHELVED ; priorités 1 (urgente) à 4 (info) ; temporisation à l'apparition.
import { EventEmitter } from 'node:events';

// cond(ctx) -> true si la condition anormale est présente. ctx = {t: télémétrie, dev, twin, link}
export const ALARM_DEFS = [
  { id: 'ESTOP', p: 1, tag: 'sécurité', msg: 'Arrêt d\'urgence actif sur le montage', delay: 0, cond: c => !!c.dev?.status?.estop },
  { id: 'DEV_OFFLINE', p: 1, tag: 'communication', msg: 'ESP32 du Bouclier hors ligne (plus de télémétrie depuis 10 s)', delay: 0,
    cond: c => c.activeId && !c.activeOnline },
  { id: 'BROKER_DOWN', p: 1, tag: 'communication', msg: 'Broker MQTT indisponible', delay: 3000, cond: c => !c.brokerUp },
  { id: 'P_HIGH', p: 1, tag: 'hydraulique', msg: 'Pression du pion creux > p_max + 0,3 bar : risque pour le joint et la planéité', delay: 500,
    cond: c => c.t && c.recipe && c.t.pressure_bar > c.recipe.p_max_bar + 0.3 },
  { id: 'NO_FLOW', p: 1, tag: 'hydraulique', msg: 'Pas de débit pendant l\'usinage : le bouclier ne protège pas', delay: 1500,
    cond: c => c.t?.phase === 'MACHINING' && c.t.flow_lpm < 0.5 },
  { id: 'V_PORT_LOW', p: 2, tag: 'bouclier', msg: 'Vitesse de sortie < 0,2 m/s sur un orifice sous la fraise : des copeaux peuvent entrer', delay: 800,
    cond: c => c.t?.phase === 'MACHINING' && c.twin?.cutterOverPort && c.twin.v_port_min_cut < 0.2 },
  { id: 'FLOW_DEV', p: 3, tag: 'régulation', msg: 'Débit hors consigne de plus de 20 %', delay: 3000,
    cond: c => c.t?.phase === 'MACHINING' && c.t.flow_sp_lpm > 1 && Math.abs(c.t.flow_lpm - c.t.flow_sp_lpm) / c.t.flow_sp_lpm > 0.2 },
  { id: 'SENSOR_BAD', p: 2, tag: 'instrumentation', msg: 'Capteur en défaut (qualité BAD)', delay: 1000,
    cond: c => c.t && Object.values(c.t.q || {}).includes('BAD') },
  { id: 'CHIP_DRAIN', p: 3, tag: 'copeaux', msg: 'Copeau détecté dans l\'eau de vidange du circuit', delay: 0, latch: 20000,
    cond: c => c.chipRecent },
  { id: 'SIG_BLOCKED', p: 2, tag: 'qualité pièce', msg: 'Signature hydraulique : passage bouché probable (reste de noyau ?)', delay: 0, latch: 60000,
    cond: c => c.lastVerdict === 'BLOCKED' },
  { id: 'SIG_LEAK', p: 2, tag: 'qualité pièce', msg: 'Signature hydraulique : fuite au pion (joint torique à vérifier)', delay: 0, latch: 60000,
    cond: c => c.lastVerdict === 'LEAK' },
  { id: 'TRAP_RISK', p: 3, tag: 'carte des pièges', msg: 'Zone piège en risque élevé sur la carte vivante', delay: 0,
    cond: c => (c.twin?.zoneRiskMax ?? 0) > 0.6 },
];

export class Alarms extends EventEmitter {
  constructor(historian) {
    super();
    this.h = historian;
    this.state = new Map(ALARM_DEFS.map(d => [d.id, { ...d, cond: undefined, state: 'NORMAL', since: 0, pendingSince: 0, latchUntil: 0, count: 0, shelvedUntil: 0 }]));
    this.defs = new Map(ALARM_DEFS.map(d => [d.id, d]));
  }
  evaluate(ctx) {
    const now = Date.now();
    for (const [id, a] of this.state) {
      const d = this.defs.get(id);
      let on = false; try { on = !!d.cond(ctx); } catch { on = false; }
      if (on && d.latch) a.latchUntil = now + d.latch;
      if (!on && a.latchUntil > now) on = true;
      if (a.shelvedUntil > now) { if (a.state !== 'SHELVED') this.set(a, 'SHELVED'); continue; }
      if (a.state === 'SHELVED') this.set(a, on ? 'UNACK' : 'NORMAL');
      if (on) {
        if (a.state === 'NORMAL' || a.state === 'RTN_UNACK') {
          if (!a.pendingSince) a.pendingSince = now;
          if (now - a.pendingSince >= d.delay) { a.count++; this.set(a, 'UNACK'); }
        }
      } else {
        a.pendingSince = 0;
        if (a.state === 'UNACK') this.set(a, 'RTN_UNACK');
        else if (a.state === 'ACKED') this.set(a, 'NORMAL');
      }
    }
  }
  set(a, state, user = null) {
    a.state = state; a.since = Date.now();
    this.h.alarm(a.since, a.id, state, a.p, a.msg, user);
    this.emit('change', this.view(a));
  }
  ack(id, user) {
    const a = this.state.get(id); if (!a) return false;
    if (a.state === 'UNACK') this.set(a, 'ACKED', user); else if (a.state === 'RTN_UNACK') this.set(a, 'NORMAL', user); else return false;
    return true;
  }
  ackAll(user) { let n = 0; for (const id of this.state.keys()) if (this.ack(id, user)) n++; return n; }
  shelve(id, minutes, user) {
    const a = this.state.get(id); if (!a || a.p === 1) return false;   // les alarmes urgentes ne se mettent pas en sommeil
    a.shelvedUntil = Date.now() + minutes * 60e3; this.set(a, 'SHELVED', user); return true;
  }
  view(a) { return { id: a.id, priority: a.p, tag: a.tag, msg: a.msg, state: a.state, since: a.since, count: a.count, shelvedUntil: a.shelvedUntil }; }
  list() { return [...this.state.values()].map(a => this.view(a)); }
  active() { return this.list().filter(a => a.state !== 'NORMAL'); }
}

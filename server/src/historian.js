// Historian : SQLite (node:sqlite), échantillons agrégés à 1 s + tampon brut en mémoire (10 min) pour les tendances fines.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const TAGS = ['flow_lpm', 'flow_sp_lpm', 'pressure_bar', 'valve_pct', 'turbidity_ntu', 'chip_count', 'temp_c', 'cutter_x_mm',
  'v_port_min_mps', 'pred_ingress'];

export class Historian {
  constructor(file, retentionDays = 30) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;
      CREATE TABLE IF NOT EXISTS samples(ts INTEGER, device TEXT, tag TEXT, v REAL);
      CREATE INDEX IF NOT EXISTS i_samples ON samples(tag, ts);
      CREATE TABLE IF NOT EXISTS events(ts INTEGER, device TEXT, type TEXT, data TEXT);
      CREATE INDEX IF NOT EXISTS i_events ON events(ts);
      CREATE TABLE IF NOT EXISTS parts(sn TEXT PRIMARY KEY, device TEXT, ts_start INTEGER, ts_end INTEGER, verdict TEXT,
        r_hyd REAL, r_dev_pct REAL, chips INTEGER, flow_mean REAL, p_mean REAL, pred_ingress REAL, recipe_id TEXT, curve TEXT);
      CREATE TABLE IF NOT EXISTS alarm_log(ts INTEGER, alarm TEXT, state TEXT, priority INTEGER, msg TEXT, user TEXT);
      CREATE INDEX IF NOT EXISTS i_alarm_log ON alarm_log(ts);
      CREATE TABLE IF NOT EXISTS audit(ts INTEGER, user TEXT, role TEXT, action TEXT, detail TEXT);`);
    // Migration : suivi de la pièce dans la suite de la ligne (OP30 lavage, OP40 contrôle), ajouté en v1.1
    try { this.db.exec('ALTER TABLE parts ADD COLUMN line TEXT'); } catch { /* colonne déjà présente */ }
    this.retentionMs = retentionDays * 86400e3;
    this.acc = new Map();      // tag -> {sum, n} pour l'agrégat 1 s
    this.raw = new Map();      // tag -> [[ts, v]...] 10 min
    this.q = {
      sample: this.db.prepare('INSERT INTO samples VALUES (?,?,?,?)'),
      event: this.db.prepare('INSERT INTO events VALUES (?,?,?,?)'),
      part: this.db.prepare(`INSERT OR REPLACE INTO parts(sn, device, ts_start, ts_end, verdict, r_hyd, r_dev_pct, chips, flow_mean, p_mean, pred_ingress, recipe_id, curve, line)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`),
      alarm: this.db.prepare('INSERT INTO alarm_log VALUES (?,?,?,?,?,?)'),
      audit: this.db.prepare('INSERT INTO audit VALUES (?,?,?,?,?)'),
    };
    this.device = null;
    this.flushTimer = setInterval(() => this.flush(), 1000);
    this.purgeTimer = setInterval(() => this.purge(), 3600e3);
  }
  record(device, ts, values) {
    this.device = device;
    for (const tag of TAGS) {
      const v = values[tag]; if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      const a = this.acc.get(tag) || { sum: 0, n: 0 }; a.sum += v; a.n++; this.acc.set(tag, a);
      const r = this.raw.get(tag) || []; r.push([ts, v]); if (r.length > 3000) r.splice(0, r.length - 3000); this.raw.set(tag, r);
    }
  }
  flush() {
    if (!this.acc.size) return;
    const ts = Date.now(); this.db.exec('BEGIN');
    try { for (const [tag, a] of this.acc) this.q.sample.run(ts, this.device, tag, a.sum / a.n); this.db.exec('COMMIT'); }
    catch (e) { this.db.exec('ROLLBACK'); console.error('[historian]', e.message); }
    this.acc.clear();
  }
  purge() { this.db.prepare('DELETE FROM samples WHERE ts < ?').run(Date.now() - this.retentionMs); }
  series(tags, from, to) {
    const out = {};
    const span = to - from;
    for (const tag of tags) {
      if (span <= 10 * 60e3) { out[tag] = (this.raw.get(tag) || []).filter(([t]) => t >= from && t <= to); continue; }
      const bucket = Math.max(1000, Math.round(span / 1500));
      out[tag] = this.db.prepare(`SELECT (ts/?)*? AS t, AVG(v) AS v FROM samples WHERE tag=? AND ts BETWEEN ? AND ? GROUP BY t ORDER BY t`)
        .all(bucket, bucket, tag, from, to).map(r => [r.t, r.v]);
    }
    return out;
  }
  event(device, ts, type, data) { this.q.event.run(ts, device, type, JSON.stringify(data ?? {})); }
  events(limit = 200) { return this.db.prepare('SELECT * FROM events ORDER BY ts DESC LIMIT ?').all(limit).map(r => ({ ...r, data: JSON.parse(r.data) })); }
  part(p) {
    this.q.part.run(p.sn, p.device, p.ts_start ?? null, p.ts_end ?? null, p.verdict ?? null, p.r_hyd ?? null, p.r_dev_pct ?? null,
      p.chips ?? null, p.flow_mean ?? null, p.p_mean ?? null, p.pred_ingress ?? null, p.recipe_id ?? null, JSON.stringify(p.curve ?? []), p.line ? JSON.stringify(p.line) : null);
  }
  parts(limit = 100) { return this.db.prepare('SELECT * FROM parts ORDER BY ts_end DESC LIMIT ?').all(limit).map(r => ({ ...r, curve: JSON.parse(r.curve || '[]'), line: r.line ? JSON.parse(r.line) : null })); }
  alarm(ts, alarm, state, priority, msg, user = null) { this.q.alarm.run(ts, alarm, state, priority, msg, user); }
  alarmLog(limit = 300) { return this.db.prepare('SELECT * FROM alarm_log ORDER BY ts DESC LIMIT ?').all(limit); }
  audit(user, role, action, detail) { this.q.audit.run(Date.now(), user, role, action, JSON.stringify(detail ?? {})); }
  auditLog(limit = 300) { return this.db.prepare('SELECT * FROM audit ORDER BY ts DESC LIMIT ?').all(limit).map(r => ({ ...r, detail: JSON.parse(r.detail) })); }
  close() { clearInterval(this.flushTimer); clearInterval(this.purgeTimer); this.flush(); this.db.close(); }
}

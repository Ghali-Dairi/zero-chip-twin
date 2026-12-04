// Liaison MQTT avec les ESP32 (et l'appareil virtuel) : registre des équipements, qualité des données, commandes acquittées.
import mqtt from 'mqtt';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';

export class MqttLink extends EventEmitter {
  constructor(cfg, staleMs, offlineMs) {
    super();
    this.cfg = cfg; this.staleMs = staleMs; this.offlineMs = offlineMs;
    this.devices = new Map();   // id -> {status, last, lastTs, online, sim}
    this.pending = new Map();   // cmd id -> {resolve, timer}
    this.connected = false;
  }
  start() {
    const { url, username, password, base } = this.cfg;
    this.client = mqtt.connect(url, { username, password, clientId: 'scada-' + randomUUID().slice(0, 8), reconnectPeriod: 2000, clean: true });
    this.client.on('connect', () => {
      this.connected = true; this.emit('broker', true);
      this.client.subscribe(`${base}/+/status`, { qos: 1 });
      this.client.subscribe(`${base}/+/telemetry`, { qos: 0 });
      this.client.subscribe(`${base}/+/event`, { qos: 1 });
      this.client.subscribe(`${base}/+/cmd/ack`, { qos: 1 });
    });
    this.client.on('close', () => { if (this.connected) { this.connected = false; this.emit('broker', false); } });
    this.client.on('error', e => this.emit('log', `MQTT: ${e.message}`));
    this.client.on('message', (topic, buf) => this.onMessage(topic, buf));
    this.timer = setInterval(() => this.checkQuality(), 500);
  }
  dev(id) {
    let d = this.devices.get(id);
    if (!d) { d = { id, status: {}, last: null, lastTs: 0, online: false, quality: 'BAD', sim: id.startsWith('vdev') }; this.devices.set(id, d); }
    return d;
  }
  onMessage(topic, buf) {
    const base = this.cfg.base + '/';
    if (!topic.startsWith(base)) return;
    const [id, ...rest] = topic.slice(base.length).split('/');
    const kind = rest.join('/');
    let msg; try { msg = JSON.parse(buf.toString()); } catch { this.emit('log', `JSON invalide sur ${topic}`); return; }
    const d = this.dev(id);
    if (kind === 'status') {
      d.status = { ...d.status, ...msg }; d.online = msg.online !== false; d.sim = !!msg.sim || id.startsWith('vdev');
      if (!d.online) d.quality = 'BAD';
      this.emit('status', d);
    } else if (kind === 'telemetry') {
      d.last = msg; d.lastTs = Date.now(); d.online = true;
      d.quality = Object.values(msg.q || {}).includes('BAD') ? 'BAD' : 'GOOD';
      this.emit('telemetry', d, msg);
    } else if (kind === 'event') {
      this.emit('event', d, msg);
    } else if (kind === 'cmd/ack') {
      const p = this.pending.get(msg.id);
      if (p) { clearTimeout(p.timer); this.pending.delete(msg.id); p.resolve({ ok: !!msg.ok, msg: msg.msg || '' }); }
    }
  }
  checkQuality() {
    const now = Date.now();
    for (const d of this.devices.values()) {
      const age = now - d.lastTs;
      const q = !d.online ? 'BAD' : age > this.offlineMs ? 'BAD' : age > this.staleMs ? 'UNCERTAIN' : d.quality;
      if (age > this.offlineMs && d.online && d.lastTs) { d.online = false; this.emit('status', d); }
      if (q !== d.qualityEff) { d.qualityEff = q; this.emit('quality', d); }
    }
  }
  // Commande avec accusé de réception (timeout 2 s) : la réponse dit si l'ESP32 l'a réellement appliquée.
  command(deviceId, body, timeoutMs = 2000) {
    if (!this.connected) return Promise.resolve({ ok: false, msg: 'broker MQTT indisponible' });
    const id = randomUUID();
    return new Promise(resolve => {
      const timer = setTimeout(() => { this.pending.delete(id); resolve({ ok: false, msg: `pas d'accusé de ${deviceId} en ${timeoutMs} ms` }); }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      this.client.publish(`${this.cfg.base}/${deviceId}/cmd`, JSON.stringify({ id, ...body }), { qos: 1 });
    });
  }
  list() {
    return [...this.devices.values()].map(d => ({ id: d.id, online: d.online, sim: d.sim, quality: d.qualityEff || d.quality, status: d.status, lastTs: d.lastTs }));
  }
  stop() { clearInterval(this.timer); this.client?.end(true); }
}

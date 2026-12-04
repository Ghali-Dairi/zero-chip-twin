// SCADA Bouclier 2.0 — point d'entrée : MQTT ↔ ESP32, jumeau numérique, IA de prévention, historian, alarmes, IHM web.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { WebSocketServer } from 'ws';
import { config, ROOT, PROJECT } from './config.js';
import { Historian } from './historian.js';
import { MqttLink } from './mqttLink.js';
import { Alarms } from './alarms.js';
import { Auth } from './auth.js';
import { TwinModel, rHydraulic } from './twin/model.js';
import { TrapScanner } from './ai/scanner.js';
import { optimize, writePinParams } from './ai/optimizer.js';
import { Assistant } from './ai/assistant.js';
import { VirtualDevice } from './virtualDevice.js';
import { Scenarios } from './ai/scenarios.js';
import { makeTools } from './ai/tools.js';
import { Brain } from './ai/brain.js';
import { Jobs } from './ai/jobs.js';
import { makeScenarioPdf } from './ai/pdf.js';
import { simulateLine } from './ai/lineSim.js';
import { execFile } from 'node:child_process';
import os from 'node:os';

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const hist = new Historian(config.historian.file, config.historian.retentionDays);
const link = new MqttLink(config.mqtt, config.staleMs, config.offlineMs);
const alarms = new Alarms(hist);
const auth = new Auth(config.usersFile);
const twin = new TwinModel(config.data);
const scanner = new TrapScanner(config.data);
const assistant = new Assistant(config.ai);
scanner.scan();
let opt = optimize(twin);
const recipesFile = path.join(config.data, 'recipes.json');
const recipes = fs.existsSync(recipesFile) ? JSON.parse(fs.readFileSync(recipesFile, 'utf8')) : { active: {}, history: [] };
recipes.line ??= { wash: 'actuel', control: 'aucun' };                 // suite de la ligne : OP30 lavage, OP40 contrôle
const saveRecipes = () => fs.writeFileSync(recipesFile, JSON.stringify(recipes, null, 2));
let scen = null;
try { scen = new Scenarios(config.data, twin, opt.recipe); } catch (e) { log('scénarios indisponibles :', e.message); }

// Suite de la ligne pour chaque culasse (jumeau) : copeaux entrés → OP30 lavage (rétention MuJoCo) → OP40 rinçage compté.
// « truth » est la vérité du jumeau (copeaux réellement restés) ; une vraie ligne ne la connaît pas : c'est ce que le contrôle doit attraper.
const poisson = l => { let k = 0, p = Math.exp(-l), s = p; const u = Math.random(); while (u > s && k < 500) { k++; p *= l / k; s += p; } return k; };
const binom = (n, p) => { let k = 0; for (let i = 0; i < n; i++) if (Math.random() < p) k++; return k; };
function lineDisposition(pred, drained, verdict) {
  if (!scen) return null;
  // Signature « passage bouché » ou « fuite au pion » : la pièce est retenue avant OP30 (contrôle endoscopique / lavage renforcé).
  if (verdict === 'BLOCKED' || verdict === 'LEAK') {
    return { wash: '—', control: 'endoscopie', entered: Math.max(poisson(pred), drained), drained, afterWash: 0, counted: 0, stuck: 0, recycled: false,
      disposition: verdict === 'BLOCKED' ? 'RETENUE : PASSAGE BOUCHÉ → ENDOSCOPIE' : 'RETENUE : FUITE AU PION → LAVAGE RENFORCÉ', truth: 'À CONTRÔLER' };
  }
  const W = scen.wash.find(w => w.id === recipes.line.wash && w.r !== null) || scen.wash[0], C = scen.control.find(c => c.id === recipes.line.control) || scen.control[0];
  const entered = Math.max(poisson(pred), drained), inside = entered - drained;
  const afterWash = binom(inside, W.r);
  let counted = 0, stuck = afterWash, recycled = false;
  if (C.id !== 'aucun') { counted = binom(afterWash, W.rinse.removed_frac); stuck = afterWash - counted; if (counted > 0) { recycled = true; stuck = binom(stuck, W.r); } }
  const disposition = C.id === 'aucun' ? 'LIVRÉE SANS COMPTAGE' : recycled ? 'RENVOYÉE AU LAVAGE PUIS LIBÉRÉE' : 'LIBÉRÉE (0 COPEAU COMPTÉ)';
  return { wash: W.id, control: C.id, entered, drained, afterWash, counted, stuck, recycled, disposition, truth: stuck > 0 ? 'SALE' : 'PROPRE' };
}

// ---------- état temps réel
const rt = { activeId: null, t: null, inst: null, part: null, lastVerdict: null, lastVerdictAt: 0, chipAt: 0, blenderJob: null, report: null, lastSnapAt: 0 };
const perPart = new Map();         // part_sn -> {predicted:[8], start}
function activeDevice() {
  const devs = [...link.devices.values()];
  const real = devs.find(d => !d.sim && d.online);
  const pick = real || devs.find(d => d.online) || devs[0];
  rt.activeId = pick?.id ?? null;
  return pick;
}

link.on('broker', up => log('MQTT broker', up ? 'connecté' : 'perdu'));
link.on('log', m => log(m));
const seen = new Map();
link.on('status', d => { if (seen.get(d.id) !== d.online) { seen.set(d.id, d.online); log('équipement', d.id, d.online ? 'en ligne' : 'hors ligne', d.sim ? '(virtuel)' : ''); } broadcast({ type: 'devices', devices: link.list() }); });
link.on('telemetry', (d, t) => {
  const act = activeDevice(); if (!act || act.id !== d.id) return;
  const inst = twin.instant(t);
  rt.t = t; rt.inst = inst;
  if (t.phase === 'MACHINING' && t.part_sn) {
    const p = perPart.get(t.part_sn) || { predicted: new Array(8).fill(0), start: Date.now() };
    inst.under.forEach((u, k) => { if (u) p.predicted[k] += 0.6 * 0.2 * inst.p_enter[k]; });   // même taux de chute que le modèle de copeaux
    perPart.set(t.part_sn, p);
  }
  hist.record(d.id, t.ts || Date.now(), { ...t, v_port_min_mps: inst.cutterOverPort ? inst.v_port_min_cut : null, pred_ingress: inst.ingress_rate });
});
link.on('event', (d, ev) => {
  hist.event(d.id, ev.ts || Date.now(), ev.type, ev.data);
  if (activeDevice()?.id === d.id) {
    if (ev.type === 'CHIP_DETECTED') rt.chipAt = Date.now();
    if (ev.type === 'PART_END') {
      const s = ev.data, p = perPart.get(s.part_sn) || { predicted: new Array(8).fill(0), start: Date.now() };
      perPart.delete(s.part_sn);
      const predicted = p.predicted.reduce((a, b) => a + b, 0);
      rt.lastVerdict = s.verdict; rt.lastVerdictAt = Date.now();
      const part = { sn: s.part_sn, device: d.id, ts_start: p.start, ts_end: ev.ts || Date.now(), verdict: s.verdict, r_hyd: s.r_hyd, r_dev_pct: s.r_dev_pct,
        chips: s.chips, flow_mean: s.flow_mean_lpm, p_mean: s.p_mean_bar, pred_ingress: +predicted.toFixed(3), recipe_id: s.recipe_id, curve: s.curve,
        line: d.sim ? lineDisposition(predicted, s.chips || 0, s.verdict) : null };
      hist.part(part);
      scanner.partDone({ predictedPerPort: p.predicted, drainChips: s.chips || 0 });
      broadcast({ type: 'part', part });
      broadcast({ type: 'live', live: scanner.liveZones(), parts: scanner.live.parts });
    }
  }
  broadcast({ type: 'event', device: d.id, ev });
});
alarms.on('change', a => broadcast({ type: 'alarm', alarm: a }));

setInterval(() => {
  const d = activeDevice();
  const live = scanner.liveZones();
  alarms.evaluate({
    t: d?.online ? rt.t : null, dev: d, activeId: d?.id, activeOnline: !!d?.online, brokerUp: link.connected,
    recipe: d ? recipes.active[d.id] : null,
    twin: rt.inst && { ...rt.inst, zoneRiskMax: Math.max(0, ...live.map(z => z.risk)) },
    lastVerdict: Date.now() - rt.lastVerdictAt < 1500 ? rt.lastVerdict : null,
    chipRecent: Date.now() - rt.chipAt < 1500,
  });
  broadcast({ type: 'snap', ts: Date.now(), active: d?.id ?? null, quality: d ? (d.qualityEff || d.quality) : 'BAD', online: !!d?.online,
    t: rt.t, inst: rt.inst && { v_port: rt.inst.v_port, p_enter: rt.inst.p_enter, under: rt.inst.under, v_port_min_cut: rt.inst.v_port_min_cut, ingress_rate: rt.inst.ingress_rate },
    recipe: d ? recipes.active[d.id] ?? null : null, broker: link.connected, ai: assistant.mode });
}, 200);

// ---------- Blender : reconstruire la pièce et la scène après optimisation
function blenderRebuild(user) {
  if (rt.blenderJob?.state === 'running') return { ok: false, msg: 'reconstruction déjà en cours' };
  const script = path.join(config.blender.dir, 'build_twin.py');
  if (!fs.existsSync(script)) return { ok: false, msg: 'blender/build_twin.py introuvable' };
  if (!fs.existsSync(config.blender.bin)) return { ok: false, msg: 'Blender introuvable (BLENDER_BIN)' };
  const job = rt.blenderJob = { state: 'running', start: Date.now(), log: [], user };
  const p = spawn(config.blender.bin, ['-b', '-P', script], { cwd: config.blender.dir });
  const push = b => { for (const line of b.toString().split('\n')) if (line.trim()) { job.log.push(line.slice(0, 300)); if (job.log.length > 400) job.log.shift(); } broadcast({ type: 'job', job: jobView() }); };
  p.stdout.on('data', push); p.stderr.on('data', push);
  p.on('close', code => { job.state = code === 0 ? 'done' : 'failed'; job.end = Date.now(); job.code = code; hist.audit(user, 'system', 'BLENDER_DONE', { code }); broadcast({ type: 'job', job: jobView() }); });
  return { ok: true };
}
const jobView = () => rt.blenderJob && { state: rt.blenderJob.state, start: rt.blenderJob.start, end: rt.blenderJob.end, code: rt.blenderJob.code, tail: rt.blenderJob.log.slice(-12) };

// ---------- HTTP : API + fichiers statiques
const PUB = path.join(ROOT, 'public');
const VENDOR = { '/vendor/three/': path.join(ROOT, 'node_modules/three/'), '/vendor/uplot/': path.join(ROOT, 'node_modules/uplot/dist/') };
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.glb': 'model/gltf-binary', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.md': 'text/markdown; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.mp4': 'video/mp4', '.vtt': 'text/vtt; charset=utf-8', '.m4a': 'audio/mp4', '.pdf': 'application/pdf' };
const send = (res, code, obj, headers = {}) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }); res.end(JSON.stringify(obj)); };
const body = req => new Promise((resolve, reject) => { let b = ''; req.on('data', c => { b += c; if (b.length > 1e6) { reject(new Error('trop grand')); req.destroy(); } }); req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(e); } }); });

function serveStatic(req, res, url) {
  let base = PUB, rel = url.pathname;
  for (const [pre, dir] of Object.entries(VENDOR)) if (rel.startsWith(pre)) { base = dir; rel = rel.slice(pre.length); }
  if (rel === '/' || rel === '') rel = 'index.html';
  const file = path.resolve(base, '.' + path.posix.normalize('/' + decodeURIComponent(rel)));
  if (!file.startsWith(base)) return send(res, 403, { error: 'interdit' });
  fs.stat(file, (e, st) => {
    if (e || !st.isFile()) return send(res, 404, { error: 'introuvable' });
    const type = MIME[path.extname(file)] || 'application/octet-stream';
    // Requêtes partielles (Range) : indispensables pour la lecture vidéo sur iPhone / Safari
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (m) {
      let a = m[1] === '' ? st.size - +m[2] : +m[1], b = m[1] !== '' && m[2] !== '' ? +m[2] : st.size - 1;
      if (isNaN(a) || a < 0 || a >= st.size || b < a) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
      b = Math.min(b, st.size - 1);
      res.writeHead(206, { 'Content-Type': type, 'Content-Length': b - a + 1, 'Content-Range': `bytes ${a}-${b}/${st.size}`, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' });
      if (req.method === 'HEAD') return res.end();
      return fs.createReadStream(file, { start: a, end: b }).pipe(res);
    }
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes', 'Cache-Control': base === PUB ? 'no-cache' : 'max-age=86400' });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

const ROUTES = {
  'POST /api/login': async (req, res) => {
    const b = await body(req); const s = auth.login(b.user, b.password);
    if (!s) { hist.audit(b.user || '?', '-', 'LOGIN_FAIL', {}); return send(res, 401, { error: 'identifiant ou mot de passe incorrect' }); }
    hist.audit(s.user, s.role, 'LOGIN', {});
    send(res, 200, { user: s.user, role: s.role }, { 'Set-Cookie': `hmi=${s.token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200` });
  },
  'POST /api/logout': (req, res, s) => { if (s) { auth.logout(s.token); hist.audit(s.user, s.role, 'LOGOUT', {}); } send(res, 200, { ok: true }, { 'Set-Cookie': 'hmi=; Path=/; Max-Age=0' }); },
  'GET /api/me': (req, res, s) => send(res, 200, s ? { user: s.user, role: s.role } : { user: null }),
  'GET /api/state': (req, res) => send(res, 200, { devices: link.list(), active: rt.activeId, alarms: alarms.list(), recipe: recipes.active[rt.activeId] ?? null,
    scan: scanner.summary(), opt, ai: assistant.mode, job: jobView(), broker: link.connected, twin: { share: twin.share, curve: twin.curve, sweep: twin.sweep.sweep } }),
  'GET /api/history': (req, res, s, url) => {
    const tags = (url.searchParams.get('tags') || 'flow_lpm,pressure_bar').split(',').slice(0, 10);
    const to = +url.searchParams.get('to') || Date.now(), from = +url.searchParams.get('from') || to - 5 * 60e3;
    send(res, 200, hist.series(tags, from, to));
  },
  'GET /api/events': (req, res) => send(res, 200, hist.events(300)),
  'GET /api/parts': (req, res) => send(res, 200, hist.parts(100)),
  'GET /api/alarmlog': (req, res) => send(res, 200, hist.alarmLog(300)),
  'GET /api/audit': (req, res, s) => auth.can(s, 'ingenieur') ? send(res, 200, hist.auditLog(300)) : send(res, 403, { error: 'rôle ingénieur requis' }),
  'POST /api/alarms/ack': async (req, res, s) => {
    if (!auth.can(s, 'operateur')) return send(res, 401, { error: 'connexion requise' });
    const b = await body(req); const n = b.id === '*' ? alarms.ackAll(s.user) : +alarms.ack(b.id, s.user);
    hist.audit(s.user, s.role, 'ALARM_ACK', { id: b.id, n }); send(res, 200, { ok: true, n });
  },
  'POST /api/alarms/shelve': async (req, res, s) => {
    if (!auth.can(s, 'ingenieur')) return send(res, 403, { error: 'rôle ingénieur requis' });
    const b = await body(req); const ok = alarms.shelve(b.id, Math.min(480, +b.minutes || 30), s.user);
    hist.audit(s.user, s.role, 'ALARM_SHELVE', b); send(res, ok ? 200 : 400, { ok });
  },
  'POST /api/cmd': async (req, res, s) => {
    const b = await body(req); const dev = b.device || rt.activeId;
    const need = ['SET_RECIPE', 'VALVE', 'SET_MODE'].includes(b.cmd) ? 'ingenieur' : 'operateur';
    if (!auth.can(s, need)) return send(res, 403, { error: `rôle ${need} requis` });
    if (!dev) return send(res, 400, { error: 'aucun équipement' });
    if (config.publicDemo && !link.devices.get(dev)?.sim) return send(res, 403, { error: 'démonstration publique : commandes réservées à l\'appareil virtuel' });
    const { device, ...cmd } = b;
    const r = await link.command(dev, cmd);
    hist.audit(s.user, s.role, 'CMD', { device: dev, cmd, result: r });
    send(res, r.ok ? 200 : 409, r);
  },
  'POST /api/scan': (req, res, s) => { const r = scanner.scan(); hist.audit(s?.user || '-', s?.role || '-', 'AI_SCAN', { zones: r.zones.length }); broadcast({ type: 'scan', scan: r }); send(res, 200, r); },
  'POST /api/optimize': async (req, res, s) => {
    if (!auth.can(s, 'ingenieur')) return send(res, 403, { error: 'rôle ingénieur requis' });
    const b = await body(req);
    opt = optimize(twin, { safety: b.safety ?? 1.5, qSupplyMax: b.qSupplyMax ?? 40, pMax: b.pMax ?? 1.0, pTarget: b.pTarget ?? 0.5 });
    hist.audit(s.user, s.role, 'AI_OPTIMIZE', { recipe: opt.recipe.id, bore: opt.pin.bore_d });
    send(res, 200, opt);
  },
  'POST /api/recipe/apply': async (req, res, s) => {
    if (!auth.can(s, 'ingenieur')) return send(res, 403, { error: 'rôle ingénieur requis' });
    const b = await body(req); const dev = b.device || rt.activeId; const recipe = b.recipe || opt.recipe;
    if (config.publicDemo && !link.devices.get(dev)?.sim) return send(res, 403, { error: 'démonstration publique : recettes réservées à l\'appareil virtuel' });
    const r = await link.command(dev, { cmd: 'SET_RECIPE', recipe });
    if (r.ok) { recipes.active[dev] = recipe; recipes.history.unshift({ ts: Date.now(), device: dev, user: s.user, recipe }); recipes.history = recipes.history.slice(0, 200); saveRecipes(); }
    hist.audit(s.user, s.role, 'RECIPE_APPLY', { device: dev, recipe: recipe.id, result: r });
    send(res, r.ok ? 200 : 409, { ...r, recipe });
  },
  'GET /api/recipes': (req, res) => send(res, 200, recipes),
  'GET /api/scenarios': (req, res, s, url) => {
    if (!scen) return send(res, 503, { error: 'données de scénarios absentes (simulation/scenarios_sim.py)' });
    const q = k => url.searchParams.get(k);
    const o = { lambda: +(q('lambda') || 2), maxDt: +(q('maxDt') || 30), allowHypo: q('hypo') === '1', pfailScale: +(q('pfail') || 1) };
    send(res, 200, { bricks: scen.describe(), catalogue: scen.catalogue(o), ultimate: scen.ultimate(o), all: scen.all(o), line: recipes.line, opts: o });
  },
  'POST /api/line': async (req, res, s) => {
    if (!auth.can(s, 'ingenieur')) return send(res, 403, { error: 'rôle ingénieur requis' });
    const b = await body(req);
    if (!scen?.wash.some(w => w.id === b.wash && w.r !== null) || !scen.control.some(c => c.id === b.control)) return send(res, 400, { error: 'lavage ou contrôle inconnu' });
    recipes.line = { wash: b.wash, control: b.control }; saveRecipes();
    hist.audit(s.user, s.role, 'LINE_SCENARIO', recipes.line); send(res, 200, { ok: true, line: recipes.line });
  },
  'POST /api/pin/write': async (req, res, s) => {
    if (!auth.can(s, 'ingenieur')) return send(res, 403, { error: 'rôle ingénieur requis' });
    const p = writePinParams(path.join(config.blender.dir, 'bouclier_params.json'), opt);
    hist.audit(s.user, s.role, 'PIN_PARAMS', p.pin); send(res, 200, p);
  },
  'POST /api/blender/rebuild': (req, res, s) => {
    if (!auth.can(s, 'ingenieur')) return send(res, 403, { error: 'rôle ingénieur requis' });
    if (config.publicDemo) return send(res, 403, { error: 'désactivé dans la démonstration publique' });
    const r = blenderRebuild(s.user); hist.audit(s.user, s.role, 'BLENDER_REBUILD', r); send(res, r.ok ? 202 : 409, r);
  },
  'POST /api/ai/report': async (req, res, s) => {
    const ctx = { scan: scanner.summary(), opt, telemetry: rt.t, alarms: alarms.active(), parts: hist.parts(20), ultimate: scen?.ultimate(), line: recipes.line };
    rt.report = { ...(await assistant.report(ctx)), at: Date.now() };
    hist.audit(s?.user || '-', s?.role || '-', 'AI_REPORT', { source: rt.report.source });
    send(res, 200, rt.report);
  },
  'GET /api/ai/report': (req, res) => send(res, 200, rt.report || {}),
  // Assistant conversationnel : réponse texte (lue à voix haute côté IHM) + artefacts (graphiques, images, scans, PDF, navigation, confirmations)
  'POST /api/assistant': async (req, res, s) => {
    const b = await body(req);
    const text = String(b.text || '').slice(0, 2000); if (!text.trim()) return send(res, 400, { error: 'question vide' });
    const r = await brain.ask({ text, page: String(b.page || 'vue'), history: Array.isArray(b.history) ? b.history.slice(-10) : [] });
    hist.audit(s?.user || '-', s?.role || '-', 'AI_ASK', { text: text.slice(0, 200), source: r.source, artifacts: r.artifacts?.map(a => a.type) });
    send(res, 200, { ...r, mode: brain.mode });
  },
  // Simulateur de ligne (what-if) : Monte-Carlo OP20 → OP30 → OP40 pour une combinaison de barrières, sans toucher à la machine
  'POST /api/line/simulate': async (req, res, s) => {
    const b = await body(req);
    try {
      const r = simulateLine(scen, { prevention: b.prevention, wash: b.wash, control: b.control, lambda: Math.min(50, Math.max(0.1, +b.lambda || 2)), parts: Math.min(20000, Math.max(10, +b.parts || 1000)), seed: +b.seed || 42, pfailScale: +b.pfail || 1 });
      hist.audit(s?.user || '-', s?.role || '-', 'LINE_SIMULATE', r.config); send(res, 200, r);
    } catch (e) { send(res, 400, { error: e.message }); }
  },
  'GET /api/assistant/info': (req, res) => send(res, 200, { mode: brain.mode, model: config.ai.model, tools: Object.values(tools).map(t => ({ name: t.name, description: t.description })) }),
  // Voix de l'assistant : service neuronal local (même voix que la vidéo), avec cache ; secours macOS « say » ou espeak-ng
  'GET /api/tts': async (req, res, s, url) => {
    const text = (url.searchParams.get('text') || '').trim().slice(0, 300); if (!text) return send(res, 400, { error: 'texte vide' });
    const file = path.join(TTS_CACHE, createHash('sha1').update(text).digest('hex') + '.wav');
    const serve = (f, voice) => { res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': fs.statSync(f).size, 'Cache-Control': 'public, max-age=86400', 'X-Voice': voice }); fs.createReadStream(f).pipe(res); };
    if (fs.existsSync(file)) return serve(file, 'neuronale');
    try {
      if (ttsPending >= 12) throw new Error('file pleine');
      ttsPending++;
      const r = await fetch(`http://127.0.0.1:${config.ai.ttsPort}/say?text=${encodeURIComponent(text)}`, { signal: AbortSignal.timeout(60e3) }).finally(() => ttsPending--);
      if (!r.ok) throw new Error('service voix ' + r.status);
      fs.writeFileSync(file + '.tmp', Buffer.from(await r.arrayBuffer())); fs.renameSync(file + '.tmp', file);
      return serve(file, 'neuronale');
    } catch {
      const base = path.join(os.tmpdir(), `tts_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.wav`);
      const done = e => { if (e || !fs.existsSync(base)) return send(res, 501, { error: 'synthèse vocale indisponible sur ce serveur' }); res.on('close', () => fs.rm(base, () => {})); serve(base, 'secours'); };
      if (process.platform === 'darwin') execFile('say', ['-v', config.ai.voice, '-o', base, '--file-format=WAVE', '--data-format=LEI16@22050', text], done);
      else execFile('espeak-ng', ['-v', 'fr', '-w', base, text], done);
    }
  },
};

// service de voix neuronale : lancé avec le SCADA s'il est installé sur ce poste
const TTS_CACHE = path.join(os.tmpdir(), 'bouclier_tts_cache'); fs.mkdirSync(TTS_CACHE, { recursive: true });
let ttsPending = 0;
if (fs.existsSync(config.ai.ttsPy)) {
  const tp = spawn(config.ai.ttsPy, [path.join(ROOT, 'tts', 'xtts_server.py'), String(config.ai.ttsPort)], { stdio: ['ignore', 'pipe', 'ignore'] });
  tp.stdout.on('data', d => { if (String(d).includes('voix prête')) console.log('voix neuronale prête (port ' + config.ai.ttsPort + ')'); });
  tp.on('error', () => {}); process.on('exit', () => tp.kill());
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const s = auth.session(req);
  const h = ROUTES[`${req.method} ${url.pathname}`];
  try {
    if (h) return await h(req, res, s, url);
    if (req.method === 'GET' && url.pathname.startsWith('/api/jobs/')) { const j = jobs.get(url.pathname.slice(10)); return j ? send(res, 200, j) : send(res, 404, { error: 'tâche inconnue' }); }
    if (req.method === 'GET' && /^\/reports\/[\w+.-]+\.pdf$/.test(url.pathname)) {
      const file = path.join(REPORTS, path.basename(url.pathname)); if (!fs.existsSync(file)) return send(res, 404, { error: 'rapport introuvable' });
      res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${path.basename(file)}"` }); return fs.createReadStream(file).pipe(res);
    }
    if (url.pathname.startsWith('/api/')) return send(res, 404, { error: 'route inconnue' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'méthode' });
    serveStatic(req, res, url);
  } catch (e) { log('HTTP', e.message); send(res, 500, { error: e.message }); }
});

const wss = new WebSocketServer({ server, path: '/ws' });
// ---------- assistant IA (outils partagés Claude / moteur hors ligne)
const REPORTS = path.join(config.data, 'reports');
const jobs = new Jobs({ blenderBin: config.blender.bin, blenderDir: config.blender.dir, publicDir: PUB, tmpDir: path.join(config.data, 'tmp'), onUpdate: j => broadcast({ type: 'aijob', job: j }) });
const aiCtx = {
  scanner, twin, scen, link, alarms, hist, recipes, rt, jobs, publicDir: PUB, blenderDir: config.blender.dir, simulateLine,
  getOpt: () => opt, setOpt: o => (opt = o),
  latestScanImage: () => { const j = jobs.latest('scan'); return j ? path.join(PUB, j.src) : null; },
};
aiCtx.makePdf = o => makeScenarioPdf(aiCtx, { ...o, outDir: REPORTS });
const tools = makeTools(aiCtx);
const brain = new Brain(tools, config.ai);
function broadcast(msg) { const s = JSON.stringify(msg); for (const c of wss.clients) if (c.readyState === 1 && c.bufferedAmount < 1e6) c.send(s); }
wss.on('connection', ws => ws.send(JSON.stringify({ type: 'hello', devices: link.list(), alarms: alarms.list() })));

// ---------- démarrage
link.start();
let vdev = null;
if (config.virtualDevice.mode !== 'off') {
  vdev = new VirtualDevice({ ...config.mqtt, id: config.virtualDevice.id, cycleS: config.virtualDevice.cycleS }, twin);
  // comme la NVS de l'ESP32 : l'appareil virtuel redémarre avec la dernière recette acquittée
  if (recipes.active[config.virtualDevice.id]) vdev.recipe = { ...vdev.recipe, ...recipes.active[config.virtualDevice.id] };
  else { recipes.active[config.virtualDevice.id] = vdev.recipe; saveRecipes(); }
  vdev.start();
}
server.listen(config.http.port, config.http.host, () => log(`IHM SCADA : http://${config.http.host}:${config.http.port}  ·  IA : ${assistant.mode}  ·  broker ${config.mqtt.url}`));
const shutdown = () => { log('arrêt'); vdev?.stop(); link.stop(); hist.close(); server.close(); setTimeout(() => process.exit(0), 300); };
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown);
export { rHydraulic, PROJECT };

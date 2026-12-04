// IHM SCADA Bouclier 2.0 : état partagé alimenté par WebSocket, routage des vues, authentification, alarmes.
import { pages } from './pages.js';

export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const fx = (v, d = 1) => (v === null || v === undefined || Number.isNaN(v) ? '—' : Number(v).toFixed(d).replace('.', ','));
export const h = (strings, ...vals) => strings.reduce((a, s, i) => a + s + (i < vals.length ? (Array.isArray(vals[i]) ? vals[i].join('') : vals[i] ?? '') : ''), '');
export const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const time = ts => (ts ? new Date(ts).toLocaleTimeString('fr-FR') : '—');
export const dt = ts => (ts ? new Date(ts).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');

// ---------- état
export const store = {
  snap: null, devices: [], alarms: [], state: null, me: { user: null }, parts: [], events: [], live: null, job: null,
  subs: new Set(),
  on(fn) { this.subs.add(fn); return () => this.subs.delete(fn); },
  emit(kind, data) { for (const fn of this.subs) try { fn(kind, data); } catch (e) { console.error(e); } },
};

export async function api(method, url, body) {
  const r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch {}
  if (!r.ok) { const e = new Error(j.error || j.msg || `HTTP ${r.status}`); e.status = r.status; e.body = j; throw e; }
  return j;
}
export function toast(msg, kind = '') {
  const t = document.createElement('div'); t.className = 'toast ' + kind; t.textContent = msg; $('#toasts').appendChild(t);
  setTimeout(() => t.remove(), 5000);
}
export async function guarded(fn, okMsg) {
  try { const r = await fn(); if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg, 'good'); return r; }
  catch (e) { if (e.status === 401 || e.status === 403) { toast(e.message, 'bad'); if (!store.me.user) openLogin(); } else toast(e.message, 'bad'); }
}

// ---------- WebSocket
function connect() {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.type === 'snap') { store.snap = m; store.emit('snap', m); renderTop(); }
    else if (m.type === 'hello') { store.devices = m.devices; store.alarms = m.alarms; renderAlarms(); }
    else if (m.type === 'devices') { store.devices = m.devices; store.emit('devices', m.devices); }
    else if (m.type === 'alarm') { const i = store.alarms.findIndex(a => a.id === m.alarm.id); if (i >= 0) store.alarms[i] = m.alarm; else store.alarms.push(m.alarm); renderAlarms(); store.emit('alarm', m.alarm); }
    else if (m.type === 'event') { store.events.unshift({ ...m.ev, device: m.device }); store.events.length = Math.min(store.events.length, 300); store.emit('event', m); }
    else if (m.type === 'part') { store.parts.unshift(m.part); store.emit('part', m.part); }
    else if (m.type === 'live') { store.live = m; store.emit('live', m); }
    else if (m.type === 'scan') { store.emit('scan', m.scan); }
    else if (m.type === 'job') { store.job = m.job; store.emit('job', m.job); }
  };
  ws.onclose = () => { store.snap = { ...(store.snap || {}), broker: false, online: false, wsDown: true }; renderTop(); setTimeout(connect, 1500); };
}

// ---------- barre du haut + bandeau d'alarme
const PH = { IDLE: 'Attente', CLAMPED: 'Bridée', MACHINING: 'Surfaçage', DRAIN: 'Vidange' };
function setSt(id, cls, text) { const e = $(id); e.className = 'st ' + cls; if (text) e.querySelector('span').textContent = text; }
function renderTop() {
  const s = store.snap || {};
  setSt('#st-broker', s.wsDown ? 'bad' : s.broker ? 'good' : 'bad', s.wsDown ? 'Serveur SCADA perdu' : 'Broker MQTT');
  const dev = store.devices.find(d => d.id === s.active);
  setSt('#st-dev', s.online ? 'good' : 'bad', s.active ? `${s.active}${dev?.sim ? ' (virtuel)' : ''}` : 'Aucun ESP32');
  setSt('#st-q', s.quality === 'GOOD' ? 'good' : s.quality === 'UNCERTAIN' ? 'warn' : 'bad', `Qualité ${s.quality || '—'}`);
  $('#st-part b').textContent = s.t?.part_sn || '—';
  $('#st-phase b').textContent = PH[s.t?.phase] || s.t?.phase || '—';
  $('#st-recipe b').textContent = s.recipe?.id || '—';
  $('#ai-mode').textContent = s.ai === 'claude' ? 'IA : Claude (en ligne)' : 'IA : moteur hors ligne';
}
const PRI = { 1: 'URGENTE', 2: 'HAUTE', 3: 'MOYENNE', 4: 'BASSE' };
export function renderAlarms() {
  const act = store.alarms.filter(a => a.state === 'UNACK' || a.state === 'ACKED' || a.state === 'RTN_UNACK');
  const unack = act.filter(a => a.state !== 'ACKED').sort((a, b) => a.priority - b.priority || b.since - a.since);
  const n = $('#nav-alarm-count'); n.hidden = !unack.length; n.textContent = unack.length;
  const b = $('#alarm-banner');
  if (!unack.length) { b.hidden = true; return; }
  const a = unack[0]; b.hidden = false;
  const p = b.querySelector('.prio'); p.textContent = `P${a.priority} ${PRI[a.priority]}`; p.style.background = `var(--p${a.priority})`;
  b.querySelector('.txt').textContent = `${a.msg}${a.state === 'RTN_UNACK' ? ' (revenue à la normale)' : ''}`;
  b.querySelector('.count').textContent = unack.length > 1 ? `+${unack.length - 1} autre(s) non acquittée(s)` : time(a.since);
  b.style.background = a.priority === 1 ? '#2a1416' : a.priority === 2 ? '#2a2014' : '#26240f';
}
$('#banner-ack').onclick = () => guarded(() => api('POST', '/api/alarms/ack', { id: '*' }), r => `${r.n} alarme(s) acquittée(s)`);

// ---------- authentification
function openLogin() { $('#login-err').textContent = ''; $('#login').showModal(); }
$('#login-cancel').onclick = () => $('#login').close();
$('#login-form').onsubmit = async e => {
  e.preventDefault();
  const f = new FormData(e.target);
  try { store.me = await api('POST', '/api/login', { user: f.get('user'), password: f.get('password') }); $('#login').close(); renderUser(); toast(`Connecté : ${store.me.user} (${store.me.role})`, 'good'); store.emit('me', store.me); }
  catch (err) { $('#login-err').textContent = err.message; }
};
function renderUser() { const b = $('#btn-user'); b.textContent = store.me.user ? `${store.me.user} · déconnexion` : 'Connexion'; b.title = store.me.user ? `Connecté : ${store.me.user} (rôle ${store.me.role})` : 'Se connecter'; }
$('#btn-user').onclick = async () => { if (store.me.user) { await api('POST', '/api/logout'); store.me = { user: null }; renderUser(); store.emit('me', store.me); } else openLogin(); };
export const can = role => ({ operateur: 1, ingenieur: 2, admin: 3 })[store.me.role] >= ({ operateur: 1, ingenieur: 2, admin: 3 })[role];

// ---------- routage
let cleanup = null, current = 'vue';
export const currentPage = () => current;
export async function go(name) {
  if (!pages[name]) name = 'vue';
  current = name;
  $$('#nav a').forEach(a => a.classList.toggle('on', a.dataset.page === name));
  if (cleanup) { try { cleanup(); } catch {} cleanup = null; }
  const main = $('#main'); main.innerHTML = '';
  cleanup = await pages[name](main) || null;
  // Chaque section peut être expliquée à voix haute par l'assistant, avec les chiffres du moment
  const row = main.querySelector('.page-head > .row');
  if (row) { const b = document.createElement('button'); b.className = 'btn ghost ico-txt'; b.title = 'L\'assistant explique cette section à voix haute';
    b.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z M16 8.5a5 5 0 010 7"/></svg>Expliquer'; b.onclick = () => import('./assistant.js').then(m => m.explainCurrent()); row.prepend(b); }
  if (location.hash.slice(1) !== name) history.replaceState(null, '', '#' + name);
}
$$('#nav a').forEach(a => (a.onclick = () => go(a.dataset.page)));
addEventListener('hashchange', () => { const n = location.hash.slice(1); const cur = $('#nav a.on')?.dataset.page; if (n && n !== cur) go(n); });
document.addEventListener('click', e => { const g = e.target.closest('[data-go]'); if (g) go(g.dataset.go); });
setInterval(() => { $('#clock').textContent = new Date().toLocaleString('fr-FR', { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' }); }, 1000);

(async () => {
  store.me = await api('GET', '/api/me'); renderUser();
  store.state = await api('GET', '/api/state'); store.devices = store.state.devices; store.alarms = store.state.alarms; store.job = store.state.job;
  store.parts = await api('GET', '/api/parts');
  renderAlarms(); connect();
  (await import('./assistant.js')).initAssistant();
  go(location.hash.slice(1) || 'vue');
})();

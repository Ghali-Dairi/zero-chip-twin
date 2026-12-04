// Assistant IA de l'IHM : conversation, voix (synthèse et dictée en français), graphiques, images, scans, PDF, navigation et confirmations.
import { api, store, toast, guarded, can, esc, go, currentPage, $ } from './app.js';
import { chartSvg } from './chartsvg.js';

const LS = k => { try { return localStorage.getItem(k); } catch { return null; } };
const LSset = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const state = { open: false, voice: LS('ai.voice') !== '0', history: [], busy: false, speaking: false, audio: null };

const PAGE_CHIPS = {
  vue: ['Explique cette page', 'Comment va la ligne ?', 'Graphique débit et pression', 'Rapport PDF des deux solutions'],
  jumeau: ['Explique cette page', 'Capture la vue 3D', 'Image du poste OP20', 'Pourquoi un débit par colonne ?'],
  carte: ['Explique cette page', 'Lance le scan avec une image', 'Détaille la zone Z1', 'Graphique des zones'],
  bouclier: ['Explique cette page', 'Optimise le Bouclier 2.0', 'Image du pion creux', 'Graphique de la consigne par colonne'],
  scenarios: ['Explique cette page', 'Que donnent les deux solutions ensemble ?', 'Graphique entonnoir', 'Rapport PDF des deux solutions'],
  tendances: ['Explique cette page', 'Graphique débit et pression sur 10 min', 'Comment va la ligne ?'],
  alarmes: ['Explique cette page', 'Quelles alarmes sont actives ?', 'Graphique des signatures'],
  pieces: ['Explique cette page', 'Graphique des signatures', 'Graphique des copeaux par pièce'],
  ligne: ['Explique cette page', 'Simule la ligne sur 5000 pièces', 'Simule la ligne sans Bouclier', 'Image de la ligne'],
  equipements: ['Explique cette page', 'Comment va la ligne ?', 'Pourquoi la sécurité est câblée ?'],
  rapport: ['Explique cette page', 'Rapport PDF des deux solutions', 'Rapport PDF du Bouclier 2.0 seul'],
  audit: ['Explique cette page'],
};

// ---------- voix
let voiceFr = null;
function pickVoice() {
  const V = speechSynthesis?.getVoices?.() || [];
  const fr = V.filter(v => /^fr(-|_|$)/i.test(v.lang));
  const pref = ['Thomas', 'Audrey', 'Aurélie', 'Marie', 'Google français', 'Amélie'];
  voiceFr = pref.map(n => fr.find(v => v.name.startsWith(n) && /fr[-_]FR/i.test(v.lang)) || fr.find(v => v.name.startsWith(n))).find(Boolean) || fr.find(v => /fr[-_]FR/i.test(v.lang)) || fr[0] || null;
}
if ('speechSynthesis' in window) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
// iOS : la synthèse vocale doit être déclenchée une première fois par un geste de l'utilisateur
addEventListener('pointerdown', () => { try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch {} }, { once: true });
const spoken = t => t.replace(/[«»]/g, '').replace(/\bppm\b/g, 'p p m').replace(/Ø\s?(\d+)/g, 'diamètre $1').replace(/\bL\/min\b/g, 'litres par minute').replace(/\bm\/s\b/g, 'mètre par seconde')
  .replace(/\bOP(\d+)\b/g, 'O P $1').replace(/\bESP32\b/g, 'E S P 32').replace(/\bZ(\d+)\b/g, 'zone $1').replace(/×/g, 'fois').replace(/\s+/g, ' ');
// Voix neuronale du serveur (la même que la vidéo), phrase par phrase : la suivante se prépare pendant que la précédente est lue.
const SILENCE = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';
const player = new Audio(); player.preload = 'auto'; let speakRun = 0;
addEventListener('pointerdown', () => { player.src = SILENCE; player.play().catch(() => {}); }, { once: true });   // iOS : débloque la lecture au premier geste
const forVoice = t => t.replace(/\b2\.0\b/g, 'deux-point-zéro').replace(/E S P 32/g, 'microcontrôleur').replace(/(\d),(\d)/g, '$1 virgule $2').replace(/%/g, ' pour cent').replace(/[()]/g, ', ');
function chunks(t) {                                                   // blocs d'une à deux phrases, 230 caractères au plus
  const out = []; let cur = '';
  for (const p of (t.match(/[^.!?;:]+[.!?;:]*/g) || [t]).map(x => x.trim()).filter(Boolean)) {
    const parts = p.length > 230 ? p.match(/.{1,220}(?:,|\s|$)/g) : [p];
    for (const q of parts) { if (cur && (cur + ' ' + q).length > 230) { out.push(cur); cur = q.trim(); } else cur = (cur ? cur + ' ' : '') + q.trim(); }
  }
  if (cur) out.push(cur); return out;
}
function browserSpeak(parts, run) {                                     // secours : voix du navigateur
  if (!voiceFr || !('speechSynthesis' in window)) { state.speaking = false; syncUi(); return toast('Synthèse vocale indisponible sur ce poste', 'bad'); }
  parts.forEach((p, i) => { const u = new SpeechSynthesisUtterance(p); u.voice = voiceFr; u.lang = voiceFr.lang; u.rate = 1.02;
    if (i === parts.length - 1) u.onend = () => { if (run === speakRun) { state.speaking = false; syncUi(); } }; speechSynthesis.speak(u); });
}
export function stopSpeaking() { speakRun++; try { speechSynthesis.cancel(); } catch {} player.pause(); state.speaking = false; syncUi(); }
export async function speak(text) {
  stopSpeaking(); if (!text) return;
  const run = speakRun, parts = chunks(forVoice(spoken(text))).slice(0, 14);
  state.speaking = true; syncUi();
  const get = p => fetch('/api/tts?text=' + encodeURIComponent(p)).then(r => { if (!r.ok) throw new Error(r.status); return r.blob(); }).then(b => URL.createObjectURL(b));
  // toutes les phrases se préparent à la suite, dans l'ordre, sans attendre la lecture : pas de blanc entre deux phrases
  const ready = []; parts.forEach((p, i) => { ready[i] = (i ? ready[i - 1].catch(() => {}) : Promise.resolve()).then(() => { if (run !== speakRun) throw new Error('arrêt'); return get(p); }); ready[i].catch(() => {}); });
  for (let i = 0; i < parts.length; i++) {
    let src; try { src = await ready[i]; } catch { if (run === speakRun) browserSpeak(parts.slice(i), run); return; }
    if (run !== speakRun) return;
    player.src = src;
    try { await player.play(); await new Promise(ok => { player.onended = ok; player.onerror = ok; player.onpause = () => { if (run !== speakRun) ok(); }; }); } catch { if (run === speakRun) browserSpeak(parts.slice(i), run); return; }
    URL.revokeObjectURL(src); if (run !== speakRun) return;
  }
  state.speaking = false; syncUi();
}
// dictée (Chrome / Edge / Safari) ; sinon le bouton micro est masqué
const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null;
function listen() {
  if (!Rec) return;
  if (rec) { rec.stop(); return; }
  stopSpeaking();
  rec = new Rec(); rec.lang = 'fr-FR'; rec.interimResults = true; rec.maxAlternatives = 1;
  const input = $('#ai-input');
  rec.onresult = e => { const r = [...e.results].map(x => x[0].transcript).join(' '); input.value = r; if (e.results[e.results.length - 1].isFinal) { rec.stop(); send(r); } };
  rec.onend = () => { rec = null; $('#ai-mic').classList.remove('rec'); };
  rec.onerror = e => { toast('Micro : ' + (e.error === 'not-allowed' ? 'accès refusé' : e.error), 'bad'); };
  $('#ai-mic').classList.add('rec'); rec.start();
}

// ---------- interface
function syncUi() {
  const b = $('#ai-voice'); if (!b) return;
  b.classList.toggle('on', state.voice); b.title = state.voice ? 'Réponses lues à voix haute (cliquer pour couper)' : 'Voix coupée';
  $('#ai-stop').hidden = !state.speaking;
  $('#ai-dot').className = 'ai-dot' + (state.busy ? ' busy' : state.speaking ? ' speak' : '');
}
function chips() {
  const p = currentPage();
  $('#ai-chips').innerHTML = (PAGE_CHIPS[p] || PAGE_CHIPS.vue).map(c => `<button class="ai-chip">${esc(c)}</button>`).join('');
  $('#ai-chips').querySelectorAll('.ai-chip').forEach(b => (b.onclick = () => send(b.textContent)));
}
function bubble(role, html) {
  const el = document.createElement('div'); el.className = 'ai-msg ' + role; el.innerHTML = html; $('#ai-log').appendChild(el);
  $('#ai-log').scrollTop = 1e9; return el;
}
function renderArtifacts(el, artifacts) {
  for (const a of artifacts || []) {
    const box = document.createElement('div'); box.className = 'ai-art';
    if (a.type === 'chart') box.innerHTML = chartSvg(a.spec);
    else if (a.type === 'image') box.innerHTML = `<figure><img src="${esc(a.src)}" alt="${esc(a.caption)}" loading="lazy"><figcaption>${esc(a.caption)}</figcaption></figure>`;
    else if (a.type === 'pdf') box.innerHTML = `<a class="ai-pdf" href="${esc(a.href)}" target="_blank" rel="noopener"><b>PDF</b><span>${esc(a.title)} · ${a.pages} pages</span><em>Ouvrir</em></a>`;
    else if (a.type === 'scan') box.innerHTML = `<div class="ai-scan">${a.zones.map(z => `<div class="${z.level}"><b>${z.id}</b><span>${esc(z.level.toLowerCase())}${z.status ? ' · ' + esc(z.status.toLowerCase()) : ''}</span><small>${esc(z.label)} — ${esc(z.treatment || '')}</small></div>`).join('')}</div>`;
    else if (a.type === 'job') { box.innerHTML = `<div class="ai-job"><div class="spin"></div><span>${esc(a.caption)}</span><em>${a.state === 'failed' ? esc(a.error) : 'rendu Blender en cours…'}</em></div>`; if (a.state !== 'failed') pollJob(a.id, box); }
    else if (a.type === 'capture3d') { const v = window.__viewer; box.innerHTML = v ? `<figure><img src="${v.capture()}" alt="capture 3D"><figcaption>Capture de la vue 3D en direct · ${new Date().toLocaleTimeString('fr-FR')}</figcaption></figure>` : '<div class="dim small">Ouvrez « Jumeau 3D » ou « Carte vivante » pour capturer la vue.</div>'; }
    else if (a.type === 'confirm') {
      box.innerHTML = `<button class="btn brand small">${esc(a.label)}</button> <span class="small dim">${can(a.role) ? 'confirmation requise' : 'connexion ingénieur requise'}</span>`;
      box.querySelector('button').disabled = !can(a.role);
      box.querySelector('button').onclick = async e => { e.target.disabled = true;
        if (a.action === 'line_apply') { const r = await guarded(() => api('POST', '/api/line', { wash: a.wash, control: a.control })); if (r && a.prevention === 'b2') await guarded(() => api('POST', '/api/recipe/apply', {}), x => `ESP32 : ${x.msg}`); if (r) say('C\'est fait : la recette du Bouclier 2.0 est envoyée, et le lavage guidé et le comptage de la carte vivante sont actifs sur la ligne.'); }
        else { const r = await guarded(() => api('POST', '/api/recipe/apply', {}), x => `ESP32 : ${x.msg}`); if (r) say(`La recette ${r.recipe.id} est enregistrée par l'ESP32.`); } };
    }
    else if (a.type === 'nav') { go(a.page); if (a.action === 'scan') setTimeout(() => document.querySelector('#btn-scan')?.click(), 1400); if (a.zone) setTimeout(() => document.querySelector(`[data-z="${a.zone}"]`)?.click(), 1400); continue; }
    else continue;
    el.appendChild(box);
  }
}
function say(text) { const el = bubble('bot', `<p>${esc(text)}</p>`); if (state.voice) speak(text); return el; }
async function pollJob(id, box) {
  for (let i = 0; i < 120; i++) {
    await new Promise(r => setTimeout(r, 1500));
    const j = await api('GET', '/api/jobs/' + id).catch(() => null); if (!j) continue;
    if (j.state === 'done') { box.innerHTML = `<figure><img src="${esc(j.src)}" alt="${esc(j.caption)}"><figcaption>${esc(j.caption)} · rendu Blender en ${Math.round((j.end - j.start) / 1000)} s</figcaption></figure>`; if (state.voice && !state.speaking) speak('L\'image est prête.'); return; }
    if (j.state === 'failed') { box.innerHTML = `<div class="ai-job err">${esc(j.error)}</div>`; return; }
  }
}
export async function send(text) {
  text = (text || '').trim(); if (!text || state.busy) return;
  open(true); $('#ai-input').value = '';
  bubble('user', `<p>${esc(text)}</p>`);
  state.busy = true; syncUi();
  const wait = bubble('bot', '<p class="ai-typing"><i></i><i></i><i></i></p>');
  try {
    const r = await api('POST', '/api/assistant', { text, page: currentPage(), history: state.history });
    wait.innerHTML = `<p>${esc(r.text)}</p>${r.note ? `<p class="small" style="color:var(--p2)">${esc(r.note)}</p>` : ''}<div class="ai-meta">${r.source === 'claude' ? 'Claude' : 'moteur local'} · <button class="ai-replay" title="Écouter">▶ écouter</button></div>`;
    wait.querySelector('.ai-replay').onclick = () => speak(r.text);
    renderArtifacts(wait, r.artifacts);
    state.history.push({ role: 'user', text }, { role: 'assistant', text: r.text }); state.history = state.history.slice(-12);
    if (state.voice) speak(r.text);
  } catch (e) { wait.innerHTML = `<p style="color:var(--p1)">${esc(e.message)}</p>`; }
  state.busy = false; syncUi(); $('#ai-log').scrollTop = 1e9;
}
export function open(v = !state.open) {
  state.open = v; document.body.classList.toggle('ai-open', v); $('#ai-panel').hidden = !v; if (v) { chips(); $('#ai-input').focus(); }
}
export function explainCurrent() { send('Explique cette page'); }

export function initAssistant() {
  const panel = document.createElement('aside'); panel.id = 'ai-panel'; panel.hidden = true;
  panel.innerHTML = `<header><span id="ai-dot" class="ai-dot"></span><div><b>Assistant IA</b><small id="ai-sub">—</small></div>
      <button id="ai-stop" class="btn small ghost ico" hidden title="Arrêter la lecture"><svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="1"/></svg></button>
      <button id="ai-voice" class="btn small ghost ico" title="Voix"><svg viewBox="0 0 24 24"><path d="M4 9h4l5-4v14l-5-4H4z M16 8.5a5 5 0 010 7 M18.5 6a8.5 8.5 0 010 12"/></svg></button>
      <button id="ai-close" class="btn small ghost ico" title="Fermer"><svg viewBox="0 0 24 24"><path d="M6 6l12 12 M18 6L6 18"/></svg></button></header>
    <div id="ai-log"></div><div id="ai-chips"></div>
    <form id="ai-form"><button type="button" id="ai-mic" class="btn ghost ico" title="Parler"><svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0014 0 M12 18v3"/></svg></button><input id="ai-input" placeholder="Posez une question, ou demandez un graphique, une image, un scan, un PDF…" autocomplete="off"><button class="btn primary">Envoyer</button></form>`;
  document.body.appendChild(panel);
  if (!Rec) $('#ai-mic').hidden = true;
  $('#ai-close').onclick = () => open(false);
  $('#ai-voice').onclick = () => { state.voice = !state.voice; LSset('ai.voice', state.voice ? '1' : '0'); if (!state.voice) stopSpeaking(); syncUi(); };
  $('#ai-stop').onclick = stopSpeaking;
  $('#ai-mic').onclick = listen;
  $('#ai-form').onsubmit = e => { e.preventDefault(); send($('#ai-input').value); };
  $('#btn-ai').onclick = () => open();
  api('GET', '/api/assistant/info').then(i => { $("#ai-sub").textContent = i.mode === 'claude' ? `Claude (${i.model}) · ${i.tools.length} outils` : `moteur local · ${i.tools.length} outils · voix ${voiceFr ? voiceFr.name : 'serveur'}`; }).catch(() => {});
  bubble('bot', '<p>Bonjour. Je connais l\'état du poste, la carte des pièges, le Bouclier 2.0 et les scénarios. Demandez-moi une explication, un graphique, une image, un scan ou un rapport PDF ; je réponds aussi à voix haute.</p>');
  addEventListener('hashchange', chips);
  syncUi();
}

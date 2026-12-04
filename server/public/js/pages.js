// Vues de l'IHM. Chaque vue reçoit l'élément <main> et renvoie une fonction de nettoyage.
import { store, api, guarded, toast, can, fx, h, esc, time, dt, $, $$ } from './app.js';
import { Viewer, PORTS } from './viewer3d.js';
import { pidSvg, updatePid } from './pid.js';
import { lineChart, COL } from './charts.js';

const PH = { IDLE: 'Attente', CLAMPED: 'Bridée', MACHINING: 'Surfaçage', DRAIN: 'Vidange' };
const verdictTag = v => `<span class="tag ${v === 'OK' ? 'ok' : v ? 'bad' : ''}">${esc(v || '—')}</span>`;
const stateTag = s => ({ UNACK: '<span class="tag p1 blink">NON ACQ.</span>', ACKED: '<span class="tag warn">ACQUITTÉE</span>', RTN_UNACK: '<span class="tag">RETOUR NORMAL · NON ACQ.</span>', SHELVED: '<span class="tag">EN SOMMEIL</span>', NORMAL: '<span class="tag ok">NORMALE</span>' })[s] || esc(s);
const head = (title, sub, right = '') => `<div class="page-head"><div><h2>${title}</h2><p>${sub}</p></div><div class="row">${right}</div></div>`;
async function refreshState() { store.state = await api('GET', '/api/state'); return store.state; }

// =============================================================== VUE D'ENSEMBLE
async function vue(main) {
  const st = await refreshState();
  main.innerHTML = head('Vue d\'ensemble · OP20 surfaçage du plan de joint', 'Bouclier 2.0 : le pion d\'appui creux remplit le circuit d\'eau pendant le surfaçage ; le débit suit la fraise colonne par colonne pour que le flux sortant repousse les copeaux à chaque orifice.') + `
  <div class="grid g4" id="kpis"></div>
  <div class="grid g-main-side" style="margin-top:12px">
    <div class="card"><h4>Synoptique procédé <span class="r dim mono" id="pid-ts"></span></h4><div id="pid">${pidSvg()}</div></div>
    <div class="grid" style="align-content:start">
      <div class="card"><h4>Vitesse de sortie par orifice <span class="r dim">m/s · seuil MuJoCo</span></h4><div id="portbars"></div></div>
      <div class="card"><h4>Alarmes actives</h4><div id="ov-alarms"></div></div>
    </div>
  </div>
  <div class="grid g2" style="margin-top:12px">
    <div class="card"><h4>Débit / consigne / pression · 2 min</h4><div id="tr1"></div></div>
    <div class="card"><h4>Dernières pièces <span class="r"><a data-go="pieces" style="cursor:pointer">tout voir</a></span></h4><div id="ov-parts" class="wrap-x"></div></div>
  </div>`;
  const svg = $('#pid svg');
  const ch = lineChart($('#tr1'), [{ label: 'Débit L/min', color: COL.flow, unit: 'L/min' }, { label: 'Consigne', color: COL.sp, dash: [5, 4], step: true }, { label: 'Pression bar', color: COL.p, scale: 'bar', unit: 'bar' }], { height: 210 });
  const hist = await api('GET', `/api/history?tags=flow_lpm,flow_sp_lpm,pressure_bar&from=${Date.now() - 120e3}`);
  if (hist.flow_lpm?.length) ch.set([hist.flow_lpm.map(p => p[0] / 1000), hist.flow_lpm.map(p => p[1]), (hist.flow_sp_lpm || []).map(p => p[1]), (hist.pressure_bar || []).map(p => p[1])]);
  const kpis = () => {
    const P = store.parts.slice(0, 20), n = P.length;
    const ok = P.filter(p => p.verdict === 'OK').length, chips = P.slice(0, 10).reduce((a, p) => a + (p.chips || 0), 0);
    const pred = P[0]?.pred_ingress, dev = P[0]?.r_dev_pct;
    const act = store.alarms.filter(a => a.state !== 'NORMAL' && a.state !== 'SHELVED').length;
    $('#kpis').innerHTML = [
      ['Pièces (20 dernières)', `${n}`, `${ok} signature OK · ${n - ok} à contrôler`, n - ok ? 'warn' : ''],
      ['Copeaux vus à la vidange', `${chips}<small>/10 pièces</small>`, 'barrière IR CC-104', chips ? 'alarm' : 'good'],
      ['Entrée prévue (jumeau)', `${fx(pred, 2)}<small>copeau/pièce</small>`, 'P(entrée) MuJoCo × débit mesuré', pred > 0.5 ? 'alarm' : pred > 0.05 ? 'warn' : 'good'],
      ['Signature hydraulique', `${dev === undefined ? '—' : (dev > 0 ? '+' : '') + fx(dev, 1)}<small>%</small>`, `dernière pièce · ${act} alarme(s) active(s)`, Math.abs(dev) > 25 ? 'alarm' : ''],
    ].map(([l, v, s, c]) => `<div class="card kpi"><h4>${l}</h4><div class="v ${c}">${v}</div><div class="s">${s}</div></div>`).join('');
    $('#ov-parts').innerHTML = `<table class="t"><tr><th>Pièce</th><th>Fin</th><th>Verdict</th><th class="num">Δr %</th><th class="num">Copeaux</th><th class="num">Prévu</th><th>Recette</th></tr>${
      store.parts.slice(0, 6).map(p => `<tr><td class="mono">${esc(p.sn)}</td><td class="mono">${time(p.ts_end)}</td><td>${verdictTag(p.verdict)}</td><td class="num">${fx(p.r_dev_pct, 1)}</td><td class="num">${p.chips ?? '—'}</td><td class="num">${fx(p.pred_ingress, 2)}</td><td class="mono small">${esc(p.recipe_id)}</td></tr>`).join('')}</table>`;
    const A = store.alarms.filter(a => a.state !== 'NORMAL').sort((a, b) => a.priority - b.priority);
    $('#ov-alarms').innerHTML = A.length ? A.map(a => `<div class="row" style="padding:5px 0;border-bottom:1px solid var(--line)"><span class="tag p${a.priority}">P${a.priority}</span><span style="flex:1">${esc(a.msg)}</span>${stateTag(a.state)}</div>`).join('') : '<div class="dim">Aucune alarme active.</div>';
  };
  kpis();
  const off = store.on((k, d) => {
    if (k === 'snap') {
      updatePid(svg, d); $('#pid-ts').textContent = d.t ? `${PH[d.t.phase] || d.t.phase} · ${time(d.t.ts)}` : 'pas de télémétrie';
      if (d.t) ch.push(d.t.ts / 1000, [d.t.flow_lpm, d.t.flow_sp_lpm, d.t.pressure_bar], 700);
      const v = d.inst?.v_port || [];
      $('#portbars').innerHTML = PORTS.map((_, i) => { const x = v[i] ?? 0, w = Math.min(100, x / 0.6 * 100), c = x < 0.149 ? 'var(--p1)' : x < 0.224 ? 'var(--p2)' : 'var(--proc)';
        return `<div class="meter"><span class="mono">orif. ${i + 1}${d.inst?.under?.[i] && d.t?.phase === 'MACHINING' ? ' ◆' : ''}</span><div class="bar"><b style="width:${w}%;background:${c}"></b><i style="position:absolute;left:${0.149 / 0.6 * 100}%;top:-3px;bottom:-3px;border-left:1px dashed var(--p1)"></i><i style="position:absolute;left:${0.224 / 0.6 * 100}%;top:-3px;bottom:-3px;border-left:1px dashed var(--ok)"></i></div><span class="mono num">${fx(x, 3)}</span></div>`; }).join('') + '<div class="dim small" style="margin-top:6px">◆ orifice sous la fraise · rouge : copeaux entrent · vert pointillé : cible avec marge ×1,5</div>';
    }
    if (k === 'part' || k === 'alarm') kpis();
  });
  return () => { off(); ch.destroy(); };
}

// =============================================================== JUMEAU 3D
async function jumeau(main) {
  main.innerHTML = head('Jumeau numérique 3D · poste OP20', 'Scène Blender du montage (culasse, pion creux, flexible, capteurs, boîtier ESP32, fraise) animée par la télémétrie : position de la fraise, jets aux orifices à la vitesse calculée, copeaux repoussés ou aspirés selon la probabilité MuJoCo.',
    `<div class="seg">${['iso', 'dessus', 'face', 'pion'].map(v => `<button class="btn small" data-view="${v}">${{ iso: 'Iso', dessus: 'Dessus', face: 'Face', pion: 'Pion creux' }[v]}</button>`).join('')}</div>`) + `
  <div class="grid g-main-side">
    <div class="viewport" id="vp" style="height:calc(100vh - 200px)">
      <div class="vp-hud" id="hud"></div>
      <div class="vp-tools">${[['coupe', 'Coupe'], ['verre', 'Culasse verre'], ['circuit', 'Circuit d\'eau'], ['jets', 'Jets'], ['copeaux', 'Copeaux']].map(([k, l]) => `<button class="btn small" data-layer="${k}">${l}</button>`).join('')}</div>
      <div class="vp-legend"><div><i style="background:#6fb4ff"></i>jet ≥ 0,224 m/s</div><div><i style="background:#ffa83a"></i>0,149–0,224 m/s</div><div><i style="background:#ff4a4a"></i>&lt; 0,149 m/s : copeaux entrent</div><div><i style="background:#dfe3ea"></i>copeau alu 5 × 2 × 0,6 mm</div></div>
    </div>
    <div class="grid" style="align-content:start">
      <div class="card"><h4>Scène</h4><div id="scene-info" class="small dim">Chargement du modèle…</div></div>
      <div class="card"><h4>État mesuré</h4><div id="j-state"></div></div>
      <div class="card"><h4>Copeaux attendus</h4><div id="j-ingress"></div></div>
    </div>
  </div>`;
  const v = new Viewer($('#vp'), { mode: 'process' }); window.__viewer = v;
  const sync = () => $$('[data-layer]').forEach(b => b.classList.toggle('on', !!v.layers[b.dataset.layer]));
  $$('[data-layer]').forEach(b => (b.onclick = () => { v.setLayer(b.dataset.layer, !v.layers[b.dataset.layer]); sync(); })); sync();
  $$('[data-view]').forEach(b => (b.onclick = () => v.view(b.dataset.view)));
  v.ready.then(url => { $('#scene-info').innerHTML = url.includes('twin') ? `Scène Blender complète <span class="mono">${esc(url)}</span>. Nœuds du contrat : ${['Culasse', 'Circuit', 'Soupapes', 'Montage', 'PionCreux', 'Flexible', 'Debitmetre', 'CapteurPression', 'Vanne', 'BoitierESP32', 'Fraise'].map(n => `<span class="tag ${v.nodes[n] ? 'ok' : 'bad'}">${n}</span>`).join(' ')}<br>Culasse : fonte AlSi7Mg procédurale (faces brutes grenées, plan de joint surfacé). Colonne lumineuse pilotée par les alarmes.` :
    'Scène Blender du montage pas encore exportée : affichage de la culasse seule (<span class="mono">culasse_carte.glb</span>). Lancez « Reconstruire dans Blender » dans la vue Bouclier 2.0.'; })
    .catch(e => ($('#scene-info').textContent = 'Erreur de chargement 3D : ' + e.message));
  const off = store.on((k, d) => {
    if (k !== 'snap') return; v.update(d);
    const act = store.alarms.filter(a => a.state === 'UNACK' || a.state === 'ACKED');
    v.setStack(act.some(a => a.priority === 1) ? 'rouge' : act.length ? 'orange' : 'vert');
    const t = d.t; if (!t) return;
    $('#hud').innerHTML = [['Phase', PH[t.phase] || t.phase], ['Fraise X', `${fx(t.cutter_x_mm, 0)} mm`], ['Débit', `${fx(t.flow_lpm, 1)} / ${fx(t.flow_sp_lpm, 1)} L/min`], ['Pression', `${fx(t.pressure_bar, 3)} bar`], ['Vanne', `${fx(t.valve_pct, 0)} %`]]
      .map(([a, b]) => `<div class="chip"><span>${a}</span>${b}</div>`).join('');
    $('#j-state').innerHTML = `<table class="t"><tr><td>Pièce</td><td class="mono">${esc(t.part_sn || '—')}</td></tr><tr><td>Turbidité vidange</td><td class="mono">${fx(t.turbidity_ntu, 1)} NTU</td></tr><tr><td>Copeaux (CC-104)</td><td class="mono">${t.chip_count}</td></tr><tr><td>Température</td><td class="mono">${fx(t.temp_c, 1)} °C</td></tr><tr><td>Qualité</td><td class="mono">${esc(d.quality)}</td></tr></table>`;
    const pe = d.inst?.p_enter || [];
    $('#j-ingress').innerHTML = PORTS.map((_, i) => `<div class="meter"><span class="mono">orif. ${i + 1}</span><div class="bar"><b style="width:${(pe[i] || 0) * 100}%;background:${pe[i] > 0.05 ? 'var(--p1)' : 'var(--ok)'}"></b></div><span class="mono num">${fx((pe[i] || 0) * 100, 0)} %</span></div>`).join('') +
      `<div class="dim small" style="margin-top:6px">P(un copeau qui tombe dans l'orifice y entre) à la vitesse actuelle · ${fx(d.inst?.ingress_rate, 2)} copeau/s attendu sous la fraise</div>`;
  });
  return () => { off(); v.dispose(); if (window.__viewer === v) window.__viewer = null; };
}

// =============================================================== CARTE VIVANTE DES PIÈGES (IA)
async function carte(main) {
  let st = await refreshState(); let scan = st.scan; let sel = null;
  main.innerHTML = head('Carte vivante des pièges · balayage IA', 'L\'IA balaie le circuit d\'eau simulé (MuJoCo, 1 000 copeaux, lavage actuel), regroupe les copeaux restés en zones, mesure la vitesse locale du lavage, teste les traitements et relie chaque zone à ses orifices d\'origine. La carte vit ensuite avec les mesures de l\'ESP32 à chaque pièce.',
    `<button class="btn brand" id="btn-scan">◉ Lancer le balayage IA</button>`) + `
  <div class="grid g-main-side">
    <div class="viewport" id="vp" style="height:calc(100vh - 200px)">
      <div class="vp-hud" id="hud"></div>
      <div class="vp-tools">${[['zones', 'Zones'], ['points', 'Copeaux restés'], ['circuit', 'Circuit'], ['verre', 'Culasse verre']].map(([k, l]) => `<button class="btn small" data-layer="${k}">${l}</button>`).join('')}</div>
      <div class="vp-legend"><div><i style="background:var(--p1)"></i>critique</div><div><i style="background:var(--p2)"></i>majeure</div><div><i style="background:var(--p3)"></i>mineure</div><div><i style="background:var(--ok)"></i>neutralisée par le Bouclier 2.0</div></div>
      <div class="scanbar"><b id="scanbar"></b></div>
    </div>
    <div class="grid" style="align-content:start;max-height:calc(100vh - 200px);overflow:auto">
      <div class="card" id="scan-sum"></div>
      <div class="card"><h4>Zones détectées <span class="r dim" id="zone-count"></span></h4><div class="grid" id="zones" style="gap:6px"></div></div>
      <div class="card"><h4>Entrée par orifice (carte vivante) <span class="r dim">copeau/pièce, moyenne glissante</span></h4><div id="live-ports"></div></div>
    </div>
  </div>`;
  const v = new Viewer($('#vp'), { mode: 'map' }); window.__viewer = v;
  const sync = () => $$('[data-layer]').forEach(b => b.classList.toggle('on', !!v.layers[b.dataset.layer]));
  $$('[data-layer]').forEach(b => (b.onclick = () => { v.setLayer(b.dataset.layer, !v.layers[b.dataset.layer]); sync(); })); sync();
  await v.ready.catch(() => {});
  v.view('iso');
  const liveOf = () => store.live?.live || scan.live || [];
  const render = () => {
    const live = Object.fromEntries(liveOf().map(l => [l.id, l]));
    const crit = scan.zones.filter(z => z.level === 'CRITIQUE').length, neut = liveOf().filter(l => l.status === 'NEUTRALISÉE').length;
    $('#scan-sum').innerHTML = `<h4>Résultat du balayage <span class="r dim mono">${scan.scannedAt ? time(scan.scannedAt) : '—'}</span></h4>
      <div class="grid g3"><div class="kpi"><div class="v">${scan.zones.length}</div><div class="s">zones</div></div><div class="kpi"><div class="v alarm">${crit}</div><div class="s">critiques</div></div><div class="kpi"><div class="v good">${neut}</div><div class="s">neutralisées</div></div></div>
      <p class="dim small" style="margin:8px 0 0">${scan.trapped} copeaux restés sur ${scan.chips} simulés (${scan.entered} entrés) avec le lavage actuel · ${store.live?.parts ?? scan.parts} pièce(s) mesurée(s) dans la carte vivante.</p>`;
    $('#zone-count').textContent = `${scan.zones.length}`;
    $('#zones').innerHTML = scan.zones.map(z => { const l = live[z.id];
      return `<div class="zone ${z.level} ${sel === z.id ? 'sel' : ''}" data-z="${z.id}"><div class="zt"><b>${z.id}</b><span class="tag ${z.level === 'CRITIQUE' ? 'p1' : z.level === 'MAJEURE' ? 'p2' : 'p3'}">${z.level}</span><span class="tag ${l?.status === 'NEUTRALISÉE' ? 'ok' : l?.status === 'ACTIVE' ? 'bad' : l?.status === 'À SURVEILLER' ? 'warn' : ''} st2">${esc(l?.status || 'NON ÉVALUÉE')}</span></div>
        <div class="small">${esc(z.label)}</div>
        <div class="small dim mono">${z.n} copeaux · ${Math.round(z.trappedShare * 100)} % · lavage ${fx(z.washSpeed, 2)} m/s · orifices ${z.originPorts.join(', ')} · risque live ${fx((l?.risk || 0) * 100, 0)} %</div>
        ${sel === z.id ? `<ul>${z.treatments.map(t => `<li><b>${esc(t.kind)}</b> · ${esc(t.title)}<br><span class="faint">${esc(t.detail)}</span></li>`).join('')}</ul>` : ''}</div>`; }).join('');
    $$('#zones .zone').forEach(e => (e.onclick = () => { sel = sel === e.dataset.z ? null : e.dataset.z; if (sel) v.focusZone(sel); else v.view('iso'); render(); }));
    // charge par orifice : reconstruite à partir des zones × P(zone|orifice) n'est pas inversible : on affiche la charge vivante par zone d'origine
    const load = new Array(8).fill(0); scan.zones.forEach(z => z.ports.forEach((m, k) => { load[k] += (live[z.id]?.load || 0) * (m / Math.max(1, z.n)); }));
    const mx = Math.max(0.05, ...load);
    $('#live-ports').innerHTML = PORTS.map((_, k) => `<div class="meter"><span class="mono">orif. ${k + 1}</span><div class="bar"><b style="width:${load[k] / mx * 100}%;background:${load[k] > 0.05 ? 'var(--p2)' : 'var(--ok)'}"></b></div><span class="mono num">${fx(load[k], 2)}</span></div>`).join('');
  };
  v.setZones(scan.zones, liveOf()); render();
  $('#btn-scan').onclick = async () => {
    $('#btn-scan').disabled = true;
    const r = await guarded(() => api('POST', '/api/scan')); if (r) { scan = r; v.setZones(scan.zones, liveOf()); }
    v.view('iso');
    await v.scan(4500, f => { $('#scanbar').style.width = (f * 100) + '%'; $('#hud').innerHTML = `<div class="chip"><span>Balayage IA</span>${Math.round(f * 100)} % · X = ${fx(-185 + 370 * f, 0)} mm</div>`; });
    $('#hud').innerHTML = `<div class="chip"><span>Balayage terminé</span>${scan.zones.length} zones · ${scan.zones.filter(z => z.level === 'CRITIQUE').length} critiques</div>`;
    $('#btn-scan').disabled = false; render(); toast(`Balayage IA : ${scan.zones.length} zones, traitements proposés pour chacune.`, 'good');
  };
  const off = store.on(k => { if (k === 'live') { v.updateZoneStatus(liveOf()); render(); } });
  return () => { off(); v.dispose(); if (window.__viewer === v) window.__viewer = null; };
}

// =============================================================== BOUCLIER 2.0 (conception IA)
function pinSvg(p) {
  // Coupe du pion creux, cotée (mm) ; échelle 3 px/mm
  const S = 3, L = p.nose_len + p.flange_t + p.body_len + p.barb_len, W = L * S + 260, cy = 118;
  const X = mm => 130 + mm * S, Y = mm => cy - mm * S;
  const seg = (x0, len, r) => `M${X(x0)} ${Y(r)} H${X(x0 + len)} V${Y(-r)} H${X(x0)} Z`;
  let x = 0; const parts = [];
  parts.push(['nez', x, p.nose_len, p.nose_od / 2]); x += p.nose_len;
  parts.push(['bride', x, p.flange_t, p.flange_d / 2]); x += p.flange_t;
  parts.push(['corps', x, p.body_len, p.body_d / 2]); x += p.body_len;
  parts.push(['douille', x, p.barb_len, p.barb_d / 2]);
  const dim = (x1, y1, x2, y2, t, vert) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="var(--p3)" stroke-width="1" marker-start="url(#ar)" marker-end="url(#ar)"/><text class="dimtxt" x="${(x1 + x2) / 2 + (vert ? 6 : 0)}" y="${(y1 + y2) / 2 - (vert ? 0 : 5)}" text-anchor="${vert ? 'start' : 'middle'}">${t}</text>`;
  return `<svg class="pinsvg" viewBox="0 0 ${W} 240" style="width:100%;height:auto;font-size:10px">
  <defs><pattern id="hp" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="5" stroke="#8d96a8" stroke-width="1.4"/></pattern>
  <marker id="ar" viewBox="0 0 8 8" refX="4" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0 L8 4 L0 8 z" fill="var(--p3)"/></marker></defs>
  <rect x="${X(-14)}" y="${Y(p.nose_od / 2 + 22)}" width="${14 * S + p.nose_len * S}" height="${(p.nose_od + 44) * S}" fill="#2a2f3a" opacity=".6"/>
  <text x="${X(-13)}" y="${Y(p.nose_od / 2 + 15)}" style="fill:var(--dim)">culasse</text>
  <rect x="${X(-14)}" y="${Y(14)}" width="${(14 + p.nose_len) * S}" height="${28 * S}" fill="#14161b"/>
  ${parts.map(([, x0, len, r]) => `<path d="${seg(x0, len, r)}" fill="url(#hp)" stroke="#c9ced8"/>`).join('')}
  <rect x="${X(0)}" y="${Y(p.bore_d / 2)}" width="${L * S}" height="${p.bore_d * S}" fill="#1b2840" stroke="#6f9bd8"/>
  <path d="M${X(L) + 30} ${cy} H${X(0) - 10}" stroke="#6fb4ff" stroke-width="2" stroke-dasharray="7 5" marker-end="url(#ar)"/>
  <circle cx="${X(p.oring_groove_from_tip)}" cy="${Y(p.nose_od / 2 - p.oring_cs / 2)}" r="${p.oring_cs / 2 * S}" fill="#111" stroke="#e3e6ec"/>
  <circle cx="${X(p.oring_groove_from_tip)}" cy="${Y(-p.nose_od / 2 + p.oring_cs / 2)}" r="${p.oring_cs / 2 * S}" fill="#111" stroke="#e3e6ec"/>
  ${dim(X(L) + 14, Y(p.bore_d / 2), X(L) + 14, Y(-p.bore_d / 2), 'Ø' + p.bore_d, true)}
  <line x1="${X(-22)}" y1="${Y(p.nose_od / 2)}" x2="${X(-22)}" y2="${Y(-p.nose_od / 2)}" stroke="var(--p3)" marker-start="url(#ar)" marker-end="url(#ar)"/>
  <text class="dimtxt" x="${X(-25)}" y="${cy + 4}" text-anchor="end">Ø${p.nose_od} h7</text>
  ${dim(X(0), 222, X(L), 222, `${L} mm`, false)}
  ${dim(X(0), 204, X(p.nose_len), 204, `nez ${p.nose_len}`, false)}
  <text x="${X(p.nose_len)}" y="${Y(p.flange_d / 2) - 10}">Ø${p.flange_d} bride · Ø${p.body_d} corps · douille Ø${p.barb_d}</text>
  <text x="${X(p.oring_groove_from_tip) - 4}" y="${Y(p.nose_od / 2) - 8}" text-anchor="end" style="fill:var(--dim)">joint torique ${p.oring_cs}</text>
  <text x="${X(L) + 40}" y="${cy + 18}" style="fill:#6fb4ff">arrosage BP</text>
  </svg>`;
}

async function bouclier(main) {
  let st = await refreshState(); let opt = st.opt;
  main.innerHTML = head('Bouclier 2.0 · conception assistée par IA', 'L\'optimiseur choisit le débit par colonne d\'orifices et l\'alésage du pion creux à partir des simulations MuJoCo, sous les contraintes de pression, de vitesse dans l\'alésage et de débit disponible. La pièce est ensuite regénérée dans Blender et la recette envoyée à l\'ESP32.',
    `<label>Marge sécurité<input id="o-safety" type="number" step="0.1" min="1" max="3" value="1.5" style="width:70px"></label>
     <label>Débit dispo. L/min<input id="o-supply" type="number" step="1" min="5" max="120" value="40" style="width:70px"></label>
     <label>p max bar<input id="o-pmax" type="number" step="0.1" min="0.2" max="3" value="1" style="width:70px"></label>
     <button class="btn brand" id="btn-opt">◉ Optimiser</button>`) + `<div id="opt-body"></div>`;
  const render = () => {
    const S = opt.strategies, mxE = Math.max(...S.map(s => s.entered), 1), mxL = Math.max(...S.map(s => s.litres), 1);
    const active = store.snap?.recipe || st.recipe;
    const job = store.job;
    $('#opt-body').innerHTML = `
    <div class="grid g4">
      <div class="card kpi"><h4>Copeaux entrés prévus</h4><div class="v ${S.find(s => s.id === 'b2').entered > 0.05 ? 'alarm' : 'good'}">${fx(S.find(s => s.id === 'b2').entered, 2)}<small>/pièce</small></div><div class="s">contre ${fx(S.find(s => s.id === 'sans').entered, 0)} sans bouclier, ${fx(S.find(s => s.id === 'b1').entered, 0)} à débit constant</div></div>
      <div class="card kpi"><h4>Liquide par pièce</h4><div class="v">${fx(S.find(s => s.id === 'b2').litres, 1)}<small>L</small></div><div class="s">−${opt.savingPct} % vs débit constant sûr</div></div>
      <div class="card kpi"><h4>Pression de pointe</h4><div class="v">${fx(opt.boreTable.find(b => b.bore_mm === opt.pin.bore_d)?.p_peak_bar, 2)}<small>bar</small></div><div class="s">plage visée 0,3 à 1 bar · joint et planéité</div></div>
      <div class="card kpi"><h4>Pion creux</h4><div class="v">Ø${opt.pin.bore_d}<small>mm alésage</small></div><div class="s">${opt.feasible ? 'réalisable sur l\'arrosage machine' : 'pompe dédiée nécessaire'}</div></div>
    </div>
    <div class="grid g2" style="margin-top:12px">
      <div class="card"><h4>Comparaison des stratégies <span class="r dim">un passage de fraise</span></h4>
        <table class="t"><tr><th>Stratégie</th><th>Copeaux entrés</th><th>Liquide</th><th class="num">v min sous fraise</th></tr>${S.map(s => `<tr${s.id === 'b2' ? ' style="background:#1f2a24"' : ''}><td>${esc(s.nom)}</td>
          <td><div class="meter" style="grid-template-columns:1fr 50px"><div class="bar"><b style="width:${s.entered / mxE * 100}%;background:${s.entered > 0.05 ? 'var(--p1)' : 'var(--ok)'}"></b></div><span class="num">${fx(s.entered, 1)}</span></div></td>
          <td><div class="meter" style="grid-template-columns:1fr 50px"><div class="bar"><b style="width:${s.litres / mxL * 100}%"></b></div><span class="num">${fx(s.litres, 1)} L</span></div></td>
          <td class="num">${fx(s.v_min_under_cutter, 3)}</td></tr>`).join('')}</table>
        <ul class="small dim" style="margin:10px 0 0;padding-left:16px">${opt.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul></div>
      <div class="card"><h4>Consigne de débit le long du passage de fraise <span class="r dim">L/min</span></h4><div id="sp-chart"></div>
        <table class="t" style="margin-top:8px"><tr><th>Colonne</th><th>x mm</th><th>Orifices</th><th class="num">part min.</th><th class="num">Débit</th></tr>${opt.columns.map(c => `<tr><td>${c.c + 1}</td><td class="num">${c.x}</td><td>${c.ports.join(', ')}</td><td class="num">${fx(c.minShare, 2)}×</td><td class="num">${fx(c.q, 1)}</td></tr>`).join('')}</table></div>
    </div>
    <div class="grid g2" style="margin-top:12px">
      <div class="card"><h4>Pion creux · coupe cotée <span class="r dim">${esc(opt.pin.material)}</span></h4>${pinSvg(opt.pin)}
        <table class="t" style="margin-top:8px"><tr><th>Alésage</th><th class="num">p pointe bar</th><th class="num">v alésage m/s</th><th>Critères</th></tr>${opt.boreTable.map(b => `<tr${b.bore_mm === opt.pin.bore_d ? ' style="background:#1f2a24"' : ''}><td class="mono">Ø${b.bore_mm}</td><td class="num">${fx(b.p_peak_bar, 3)}</td><td class="num">${fx(b.v_bore_mps, 2)}</td><td>${b.ok ? '<span class="tag ok">OK</span>' : '<span class="tag">hors critère</span>'}${b.bore_mm === opt.pin.bore_d ? ' <b>retenu</b>' : ''}</td></tr>`).join('')}</table></div>
      <div class="card"><h4>Mise en œuvre</h4>
        <ol style="margin:0;padding-left:18px;display:grid;gap:10px">
          <li><b>Écrire les paramètres du pion</b> dans <span class="mono">blender/bouclier_params.json</span>.<div class="row" style="margin-top:4px"><button class="btn" id="btn-pin" ${can('ingenieur') ? '' : 'disabled'}>Écrire les paramètres</button></div></li>
          <li><b>Reconstruire la pièce et la scène dans Blender</b> (GLB du jumeau + rendus).<div class="row" style="margin-top:4px"><button class="btn" id="btn-blender" ${can('ingenieur') ? '' : 'disabled'}>Reconstruire dans Blender</button><span class="small dim" id="job-state">${job ? esc(job.state) : ''}</span></div>${job ? `<pre class="log">${esc((job.tail || []).join('\n'))}</pre>` : ''}</li>
          <li><b>Envoyer la recette ${esc(opt.recipe.id)} à l'ESP32</b> (accusé de réception exigé, enregistrée en NVS).<div class="row" style="margin-top:4px"><button class="btn brand" id="btn-send" ${can('ingenieur') ? '' : 'disabled'}>Envoyer à ${esc(store.snap?.active || 'l\'ESP32')}</button></div>
            <div class="small dim" style="margin-top:4px">Recette active : <span class="mono">${esc(active?.id || '—')}</span>${active?.q_cols_lpm ? ` · colonnes ${active.q_cols_lpm.join(' / ')} L/min` : active ? ` · ${active.q_port_lpm} L/min constant` : ''}</div></li>
        </ol>
        ${can('ingenieur') ? '' : '<p class="small" style="color:var(--p2)">Connexion avec un rôle ingénieur nécessaire pour ces actions.</p>'}
        <h4 style="margin:14px 0 8px">Rendus Blender</h4>
        <div class="renders">${['twin_hero', 'pion_creux_coupe', 'montage_dessus'].map(n => `<figure><img src="/assets/${n}.png?${job?.end || ''}" alt="${n}" onerror="this.closest('figure').remove()"><figcaption>${{ twin_hero: 'Poste OP20, vue d\'ensemble', pion_creux_coupe: 'Pion creux en coupe dans l\'entrée Ø28', montage_dessus: 'Montage, vue de dessus' }[n]}</figcaption></figure>`).join('')}</div>
      </div>
    </div>`;
    const xs = [], ys = [], yc = [];
    for (let x = -220; x <= 220; x += 2) { xs.push(x); ys.push(spAt(opt.recipe, x)); yc.push(Math.max(...opt.columns.map(c => c.q))); }
    chart?.destroy(); chart = lineChart($('#sp-chart'), [{ label: 'Bouclier 2.0', color: COL.sp, step: true, width: 2 }, { label: 'débit constant sûr', color: COL.x, dash: [4, 4] }], { height: 170, time: false, xLabel: 'position fraise X (mm)' });
    chart.set([xs, ys, yc]);
    $('#btn-pin').onclick = () => guarded(() => api('POST', '/api/pin/write'), 'Paramètres du pion écrits dans blender/bouclier_params.json');
    $('#btn-blender').onclick = () => guarded(() => api('POST', '/api/blender/rebuild'), 'Reconstruction Blender lancée');
    $('#btn-send').onclick = async () => { const r = await guarded(() => api('POST', '/api/recipe/apply', { recipe: opt.recipe }), x => `ESP32 : ${x.msg || 'recette acceptée'}`); if (r) { st = await refreshState(); if (store.snap) store.snap.recipe = r.recipe; render(); } };
  };
  let chart = null;
  const spAt = (r, x) => { let q = null; const w = r.port_window_mm, lead = r.lead_mm || 0; [-123, -41, 41, 123].forEach((cx, c) => { const d = x - cx; if (d > -(w + lead) && d < w) q = Math.max(q ?? 0, r.q_cols_lpm ? r.q_cols_lpm[c] : r.q_port_lpm); }); return q ?? r.q_base_lpm; };
  render();
  $('#btn-opt').onclick = async () => {
    const r = await guarded(() => api('POST', '/api/optimize', { safety: +$('#o-safety').value, qSupplyMax: +$('#o-supply').value, pMax: +$('#o-pmax').value }));
    if (r) { opt = r; render(); toast(`Optimisation : alésage Ø${r.pin.bore_d}, débits ${r.recipe.q_cols_lpm.join(' / ')} L/min`, 'good'); }
  };
  const off = store.on(k => { if (k === 'job' || k === 'me') render(); });
  return () => { off(); chart?.destroy(); };
}

// =============================================================== TENDANCES
async function tendances(main) {
  const TAGS = [['flow_lpm', 'Débit FT-101', COL.flow, 'y'], ['flow_sp_lpm', 'Consigne FIC-101', COL.sp, 'y'], ['pressure_bar', 'Pression PT-102', COL.p, 'bar'], ['valve_pct', 'Vanne V-101 %', COL.valve, 'pct'],
    ['turbidity_ntu', 'Turbidité AT-103', COL.turb, 'pct'], ['chip_count', 'Copeaux CC-104', COL.chips, 'pct'], ['v_port_min_mps', 'v min sous fraise', COL.v, 'bar'], ['pred_ingress', 'Entrée prévue /s', COL.ingress, 'bar']];
  let sel = new Set(['flow_lpm', 'flow_sp_lpm', 'pressure_bar', 'v_port_min_mps']), span = 120e3, live = true, ch = null;
  main.innerHTML = head('Tendances · historian', 'Échantillons bruts 5 Hz sur les 10 dernières minutes, agrégats 1 s au-delà (SQLite, rétention 30 jours). Glisser sur la courbe pour zoomer.',
    `<div class="seg">${[[120e3, '2 min'], [600e3, '10 min'], [3600e3, '1 h'], [8 * 3600e3, '8 h'], [86400e3, '24 h']].map(([s, l]) => `<button class="btn small" data-span="${s}">${l}</button>`).join('')}</div>`) + `
  <div class="card"><div class="row" id="tagsel" style="margin-bottom:10px">${TAGS.map(([k, l, c]) => `<label style="display:flex;gap:6px;align-items:center;color:var(--ink)"><input type="checkbox" value="${k}" ${sel.has(k) ? 'checked' : ''}><i style="width:12px;height:3px;background:${c}"></i>${l}</label>`).join('')}</div><div id="trend"></div></div>`;
  const build = async () => {
    ch?.destroy();
    const tags = TAGS.filter(t => sel.has(t[0]));
    ch = lineChart($('#trend'), tags.map(([, l, c, sc]) => ({ label: l, color: c, scale: sc, unit: sc === 'y' ? 'L/min' : sc === 'bar' ? 'bar · m/s' : '% · NTU · n', step: l.includes('Consigne') })), { height: Math.max(320, innerHeight - 330) });
    const d = await api('GET', `/api/history?tags=${tags.map(t => t[0]).join(',')}&from=${Date.now() - span}`);
    const base = d[tags[0][0]] || []; const xs = base.map(p => p[0] / 1000);
    ch.set([xs, ...tags.map(([k]) => { const m = new Map((d[k] || []).map(p => [Math.round(p[0] / 1000 * 5), p[1]])); return xs.map(x => m.get(Math.round(x * 5)) ?? null); })]);
    live = span <= 600e3;
  };
  $$('[data-span]').forEach(b => (b.onclick = () => { span = +b.dataset.span; $$('[data-span]').forEach(x => x.classList.toggle('on', x === b)); build(); }));
  $('[data-span="120000"]').classList.add('on');
  $$('#tagsel input').forEach(i => (i.onchange = () => { i.checked ? sel.add(i.value) : sel.delete(i.value); if (!sel.size) { sel.add('flow_lpm'); } build(); }));
  await build();
  const off = store.on((k, d) => {
    if (k !== 'snap' || !live || !d.t || !ch) return;
    const tags = TAGS.filter(t => sel.has(t[0])).map(t => t[0]);
    const val = { ...d.t, v_port_min_mps: d.inst?.v_port_min_cut ?? null, pred_ingress: d.inst?.ingress_rate ?? null };
    ch.push(d.t.ts / 1000, tags.map(k2 => val[k2]), span / 200);
  });
  return () => { off(); ch?.destroy(); };
}

// =============================================================== ALARMES
async function alarmes(main) {
  main.innerHTML = head('Alarmes · ISA-18.2', 'Les alarmes urgentes (P1) ne peuvent pas être mises en sommeil. Toute action est tracée dans le journal d\'audit.',
    `<button class="btn" id="ack-all">Acquitter tout</button>`) + `<div class="card"><h4>Liste des alarmes</h4><div id="alist" class="wrap-x"></div></div><div class="card" style="margin-top:12px"><h4>Journal des alarmes</h4><div id="alog" class="wrap-x"></div></div>`;
  const render = async () => {
    const A = [...store.alarms].sort((a, b) => (a.state === 'NORMAL') - (b.state === 'NORMAL') || a.priority - b.priority);
    $('#alist').innerHTML = `<table class="t"><tr><th>Prio.</th><th>Alarme</th><th>Catégorie</th><th>Message</th><th>État</th><th>Depuis</th><th class="num">Nb</th><th></th></tr>${A.map(a => `<tr>
      <td><span class="tag p${a.priority}">P${a.priority}</span></td><td class="mono">${a.id}</td><td>${esc(a.tag)}</td><td>${esc(a.msg)}</td><td>${stateTag(a.state)}</td><td class="mono">${a.since ? time(a.since) : '—'}</td><td class="num">${a.count}</td>
      <td class="row">${a.state === 'UNACK' || a.state === 'RTN_UNACK' ? `<button class="btn small" data-ack="${a.id}">Acquitter</button>` : ''}${a.priority > 1 && a.state !== 'SHELVED' && a.state !== 'NORMAL' ? `<button class="btn small ghost" data-shelve="${a.id}">Sommeil 30 min</button>` : ''}</td></tr>`).join('')}</table>`;
    $$('[data-ack]').forEach(b => (b.onclick = () => guarded(() => api('POST', '/api/alarms/ack', { id: b.dataset.ack }))));
    $$('[data-shelve]').forEach(b => (b.onclick = () => guarded(() => api('POST', '/api/alarms/shelve', { id: b.dataset.shelve, minutes: 30 }), 'Alarme en sommeil 30 min')));
  };
  const renderLog = async () => { const L = await api('GET', '/api/alarmlog');
    $('#alog').innerHTML = `<table class="t"><tr><th>Horodatage</th><th>Alarme</th><th>État</th><th>Prio.</th><th>Message</th><th>Utilisateur</th></tr>${L.slice(0, 120).map(r => `<tr><td class="mono">${dt(r.ts)}</td><td class="mono">${r.alarm}</td><td>${stateTag(r.state)}</td><td>P${r.priority}</td><td>${esc(r.msg)}</td><td>${esc(r.user || '')}</td></tr>`).join('')}</table>`; };
  $('#ack-all').onclick = () => guarded(() => api('POST', '/api/alarms/ack', { id: '*' }), r => `${r.n} alarme(s) acquittée(s)`);
  render(); renderLog();
  const iv = setInterval(renderLog, 5000);
  const off = store.on(k => { if (k === 'alarm') render(); });
  return () => { off(); clearInterval(iv); };
}

// =============================================================== PIÈCES & SIGNATURES
async function pieces(main) {
  store.parts = await api('GET', '/api/parts'); let sel = store.parts[0]?.sn, ch = null;
  main.innerHTML = head('Pièces & signatures hydrauliques', 'Chaque culasse a sa signature débit/pression enregistrée par l\'ESP32 pendant le surfaçage : r = p/Q². Une résistance trop forte signale un passage bouché (reste de noyau), trop faible une fuite au joint du pion.') + `
  <div class="grid g2"><div class="card"><h4>Pièces</h4><div id="plist" class="wrap-x" style="max-height:calc(100vh - 230px);overflow:auto"></div></div>
  <div class="grid" style="align-content:start"><div class="card"><h4>Signature <span class="r mono" id="psn"></span></h4><div id="sig"></div><div id="pdet" style="margin-top:8px"></div></div></div></div>`;
  const render = () => {
    $('#plist').innerHTML = `<table class="t"><tr><th>Pièce</th><th>Fin</th><th>Verdict</th><th class="num">r (bar/(L/min)²)</th><th class="num">Δr %</th><th class="num">Q moy</th><th class="num">Copeaux</th><th class="num">Prévu</th><th>OP40 (décision)</th><th>Vérité jumeau</th></tr>${store.parts.map(p => `<tr class="click ${p.sn === sel ? 'sel' : ''}" data-sn="${esc(p.sn)}"><td class="mono">${esc(p.sn)}</td><td class="mono">${dt(p.ts_end)}</td><td>${verdictTag(p.verdict)}</td><td class="num">${p.r_hyd?.toExponential?.(3) ?? '—'}</td><td class="num">${fx(p.r_dev_pct, 1)}</td><td class="num">${fx(p.flow_mean, 1)}</td><td class="num">${p.chips ?? '—'}</td><td class="num">${fx(p.pred_ingress, 2)}</td>
      <td class="small">${p.line ? esc(p.line.disposition) + (p.line.counted ? ` <span class="tag warn">${p.line.counted} compté(s)</span>` : '') : '—'}</td><td>${p.line ? `<span class="tag ${p.line.truth === 'SALE' ? 'bad' : p.line.truth === 'PROPRE' ? 'ok' : 'warn'}">${esc(p.line.truth)}${p.line.stuck ? ' · ' + p.line.stuck : ''}</span>` : '—'}</td></tr>`).join('')}</table>`;
    $$('#plist tr.click').forEach(r => (r.onclick = () => { sel = r.dataset.sn; render(); }));
    const p = store.parts.find(x => x.sn === sel); $('#psn').textContent = p?.sn || '';
    ch?.destroy(); ch = null;
    if (p?.curve?.length) {
      ch = lineChart($('#sig'), [{ label: 'Débit L/min', color: COL.flow }, { label: 'Pression bar', color: COL.p, scale: 'bar', unit: 'bar' }], { height: 260, time: false, xLabel: 'position fraise X (mm)' });
      ch.set([p.curve.map(c => c[0]), p.curve.map(c => c[1]), p.curve.map(c => c[2])]);
      const Ln = p.line;
      $('#pdet').innerHTML = `<table class="t"><tr><td>Recette</td><td class="mono">${esc(p.recipe_id)}</td><td>Débit moyen</td><td class="mono">${fx(p.flow_mean, 2)} L/min</td></tr><tr><td>Pression moyenne</td><td class="mono">${fx(p.p_mean, 3)} bar</td><td>Écart de résistance</td><td class="mono">${fx(p.r_dev_pct, 1)} %</td></tr><tr><td>Copeaux vus (vidange)</td><td class="mono">${p.chips}</td><td>Copeaux prévus (jumeau)</td><td class="mono">${fx(p.pred_ingress, 2)}</td></tr>
        ${Ln ? `<tr><td>Suite de ligne</td><td colspan="3" class="mono small">entrés ${Ln.entered} → vidange ${Ln.drained} → lavage guidé (OP30) : ${Ln.afterWash} restés → comptage (OP40) : ${Ln.counted} compté(s)${Ln.recycled ? ', renvoyée au lavage' : ''} → ${Ln.stuck} coincé(s) · ${esc(Ln.disposition)}</td></tr>` : ''}</table>`;
    } else $('#sig').innerHTML = '<div class="empty">Aucune pièce enregistrée pour l\'instant.</div>';
  };
  render();
  const off = store.on(k => { if (k === 'part') { if (!sel) sel = store.parts[0]?.sn; render(); } });
  return () => { off(); ch?.destroy(); };
}

// =============================================================== ÉQUIPEMENTS
async function equipements(main) {
  main.innerHTML = head('Équipements · ESP32 du Bouclier', 'Nœud de terrain : mesure (débit, pression 4–20 mA, turbidité, compteur de copeaux, température), régulation locale du débit à 50 Hz, signature hydraulique ; MQTT (UNS ISA-95) et Modbus TCP. Il continue à réguler seul si le réseau tombe.') + `
  <div class="grid g2"><div class="card"><h4>Équipements connectés</h4><div id="devs"></div></div>
  <div class="card"><h4>Commandes <span class="r dim" id="cmd-dev"></span></h4><div id="cmds"></div></div></div>
  <div class="grid g2" style="margin-top:12px"><div class="card"><h4>Topics MQTT</h4><table class="t">${[['status', 'retenu + LWT, 10 s'], ['telemetry', '200 ms'], ['event', 'PART_START/END, CHIP_DETECTED, FAULT'], ['cmd', 'SCADA → ESP32'], ['cmd/ack', 'accusé < 1 s']].map(([a, b]) => `<tr><td class="mono">uir/defi04/usinage/op20/&lt;id&gt;/${a}</td><td>${b}</td></tr>`).join('')}</table></div>
  <div class="card"><h4>Modbus TCP · port 502 · unité 1</h4><table class="t"><tr><th>Registre</th><th>Signal</th><th>Échelle</th></tr>${[['HR0', 'mode (0 AUTO, 1 MANUAL, 2 SAFE)', '1'], ['HR1', 'consigne vanne manuelle', '% ×10'], ['HR2–4', 'q_base, q_port, p_max', '×100'], ['HR7', 'commande (1 START, 2 END, 3 RESET, 9 ESTOP)', '1'], ['HR8–11', 'q_cols colonnes 1–4', '×100'], ['IR0–1', 'débit, pression', '×100'], ['IR4', 'copeaux pièce', '1'], ['IR5', 'bits d\'état', '—'], ['IR6', 'battement de cœur', '1 s']].map(r => `<tr><td class="mono">${r[0]}</td><td>${r[1]}</td><td class="mono">${r[2]}</td></tr>`).join('')}</table></div></div>`;
  const render = () => {
    $('#devs').innerHTML = store.devices.length ? `<table class="t"><tr><th>Id</th><th>État</th><th>Type</th><th>Firmware</th><th>Mode</th><th class="num">RSSI</th><th class="num">En marche</th><th>Recette</th></tr>${store.devices.map(d => `<tr><td class="mono">${esc(d.id)}${d.id === store.snap?.active ? ' ◆' : ''}</td><td>${d.online ? '<span class="tag ok">EN LIGNE</span>' : '<span class="tag bad">HORS LIGNE</span>'} <span class="tag">${esc(d.quality)}</span></td><td>${d.sim ? 'virtuel' : esc(d.status?.hw || 'ESP32')}</td><td class="mono">${esc(d.status?.fw || '—')}</td><td>${esc(d.status?.mode || '—')}${d.status?.estop ? ' <span class="tag p1">ARU</span>' : ''}</td><td class="num">${d.status?.rssi ?? '—'}</td><td class="num">${d.status?.uptime_s ? Math.round(d.status.uptime_s / 60) + ' min' : '—'}</td><td class="mono small">${esc(d.status?.recipe_id || '—')}</td></tr>`).join('')}</table><p class="small dim">◆ équipement actif (un ESP32 réel en ligne est prioritaire sur l'appareil virtuel).</p>` : '<div class="empty">Aucun équipement</div>';
    const dev = store.devices.find(d => d.id === store.snap?.active); $('#cmd-dev').textContent = dev?.id || '';
    const op = can('operateur'), eng = can('ingenieur');
    $('#cmds').innerHTML = `<div class="grid" style="gap:10px">
      <div class="row"><span class="dim" style="width:110px">Mode</span><div class="seg"><button class="btn small ${dev?.status?.mode === 'AUTO' ? 'on' : ''}" data-cmd='{"cmd":"SET_MODE","mode":"AUTO"}' ${eng ? '' : 'disabled'}>AUTO</button><button class="btn small ${dev?.status?.mode === 'MANUAL' ? 'on' : ''}" data-cmd='{"cmd":"SET_MODE","mode":"MANUAL"}' ${eng ? '' : 'disabled'}>MANUEL</button></div></div>
      <div class="row"><span class="dim" style="width:110px">Vanne manuelle</span><input type="range" id="vman" min="0" max="100" value="0" style="flex:1" ${eng && dev?.status?.mode === 'MANUAL' ? '' : 'disabled'}><span class="mono" id="vman-v">0 %</span></div>
      <div class="row"><span class="dim" style="width:110px">Pièce</span><button class="btn small" data-cmd='{"cmd":"START_PART"}' ${op ? '' : 'disabled'}>Démarrer une pièce</button><button class="btn small" data-cmd='{"cmd":"END_PART"}' ${op ? '' : 'disabled'}>Fin de pièce</button></div>
      <div class="row"><span class="dim" style="width:110px">Sécurité</span><button class="btn small danger" data-cmd='{"cmd":"ESTOP"}' ${op ? '' : 'disabled'}>Arrêt (repli SAFE)</button><button class="btn small" data-cmd='{"cmd":"RESET"}' ${op ? '' : 'disabled'}>Réarmer</button></div>
      <p class="small dim" style="margin:0">L'arrêt d'urgence réel est câblé via un relais de sécurité ; l'ESP32 ne fait que le surveiller. « Arrêt (repli SAFE) » ferme la vanne et place le nœud en mode SAFE.</p>
      ${op ? '' : '<p class="small" style="color:var(--p2);margin:0">Connectez-vous pour commander.</p>'}</div>`;
    $$('[data-cmd]').forEach(b => (b.onclick = () => guarded(() => api('POST', '/api/cmd', JSON.parse(b.dataset.cmd)), r => `ESP32 : ${r.msg || 'OK'}`)));
    const vm = $('#vman'); vm.oninput = () => ($('#vman-v').textContent = vm.value + ' %'); vm.onchange = () => guarded(() => api('POST', '/api/cmd', { cmd: 'VALVE', pct: +vm.value }));
  };
  render();
  const off = store.on(k => { if (k === 'devices' || k === 'me') render(); });
  const iv = setInterval(render, 5000);
  return () => { off(); clearInterval(iv); };
}

// =============================================================== RAPPORT IA
async function rapport(main) {
  let r = await api('GET', '/api/ai/report');
  main.innerHTML = head('Rapport IA de prévention', 'Synthèse rédigée à partir de la carte des pièges, de l\'optimisation du Bouclier 2.0, de la télémétrie et des alarmes. Avec une clé Anthropic (ANTHROPIC_API_KEY), le rapport est rédigé par Claude ; sinon par le moteur hors ligne.',
    `<button class="btn brand" id="btn-rep">◉ Générer le rapport</button>`) + `<div class="card report" id="rep"></div>`;
  const render = () => {
    if (!r?.synthese) { $('#rep').innerHTML = '<div class="empty">Pas encore de rapport. Cliquez sur « Générer le rapport ».</div>'; return; }
    $('#rep').innerHTML = `<div class="row between"><span class="tag ${r.source === 'claude' ? 'ok' : ''}">${r.source === 'claude' ? 'Claude · ' + esc(r.model) : 'moteur hors ligne'}</span><span class="dim mono small">${dt(r.at)}</span></div>
      ${r.note ? `<p class="small" style="color:var(--p2)">${esc(r.note)}</p>` : ''}
      <h3>Synthèse</h3><p>${esc(r.synthese)}</p>
      <h3>Zones</h3><table class="t"><tr><th>Zone</th><th>Prio.</th><th>Diagnostic</th><th>Traitement</th></tr>${(r.zones || []).map(z => `<tr><td class="mono">${esc(z.id)}</td><td><span class="tag ${z.priorite === 'P1' ? 'p1' : z.priorite === 'P2' ? 'p2' : 'p3'}">${esc(z.priorite)}</span></td><td>${esc(z.diagnostic)}</td><td>${esc(z.traitement)}</td></tr>`).join('')}</table>
      <h3>Recette et pion creux</h3><p>${esc(r.recette)}</p>
      <h3>Actions immédiates</h3><ol>${(r.actions_immediates || []).map(a => `<li>${esc(a)}</li>`).join('')}</ol>
      <h3>Risques et limites</h3><ul>${(r.risques || []).map(a => `<li>${esc(a)}</li>`).join('')}</ul>`;
  };
  render();
  $('#btn-rep').onclick = async () => { $('#btn-rep').disabled = true; $('#rep').innerHTML = '<div class="empty">Analyse en cours…</div>'; r = await guarded(() => api('POST', '/api/ai/report')) || r; $('#btn-rep').disabled = false; render(); };
}

// =============================================================== AUDIT
async function audit(main) {
  main.innerHTML = head('Journal d\'audit', 'Connexions, commandes, recettes, acquittements, actions IA et Blender : qui, quand, quoi (rôle ingénieur requis).') + `<div class="card"><div id="aud" class="wrap-x"></div></div>`;
  try { const L = await api('GET', '/api/audit');
    $('#aud').innerHTML = `<table class="t"><tr><th>Horodatage</th><th>Utilisateur</th><th>Rôle</th><th>Action</th><th>Détail</th></tr>${L.map(a => `<tr><td class="mono">${dt(a.ts)}</td><td>${esc(a.user)}</td><td>${esc(a.role)}</td><td class="mono">${esc(a.action)}</td><td class="mono small">${esc(JSON.stringify(a.detail)).slice(0, 220)}</td></tr>`).join('')}</table>`; }
  catch (e) { $('#aud').innerHTML = `<div class="empty">${esc(e.message)} : connectez-vous avec un compte ingénieur.</div>`; }
  const off = store.on(k => { if (k === 'me') audit(main); });
  return off;
}

// =============================================================== LES DEUX SOLUTIONS
const ppm = v => (v < 0.1 ? '< 0,1' : v < 10 ? fx(v, 1) : Math.round(v).toLocaleString('fr-FR'));
const srcTag = s => `<span class="tag ok">${esc(s)}</span>`;
function paretoSvg(all, best, pareto) {
  const W = 580, H = 270, L = 88, B = 36, maxDt = Math.max(30, ...all.map(e => e.dt_s));
  const ys = all.map(e => Math.log10(Math.max(0.01, e.ppm_escape_robust))), yMin = -2, yMax = Math.max(6, ...ys);
  const X = d => L + d / maxDt * (W - L - 14), Y = v => H - B - (Math.log10(Math.max(0.01, v)) - yMin) / (yMax - yMin) * (H - B - 12);
  let s = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;font:10px var(--mono)">`;
  for (let e = yMin; e <= yMax; e++) s += `<line x1="${L}" x2="${W - 10}" y1="${Y(10 ** e)}" y2="${Y(10 ** e)}" stroke="#262a34"/><text x="${L - 6}" y="${Y(10 ** e) + 3}" text-anchor="end" fill="#8f96a7">${e < 0 ? '10' + ['⁻²', '⁻¹'][e + 2] : (10 ** e).toLocaleString('fr-FR')}</text>`;
  for (let d = 0; d <= maxDt; d += 10) s += `<text x="${X(d)}" y="${H - B + 14}" text-anchor="middle" fill="#8f96a7">${d}</text>`;
  s += `<text x="${(W + L) / 2}" y="${H - 6}" text-anchor="middle" fill="#8f96a7">temps de cycle ajouté (s)</text><text x="12" y="${(H - B) / 2}" transform="rotate(-90 12 ${(H - B) / 2})" text-anchor="middle" fill="#8f96a7">ppm pièces sales livrées (robuste)</text>`;
  s += `<polyline fill="none" stroke="#6f9bd8" stroke-dasharray="4 3" points="${pareto.map(e => `${X(e.dt_s)},${Y(e.ppm_escape_robust)}`).join(' ')}"/>`;
  all.forEach((e, i) => { const isB = e.id === best.id, jx = ((i * 37) % 7) - 3; s += `<circle cx="${X(e.dt_s) + jx}" cy="${Y(e.ppm_escape_robust)}" r="${isB ? 7 : 3.2}" fill="${isB ? '#43c98a' : e.prevention === 'aucune' ? '#9aa3b5' : '#6f9bd8'}" fill-opacity="${isB ? 1 : 0.55}" stroke="${isB ? '#fff' : 'none'}"><title>${esc(e.noms.join(' + '))} — ${ppm(e.ppm_escape_robust)} ppm, +${e.dt_s} s</title></circle>`; });
  return s + '</svg>';
}
async function scenarios(main) {
  let o = { lambda: 2, maxDt: 30, pfail: 1 }, d = null;
  main.innerHTML = head('Les deux solutions · Bouclier 2.0 et Carte vivante des pièges', 'Deux solutions complémentaires. Le Bouclier 2.0 empêche les copeaux d\'entrer pendant le surfaçage. La Carte vivante des pièges localise où ils resteraient, guide le lavage et compte ce qui sort ; chaque copeau compté la met à jour. Chacune couvre la défaillance de l\'autre. Chiffres : MuJoCo dans le circuit réel et jumeau dynamique.',
    `<label>Copeaux tombés / pièce<input id="s-l" type="number" min="0.1" max="200" step="0.5" value="2" style="width:70px"></label>
     <label>Temps ajouté max (s)<input id="s-dt" type="number" min="0" max="120" value="30" style="width:70px"></label>
     <label>Défaillance ×<input id="s-pf" type="number" min="0" max="10" step="0.5" value="1" style="width:60px"></label>`) + `<div id="scen"></div>`;
  const load = async () => { d = await api('GET', `/api/scenarios?lambda=${o.lambda}&maxDt=${o.maxDt}&pfail=${o.pfail}`); render(); };
  const render = () => {
    const U = d.ultimate, b = U.best, Bk = d.bricks, Z = store.state?.scan?.zones || [], live = store.live?.live || store.state?.scan?.live || [];
    const P = Bk.prevention.find(x => x.id === b.prevention), W = Bk.wash.find(x => x.id === b.wash), C = Bk.control.find(x => x.id === b.control);
    const neut = live.filter(l => l.status === 'NEUTRALISÉE').length;
    const mini = (v, l, k = '') => `<div class="kpi"><div class="v ${k}" style="font-size:22px">${v}</div><div class="s">${l}</div></div>`;
    $('#scen').innerHTML = `
    <div class="grid g2">
      <div class="card" style="border-top:3px solid var(--proc)"><h4 style="color:var(--proc)">Solution 1 · Bouclier 2.0</h4>
        <h3>Empêcher l'entrée des copeaux, à l'usinage (OP20)</h3>
        <p class="dim" style="margin:6px 0 10px">Un pion d'appui creux remplit le circuit d'eau pendant le surfaçage ; le flux qui sort des orifices repousse les copeaux. Débit réglé colonne par colonne, établi avant l'arrivée de la fraise. Chaque culasse garde sa signature hydraulique.</p>
        <div class="grid g3">${mini(fx(b.per1000.entres, 2), 'copeaux entrés pour 1 000 tombés', 'good')}${mini(fx(U.today.per1000.entres, 0), 'aujourd\'hui, sans bouclier', 'alarm')}${mini(fx(b.litres, 1) + '<small>L</small>', 'de liquide par pièce')}</div>
        <div class="small dim" style="margin-top:8px">${esc(P.nom)} · ${srcTag(P.src)}</div></div>
      <div class="card" style="border-top:3px solid var(--ok)"><h4 style="color:var(--ok)">Solution 2 · Carte vivante des pièges</h4>
        <h3>Localiser, déloger, compter : la carte qui apprend (OP30, OP40)</h3>
        <p class="dim" style="margin:6px 0 10px">La carte montre où les copeaux resteraient et d'où ils viennent. Elle règle le lavage (orientations, impulsions) et le comptage au rinçage la met à jour, pièce après pièce.</p>
        <div class="grid g3">${mini(`${Z.length}<small>zones</small>`, `${neut} neutralisées en ce moment`)}${mini(fx(W.r * 100, 2) + '<small>%</small>', 'des copeaux entrés restent après le lavage guidé', 'good')}${mini(fx(W.rinse.removed_frac * 100, 0) + '<small>%</small>', 'des restants sortis et comptés au rinçage')}</div>
        <div class="small dim" style="margin-top:8px">${esc(W.nom)} · ${esc(C.nom)} · ${srcTag('MuJoCo')}</div></div>
    </div>
    <div class="card" style="margin-top:12px;border:1px solid #2f5a45;background:#16211c">
      <div class="row between"><h3>Résultat : pièces sales livrées, par million</h3><span class="small dim">${U.candidates} réglages évalués · ${d.opts.lambda} copeaux tombés par pièce · temps ajouté ≤ ${d.opts.maxDt} s · une défaillance de barrière comptée</span></div>
      <div class="grid g4" style="margin-top:10px">
        <div class="kpi"><h4>Aujourd'hui</h4><div class="v alarm">${ppm(U.today.ppm_escape_robust)}</div><div class="s">ppm</div></div>
        <div class="kpi"><h4>Bouclier 2.0 seul</h4><div class="v warn">${ppm(U.b2alone.ppm_escape_robust)}</div><div class="s">ppm · rien ne rattrape une défaillance du pion</div></div>
        <div class="kpi"><h4>Carte vivante seule</h4><div class="v warn">${ppm(U.mapAlone.ppm_escape_robust)}</div><div class="s">ppm · les copeaux entrent toujours</div></div>
        <div class="kpi"><h4>Les deux ensemble</h4><div class="v good">${ppm(b.ppm_escape_robust)}</div><div class="s">ppm · ${Math.round(U.today.ppm_escape_robust / Math.max(1e-6, b.ppm_escape_robust)).toLocaleString('fr-FR')} fois moins qu'aujourd'hui · +${b.dt_s} s de cycle</div></div>
      </div>
      <div class="row" style="margin-top:12px"><button class="btn brand" id="btn-apply-ult" ${can('ingenieur') ? '' : 'disabled'}>Appliquer les deux solutions à la ligne</button>
        <span class="small dim">Ligne actuelle : lavage <span class="mono">${esc(Bk.wash.find(x => x.id === d.line.wash)?.nom || d.line.wash)}</span> · <span class="mono">${esc(Bk.control.find(x => x.id === d.line.control)?.nom || d.line.control)}</span>${can('ingenieur') ? '' : ' · connexion ingénieur requise'}</span></div>
      <div class="renders" style="margin-top:12px">${['ligne_solution_ultime', 'op30_toux', 'op40_rincage'].map(n => `<figure><img src="/assets/${n}.png?${d.opts.lambda}" alt="${n}" onerror="this.closest('figure').remove()"><figcaption>${{ ligne_solution_ultime: 'La ligne : Bouclier 2.0 à l\'usinage, Carte vivante au lavage et au comptage', op30_toux: 'OP30 : lavage guidé par la carte', op40_rincage: 'OP40 : comptage au rinçage, qui met la carte à jour' }[n]}</figcaption></figure>`).join('')}</div>
    </div>
    <div class="grid g2" style="margin-top:12px">
      <div class="card"><h4>Tous les réglages des deux solutions <span class="r dim">vert : retenu · bleu : avec Bouclier · gris : sans · pointillé : front de Pareto</span></h4>${paretoSvg(d.all, b, U.pareto)}</div>
      <div class="card"><h4>Entonnoir des copeaux pour 1 000 tombés dans les orifices</h4><div id="funnel"></div></div>
    </div>
    <div class="card" style="margin-top:12px"><h4>Configurations</h4><div class="wrap-x"><table class="t"><tr><th>Configuration</th><th>Réglages</th><th class="num">Entrés /1 000</th><th class="num">Restés /1 000</th><th class="num">ppm sales livrées</th><th class="num">avec défaillance</th><th class="num">+ s</th><th class="num">L/pièce</th></tr>
      ${d.catalogue.map((e, i) => `<tr${i === d.catalogue.length - 1 ? ' style="background:#1f2a24"' : ''}><td><b>${esc(e.nom)}</b><div class="small dim">${esc(e.desc || '')}</div></td><td class="small">${e.noms.map(esc).join('<br>')}</td><td class="num">${fx(e.per1000.entres, 1)}</td><td class="num">${fx(e.per1000.restes, 2)}</td><td class="num">${ppm(e.ppm_escape)}</td><td class="num">${ppm(e.ppm_escape_robust)}</td><td class="num">${e.dt_s}</td><td class="num">${fx(e.litres, 1)}</td></tr>`).join('')}</table></div></div>
    <div class="grid g3" style="margin-top:12px">${[['Bouclier 2.0 · réglages du bouclier (OP20)', Bk.prevention, x => `entrée ${fx(x.fe * 100, x.fe < 0.01 ? 3 : 1)} %`], ['Carte vivante · réglages du lavage guidé (OP30)', Bk.wash, x => `rétention ${fx(x.r * 100, 2)} %`], ['Carte vivante · comptage (OP40)', Bk.control, x => (x.dt_s ? `+${x.dt_s} s` : '—')]].map(([t, L, f]) => `<div class="card"><h4>${t}</h4>${L.map(x => `<div style="padding:6px 0;border-bottom:1px solid var(--line)"><div class="row between"><b>${esc(x.nom)}</b><span class="mono small">${f(x)}</span></div><div class="small dim">${x.src ? srcTag(x.src) + ' ' : ''}${x.note ? esc(x.note) : ''}</div></div>`).join('')}</div>`).join('')}</div>
    <p class="small dim">${esc(Bk.note)}. « Avec défaillance » : une barrière active peut lâcher (fuite du joint du pion, vanne bloquée) ; la pièce passe alors sans elle, et c'est l'autre solution qui la rattrape. Le nombre de copeaux tombés par pièce est un ordre de grandeur à mesurer sur ligne avec des traceurs.</p>`;
    const F = [['tombés', 'tombes'], ['entrés', 'entres'], ['restés après lavage', 'restes'], ['livrés', 'livres']];
    const rows = [['Aujourd\'hui', U.today], ['Bouclier 2.0 seul', U.b2alone], ['Carte vivante seule', U.mapAlone], ['Les deux ensemble', b]];
    $('#funnel').innerHTML = rows.map(([n, e]) => `<div style="margin-bottom:8px"><b class="small">${n}</b>${F.map(([l, k]) => { const v = e.per1000[k], w = v <= 0 ? 0 : Math.max(0.6, (Math.log10(v + 1) / 3) * 100);
      return `<div class="meter" style="grid-template-columns:150px 1fr 70px"><span class="small dim">${l}</span><div class="bar"><b style="width:${w}%;background:${k === 'livres' ? (v > 0.01 ? 'var(--p1)' : 'var(--ok)') : 'var(--proc)'}"></b></div><span class="num small">${fx(v, v < 1 ? 3 : 0)}</span></div>`; }).join('')}</div>`).join('') + '<div class="small dim">Barres en échelle logarithmique.</div>';
    const ap = $('#btn-apply-ult'); if (ap) ap.onclick = async () => {
      const r1 = await guarded(() => api('POST', '/api/line', { wash: b.wash, control: b.control }));
      if (!r1) return;
      if (b.prevention === 'b2') await guarded(() => api('POST', '/api/recipe/apply', {}), r => `OP20 : ${r.msg || 'recette Bouclier 2.0 envoyée'}`);
      toast('Les deux solutions sont appliquées à la ligne', 'good'); load();
    };
  };
  const bind = () => { o = { lambda: +$('#s-l').value || 2, maxDt: +$('#s-dt').value, pfail: +$('#s-pf').value }; load(); };
  ['#s-l', '#s-dt', '#s-pf'].forEach(s => ($(s).onchange = bind));
  try { await load(); } catch (e) { $('#scen').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  const off = store.on(k => { if (k === 'me' || k === 'live') render(); });
  return off;
}

// =============================================================== JUMEAU DE LIGNE 3D (simulateur)
async function ligne(main) {
  const { LineTwin } = await import('./ligne3d.js');
  let sc = await api('GET', '/api/scenarios'); const Bk = sc.bricks;
  const opts = (list, sel) => list.filter(x => x.r !== null).map(x => `<option value="${x.id}" ${x.id === sel ? 'selected' : ''}>${esc(x.nom)}</option>`).join('');
  main.innerHTML = head('Jumeau de ligne 3D · simulateur OP20 → OP30 → OP40', 'Toute la ligne dans un seul simulateur : en direct, chaque culasse qui sort du surfaçage traverse le lavage et le contrôle avec sa vraie décision ; en simulation, n\'importe quel réglage des deux solutions est rejoué en accéléré sur un échantillon Monte-Carlo.',
    `<div class="seg"><button class="btn small on" data-mode="live">Direct</button><button class="btn small" data-mode="sim">Simulation</button></div>
     <div class="seg">${[['ligne', 'Ligne'], ['op20', 'OP20'], ['op30', 'OP30'], ['op40', 'OP40'], ['carte', 'Carte']].map(([k, l]) => `<button class="btn small" data-lv="${k}">${l}</button>`).join('')}</div>`) + `
  <div class="grid g-main-side">
    <div class="viewport" id="lv" style="height:calc(100vh - 200px)"><div class="vp-hud" id="lhud"></div><div id="lmsg" class="empty" style="position:absolute;inset:auto 0 45% 0"></div></div>
    <div class="grid" style="align-content:start;max-height:calc(100vh - 200px);overflow:auto">
      <div class="card"><h4>Stations</h4><div id="lst"></div></div>
      <div class="card" id="simcard"><h4>Simulation des deux solutions</h4>
        <div class="grid" style="gap:8px">
          <label>OP20 · Bouclier 2.0<select id="s-p">${opts(Bk.prevention, 'b2')}</select></label>
          <label>OP30 · Carte vivante : lavage guidé<select id="s-w">${opts(Bk.wash, sc.line.wash)}</select></label>
          <label>OP40 · Carte vivante : comptage<select id="s-c">${opts(Bk.control, sc.line.control)}</select></label>
          <div class="row"><label style="flex:1">Copeaux tombés/pièce<input id="s-lam" type="number" min="0.1" step="0.5" value="2"></label><label style="flex:1">Pièces simulées<input id="s-n" type="number" min="100" step="100" value="1000"></label></div>
          <div class="row"><label style="flex:1">Relecture<select id="s-sp"><option value="4">×4</option><option value="10" selected>×10</option><option value="30">×30</option></select></label>
            <button class="btn brand" id="s-run" style="align-self:end">◉ Simuler et rejouer</button></div>
        </div><div id="sres" style="margin-top:10px"></div></div>
    </div>
  </div>`;
  const tw = new LineTwin($('#lv'), { onStatus: st => renderStatus(st) }); window.__viewer = tw;
  tw.ready.then(() => { $('#lmsg').remove(); tw.setConfig(sc.line); tw.setZones(sc ? (store.state?.scan?.zones || []) : [], store.live?.live || store.state?.scan?.live || []); })
    .catch(() => { $('#lmsg').innerHTML = 'Scène de ligne Blender absente (<span class="mono">assets/ligne_scene.glb</span>) : lancez <span class="mono">blender/build_ligne_glb.py</span>.'; });
  const WASH_LABEL = Object.fromEntries(Bk.wash.map(w => [w.id, w.nom.replace('Lavage guidé · ', '').split('(')[0].trim()]));
  const renderStatus = st => {
    const card = (n, p, extra) => `<div style="padding:6px 0;border-bottom:1px solid var(--line)"><div class="row between"><b>${n}</b>${p ? `<span class="mono small">${esc(p.sn)}</span>` : '<span class="dim small">libre</span>'}</div>${p ? `<div class="small dim">${extra(p)}</div>` : ''}</div>`;
    const t = store.snap?.t, c = st.counters;
    $('#lst').innerHTML = `<div style="padding:6px 0;border-bottom:1px solid var(--line)"><div class="row between"><b>OP20 · surfaçage + Bouclier 2.0</b><span class="mono small">${esc(tw.mode === 'live' ? (t?.part_sn || '—') : 'simulation')}</span></div><div class="small dim">${tw.mode === 'live' && t ? `${t.phase} · fraise ${fx(t.cutter_x_mm, 0)} mm · ${fx(t.flow_lpm, 1)} L/min` : 'cycle 22 s'}</div></div>` +
      card('OP30 · Carte vivante : lavage guidé', st.op30, p => `${p.entered ?? '?'} copeau(x) entré(s) · ${esc(WASH_LABEL[tw.config.wash] || 'lavage')} en cours`) +
      card('OP40 · Carte vivante : comptage', st.op40, p => (p.retained ? 'retenue par sa signature' : tw.config.control === 'aucun' ? 'sans comptage' : `${p.counted} copeau(x) compté(s)${p.recycled ? ' · renvoyée au lavage' : ''}`)) +
      `<div class="grid g3" style="margin-top:8px">${[['sorties', c.out, ''], ['propres', c.clean, 'good'], ['recyclées', c.recycled, 'warn'], ['retenues', c.retained, 'warn'], ['sales livrées', c.dirty, c.dirty ? 'alarm' : 'good'], ['en transit', st.transit, '']].map(([l, v, k]) => `<div class="kpi"><div class="v ${k}" style="font-size:20px">${v}</div><div class="s">${l}</div></div>`).join('')}</div>`;
  };
  $$('[data-lv]').forEach(b => (b.onclick = () => tw.view(b.dataset.lv)));
  let spawn = null;
  const setMode = m => { tw.mode = m; tw.reset(); tw.speed = 1; spawn = null; $$('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === m)); if (m === 'live') tw.setConfig(sc.line); };
  $$('[data-mode]').forEach(b => (b.onclick = () => setMode(b.dataset.mode)));
  $('#s-run').onclick = async () => {
    const r = await guarded(() => api('POST', '/api/line/simulate', { prevention: $('#s-p').value, wash: $('#s-w').value, control: $('#s-c').value, lambda: +$('#s-lam').value, parts: +$('#s-n').value }));
    if (!r) return;
    setMode('sim'); tw.setConfig({ wash: r.config.wash, control: r.config.control }); tw.speed = +$('#s-sp').value;
    const S = r.stats;
    $('#sres').innerHTML = `<table class="t"><tr><td>Pièces simulées</td><td class="num">${S.parts.toLocaleString('fr-FR')}</td></tr><tr><td>Copeaux tombés / entrés</td><td class="num">${S.fallen} / ${S.entered}</td></tr>
      <tr><td>Restés après OP30</td><td class="num">${S.afterWash}</td></tr><tr><td>Recyclées par OP40</td><td class="num">${S.recycled}</td></tr><tr><td>Retenues (signature)</td><td class="num">${S.retained}</td></tr>
      <tr><td><b>Pièces sales livrées</b></td><td class="num"><b style="color:${S.deliveredDirty ? 'var(--p1)' : 'var(--ok)'}">${S.deliveredDirty} · ${fx(S.ppmDirty, 0)} ppm</b></td></tr>
      <tr><td>Défaillances de barrière</td><td class="num">${S.barrierFail}</td></tr><tr><td>Temps de cycle ajouté</td><td class="num">+${r.timing.added_s} s</td></tr>
      <tr><td>Goulot · cadence</td><td class="num">${r.timing.bottleneck.station.toUpperCase()} ${r.timing.bottleneck.s} s · ${r.timing.partsPerHour} p/h</td></tr></table>
      <p class="small dim" style="margin:6px 0 0">Relecture 3D des ${r.trace.length} premières pièces à ×${tw.speed}. Modèle : entrée ${fx(r.model.fe * 100, 3)} %, rétention ${fx(r.model.retention * 100, 3)} %, rinçage ${fx(r.model.rinse_removed * 100, 0)} %, défaillance ${fx(r.model.pfail * 100, 1)} %.</p>
      ${can('ingenieur') ? '<button class="btn small" id="s-apply" style="margin-top:6px">Appliquer cette combinaison à la ligne réelle</button>' : ''}`;
    const ap = $('#s-apply'); if (ap) ap.onclick = async () => { const x = await guarded(() => api('POST', '/api/line', { wash: r.config.wash, control: r.config.control }), 'Ligne mise à jour'); if (x && r.config.prevention === 'b2') await guarded(() => api('POST', '/api/recipe/apply', {}), y => `ESP32 : ${y.msg}`); sc = await api('GET', '/api/scenarios'); };
    let i = 0; const period = 30; spawn = setInterval(() => { if (tw.mode !== 'sim' || i >= r.trace.length) return clearInterval(spawn);
      if (tw.t >= i * period) { const p = r.trace[i++]; tw.addPart({ ...p, wash: r.config.wash, control: r.config.control, retained: p.disposition.startsWith('RETENUE') }); } }, 50);
  };
  const off = store.on((k, d) => {
    if (k === 'snap') tw.update(d);
    if (k === 'live') tw.setZones(store.state?.scan?.zones || [], d.live);
    if (k === 'part' && tw.mode === 'live' && d.line) {
      const L = d.line; tw.addPart({ sn: d.sn, wash: L.wash === '—' ? sc.line.wash : L.wash, control: L.control === 'endoscopie' ? sc.line.control : L.control, entered: L.entered, counted: L.counted, recycled: L.recycled, stuck: L.stuck, sig: d.verdict, retained: (L.disposition || '').startsWith('RETENUE') });
    }
  });
  return () => { off(); clearInterval(spawn); tw.dispose(); if (window.__viewer === tw) window.__viewer = null; };
}

export const pages = { vue, jumeau, ligne, carte, bouclier, scenarios, tendances, alarmes, pieces, equipements, rapport, audit };

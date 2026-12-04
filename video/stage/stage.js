// Compositeur de la vidéo de défense : chaque scène est une fonction du temps (déterministe), calée sur les phrases de la voix off.
// window.seek(t) dessine l'instant t (rendu image par image) ; ?play lit le montage dans le navigateur avec le son.
const $ = s => document.querySelector(s);
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const ease = x => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
const out = x => 1 - (1 - x) ** 3;
const A = (t, s, d = 0.6) => ease(clamp((t - s) / d));
const fr = (v, d = 0) => Number(v).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/ /g, ' ');
const el = (tag, cls, css = '', html = '', parent) => { const e = document.createElement(tag); if (cls) e.className = cls; if (css) e.style.cssText = css; if (html) e.innerHTML = html; parent?.appendChild(e); return e; };
const show = (e, k, dy = 30, dx = 0) => { e.style.opacity = k; e.style.transform = `translate(${dx * (1 - k)}px,${dy * (1 - k)}px)`; };
const ASSET = n => `../build/assets/${n}`;
const BLUE = '#5aa2ff', GREEN = '#3fd08c', RED = '#ff4155', ORANGE = '#ff9d2e';

const TL = await (await fetch('../build/timeline.json')).json();
const SC = await (await fetch('../build/scenarios.json')).json();
const ST = await (await fetch('../build/state.json')).json();
const PARTS = await (await fetch('../build/parts.json')).json();
const pending = new Set();
const track = p => { const q = p.catch(() => {}); pending.add(q); q.then(() => pending.delete(q)); };
const setSrc = (i, src) => { i.src = src; track(i.decode()); };
const img = (src, parent, css = '') => { const i = el('img', '', css, '', parent); setSrc(i, src); return i; };
const exists = async u => { try { return (await fetch(u, { method: 'HEAD' })).ok; } catch { return false; } };
const firstOf = async (...names) => { for (const n of names) if (await exists(ASSET(n))) return ASSET(n); return ASSET(names.at(-1)); };
const full = (root, src, extra = '') => { const w = el('div', 'img', 'inset:0;border-radius:0;box-shadow:none;' + extra, '', root); return { w, im: img(src, w) }; };
const kb = (i, k, z0 = 1.1, z1 = 1.0, x0 = 0, x1 = 0, y0 = 0, y1 = 0) => { i.style.transform = `translate(${x0 + (x1 - x0) * k}px,${y0 + (y1 - y0) * k}px) scale(${z0 + (z1 - z0) * k})`; };
const cue = (sc, i) => sc.cues[Math.min(i, sc.cues.length - 1)] ?? 0;
const U = SC.ultimate, OPT = ST.opt, REC = OPT.recipe, BK = SC.bricks;
const wash = Object.fromEntries(BK.wash.map(w => [w.id, w]));
const tag = (txt, col) => `<span style="display:inline-block;font:700 15px var(--sans);letter-spacing:.14em;text-transform:uppercase;color:${col}">${txt}</span>`;

const SCENES = {
  // ---------------------------------------------------------------- 1. accroche
  async hook(root, sc) {
    const { im } = full(root, await firstOf('copeau_macro.png', 'carte_pieges_lavage_actuel_HD.jpg'));
    el('div', 'abs', 'inset:0;background:linear-gradient(90deg,rgba(8,9,13,.94) 0%,rgba(8,9,13,.72) 36%,rgba(8,9,13,.05) 68%)', '', root);
    const n = el('div', 'abs', 'left:112px;top:215px;font:800 310px/0.9 var(--sans);letter-spacing:-.055em', '5<span style="font-size:118px;letter-spacing:-.02em;margin-left:18px;font-weight:700">mm</span>', root);
    const a = el('div', 'abs', 'left:128px;top:515px;font:500 46px var(--sans);color:#c9ced9', `d'aluminium`, root);
    const b = el('div', 'abs h2', 'left:124px;top:640px;width:880px;font-size:60px', 'Le copeau qui peut coûter un moteur.', root);
    const c = el('div', 'abs p', 'left:128px;top:820px;width:800px;font-size:30px', `S'il reste dans le circuit d'eau de la culasse, il part chez le client.`, root);
    const d = el('div', 'abs', `left:128px;top:916px;font:700 32px var(--sans);color:${RED}`, 'Et il finit dans une pompe à eau.', root);
    const au = el('div', 'abs', 'right:96px;bottom:70px;text-align:right;font:600 24px var(--sans);color:#e6e9ef;letter-spacing:.01em', `<span style="display:block;font:700 13px var(--sans);letter-spacing:.2em;text-transform:uppercase;color:#9aa2b4;margin-bottom:8px">Présenté par</span>Ghali DAIRI &amp; Abdelghafour Boutayeb`, root);
    return t => { kb(im, clamp(t / sc.duration), 1.02, 1.14, 0, -50, 0, 10); show(n, A(t, 0.15, 0.9), 40); show(au, A(t, 0.8, 0.9) * (1 - A(t, sc.duration - 0.9, 0.6)), 14); show(a, A(t, 0.9)); show(b, A(t, cue(sc, 1) - 0.15)); show(c, A(t, cue(sc, 2) - 0.1)); show(d, A(t, cue(sc, 3) - 0.1)); };
  },
  // ---------------------------------------------------------------- 2. le constat
  async today(root, sc) {
    const w = el('div', 'img', 'left:96px;top:150px;width:1010px;height:780px', '', root); const im = img(await firstOf('sans_bouclier.png', 'carte_pieges_lavage_actuel_HD.jpg'), w);
    const cap = el('div', 'abs', 'left:120px;top:864px;font:600 20px var(--sans);color:#e6e9ef;background:rgba(8,9,13,.72);padding:9px 15px;border-radius:9px', `Aujourd'hui · circuit d'eau vide et ouvert pendant le surfaçage`, root);
    const sim = el('div', 'abs', 'left:1180px;top:168px', tag('Simulé dans le volume réel du circuit', '#9aa2b4'), root);
    const R = [['1 000', 'copeaux tombent dans les orifices', '#eef0f5', 1000], ['946', 'entrent dans le circuit', ORANGE, 946], ['95', 'y sont encore après le lavage', RED, 95]];
    const rows = R.map(([txt, lab, col, v], i) => { const r = el('div', 'abs', `left:1180px;top:${225 + i * 178}px;width:660px`, '', root);
      const num = el('div', '', `font:800 122px/1 var(--sans);letter-spacing:-.04em;color:${col};font-variant-numeric:tabular-nums`, txt, r);
      el('div', '', 'font:500 27px var(--sans);color:#c9ced9;margin-top:4px', lab, r);
      const tr = el('div', '', 'height:6px;background:rgba(255,255,255,.07);border-radius:3px;margin-top:14px;overflow:hidden', '', r); const bar = el('div', '', `height:100%;width:0;background:${col}`, '', tr);
      return { r, num, bar, v }; });
    const fin = el('div', 'abs', 'left:1180px;top:790px;width:680px;font:800 62px/1.08 var(--sans);letter-spacing:-.025em', `On lave.<br><span style="color:${RED}">Et on espère.</span>`, root);
    const T = [cue(sc, 3), cue(sc, 3) + 2.5, cue(sc, 4) + 0.6];
    return t => { kb(im, clamp(t / sc.duration), 1.0, 1.1, 0, -25, 0, -10); show(w, A(t, 0, 0.8), 0, -40); show(cap, A(t, 0.5)); show(sim, A(t, cue(sc, 2) - 0.1));
      rows.forEach((o, i) => { const k = A(t, T[i], 0.8); show(o.r, k, 30); o.num.textContent = fr(Math.round(o.v * out(clamp((t - T[i]) / 1.1)))); o.bar.style.width = o.v / 10 * A(t, T[i] + 0.2, 1.0) + '%'; });
      const kf = A(t, cue(sc, 5) - 0.1, 0.7); show(fin, kf, 30); };
  },
  // ---------------------------------------------------------------- 3. la thèse : deux solutions
  async thesis(root, sc) {
    const h = el('div', 'abs h1', 'left:92px;top:150px;font-size:128px', 'Ne plus espérer.', root);
    const sub = el('div', 'abs', 'left:100px;top:300px;font:500 42px var(--sans);color:#c9ced9', 'Deux solutions, qui se complètent.', root);
    const card = async (x, col, n, name, line, src, pos) => { const c = el('div', 'abs', `left:${x}px;top:410px;width:852px;height:560px;border-radius:22px;overflow:hidden;background:#14171f;box-shadow:0 40px 90px rgba(0,0,0,.5),0 0 0 1px rgba(255,255,255,.07)`, '', root);
      const iw = el('div', '', 'position:absolute;left:0;right:0;top:0;height:330px;overflow:hidden', '', c); const im = img(src, iw, `position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:${pos}`);
      el('div', '', `position:absolute;left:0;right:0;top:230px;height:100px;background:linear-gradient(180deg,transparent,#14171f)`, '', c);
      el('div', '', `position:absolute;left:0;top:0;bottom:0;width:7px;background:${col}`, '', c);
      el('div', '', 'position:absolute;left:44px;top:344px;right:40px', `${tag('Solution ' + n, col)}<div style="font:800 52px/1.05 var(--sans);letter-spacing:-.025em;margin-top:10px">${name}</div><div style="font:500 27px/1.35 var(--sans);color:#c9ced9;margin-top:14px">${line}</div>`, c);
      return { c, im }; };
    const c1 = await card(96, BLUE, 1, 'Bouclier 2.0', `Empêche le copeau d'entrer, pendant l'usinage.`, await firstOf('bouclier_action.png', 'pion_creux_coupe.png'), '50% 45%');
    const c2 = await card(972, GREEN, 2, 'Carte vivante des pièges', `Sait où il se cacherait, l'en déloge, et prouve qu'il n'y est plus.`, ASSET('carte_rouge.png'), '30% 42%');
    return t => { show(h, A(t, 0.15, 0.9), 40); show(sub, A(t, cue(sc, 1) - 0.1)); show(c1.c, A(t, cue(sc, 2) - 0.2, 0.7), 50); show(c2.c, A(t, cue(sc, 3) - 0.2, 0.7), 50);
      kb(c1.im, clamp((t - cue(sc, 2)) / 12), 1.0, 1.08); kb(c2.im, clamp((t - cue(sc, 3)) / 8), 1.0, 1.08); };
  },
  // ---------------------------------------------------------------- 4. Bouclier 2.0 : le principe
  async shield(root, sc) {
    const N = (await exists(ASSET('orbit/f_0119.jpg'))) ? 120 : (await exists(ASSET('orbit/f_0059.jpg'))) ? 60 : 0;
    const o = full(root, N ? ASSET('orbit/f_0000.jpg') : await firstOf('pion_creux_coupe.png'));
    const before = full(root, await firstOf('sans_bouclier.png', 'twin_hero.png'));
    const after = full(root, await firstOf('bouclier_action.png', 'twin_hero.png'));
    const line = el('div', 'abs', 'top:0;bottom:0;width:4px;background:#fff;box-shadow:0 0 30px rgba(90,162,255,.9)', '', root);
    el('div', 'abs', 'inset:0;background:linear-gradient(180deg,rgba(8,9,13,.55) 0%,rgba(8,9,13,0) 22%,rgba(8,9,13,0) 52%,rgba(8,9,13,.9) 100%)', '', root);
    const lock = el('div', 'abs', 'left:96px;top:150px', `${tag('Solution 1', BLUE)}<div class="h1" style="font-size:118px;margin-top:6px">Bouclier 2.0</div>`, root);
    const quote = el('div', 'abs', 'left:96px;bottom:150px;width:1500px;font:800 78px/1.05 var(--sans);letter-spacing:-.03em', `« Un circuit plein<br>ne se remplit pas. »`, root);
    const tB = el('div', 'abs', 'left:96px;top:150px;font:700 22px var(--sans);background:rgba(8,9,13,.75);padding:9px 16px;border-radius:9px;color:#e6e9ef', `Aujourd'hui`, root);
    const tA = el('div', 'abs', `right:96px;top:150px;font:700 22px var(--sans);background:${BLUE};padding:9px 16px;border-radius:9px;color:#06101f`, 'Avec le Bouclier 2.0', root);
    const steps = [`Un pion d'appui creux alimente le circuit en liquide de coupe filtré`, 'Le liquide ressort par tous les orifices', 'Le copeau qui arrive est repoussé'];
    const S = steps.map((s, i) => el('div', 'abs', `left:96px;bottom:${250 - i * 64}px;font:600 34px var(--sans);display:flex;gap:18px;align-items:center`, `<span style="display:grid;place-items:center;width:44px;height:44px;border-radius:50%;background:${BLUE};color:#06101f;font:800 22px var(--sans)">${i + 1}</span>${s}`, root));
    const P = [['0', 'pompe ajoutée'], ['0', 'pièce mobile'], ['0', 'seconde de cycle']].map(([n, l], i) => el('div', 'abs', `left:${96 + i * 420}px;bottom:96px;width:392px;height:150px;border-radius:18px;background:rgba(12,14,20,.86);border:1px solid rgba(255,255,255,.12);padding:20px 28px;display:flex;align-items:center;gap:22px`, `<span style="font:800 96px/1 var(--sans);color:${BLUE};letter-spacing:-.04em">${n}</span><span style="font:600 30px/1.15 var(--sans)">${l}</span>`, root));
    let last = -1;
    const c2 = cue(sc, 2), c5 = cue(sc, 5);
    return t => {
      if (N) { const f = Math.min(N - 1, Math.floor(clamp(t / (c2 + 0.6)) * (N - 1))); if (f !== last) { last = f; setSrc(o.im, ASSET(`orbit/f_${String(f).padStart(4, '0')}.jpg`)); } } else kb(o.im, clamp(t / c2), 1.04, 1.14);
      const kx = A(t, c2 - 0.3, 0.8); before.w.style.opacity = kx; kb(before.im, clamp((t - c2) / 18), 1.0, 1.06); kb(after.im, clamp((t - c2) / 18), 1.0, 1.06);
      const wp = A(t, c2 + 1.6, 4.2); after.w.style.opacity = kx; after.w.style.clipPath = `inset(0 ${100 - wp * 100}% 0 0)`; line.style.left = wp * 1920 - 2 + 'px'; line.style.opacity = wp > 0.001 && wp < 0.999 ? 1 : 0;
      show(lock, A(t, 0.1, 0.8) * (1 - A(t, c2 - 0.5, 0.4)), 30); show(quote, A(t, cue(sc, 1) + 0.9, 0.8) * (1 - A(t, c2 - 0.5, 0.4)), 30);
      tB.style.opacity = kx * (1 - A(t, c2 + 5.4, 0.5)); tA.style.opacity = A(t, c2 + 3.2, 0.5);
      const hide = 1 - A(t, c5 - 0.5, 0.4);
      show(S[0], A(t, c2 + 0.3) * hide, 0, -30); show(S[1], A(t, cue(sc, 3) - 0.1) * hide, 0, -30); show(S[2], A(t, cue(sc, 4) - 0.1) * hide, 0, -30);
      P.forEach((p, i) => show(p, A(t, cue(sc, 5 + i) - 0.1, 0.5), 40));
    };
  },
  // ---------------------------------------------------------------- 5. Bouclier 2.0 : la preuve
  shieldProof(root, sc) {
    const share = ST.twin.share, PORTS = [[-123, 64], [-123, -64], [-41, 64], [-41, -64], [41, 64], [41, -64], [123, 64], [123, -64]];
    const X = x => 70 + (x + 230) / 450 * 940, CY = 282, Yp = y => CY - y * (940 / 450);
    const sp = x => { let q = null; [-123, -41, 41, 123].forEach((cx, c) => { const d = x - cx; if (d > -(REC.port_window_mm + (REC.lead_mm || 0)) && d < REC.port_window_mm) q = Math.max(q ?? 0, REC.q_cols_lpm[c]); }); return q ?? REC.q_base_lpm; };
    const Yq = q => 806 - q / 30 * 200;
    let path = ''; for (let x = -230; x <= 220; x += 1) { const q = sp(x); path += path ? ` L${X(x)} ${Yq(sp(x - 1))} L${X(x)} ${Yq(q)}` : `M${X(x)} ${Yq(q)}`; }
    const b1 = BK.prevention.find(p => p.id === 'b1');
    const card = el('div', 'card', 'left:96px;top:150px;width:1090px;height:850px;padding:0;overflow:hidden', '', root);
    card.innerHTML = `<svg width="1090" height="850" viewBox="0 0 1090 850" style="position:absolute;inset:0;font-family:var(--sans)">
      <text x="40" y="48" fill="#9aa2b4" font-size="17" font-weight="700" letter-spacing="2.4">CULASSE VUE DE DESSUS · PLAN DE JOINT</text>
      <rect x="${X(-165)}" y="${Yp(95)}" width="${X(171) - X(-165)}" height="${Yp(-95) - Yp(95)}" rx="18" fill="#1b1f2a" stroke="#4a5368" stroke-width="2"/>
      <g id="inlet"><path d="M${X(171) + 78} ${Yp(-34)} H${X(171) + 8}" stroke="${BLUE}" stroke-width="7" marker-end="url(#ah)"/><text x="${X(171) + 14}" y="${Yp(-34) + 34}" fill="${BLUE}" font-size="17" font-weight="600">pion creux</text></g>
      <defs><marker id="ah" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0L10 5L0 10z" fill="${BLUE}"/></marker>
        <clipPath id="hc"><rect x="${X(-165)}" y="${Yp(95)}" width="${X(171) - X(-165)}" height="${Yp(-95) - Yp(95)}" rx="18"/></clipPath></defs>
      <g clip-path="url(#hc)"><circle id="cut" cx="-300" cy="${CY}" r="${62.5 * 940 / 450}" fill="rgba(255,255,255,.06)" stroke="#dfe3ea" stroke-width="2" stroke-dasharray="7 6"/></g>
      ${PORTS.map(([x, y], i) => `<g class="port"><circle class="halo" cx="${X(x)}" cy="${Yp(y)}" r="0" fill="none" stroke-width="3"/><circle class="dot" cx="${X(x)}" cy="${Yp(y)}" r="14" fill="#343b4c"/>
        <text class="lab" x="${X(x)}" y="${Yp(y) + (y > 0 ? -44 : 62)}" text-anchor="middle" font-size="24" font-weight="700" fill="#eef0f5" opacity="0">${fr(share[i], 2)}×</text></g>`).join('')}
      <g id="chart"><text x="40" y="${Yq(30) - 26}" fill="#9aa2b4" font-size="17" font-weight="700" letter-spacing="2.4">DÉBIT DU BOUCLIER, AU RYTHME DE LA FRAISE · L/MIN</text>
        ${[0, 10, 20, 30].map(q => `<line x1="${X(-230)}" x2="${X(220)}" y1="${Yq(q)}" y2="${Yq(q)}" stroke="rgba(255,255,255,.07)"/><text x="${X(-230) - 12}" y="${Yq(q) + 6}" text-anchor="end" fill="#8f96a8" font-size="16">${q}</text>`).join('')}
        <path id="spp" d="${path}" fill="none" stroke="${BLUE}" stroke-width="5" stroke-linejoin="round"/>
        ${[-123, -41, 41, 123].map((cx, i) => `<text class="ql" x="${X(cx)}" y="${Yq(REC.q_cols_lpm[i]) - 16}" text-anchor="middle" fill="#eef0f5" font-size="26" font-weight="800">${fr(REC.q_cols_lpm[i], 1)}</text>`).join('')}
        <line id="cur" x1="0" x2="0" y1="${Yq(31)}" y2="${Yq(0)}" stroke="#dfe3ea" stroke-width="2" stroke-dasharray="5 5"/></g></svg>`;
    const svg = card.querySelector('svg'), spp = svg.querySelector('#spp'), len = spp.getTotalLength(); spp.style.strokeDasharray = len;
    const dots = [...svg.querySelectorAll('.dot')], halos = [...svg.querySelectorAll('.halo')], labs = [...svg.querySelectorAll('.lab')], cut = svg.querySelector('#cut'), cur = svg.querySelector('#cur');
    const R = (y, hh, html, col = 'var(--line)') => el('div', 'card', `left:1214px;top:${y}px;width:610px;height:${hh}px;padding:24px 28px;border-color:${col}`, html, root);
    const r1 = R(150, 196, `${tag(`L'eau se répartit mal`, '#9aa2b4')}<div style="display:flex;align-items:baseline;gap:16px;margin-top:10px"><span style="font:800 92px/1 var(--sans);letter-spacing:-.04em;color:${RED}">${fr(Math.min(...share) * 100)} %</span><span style="font:500 24px/1.25 var(--sans);color:#c9ced9">de la moyenne pour<br>l'orifice le plus éloigné</span></div>`);
    const r2 = R(362, 160, `${tag('À débit constant', '#9aa2b4')}<div style="display:flex;align-items:baseline;gap:16px;margin-top:8px"><span style="font:800 76px/1 var(--sans);letter-spacing:-.04em;color:${RED}">${fr(b1.fe * 1000)}</span><span style="font:500 24px/1.25 var(--sans);color:#c9ced9">copeaux sur 1 000<br>passent encore</span></div>`);
    const r3 = R(538, 132, `${tag('Bouclier 2.0', BLUE)}<div style="font:700 29px/1.25 var(--sans);margin-top:8px">Débit colonne par colonne,<br>établi avant l'arrivée de la fraise</div>`, BLUE);
    const K = [['0', 'copeau entré', GREEN, 4, 0], [`−${OPT.savingPct} %`, 'de liquide', '#eef0f5', 5, 0], [fr(OPT.boreTable.find(b => b.bore_mm === OPT.pin.bore_d).p_peak_bar, 2), 'bar', '#eef0f5', 5, 0.9]];
    const ks = K.map(([v, l, c], i) => el('div', 'card', `left:${1214 + i * 207}px;top:686px;width:196px;height:138px;padding:18px 20px`, `<div style="font:800 56px/1 var(--sans);letter-spacing:-.04em;color:${c};white-space:nowrap">${v}</div><div style="font:500 22px var(--sans);color:#c9ced9;margin-top:8px">${l}</div>`, root));
    // signature : 14 pièces consécutives contenant un « passage bouché » si l'historique en a un
    let i0 = PARTS.findIndex(p => p.verdict === 'BLOCKED'); i0 = i0 < 0 ? 0 : Math.max(0, i0 - 8);
    const win = PARTS.slice(i0, i0 + 14).reverse(), bw = 554 / 14;
    const hasBad = win.some(p => p.verdict === 'BLOCKED');
    const sig = el('div', 'card', `left:1214px;top:840px;width:610px;height:160px;padding:16px 28px`, `<div style="display:flex;justify-content:space-between;align-items:baseline"><span style="font:700 14px var(--sans);letter-spacing:.12em;text-transform:uppercase;color:#9aa2b4;white-space:nowrap">Signature hydraulique</span>${hasBad ? `<span style="font:700 17px var(--sans);color:${RED};white-space:nowrap">passage bouché → pièce retenue</span>` : ''}</div><svg width="554" height="96" style="display:block;margin-top:6px;overflow:visible">
      <line x1="0" x2="554" y1="62" y2="62" stroke="rgba(255,255,255,.16)"/><line x1="0" x2="554" y1="${62 - 25}" y2="${62 - 25}" stroke="${RED}" stroke-dasharray="4 4" opacity=".6"/>
      ${win.map((p, i) => { const v = clamp(p.r_dev_pct, -28, 58), bad = p.verdict !== 'OK'; return `<rect class="sb" x="${i * bw + 6}" y="${v >= 0 ? 62 - v : 62}" width="${bw - 12}" height="${Math.max(3, Math.abs(v))}" rx="3" fill="${bad ? RED : '#7d889e'}"/>`; }).join('')}</svg>`, root);
    const c1 = cue(sc, 1), c2 = cue(sc, 2), c3 = cue(sc, 3), c4 = cue(sc, 4);
    return t => {
      show(card, A(t, 0.1, 0.7), 30);
      const kS = A(t, c1 + 0.3, 1.0), kC = A(t, c2, 0.6), kB = clamp((t - c3 - 0.4) / (c4 - c3 - 0.6)), xc = -230 + 450 * ease(kB);
      PORTS.forEach(([x], i) => { const s = share[i], protectedNow = kB > 0 && xc > x - 40;
        const col = protectedNow ? BLUE : kC > 0.5 && s * 0.2 < 0.149 ? RED : kS > 0 ? (s < 0.6 ? RED : s < 1 ? ORANGE : BLUE) : '#343b4c';
        dots[i].setAttribute('r', 14 + (protectedNow ? 12 : 22 * Math.min(1, s / 2.2) * kS)); dots[i].setAttribute('fill', col);
        labs[i].setAttribute('opacity', kS * (kB > 0.02 ? 1 - A(t, c3, 0.5) : 1));
        halos[i].setAttribute('r', protectedNow ? 30 + 6 * Math.sin(t * 5 + i) : 0); halos[i].setAttribute('stroke', BLUE); halos[i].setAttribute('opacity', protectedNow ? 0.55 : 0); });
      svg.querySelector('#chart').style.opacity = A(t, c3 - 0.2, 0.6);
      spp.style.strokeDashoffset = len * (1 - kB); cut.setAttribute('cx', kB > 0 && kB < 1 ? X(xc) : -400); cur.setAttribute('x1', X(xc)); cur.setAttribute('x2', X(xc)); cur.style.opacity = kB > 0 && kB < 1 ? 0.7 : 0;
      svg.querySelectorAll('.ql').forEach((q, i) => (q.style.opacity = xc > [-123, -41, 41, 123][i] - 60 && kB > 0 ? 1 : 0));
      show(r1, A(t, c1 - 0.1), 30); show(r2, A(t, c2 - 0.1), 30); show(r3, A(t, c3 - 0.1), 30);
      ks.forEach((k, i) => show(k, A(t, cue(sc, K[i][3]) + K[i][4] - 0.1), 30)); show(sig, A(t, cue(sc, 6) - 0.1), 30);
      sig.querySelectorAll('.sb').forEach((b, i) => (b.style.opacity = A(t, cue(sc, 6) + 0.3 + i * 0.09, 0.3)));
    };
  },
  // ---------------------------------------------------------------- 6. Carte vivante : la carte
  map(root, sc) {
    const { im } = full(root, ASSET('carte_rouge.png')); im.style.transformOrigin = '42% 58%';
    el('div', 'abs', 'inset:0;background:linear-gradient(270deg,rgba(8,9,13,.95) 0%,rgba(8,9,13,.82) 30%,rgba(8,9,13,0) 58%),linear-gradient(0deg,rgba(8,9,13,.9) 0%,transparent 16%),linear-gradient(180deg,rgba(8,9,13,.9) 0%,transparent 16%)', '', root);
    const lock = el('div', 'abs', 'left:1190px;top:160px;width:650px', `${tag('Solution 2', GREEN)}<div style="font:800 84px/0.98 var(--sans);letter-spacing:-.035em;margin-top:8px">Carte vivante<br>des pièges</div>`, root);
    const why = el('div', 'abs', 'left:1194px;top:412px;width:620px;font:500 30px/1.35 var(--sans);color:#c9ced9', `Aucune barrière n'est parfaite.<br><b style="color:#fff">Il faut savoir où un copeau resterait.</b>`, root);
    const Z = ST.scan.zones, crit = Z.filter(z => z.level === 'CRITIQUE').length;
    const kp = el('div', 'abs', 'left:1194px;top:560px;display:flex;gap:44px', `<div><div style="font:800 110px/1 var(--sans);letter-spacing:-.04em">${Z.length}</div><div style="font:500 26px var(--sans);color:#c9ced9">zones pièges</div></div><div><div style="font:800 110px/1 var(--sans);letter-spacing:-.04em;color:${RED}">${crit}</div><div style="font:500 26px var(--sans);color:#c9ced9">critique</div></div>`, root);
    const COL = { CRITIQUE: RED, MAJEURE: ORANGE, MINEURE: '#f0d23a' };
    const rows = Z.slice(0, 3).map((z, i) => el('div', 'abs', `left:1194px;top:${770 + i * 70}px;width:640px;height:58px;border-radius:12px;background:rgba(18,21,29,.9);border-left:5px solid ${COL[z.level]};display:flex;align-items:center;gap:16px;padding:0 20px;font:600 24px var(--sans)`,
      `<b style="font-weight:800">${z.id}</b><span style="color:#c9ced9">${z.n} copeaux</span><span style="margin-left:auto;color:${COL[z.level]}">← orifice${z.originPorts.length > 1 ? 's' : ''} ${z.originPorts.slice(0, 3).join(', ')}</span>`, root));
    return t => { kb(im, clamp(t / sc.duration), 1.2, 1.28, -110, -150, 20, 0); show(lock, A(t, 0.15, 0.8), 30); show(why, A(t, cue(sc, 1) - 0.1)); show(kp, A(t, cue(sc, 2) - 0.1)); rows.forEach((r, i) => show(r, A(t, cue(sc, 3) - 0.1 + i * 0.5), 0, 40)); };
  },
  // ---------------------------------------------------------------- 7. Carte vivante : elle règle le lavage, puis elle vit
  mapWash(root, sc) {
    const w = el('div', 'img', 'left:96px;top:150px;width:900px;height:850px', '', root); const a = img(ASSET('op30_toux.png'), w, 'object-position:55% 50%'), b = img(ASSET('op40_rincage.png'), w, 'object-position:60% 50%');
    const capA = el('div', 'abs', 'left:120px;top:934px;font:600 20px var(--sans);color:#e6e9ef;background:rgba(8,9,13,.72);padding:9px 15px;border-radius:9px', 'Lavage guidé par la carte · orientations et impulsions réglées sur le jumeau', root);
    const capB = el('div', 'abs', 'left:120px;top:934px;font:600 20px var(--sans);color:#e6e9ef;background:rgba(8,9,13,.72);padding:9px 15px;border-radius:9px', 'Comptage au rinçage · chaque copeau compté met la carte à jour', root);
    const pA = el('div', 'abs', 'left:1040px;top:150px;width:784px', '', root);
    el('div', '', '', `${tag('La carte règle le lavage', GREEN)}<div style="font:800 54px/1.05 var(--sans);letter-spacing:-.03em;margin-top:8px">Copeaux encore dans le circuit après lavage</div>`, pA);
    const wave = kind => { const pts = kind === 'flat' ? 'M0 20 H150' : kind === 'sym' ? 'M0 20 V6 H25 V34 H50 V6 H75 V34 H100 V6 H125 V34 H150' : 'M0 20 V6 H50 V34 H60 V6 H110 V34 H120 V6 H150'; return `<svg width="150" height="40" style="flex:none"><path d="${pts}" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/></svg>`; };
    const rows = [['Lavage actuel', 'flat', wash.actuel.r_obs, ORANGE], ['Impulsions symétriques', 'sym', wash.toux.r_obs, RED], ['Aller long, retour court · 4 orientations', 'asym', wash.toux_asym.r_obs, GREEN]].map(([n, k, r, col], i) => {
      const row = el('div', '', `position:relative;margin-top:${i ? 30 : 40}px;border-radius:16px;background:rgba(20,23,31,.9);border:1px solid rgba(255,255,255,.1);padding:22px 26px`, '', pA);
      row.innerHTML = `<div style="display:flex;align-items:center;gap:20px;color:${col}">${wave(k)}<span style="font:700 28px var(--sans);color:#eef0f5">${n}</span><span class="v" style="margin-left:auto;font:800 62px/1 var(--sans);letter-spacing:-.04em;white-space:nowrap">${r === 0 ? '0' : fr(r * 100, 1) + ' %'}</span></div><div style="height:8px;background:rgba(255,255,255,.07);border-radius:4px;margin-top:14px;overflow:hidden"><div class="b" style="height:100%;width:0;background:${col}"></div></div>`;
      return { row, r, bar: row.querySelector('.b') }; });
    const worse = el('div', '', `position:absolute;right:22px;top:-17px;font:800 17px var(--sans);letter-spacing:.1em;color:#fff;background:${RED};padding:6px 12px;border-radius:8px;opacity:0`, 'PIRE QUE LE LAVAGE ACTUEL', rows[1].row);
    const pB = el('div', 'abs', 'left:1040px;top:150px;width:784px', '', root);
    el('div', '', '', `${tag('Elle vit', GREEN)}<div style="font:800 54px/1.05 var(--sans);letter-spacing:-.03em;margin-top:8px">Chaque copeau compté met la carte à jour</div>`, pB);
    const mw = el('div', '', 'position:relative;margin-top:30px;height:420px;border-radius:18px;overflow:hidden;box-shadow:0 0 0 1px rgba(255,255,255,.08)', '', pB);
    const m1 = img(ASSET('carte_rouge.png'), mw, 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:28% 40%;transform:scale(1.25)'), m2 = img(ASSET('carte_verte.png'), mw, 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:28% 40%;transform:scale(1.25)');
    const zero = el('div', '', `margin-top:26px;display:flex;align-items:center;gap:26px;border-radius:18px;background:rgba(16,36,27,.95);border:1px solid ${GREEN};padding:22px 30px`, `<span style="font:800 110px/1 var(--sans);letter-spacing:-.04em;color:${GREEN}">0</span><span style="font:700 36px/1.15 var(--sans)">copeau compté :<br>la culasse est libérée</span>`, pB);
    const c3 = cue(sc, 3);
    return t => { const sw = A(t, c3 - 0.2, 0.8); show(w, A(t, 0, 0.7), 0, -40); kb(a, clamp(t / c3), 1.0, 1.08); kb(b, clamp((t - c3) / 10), 1.08, 1.0); b.style.opacity = sw; capA.style.opacity = A(t, 0.6) * (1 - sw); capB.style.opacity = sw;
      pA.style.opacity = A(t, 0.2) * (1 - sw); pB.style.opacity = sw; show(pB, sw, 20);
      const T = [0.9, cue(sc, 1) + 1.6, cue(sc, 2) + 0.4];
      rows.forEach((o, i) => { show(o.row, A(t, T[i], 0.6), 30); o.bar.style.width = Math.max(o.r ? 1.5 : 0, o.r / 0.4 * 100) * A(t, T[i] + 0.2, 0.9) + '%'; });
      worse.style.opacity = A(t, cue(sc, 1) + 2.6, 0.3);
      m2.style.opacity = A(t, cue(sc, 4) + 2.2, 1.6); zero.style.opacity = A(t, cue(sc, 5) - 0.1, 0.5); zero.style.transform = `scale(${0.94 + 0.06 * A(t, cue(sc, 5) - 0.1, 0.5)})`; };
  },
  // ---------------------------------------------------------------- 8. pourquoi les deux
  together(root, sc) {
    const h = el('div', 'abs h1', 'left:92px;top:150px;font-size:112px', 'Pourquoi les deux ?', root);
    const sub = el('div', 'abs', 'left:100px;top:284px;font:500 38px var(--sans);color:#c9ced9', `Chacune couvre la faiblesse de l'autre.`, root);
    const lg = v => Math.log10(Math.max(1, v)) / Math.log10(200000);
    const rows = [['Bouclier 2.0 seul', 'dépend d\'un joint : s\'il fuit une fois sur cent…', U.b2alone.ppm_escape_robust, BLUE, cue(sc, 2), cue(sc, 3) + 1.4], ['Carte vivante seule', 'les copeaux entrent toujours', U.mapAlone.ppm_escape_robust, GREEN, cue(sc, 4), cue(sc, 4) + 1.8],
      ['Les deux ensemble', '', U.best.ppm_escape_robust, '#ffffff', cue(sc, 5) - 0.2, cue(sc, 5)], ['Aujourd\'hui', '', U.today.ppm_escape_robust, RED, cue(sc, 6) - 0.2, cue(sc, 6)]];
    const els = rows.map(([n, d, v, col], i) => { const y = 380 + i * 128; const r = el('div', 'abs', `left:96px;top:${y}px;width:1728px;height:112px`, '', root);
      r.innerHTML = `<div style="position:absolute;left:0;top:18px;width:430px"><div style="font:800 36px var(--sans);letter-spacing:-.01em;color:${i === 2 ? GREEN : '#eef0f5'}">${n}</div><div style="font:500 21px var(--sans);color:#9aa2b4;margin-top:2px">${d}</div></div>
        <div style="position:absolute;left:450px;right:330px;top:30px;height:48px;background:rgba(255,255,255,.05);border-radius:10px;overflow:hidden"><div class="b" style="height:100%;width:0;background:${i === 2 ? GREEN : col};border-radius:10px"></div></div>
        <div class="v" style="position:absolute;right:0;top:6px;font:800 ${i === 2 ? 104 : 76}px/1 var(--sans);letter-spacing:-.04em;color:${i === 2 ? GREEN : col};font-variant-numeric:tabular-nums">0</div>`;
      return { r, bar: r.querySelector('.b'), num: r.querySelector('.v'), v }; });
    const unit = el('div', 'abs', 'right:96px;top:330px;font:600 20px var(--sans);letter-spacing:.12em;color:#9aa2b4', 'PIÈCES SALES LIVRÉES, PAR MILLION', root);
    const chips = [[`+${U.best.dt_s} s`, 'au lavage', cue(sc, 7)], ['+0 s', `à l'usinage`, cue(sc, 8)]].map(([a, b, c], i) => [el('div', 'abs', `left:${96 + i * 420}px;top:908px;height:104px;border-radius:16px;background:rgba(20,23,31,.9);border:1px solid rgba(255,255,255,.12);padding:0 30px;display:flex;align-items:center;gap:18px`, `<span style="font:800 64px/1 var(--sans);letter-spacing:-.03em">${a}</span><span style="font:500 28px var(--sans);color:#c9ced9">${b}</span>`, root), c]);
    const ratio = el('div', 'abs', `right:96px;top:924px;font:700 34px var(--sans);color:${GREEN}`, `${fr(Math.round(U.today.ppm_escape_robust / U.best.ppm_escape_robust / 1000) * 1000)} fois moins qu'aujourd'hui`, root);
    return t => { show(h, A(t, 0.1, 0.8), 40); show(sub, A(t, cue(sc, 1) - 0.1)); unit.style.opacity = A(t, cue(sc, 3));
      els.forEach((o, i) => { const [, , , , tIn, tNum] = rows[i]; show(o.r, A(t, tIn, 0.6), 30); const k = A(t, tNum, 1.0); o.bar.style.width = lg(o.v) * 100 * k + '%'; o.num.textContent = fr(Math.round(o.v * out(clamp((t - tNum) / 1.0)))); o.num.style.opacity = A(t, tNum, 0.3); });
      chips.forEach(([c, tc]) => show(c, A(t, tc - 0.1, 0.5), 30)); show(ratio, A(t, cue(sc, 6) + 1.6), 20); };
  },
  // ---------------------------------------------------------------- 9. le coût, le gain
  value(root, sc) {
    const w = el('div', 'img', 'left:96px;top:150px;width:860px;height:850px', '', root); const im = img(ASSET('montage_dessus.png'), w, 'object-position:62% 50%');
    const h = el('div', 'abs h1', 'left:1010px;top:150px;font-size:96px', 'Le coût ?', root);
    const I = ['Un pion creux', 'Un débitmètre', 'Un capteur de pression', 'Une vanne proportionnelle', 'Un boîtier ESP32'];
    const span = cue(sc, 2) - cue(sc, 1) - 2.2;
    const items = I.map((s, i) => el('div', 'abs', `left:1014px;top:${290 + i * 74}px;font:600 38px var(--sans);display:flex;align-items:center;gap:20px`, `<span style="width:14px;height:14px;border-radius:50%;background:${BLUE}"></span>${s}`, root));
    const on = el('div', 'abs', 'left:1014px;top:676px;width:800px;font:500 30px/1.3 var(--sans);color:#c9ced9;border-top:1px solid rgba(255,255,255,.14);padding-top:20px', `Sur l'arrosage et le montage <b style="color:#fff">existants</b>.`, root);
    const g = el('div', 'abs', `left:1010px;top:800px;width:820px`, `${tag('Le gain', GREEN)}<div style="font:800 58px/1.08 var(--sans);letter-spacing:-.03em;margin-top:8px">Des culasses propres.<br><span style="color:${GREEN}">Tracées une par une.</span></div>`, root);
    return t => { kb(im, clamp(t / sc.duration), 1.12, 1.02, 30, 0); show(w, A(t, 0, 0.7), 0, -40); show(h, A(t, 0.15, 0.6), 30); items.forEach((it, i) => show(it, A(t, cue(sc, 1) + i * span / 5, 0.45), 0, 30)); show(on, A(t, cue(sc, 2) - 2.2)); show(g, A(t, cue(sc, 2) - 0.1), 30); };
  },
  // ---------------------------------------------------------------- 10. le système en fonctionnement (séquences filmées sur l'IHM)
  async clip(root, sc) {
    const C = await (await fetch(`../build/clips/${sc.clip}/clip.json`)).json();
    const S = 1600 / 1920, OX = 160, OY = 132;
    const frame = el('div', 'abs', `left:${OX}px;top:${OY - 38}px;width:1600px;height:${900 + 38}px;border-radius:14px;overflow:hidden;background:#0d0f14;box-shadow:0 50px 120px rgba(0,0,0,.65),0 0 0 1px rgba(255,255,255,.1)`, '', root);
    el('div', '', 'position:absolute;left:0;right:0;top:0;height:38px;background:#171a22;display:flex;align-items:center;gap:8px;padding:0 16px', `<i style="width:11px;height:11px;border-radius:50%;background:#ff5f57"></i><i style="width:11px;height:11px;border-radius:50%;background:#febc2e"></i><i style="width:11px;height:11px;border-radius:50%;background:#28c840"></i><span style="margin-left:14px;font:600 14px var(--sans);color:#9aa2b4">${sc.window || 'Bouclier 2.0 · supervision'}</span>`, frame);
    const im = img(`../build/clips/${sc.clip}/${C.frames[0].file}`, frame, 'position:absolute;left:0;top:38px;width:1600px;height:900px');
    const cur = el('div', 'cursor', 'opacity:0', '<svg viewBox="0 0 24 24" width="30" height="30"><path d="M3 2l7.5 19 2.6-7.6L21 11z" fill="#fff" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/></svg>', root);
    const rip = el('div', 'ripple', 'opacity:0', '', root), hl = el('div', 'hl', 'opacity:0', '<span></span>', root);
    const cap = el('div', 'abs', 'left:160px;top:1040px;font:600 21px var(--sans);color:#c9ced9', sc.caption || '', root);
    const start = sc.clipStart ?? 0, speed = sc.speed ?? 1, M = C.markers, P = r => r && [OX + (r[0] + r[2] / 2) * S, OY + (r[1] + r[3] / 2) * S];
    let lastFile = '';
    return t => {
      show(frame, A(t, 0, 0.5), 24); cap.style.opacity = A(t, 0.4);
      const ct = Math.min(C.duration, start + t * speed); let f = C.frames[0];
      for (let lo = 0, hi = C.frames.length - 1; lo <= hi;) { const mid = (lo + hi) >> 1; if (C.frames[mid].t <= ct) { f = C.frames[mid]; lo = mid + 1; } else hi = mid - 1; }
      if (f.file !== lastFile) { lastFile = f.file; setSrc(im, `../build/clips/${sc.clip}/${f.file}`); }
      const acts = M.filter(m => (m.type === 'click' || m.type === 'type') && m.rect && m.t >= start - 1);
      const next = acts.find(m => m.t + 0.45 >= ct), prev = [...acts].reverse().find(m => m.t + 0.45 < ct);
      if (acts.length) { const pPrev = prev ? P(prev.rect) : [1300, 820], pNext = next ? P(next.rect) : pPrev; const k = next ? ease(clamp((ct - (next.t - 0.5)) / 0.9)) : 1;
        const pos = next ? [pPrev[0] + (pNext[0] - pPrev[0]) * k, pPrev[1] + (pNext[1] - pPrev[1]) * k] : pPrev; cur.style.opacity = A(t, 0.3, 0.4); cur.style.left = pos[0] - 4 + 'px'; cur.style.top = pos[1] - 3 + 'px';
        const clk = acts.find(m => ct >= m.t + 0.4 && ct < m.t + 1.1);
        if (clk) { const q = (ct - clk.t - 0.4) / 0.7, c = P(clk.rect), r = 14 + 50 * q; rip.style.opacity = 1 - q; rip.style.left = c[0] - r + 'px'; rip.style.top = c[1] - r + 'px'; rip.style.width = rip.style.height = 2 * r + 'px'; } else rip.style.opacity = 0; }
      const fm = M.find(m => m.type === 'focus' && m.rect && ct >= m.t && ct < m.t + 3.0);
      if (fm) { const k = Math.min(A(ct, fm.t, 0.35), 1 - A(ct, fm.t + 2.6, 0.4)), r = fm.rect; hl.style.opacity = k; hl.style.left = OX + r[0] * S - 8 + 'px'; hl.style.top = OY + r[1] * S - 8 + 'px'; hl.style.width = r[2] * S + 16 + 'px'; hl.style.height = r[3] * S + 16 + 'px'; hl.querySelector('span').textContent = fm.label; } else hl.style.opacity = 0;
    };
  },
  // ---------------------------------------------------------------- 11. vos questions
  objections(root, sc) {
    const h = el('div', 'abs h1', 'left:92px;top:150px;font-size:96px', 'Vos questions,<br>nous nous les sommes posées.', root);
    const QA = [['Et si le joint du pion fuit ?', 'La signature hydraulique le détecte. La pièce est retenue.', 1, 2], ['Et si le réseau tombe ?', `L'ESP32 continue seul, avec sa dernière recette.`, 3, 4], ['Et la sécurité ?', `L'arrêt d'urgence reste câblé. Rien ne change sur la machine sans la validation d'un ingénieur.`, 5, 6]];
    const rows = QA.map(([q, a, cq, ca], i) => { const y = 430 + i * 188; return [el('div', 'abs', `left:96px;top:${y}px;width:640px;font:800 44px/1.1 var(--sans);letter-spacing:-.02em`, q, root),
      el('div', 'abs', `left:780px;top:${y - 14}px;width:1044px;min-height:120px;border-radius:18px;background:rgba(20,23,31,.9);border:1px solid rgba(255,255,255,.1);border-left:6px solid ${GREEN};padding:24px 30px;font:600 33px/1.3 var(--sans);display:flex;align-items:center`, a, root), cq, ca]; });
    return t => { show(h, A(t, 0.1, 0.8), 30); rows.forEach(([q, a, cq, ca]) => { show(q, A(t, cue(sc, cq) - 0.1, 0.5), 0, -30); show(a, A(t, cue(sc, ca) - 0.1, 0.5), 0, 40); }); };
  },
  // ---------------------------------------------------------------- 12. ce que nous demandons
  ask(root, sc) {
    const { im } = full(root, ASSET('twin_hero.png'));
    el('div', 'abs', 'inset:0;background:linear-gradient(90deg,rgba(8,9,13,.97) 0%,rgba(8,9,13,.9) 52%,rgba(8,9,13,.45) 100%)', '', root);
    const hon0 = el('div', 'abs', 'left:96px;top:160px', `<span style="font:800 44px var(--sans);letter-spacing:-.02em">Soyons précis sur ce qui reste à faire.</span>`, root);
    const hon = el('div', 'abs', 'left:96px;top:232px;width:1000px', `<div style="font:500 34px/1.3 var(--sans);color:#c9ced9">Ces chiffres viennent de la simulation, sur une culasse générique.</div>`, root);
    const h = el('div', 'abs h1', 'left:92px;top:360px;font-size:104px;width:1300px', `Nous demandons<br><span style="color:${BLUE}">une vraie pièce.</span>`, root);
    const st = [['Semaine 1', '5 culasses · traceurs colorés', 'La carte est recalée sur votre géométrie', GREEN, 3], ['Ensuite', '30 pièces · endoscope · comptage à zéro', 'Le pion creux est validé', BLUE, 4]].map(([a, b, c, col, cu], i) => [el('div', 'abs', `left:${96 + i * 660}px;top:690px;width:630px;height:250px;border-radius:20px;background:rgba(20,23,31,.92);border:1px solid rgba(255,255,255,.1);border-top:6px solid ${col};padding:28px 32px`,
      `${tag(a, col)}<div style="font:800 40px/1.12 var(--sans);letter-spacing:-.02em;margin-top:12px">${c}</div><div style="font:500 26px var(--sans);color:#c9ced9;margin-top:12px">${b}</div>`, root), cu]);
    return t => { kb(im, clamp(t / sc.duration), 1.08, 1.0, 80, 40); show(hon0, A(t, 0.2, 0.6), 20); show(hon, A(t, cue(sc, 1) - 0.1), 20); show(h, A(t, cue(sc, 2) - 0.15, 0.8), 40); st.forEach(([e, cu]) => show(e, A(t, cue(sc, cu) - 0.1, 0.6), 40)); };
  },
  // ---------------------------------------------------------------- 13. fin
  async end(root, sc) {
    const { im } = full(root, await firstOf('bouclier_action.png', 'ligne_solution_ultime.png')); im.style.opacity = 0.28;
    el('div', 'abs', 'inset:0;background:radial-gradient(ellipse at 50% 50%,rgba(8,9,13,.55) 0%,rgba(8,9,13,.96) 75%)', '', root);
    const a = el('div', 'abs', `left:0;right:0;top:250px;text-align:center;font:800 124px/1 var(--sans);letter-spacing:-.04em`, `Bouclier <span style="color:${BLUE}">2.0</span>`, root);
    const b = el('div', 'abs', `left:0;right:0;top:400px;text-align:center;font:800 124px/1 var(--sans);letter-spacing:-.04em`, `Carte vivante <span style="color:${GREEN}">des pièges</span>`, root);
    const c = el('div', 'abs', 'left:0;right:0;top:640px;text-align:center;font:600 56px var(--sans);color:#e6e9ef', `Le copeau n'entre plus.`, root);
    const d = el('div', 'abs', 'left:0;right:0;top:726px;text-align:center;font:800 56px var(--sans)', 'Et nous le prouvons.', root);
    const au = el('div', 'abs', 'left:0;right:0;top:880px;text-align:center;font:600 30px var(--sans);color:#c9ced9', `<span style="display:block;font:700 14px var(--sans);letter-spacing:.22em;text-transform:uppercase;color:#9aa2b4;margin-bottom:12px">Une solution de</span>Ghali DAIRI &amp; Abdelghafour Boutayeb`, root);
    return t => { show(au, A(t, Math.min(cue(sc, 3), sc.duration - 4) - 0.1, 0.7), 16); kb(im, clamp(t / sc.duration), 1.06, 1.14); show(a, A(t, 0.15, 0.8), 30); show(b, A(t, cue(sc, 1) - 0.1, 0.8), 30); show(c, A(t, cue(sc, 2) - 0.1), 20); show(d, A(t, cue(sc, 3) - 0.1), 20); };
  },
};

// ---------------------------------------------------------------- moteur
let cur = null;
async function mount(i) {
  const sc = TL.scenes[i]; const root = $('#scene'); root.innerHTML = '';
  const fn = SCENES[sc.visual] || SCENES.end; cur = { i, sc, update: await fn(root, sc) };
  $('#chapter span').textContent = sc.chapter || '';
}
window.seek = async t => {
  t = clamp(t, 0, TL.duration - 0.001);
  const i = Math.max(0, TL.scenes.findIndex((s, k) => t >= s.start && (k === TL.scenes.length - 1 || t < TL.scenes[k + 1].start)));
  if (!cur || cur.i !== i) await mount(i);
  const sc = cur.sc, lt = t - sc.start;
  cur.update(lt);
  const prevClip = TL.scenes[i - 1]?.visual === 'clip' && sc.visual === 'clip', nextClip = TL.scenes[i + 1]?.visual === 'clip' && sc.visual === 'clip';
  const fin = prevClip ? 0.2 : 0.45, fout = nextClip ? 0.16 : 0.35, last = i === TL.scenes.length - 1;
  $('#fade').style.opacity = Math.max(i === 0 ? 1 - clamp(lt / 0.9) : 1 - clamp(lt / fin), clamp((lt - (sc.duration - (last ? 1.2 : fout))) / (last ? 1.2 : fout)) * (last ? 1 : 0.85));
  $('#progress b').style.width = (t / TL.duration * 100) + '%';
  $('#chapter').style.opacity = sc.chapter ? clamp(lt / 0.5) : 0; $('#mark').style.opacity = sc.chapter ? 1 : 0;
  await Promise.all([...pending]);
};
window.TL = TL;
window.ready = true;

if (location.search.includes('play')) {
  const fit = () => { const k = Math.min(innerWidth / 1920, (innerHeight - 50) / 1080); $('#stage').style.transform = `scale(${k})`; };
  addEventListener('resize', fit); fit(); $('#player').hidden = false;
  const au = $('#audio'); au.src = '../build/narration_mix.m4a';
  TL.scenes.forEach(s => { const o = document.createElement('option'); o.value = s.start; o.textContent = `${Math.floor(s.start / 60)}:${String(Math.floor(s.start % 60)).padStart(2, '0')} · ${s.chapter || s.id}`; $('#chap').appendChild(o); });
  $('#chap').onchange = e => { au.currentTime = +e.target.value; };
  $('#pp').onclick = () => (au.paused ? au.play() : au.pause());
  $('#scrub').oninput = e => { au.currentTime = e.target.value / 1000 * TL.duration; };
  const loop = async () => { const t = au.currentTime; await window.seek(t); $('#scrub').value = t / TL.duration * 1000; $('#tc').textContent = `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`; $('#pp').textContent = au.paused ? 'Lecture' : 'Pause'; requestAnimationFrame(loop); };
  loop();
} else await window.seek(0);

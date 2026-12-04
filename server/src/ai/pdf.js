// Rapport PDF d'un scénario : page de garde, une section par barrière (texte, graphique, rendu Blender), zones du scan,
// comparaison des scénarios, limites. Graphiques dessinés en vectoriel à partir des mêmes spécifications que l'IHM.
import fs from 'node:fs';
import path from 'node:path';
import PDFDocument from 'pdfkit';
import { buildChart } from './charts.js';
import { offlineReport } from './assistant.js';

const FONT = '/System/Library/Fonts/Supplemental/Arial Unicode.ttf', FONT_B = '/System/Library/Fonts/Supplemental/Arial Bold.ttf';
const INK = '#16181d', DIM = '#5d6475', LINE = '#d9dce3', BRAND = '#e0283c', BLUE = '#2f6fbd';
const f = (v, d = 1) => (v === null || v === undefined ? '—' : Number(v).toFixed(d).replace('.', ','));
const ppm = v => (v < 0.1 ? '< 0,1' : v < 10 ? f(v, 1) : Math.round(v).toLocaleString('fr-FR').replace(/ /g, ' '));
const printable = c => ({ '#e3e6ec': '#3b4252', '#9aa3b5': '#8a93a6', '#f0d23a': '#d4a514' })[c] || c;

function drawChart(doc, spec, x, y, w, h, font) {
  const F = font ? 'R' : 'Helvetica', FB = font ? 'B' : 'Helvetica-Bold';
  doc.font(FB).fontSize(10).fillColor(INK).text(spec.title, x, y, { width: w });
  let top = doc.y + 1;
  if (spec.subtitle) { doc.font(F).fontSize(8).fillColor(DIM).text(spec.subtitle, x, top, { width: w }); top = doc.y + 2; }
  const H = h - (top - y);
  if (spec.type === 'bar') {
    const cats = spec.categories, S = spec.series, labW = Math.min(170, w * 0.38), bx = x + labW + 6, bw = w - labW - 52;
    const vals = S.flatMap(s => s.values).filter(v => v > 0), max = Math.max(...vals, 1e-9), min = spec.log ? Math.max(Math.min(...vals), max / 1e6) : 0;
    const sc = v => (v <= 0 ? 0 : spec.log ? Math.max(0.01, (Math.log10(v) - Math.log10(min / 2)) / (Math.log10(max) - Math.log10(min / 2))) : v / max);
    const rowH = Math.min(22, H / cats.length), barH = Math.max(3, (rowH - 4) / S.length);
    cats.forEach((c, i) => {
      const ry = top + i * rowH;
      if (spec.highlight === i) doc.rect(x, ry, w, rowH).fill('#eef6f0');
      doc.font(spec.highlight === i ? FB : F).fontSize(7.5).fillColor(INK).text(String(c), x, ry + rowH / 2 - 4, { width: labW, align: 'right', lineBreak: false, ellipsis: true });
      S.forEach((s, k) => {
        const v = s.values[i], col = printable(spec.colors?.[i] || s.color || BLUE), by = ry + 2 + k * barH;
        doc.rect(bx, by, Math.max(0.5, sc(v) * bw), barH - 1).fill(col);
        doc.font(F).fontSize(7).fillColor(DIM).text(v === null ? '—' : (v >= 100 ? Math.round(v).toLocaleString('fr-FR').replace(/ /g, ' ') : f(v, v < 1 ? 3 : 1)), bx + sc(v) * bw + 3, by + barH / 2 - 3.5, { lineBreak: false });
      });
    });
    (spec.thresholds || []).forEach(t => { if (t.value > 0) { const tx = bx + sc(t.value) * bw; doc.moveTo(tx, top).lineTo(tx, top + cats.length * rowH).dash(2, { space: 2 }).strokeColor(printable(t.color)).lineWidth(0.8).stroke().undash(); doc.fontSize(6.5).fillColor(printable(t.color)).text(t.label, tx + 2, top + cats.length * rowH + 1, { lineBreak: false }); } });
    if (S.length > 1) S.forEach((s, k) => { const lx = x + labW + 6 + k * Math.min(120, bw / S.length), ly = top + cats.length * rowH + 10; doc.rect(lx, ly, 8, 6).fill(printable(s.color)); doc.font(F).fontSize(7).fillColor(INK).text(s.name, lx + 11, ly - 1, { lineBreak: false }); });
    if (spec.log) doc.font(F).fontSize(6.5).fillColor(DIM).text('échelle logarithmique', x + w - 90, top + cats.length * rowH + 1, { width: 90, align: 'right' });
  } else {
    const X = spec.x, S = spec.series, px = x + 34, pw = w - 44, py = top + 4, ph = H - 30;
    const ys = S.flatMap(s => s.values).filter(v => v !== null && v !== undefined);
    const ymin = Math.min(0, ...ys), ymax = Math.max(...ys, ...(spec.thresholds || []).map(t => t.value)) * 1.08 || 1, xmin = Math.min(...X), xmax = Math.max(...X);
    const sx = v => px + (v - xmin) / ((xmax - xmin) || 1) * pw, sy = v => py + ph - (v - ymin) / ((ymax - ymin) || 1) * ph;
    doc.lineWidth(0.5).strokeColor(LINE);
    for (let i = 0; i <= 4; i++) { const v = ymin + (ymax - ymin) * i / 4, yy = sy(v); doc.moveTo(px, yy).lineTo(px + pw, yy).stroke(); doc.font(F).fontSize(6.5).fillColor(DIM).text(f(v, Math.abs(ymax) < 2 ? 2 : 0), x, yy - 3, { width: 30, align: 'right' }); }
    for (let i = 0; i <= 5; i++) { const v = xmin + (xmax - xmin) * i / 5; doc.fontSize(6.5).fillColor(DIM).text(f(v, Math.abs(xmax) < 2 ? 2 : 0), sx(v) - 15, py + ph + 3, { width: 30, align: 'center' }); }
    if (spec.xLabel) doc.fontSize(7).fillColor(DIM).text(spec.xLabel, px, py + ph + 13, { width: pw, align: 'center' });
    S.forEach(s => {
      doc.lineWidth(1.4).strokeColor(printable(s.color || BLUE)); if (s.dash) doc.dash(4, { space: 3 });
      let started = false;
      s.values.forEach((v, i) => { if (v === null || v === undefined) return; const xx = sx(X[i]), yy = sy(v);
        if (!started) { doc.moveTo(xx, yy); started = true; } else if (s.step) { doc.lineTo(xx, sy(s.values[i - 1] ?? v)).lineTo(xx, yy); } else doc.lineTo(xx, yy); });
      doc.stroke().undash();
    });
    S.forEach((s, k) => { const lx = px + k * 120, ly = top - 1; doc.rect(lx, ly + 2, 10, 2).fill(printable(s.color || BLUE)); doc.font(F).fontSize(7).fillColor(INK).text(s.name, lx + 13, ly - 1, { lineBreak: false }); });
  }
  doc.x = x; doc.y = y + h + 6;
}

export const AUTHORS = 'Ghali DAIRI & Abdelghafour Boutayeb';
export async function makeScenarioPdf(ctx, { scenario = 'ultime', lambda = 2, outDir }) {
  const { scen, scanner, twin } = ctx, opt = ctx.getOpt();
  const U = scen.ultimate({ lambda });
  let e, title;
  if (scenario === 'aujourdhui') { e = U.today; title = 'Aujourd\'hui'; }
  else if (scenario === 'bouclier2') { e = U.b2alone; title = 'Bouclier 2.0 seul'; }
  else if (scenario === 'carte') { e = U.mapAlone; title = 'Carte vivante des pièges seule'; }
  else if (scenario.includes('+')) { const [p, w, c] = scenario.split('+'); e = scen.evaluate(p, w, c, { lambda }) || U.best; title = 'Réglage personnalisé'; }
  else { e = U.best; title = 'Bouclier 2.0 + Carte vivante des pièges'; }
  const P = scen.prevention.find(x => x.id === e.prevention), W = scen.wash.find(x => x.id === e.wash), Cc = scen.control.find(x => x.id === e.control);
  if (!scanner.zones.length) scanner.scan();
  fs.mkdirSync(outDir, { recursive: true });
  const id = `rapport_${(scenario === 'ultime' ? 'deux-solutions' : scenario).replace(/[^a-z0-9+_-]/gi, '')}_${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}`;
  const file = path.join(outDir, id + '.pdf');
  const doc = new PDFDocument({ size: 'A4', margin: 48, bufferPages: true, info: { Title: `Bouclier 2.0 — ${title}`, Author: 'SCADA Bouclier 2.0 · assistant IA', Subject: 'Copeaux résiduels du circuit d\'eau de la culasse' } });
  const hasFont = fs.existsSync(FONT) && fs.existsSync(FONT_B);
  if (hasFont) { doc.registerFont('R', FONT); doc.registerFont('B', FONT_B); }
  const R = hasFont ? 'R' : 'Helvetica', B = hasFont ? 'B' : 'Helvetica-Bold';
  const stream = fs.createWriteStream(file); doc.pipe(stream);
  const Wd = doc.page.width - 96, L = 48;
  const asset = n => { for (const p of [path.join(ctx.publicDir, 'assets', n), path.join(ctx.blenderDir, 'renders', n)]) if (fs.existsSync(p)) return p; return null; };
  const img = (p, h, caption) => { if (!p) return; if (doc.y + h + 20 > doc.page.height - 60) doc.addPage();
    doc.image(p, L, doc.y, { fit: [Wd, h], align: 'center' }); doc.y += h + 3; if (caption) doc.font(R).fontSize(7.5).fillColor(DIM).text(caption, L, doc.y, { width: Wd, align: 'center' }); doc.moveDown(0.6); };
  const chart = (spec, h = 170) => { if (!spec) return; if (doc.y + h > doc.page.height - 60) doc.addPage(); drawChart(doc, spec, L, doc.y, Wd, h, hasFont); };
  const para = (t, size = 9.5) => doc.font(R).fontSize(size).fillColor(INK).text(t, L, doc.y, { width: Wd, align: 'justify', lineGap: 2 }).moveDown(0.5);
  const h2 = (n, t, sub) => { if (doc.y > doc.page.height - 200) doc.addPage(); doc.moveDown(0.3); doc.rect(L, doc.y, 4, 22).fill(BRAND);
    doc.font(B).fontSize(13).fillColor(INK).text(n ? `${n}  ${t}` : t, L + 12, doc.y + 3); if (sub) doc.font(R).fontSize(9).fillColor(DIM).text(sub, L + 12); doc.moveDown(0.6); };
  const kpis = items => { const y = doc.y, bw = (Wd - 8 * (items.length - 1)) / items.length;
    items.forEach(([lab, val, col], i) => { const x = L + i * (bw + 8); doc.rect(x, y, bw, 52).lineWidth(0.6).strokeColor(LINE).stroke();
      doc.font(R).fontSize(7.5).fillColor(DIM).text(lab.toUpperCase(), x + 8, y + 7, { width: bw - 16 }); doc.font(B).fontSize(17).fillColor(col || INK).text(val, x + 8, y + 22, { width: bw - 16 }); });
    doc.y = y + 62; doc.x = L; };

  const GREEN = '#1d8a55';
  const sol = (n, name, sub, col) => { if (doc.y > doc.page.height - 220) doc.addPage(); doc.moveDown(0.3); const y = doc.y; doc.rect(L, y, Wd, 46).fill(col);
    doc.font(B).fontSize(9).fillColor('#ffffff').text(`SOLUTION ${n}`, L + 14, y + 8); doc.font(B).fontSize(16).fillColor('#ffffff').text(name, L + 14, y + 20);
    doc.font(R).fontSize(9).fillColor('#ffffff').text(sub, L + 300, y + 17, { width: Wd - 314, align: 'right' }); doc.y = y + 56; doc.x = L; };
  const live = Object.fromEntries(scanner.liveZones().map(l => [l.id, l]));

  // ---------- garde
  doc.rect(0, 0, doc.page.width, 6).fill(BRAND);
  doc.font(R).fontSize(9).fillColor(DIM).text('COPEAUX RÉSIDUELS DU CIRCUIT D\'EAU DE LA CULASSE · SCADA BOUCLIER 2.0', L, 40);
  doc.font(B).fontSize(23).fillColor(INK).text(title, L, 58, { width: Wd });
  doc.font(B).fontSize(11).fillColor(BRAND).text(`Par ${AUTHORS}`, { width: Wd });
  doc.font(R).fontSize(10).fillColor(DIM).text(`Rapport généré par l'assistant le ${new Date().toLocaleString('fr-FR')} · ${lambda} copeaux tombés dans les orifices par pièce · défaillance d'une barrière active : 1 %`, { width: Wd });
  doc.moveDown(0.8);
  kpis([['Pièces sales livrées', `${ppm(e.ppm_escape_robust)} ppm`, e.ppm_escape_robust < 100 ? GREEN : BRAND], ['Aujourd\'hui', `${ppm(U.today.ppm_escape_robust)} ppm`, BRAND],
    ['Chaque solution seule', `${ppm(U.b2alone.ppm_escape_robust)} / ${ppm(U.mapAlone.ppm_escape_robust)}`, '#c77700'], ['Temps de cycle ajouté', `+${e.dt_s} s`]]);
  const sy0 = doc.y, sw = (Wd - 10) / 2;
  [['SOLUTION 1 · BOUCLIER 2.0', 'Empêcher l\'entrée à l\'usinage (OP20)', P.nom + '. Signature hydraulique de chaque pièce.', BLUE, '#eef3fb'],
    ['SOLUTION 2 · CARTE VIVANTE DES PIÈGES', 'Localiser, déloger, compter (OP30, OP40)', `${W.nom}. ${Cc.nom}. Chaque copeau compté met la carte à jour.`, GREEN, '#eef6f0']].forEach(([a, b, c, col, bg], i) => {
    const x = L + i * (sw + 10); doc.rect(x, sy0, sw, 86).fill(bg); doc.rect(x, sy0, 4, 86).fill(col);
    doc.font(B).fontSize(9.5).fillColor(col).text(a, x + 14, sy0 + 9); doc.font(B).fontSize(10.5).fillColor(INK).text(b, x + 14, sy0 + 24, { width: sw - 24 });
    doc.font(R).fontSize(8).fillColor(DIM).text(c, x + 14, sy0 + 40, { width: sw - 24, height: 42, ellipsis: true }); });
  doc.y = sy0 + 98; doc.x = L;
  img(asset('ligne_solution_ultime.png'), 255, 'La ligne : Bouclier 2.0 à l\'usinage, Carte vivante des pièges au lavage et au comptage (rendu Blender)');
  para('Le problème. Pendant le surfaçage du plan de joint, des copeaux d\'aluminium tombent dans les orifices du circuit d\'eau de la culasse ; une partie reste piégée malgré le lavage et peut partir chez le client. La réponse tient en deux solutions complémentaires, vérifiées par simulation dans le volume réel du circuit (MuJoCo, 1 000 copeaux par cas) : le Bouclier 2.0 empêche l\'entrée ; la Carte vivante des pièges localise, déloge et compte ce qui passerait quand même. Chacune couvre la défaillance de l\'autre.');

  // ---------- solution 1
  doc.addPage();
  sol(1, 'Bouclier 2.0', 'empêcher l\'entrée des copeaux pendant le surfaçage (OP20)', BLUE);
  para(`${f(e.per1000.entres, 2)} copeaux entrent pour 1 000 tombés dans les orifices (aujourd'hui : ${f(U.today.per1000.entres, 0)}). ${P.note}`);
  chart({ type: 'bar', title: 'Copeaux entrés pour 1 000 tombés, selon le réglage du bouclier', unit: 'copeaux', log: true, categories: scen.prevention.map(p => p.nom.split('(')[0].trim()),
    series: [{ name: 'entrés', values: scen.prevention.map(p => +(p.fe * 1000).toFixed(3)) }], colors: scen.prevention.map(p => (p.fe < 0.01 ? GREEN : BRAND)),
    highlight: scen.prevention.findIndex(p => p.id === P.id) }, 110);
  chart(buildChart('repartition_debit', ctx), 150);
  chart(buildChart('consigne_colonnes', ctx), 150);
  para(`Recette ${opt.recipe.id} : débit par colonne ${opt.recipe.q_cols_lpm.map(q => f(q)).join(' / ')} L/min, anticipation ${opt.recipe.lead_mm ?? 0} mm, alésage du pion Ø${opt.pin.bore_d} mm. ${opt.notes.join(' ')}`);
  img(asset('pion_creux_coupe.png'), 215, 'Pion creux en coupe dans l\'entrée Ø28 de la culasse (rendu Blender, paramètres de l\'optimiseur)');
  h2('', 'Signature hydraulique de chaque pièce', 'résistance du circuit ajustée sur p = r·Q² pendant le surfaçage : passage bouché ou fuite au pion');
  chart(buildChart('signatures', ctx), 150);

  // ---------- solution 2
  doc.addPage();
  sol(2, 'Carte vivante des pièges', 'localiser les zones, guider le lavage (OP30), compter au rinçage (OP40)', GREEN);
  h2('', 'La carte : où les copeaux resteraient, et d\'où ils viennent', 'balayage IA du circuit simulé, mis à jour à chaque pièce');
  para(`${scanner.zones.length} zones pièges, dont ${scanner.zones.filter(z => z.level === 'CRITIQUE').length} critique(s). Chaque zone est reliée aux orifices qui l'alimentent ; ${Object.values(live).filter(l => l.status === 'NEUTRALISÉE').length} sont neutralisées par la recette en service.`);
  chart(buildChart('zones', ctx), 160);
  const ty = doc.y; doc.font(B).fontSize(8).fillColor(DIM);
  [['Zone', 0], ['Niveau', 40], ['Description', 95], ['Action de la carte', 300]].forEach(([t, dx]) => doc.text(t, L + dx, ty));
  doc.y = ty + 12;
  scanner.zones.slice(0, 8).forEach(z => { if (doc.y > doc.page.height - 80) doc.addPage();
    doc.font(B).fontSize(8).fillColor(INK).text(z.id, L, doc.y); const y0 = doc.y - 10;
    doc.font(R).fontSize(7.5).fillColor(z.level === 'CRITIQUE' ? BRAND : INK).text(z.level, L + 40, y0);
    doc.fillColor(INK).text(z.label, L + 95, y0, { width: 200 }); const y1 = doc.y;
    doc.text(z.treatments[1]?.title || '', L + 300, y0, { width: Wd - 300 }); doc.y = Math.max(y1, doc.y) + 4; });
  const scanImg = ctx.latestScanImage?.(); img(scanImg || asset('ecran_carte_pieges.png'), 215, scanImg ? 'Rendu Blender du dernier balayage IA' : 'Carte vivante des pièges (rendu Blender)');
  doc.addPage();
  h2('', 'Le lavage guidé par la carte (OP30)', W.nom);
  para(`${f(W.r * 100, 2)} % des copeaux entrés restent dans le circuit après ce lavage. ${W.note} La carte choisit les orientations et les impulsions sur le jumeau avant de toucher à la ligne.`);
  chart(buildChart('lavages', ctx, { highlight: W.id }), 175);
  img(asset('op30_toux.png'), 215, 'OP30 : lavage guidé par la carte (rendu Blender)');
  h2('', 'Le comptage qui met la carte à jour (OP40)', Cc.nom);
  para(Cc.id === 'aucun' ? 'Sans comptage : une pièce sale part sans être vue, et la carte n\'apprend rien.' :
    `Le rinçage final inversé ressort par l'entrée Ø28 sur un tamis filmé. Un copeau compté renvoie la pièce au lavage et met la carte à jour avec son orifice d'origine. ${Cc.proof ? 'Une fois par équipe, dix traceurs-témoins prouvent que le lavage sort ce qui entre.' : ''}`);
  chart(buildChart('rincage', ctx), 150);
  img(asset('op40_rincage.png'), 205, 'OP40 : comptage au rinçage sur tamis filmé (rendu Blender)');

  // ---------- résultat
  doc.addPage();
  h2('', 'Résultat : les deux solutions ensemble', `${lambda} copeaux tombés par pièce · avec défaillance = une barrière active peut lâcher (1 %)`);
  chart(buildChart('entonnoir', ctx, { lambda, scenario: ['ultime', 'aujourdhui', 'bouclier2', 'carte'].includes(scenario) ? undefined : e }), 190);
  chart(buildChart('ppm_scenarios', ctx, { lambda }), 120);
  const rep = offlineReport({ scan: scanner.summary(), opt, parts: ctx.hist.parts(20), ultimate: U });
  h2('', 'Synthèse, limites et prochaines étapes');
  para(rep.synthese);
  rep.risques.forEach(r => para('•  ' + r, 9));
  para('Prochaines étapes : recaler la carte sur une culasse Stellantis avec des traceurs colorés ; essai du pion creux sur 30 pièces avec contrôle endoscopique ; qualifier la séquence de lavage guidé avec des copeaux marqués ; calibrer le nombre de copeaux tombés par pièce à partir des comptages du rinçage.', 9);

  // pieds de page
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) { doc.switchToPage(i);
    doc.page.margins.bottom = 0;                 // sinon pdfkit ajoute une page blanche pour le pied de page
    doc.font(R).fontSize(7.5).fillColor(DIM).text(`Bouclier 2.0 · ${title} · ${AUTHORS} · page ${i + 1}/${range.count}`, L, doc.page.height - 34, { width: Wd, align: 'right', lineBreak: false }); }
  doc.end();
  await new Promise((res, rej) => { stream.on('finish', res); stream.on('error', rej); });
  return { href: `/reports/${id}.pdf`, file, title, pages: range.count };
}

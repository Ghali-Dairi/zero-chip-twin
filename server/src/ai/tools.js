// Outils de l'assistant IA : chacun lit l'état réel du SCADA ou lance une action, et renvoie
// { text: réponse en français (lisible à voix haute), artifacts: [graphiques, images, scans, PDF, navigation, confirmations] }.
// Les mêmes outils servent à Claude (tool use) et au moteur hors ligne.
import { buildChart, CHART_KINDS } from './charts.js';
import { optimize } from './optimizer.js';
import { PORTS } from '../twin/model.js';

const f = (v, d = 1) => (v === null || v === undefined || Number.isNaN(+v) ? '—' : Number(v).toFixed(d).replace('.', ','));
const ppm = v => (v < 0.1 ? 'moins de 0,1' : v < 10 ? f(v, 1) : Math.round(v).toLocaleString('fr-FR'));
const PH = { IDLE: 'en attente', CLAMPED: 'bridée', MACHINING: 'en surfaçage', DRAIN: 'en vidange' };

export const PAGES = {
  vue: 'Vue d\'ensemble', jumeau: 'Jumeau 3D', ligne: 'Jumeau de ligne 3D', carte: 'Carte vivante des pièges', bouclier: 'Bouclier 2.0', scenarios: 'Les deux solutions',
  tendances: 'Tendances', alarmes: 'Alarmes', pieces: 'Pièces et signatures', equipements: 'Équipements ESP32', rapport: 'Rapport IA', audit: 'Journal d\'audit',
};
export const IMAGES = {
  ligne: ['ligne_solution_ultime', 'La ligne complète : Bouclier 2.0 à l\'usinage, Carte vivante au lavage et au comptage', 'render_ligne.py'],
  op30: ['op30_toux', 'OP30 : lavage guidé par la carte vivante', 'render_ligne.py'],
  op40: ['op40_rincage', 'OP40 : comptage au rinçage, qui met la carte à jour', 'render_ligne.py'],
  station: ['twin_hero', 'Le poste OP20 avec le Bouclier 2.0', 'render_twin.py'],
  pion: ['pion_creux_coupe', 'Le pion creux en coupe dans l\'entrée Ø28', 'render_twin.py'],
  montage: ['montage_dessus', 'Le montage vu de dessus', 'render_twin.py'],
};

export function makeTools(ctx) {
  const { scanner, twin, scen, link, alarms, hist, recipes, rt, jobs } = ctx;
  const T = {};
  const def = (name, description, properties, required, run) => { T[name] = { name, description, input_schema: { type: 'object', properties, required, additionalProperties: false }, run }; };

  def('etat_ligne', 'État temps réel du poste OP20 : équipement, phase, débit, pression, recette, alarmes actives, dernière pièce.', {}, [], () => {
    const t = rt.t, d = [...link.devices.values()].find(x => x.id === rt.activeId), act = alarms.active();
    const last = hist.parts(1)[0], r = recipes.active[rt.activeId];
    const parts = [];
    parts.push(d ? `L'équipement actif est ${d.sim ? 'l\'ESP32 virtuel' : 'l\'ESP32 ' + d.id}, ${d.online ? 'en ligne' : 'hors ligne'}, qualité ${d.qualityEff || d.quality}.` : 'Aucun ESP32 n\'est connecté.');
    if (t) parts.push(`La pièce ${t.part_sn || 'en cours'} est ${PH[t.phase] || t.phase} : débit ${f(t.flow_lpm)} litres par minute pour une consigne de ${f(t.flow_sp_lpm)}, pression ${f(t.pressure_bar, 2)} bar, vanne à ${f(t.valve_pct, 0)} %.`);
    if (r) parts.push(`Recette active ${r.id}${r.q_cols_lpm ? `, débit par colonne ${r.q_cols_lpm.map(q => f(q)).join(', ')} litres par minute` : `, débit constant ${f(r.q_port_lpm)} litres par minute`}.`);
    parts.push(act.length ? `${act.length} alarme${act.length > 1 ? 's' : ''} active${act.length > 1 ? 's' : ''}, la plus prioritaire : ${act.sort((a, b) => a.priority - b.priority)[0].msg}.` : 'Aucune alarme active.');
    if (last) parts.push(`Dernière pièce ${last.sn} : signature ${last.verdict}, écart ${f(last.r_dev_pct)} %, ${last.chips} copeau${last.chips > 1 ? 'x' : ''} vu${last.chips > 1 ? 's' : ''} à la vidange${last.line ? `, décision OP40 : ${last.line.disposition.toLowerCase()}` : ''}.`);
    return { text: parts.join(' '), artifacts: [{ type: 'chart', spec: buildChart('vitesses_orifices', ctx) }] };
  });

  def('expliquer_page', 'Explique une section de l\'IHM avec les chiffres en direct (pour la lecture à voix haute).',
    { page: { type: 'string', enum: Object.keys(PAGES) } }, ['page'], ({ page }) => explainPage(page, ctx, T));

  def('lancer_scan', 'Lance le balayage IA de la carte des pièges : zones, sévérité, orifices d\'origine, traitements. Peut produire une image Blender du scan.',
    { image: { type: 'boolean', description: 'générer aussi un rendu Blender des zones' } }, [], ({ image } = {}) => {
      const s = scanner.scan(); const live = Object.fromEntries(scanner.liveZones().map(l => [l.id, l]));
      const crit = s.zones.filter(z => z.level === 'CRITIQUE'), neut = s.zones.filter(z => live[z.id]?.status === 'NEUTRALISÉE').length;
      const z1 = s.zones[0];
      const text = `Balayage terminé : ${s.zones.length} zones pièges dans le circuit d'eau, dont ${crit.length} critique${crit.length > 1 ? 's' : ''}. ` +
        `La zone ${z1.id} retient ${z1.n} copeaux, soit ${Math.round(z1.trappedShare * 100)} % des copeaux restés : c'est une ${z1.label}, alimentée surtout par les orifices ${z1.originPorts.slice(0, 3).join(', ')}. ` +
        `Traitement proposé : ${z1.treatments[1]?.title ?? z1.treatments[0].title}. ` + (scanner.live.parts ? `Sur la carte vivante, ${neut} zone${neut > 1 ? 's sont neutralisées' : ' est neutralisée'} par la recette actuelle.` : '');
      const artifacts = [{ type: 'scan', zones: s.zones.map(z => ({ id: z.id, level: z.level, n: z.n, label: z.label, status: live[z.id]?.status, treatment: z.treatments[1]?.title })) },
        { type: 'chart', spec: buildChart('zones', ctx) }, { type: 'nav', page: 'carte', action: 'scan' }];
      if (image) artifacts.push(jobs.renderScan(s.zones.map(z => ({ ...z, level: live[z.id]?.status === 'NEUTRALISÉE' ? 'NEUTRALISÉE' : z.level }))));
      return { text, artifacts };
    });

  def('detail_zone', 'Détail d\'une zone piège (Z1, Z2…) : position, copeaux, vitesse du lavage, origine, traitements, état vivant.',
    { zone: { type: 'string', description: 'identifiant, ex. Z1' } }, ['zone'], ({ zone }) => {
      if (!scanner.zones.length) scanner.scan();
      const z = scanner.zones.find(x => x.id.toLowerCase() === String(zone).toLowerCase()) || scanner.zones[0];
      const l = scanner.liveZones().find(x => x.id === z.id);
      return { text: `${z.id}, niveau ${z.level.toLowerCase()} : ${z.label}. ${z.n} copeaux, vitesse locale du lavage ${f(z.washSpeed, 2)} mètre par seconde. ` +
        `Ils entrent surtout par les orifices ${z.originPorts.join(', ')}. Avec un débit triplé il en resterait ${Math.round(z.remain.debit * 100)} %, avec le lavage orienté ${Math.round(z.remain.rotation * 100)} %. ` +
        `Traitements : ${z.treatments.map(t => t.title).join(' ; ')}. État sur la carte vivante : ${(l?.status || 'non évaluée').toLowerCase()}.`,
        artifacts: [{ type: 'nav', page: 'carte', zone: z.id }] };
    });

  def('optimiser_bouclier', 'Optimise le Bouclier 2.0 : débit par colonne, anticipation, alésage du pion, comparaison avec un débit constant.',
    { marge: { type: 'number', description: 'marge de sécurité sur la vitesse, défaut 1,5' } }, [], ({ marge } = {}) => {
      const o = ctx.setOpt(optimize(twin, { safety: marge || 1.5 }));
      const s = Object.fromEntries(o.strategies.map(x => [x.id, x])), b = o.boreTable.find(x => x.bore_mm === o.pin.bore_d);
      return { text: `Optimisation faite. Débit par colonne : ${o.recipe.q_cols_lpm.map(q => f(q)).join(', ')} litres par minute, de la colonne des orifices 1 et 2 vers celle des orifices 7 et 8. ` +
        `Alésage du pion creux : ${o.pin.bore_d} millimètres, ${f(b.p_peak_bar, 2)} bar au débit de pointe. Copeaux entrés prévus : ${f(s.b2.entered, 1)}, contre ${f(s.sans.entered, 0)} sans bouclier et ${f(s.b1.entered, 0)} avec un simple débit constant. ` +
        `C'est ${o.savingPct} % de liquide en moins qu'un débit constant aussi sûr.`,
        artifacts: [{ type: 'chart', spec: buildChart('consigne_colonnes', ctx) }, { type: 'chart', spec: buildChart('strategies_bouclier', ctx) },
          { type: 'confirm', action: 'recipe_apply', label: `Envoyer la recette ${o.recipe.id} à l'ESP32`, role: 'ingenieur' }] };
    });

  def('solution_ultime', 'Résultat des deux solutions ensemble (Bouclier 2.0 + Carte vivante des pièges), comparé à aujourd\'hui et à chaque solution seule.',
    { lambda: { type: 'number', description: 'copeaux tombés dans les orifices par pièce, défaut 2' } }, [], ({ lambda } = {}) => {
      const L = lambda || 2, u = scen.ultimate({ lambda: L }), b = u.best;
      const W = scen.wash.find(x => x.id === b.wash);
      return { text: `Les deux solutions ensemble. Le Bouclier 2.0 empêche l'entrée à l'usinage : ${f(b.per1000.entres, 1)} copeau entré pour mille tombés. La carte vivante des pièges guide ensuite le lavage, ${f(W.r * 100, 2)} % de rétention, et le comptage au rinçage la met à jour. ` +
        `Avec ${f(L, 0)} copeaux tombés par pièce, on livre ${ppm(b.ppm_escape_robust)} pièces sales par million, contre ${ppm(u.b2alone.ppm_escape_robust)} avec le Bouclier seul, ${ppm(u.mapAlone.ppm_escape_robust)} avec la carte seule, et ${ppm(u.today.ppm_escape_robust)} aujourd'hui, pour ${b.dt_s} secondes de cycle en plus. Chaque solution couvre la défaillance de l'autre.`,
        artifacts: [{ type: 'chart', spec: buildChart('entonnoir', ctx, { lambda: L }) }, { type: 'chart', spec: buildChart('ppm_scenarios', ctx, { lambda: L }) },
          { type: 'image', src: '/assets/ligne_solution_ultime.png', caption: IMAGES.ligne[1] },
          { type: 'confirm', action: 'line_apply', label: 'Appliquer les deux solutions à la ligne', role: 'ingenieur', wash: b.wash, control: b.control, prevention: b.prevention }, { type: 'nav', page: 'scenarios' }] };
    });

  def('evaluer_scenario', 'Évalue un réglage précis des deux solutions (bouclier, lavage guidé, comptage).',
    { prevention: { type: 'string', enum: scen.prevention.map(p => p.id) }, lavage: { type: 'string', enum: scen.wash.filter(w => w.r !== null).map(w => w.id) },
      controle: { type: 'string', enum: scen.control.map(c => c.id) }, lambda: { type: 'number' } }, ['prevention', 'lavage', 'controle'], ({ prevention, lavage, controle, lambda }) => {
      const e = scen.evaluate(prevention, lavage, controle, { lambda: lambda || 2 });
      if (!e) return { text: 'Cette combinaison ne peut pas être évaluée : une des briques n\'est pas simulable.', artifacts: [] };
      return { text: `${e.noms.join(', puis ')} : ${f(e.per1000.entres, 1)} copeaux entrés pour mille tombés, ${f(e.per1000.restes, 2)} restés après lavage, ` +
        `${ppm(e.ppm_escape_robust)} pièces sales livrées par million en comptant une défaillance de barrière, ${e.dt_s} secondes de cycle en plus.`,
        artifacts: [{ type: 'chart', spec: buildChart('entonnoir', ctx, { scenario: e }) }] };
    });

  def('graphique', 'Génère un graphique à partir des données réelles.',
    { sujet: { type: 'string', enum: Object.keys(CHART_KINDS) }, minutes: { type: 'number' } }, ['sujet'], ({ sujet, minutes }) => {
      const spec = buildChart(sujet, ctx, { minutes });
      return spec ? { text: `Voici le graphique : ${CHART_KINDS[sujet].toLowerCase()}.`, artifacts: [{ type: 'chart', spec }] } : { text: 'Je ne connais pas ce graphique.', artifacts: [] };
    });

  def('generer_image', 'Génère ou affiche une image : rendus Blender (ligne, op30, op40, station, pion, montage, scan) ou capture de la vue 3D en direct.',
    { sujet: { type: 'string', enum: [...Object.keys(IMAGES), 'scan', 'vue3d'] }, nouveau_rendu: { type: 'boolean', description: 'relancer Blender au lieu de montrer le dernier rendu' } }, ['sujet'],
    ({ sujet, nouveau_rendu }) => {
      if (sujet === 'vue3d') return { text: 'Je capture la vue 3D en direct.', artifacts: [{ type: 'capture3d' }] };
      if (sujet === 'scan') { if (!scanner.zones.length) scanner.scan(); const live = Object.fromEntries(scanner.liveZones().map(l => [l.id, l]));
        return { text: 'Je lance le rendu Blender de la carte des pièges avec les zones du dernier balayage ; l\'image arrive dans une vingtaine de secondes.',
          artifacts: [jobs.renderScan(scanner.zones.map(z => ({ ...z, level: live[z.id]?.status === 'NEUTRALISÉE' ? 'NEUTRALISÉE' : z.level })))] }; }
      const [file, caption, script] = IMAGES[sujet];
      if (nouveau_rendu) return { text: `Je relance Blender pour « ${caption} » avec les paramètres actuels du pion ; l'image arrive dans moins d'une minute.`, artifacts: [jobs.renderAsset(script, file, caption)] };
      return { text: `Voici le rendu : ${caption}.`, artifacts: [{ type: 'image', src: `/assets/${file}.png?${Date.now()}`, caption }] };
    });

  def('rapport_pdf', 'Produit un rapport PDF complet : le Bouclier 2.0, la Carte vivante des pièges (zones, lavage guidé, comptage), graphiques, images Blender et comparaison des configurations.',
    { scenario: { type: 'string', description: '"ultime" = les deux solutions ensemble (défaut), "aujourdhui", "bouclier2" (Bouclier seul), "carte" (Carte vivante seule) ou "prevention+lavage+controle"' }, lambda: { type: 'number' } }, [], async ({ scenario, lambda } = {}) => {
      const r = await ctx.makePdf({ scenario: scenario || 'ultime', lambda: lambda || 2 });
      return { text: `Le rapport PDF est prêt : ${r.pages} pages, avec les graphiques et les images de chaque solution, configuration « ${r.title} ».`, artifacts: [{ type: 'pdf', href: r.href, title: r.title, pages: r.pages }] };
    });

  def('alarmes', 'Liste les alarmes actives et les dernières pièces anormales.', {}, [], () => {
    const act = alarms.active().sort((a, b) => a.priority - b.priority);
    const bad = hist.parts(20).filter(p => p.verdict !== 'OK');
    return { text: (act.length ? `${act.length} alarme${act.length > 1 ? 's' : ''} : ` + act.map(a => `priorité ${a.priority}, ${a.msg.toLowerCase()}, ${a.state === 'UNACK' ? 'non acquittée' : a.state === 'ACKED' ? 'acquittée' : 'revenue à la normale'}`).join(' ; ') + '.' : 'Aucune alarme active.') +
      (bad.length ? ` Sur les vingt dernières pièces, ${bad.length} ont une signature anormale : ${bad.slice(0, 3).map(p => `${p.sn} ${p.verdict === 'BLOCKED' ? 'passage bouché' : 'fuite au pion'}`).join(', ')}.` : ' Les vingt dernières signatures sont normales.'),
    artifacts: [{ type: 'chart', spec: buildChart('signatures', ctx) }, { type: 'nav', page: 'alarmes' }] };
  });

  def('simuler_ligne', 'Simule la ligne complète (OP20 → OP30 → OP40) pour un réglage des deux solutions sur N pièces (Monte-Carlo calé MuJoCo) et ouvre le jumeau de ligne 3D.',
    { prevention: { type: 'string', enum: scen.prevention.map(p => p.id) }, lavage: { type: 'string', enum: scen.wash.filter(w => w.r !== null).map(w => w.id) },
      controle: { type: 'string', enum: scen.control.map(c => c.id) }, pieces: { type: 'number' }, lambda: { type: 'number' } }, [], args => {
      const u = scen.ultimate({ lambda: args.lambda || 2 }).best;
      const r = ctx.simulateLine(scen, { prevention: args.prevention || u.prevention, wash: args.lavage || u.wash, control: args.controle || u.control, parts: Math.min(20000, args.pieces || 1000), lambda: args.lambda || 2 });
      const S = r.stats;
      return { text: `Simulation de ${S.parts.toLocaleString('fr-FR')} culasses avec ${r.config.noms.join(', puis ')} : ${S.entered} copeaux entrés, ${S.afterWash} restés après le lavage, ${S.recycled} pièces recyclées par le comptage, ${S.retained} retenues par la signature, et ${S.deliveredDirty} pièce${S.deliveredDirty > 1 ? 's' : ''} sale${S.deliveredDirty > 1 ? 's' : ''} livrée${S.deliveredDirty > 1 ? 's' : ''}, soit ${ppm(S.ppmDirty)} par million. Le goulot est ${r.timing.bottleneck.station.toUpperCase()}, ${r.timing.partsPerHour} pièces par heure.`,
        artifacts: [{ type: 'chart', spec: { type: 'bar', title: 'Devenir des pièces simulées', unit: 'pièces', log: true, categories: ['propres', 'recyclées puis libérées', 'retenues (signature)', 'sales livrées'],
          series: [{ name: 'pièces', values: [S.clean, S.recycled, S.retained, S.deliveredDirty] }], colors: ['#43c98a', '#ff9a1f', '#6f9bd8', '#ff3b3b'] } }, { type: 'nav', page: 'ligne' }] };
    });

  def('naviguer', 'Ouvre une section de l\'IHM.', { page: { type: 'string', enum: Object.keys(PAGES) } }, ['page'], ({ page }) => ({ text: `J'ouvre ${PAGES[page]}.`, artifacts: [{ type: 'nav', page }] }));

  def('proposer_action', 'Propose une action sur la machine (envoyer la recette du Bouclier 2.0, appliquer les deux solutions à la ligne). Elle n\'est jamais exécutée sans confirmation d\'un ingénieur.',
    { action: { type: 'string', enum: ['recipe_apply', 'line_apply'] } }, ['action'], ({ action }) => {
      const u = scen.ultimate({ lambda: 2 }).best;
      return { text: action === 'recipe_apply' ? 'Pour des raisons de sécurité, je ne change pas la recette moi-même : confirmez avec le bouton, connecté en ingénieur.' : 'Confirmez avec le bouton pour appliquer les deux solutions à la ligne.',
        artifacts: [action === 'recipe_apply' ? { type: 'confirm', action, label: `Envoyer la recette ${ctx.getOpt().recipe.id} à l'ESP32`, role: 'ingenieur' }
          : { type: 'confirm', action, label: 'Appliquer les deux solutions à la ligne', role: 'ingenieur', wash: u.wash, control: u.control, prevention: u.prevention }] };
    });
  return T;
}

// Explications des sections de l'IHM (texte parlé, chiffres en direct)
function explainPage(page, ctx, T) {
  const { scanner, scen, hist, alarms, rt, recipes } = ctx, o = ctx.getOpt();
  const parts = hist.parts(20), t = rt.t;
  const ok = parts.filter(p => p.verdict === 'OK').length, chips = parts.slice(0, 10).reduce((a, p) => a + (p.chips || 0), 0);
  const live = scanner.liveZones(), neut = live.filter(l => l.status === 'NEUTRALISÉE').length;
  const u = scen.ultimate({ lambda: 2 });
  const X = {
    vue: () => ({ text: `Vue d'ensemble du poste de surfaçage. Le synoptique montre le circuit du Bouclier 2.0 : l'arrosage basse pression passe par le filtre, la vanne proportionnelle, le débitmètre et le capteur de pression, puis entre dans la culasse par le pion creux. ` +
      `Les huit orifices sont colorés selon leur vitesse de sortie : bleu, protégé ; orange, marge faible ; rouge, des copeaux peuvent entrer. ${t ? `En ce moment, débit ${f(t.flow_lpm)} litres par minute, pression ${f(t.pressure_bar, 2)} bar.` : ''} ` +
      `Sur les ${parts.length} dernières pièces, ${ok} ont une signature normale et ${chips} copeaux ont été vus à la vidange sur les dix dernières.`, artifacts: [{ type: 'chart', spec: buildChart('vitesses_orifices', ctx) }] }),
    jumeau: () => ({ text: `Le jumeau numérique 3D reprend la scène Blender du poste : culasse en fonte d'aluminium, pion creux, flexible, capteurs, boîtier ESP32 et fraise. Tout bouge avec la télémétrie : la fraise suit la position de la machine, les jets sortent des orifices à la vitesse calculée et les copeaux sont repoussés ou entrent selon la probabilité mesurée dans MuJoCo. La colonne lumineuse suit les alarmes.`,
      artifacts: [{ type: 'image', src: '/assets/twin_hero.png', caption: 'Poste OP20, rendu Blender' }] }),
    carte: () => ({ text: `La carte vivante des pièges. L'IA a balayé le circuit simulé : ${scanner.zones.length} zones où les copeaux restent après le lavage actuel, la plus chargée étant ${scanner.zones[0]?.id} avec ${scanner.zones[0]?.n} copeaux. ` +
      `Chaque zone est reliée aux orifices qui l'alimentent : à chaque pièce, le jumeau et le compteur de copeaux mettent la carte à jour. Aujourd'hui ${neut} zones sur ${live.length} sont neutralisées par la recette en service.`, artifacts: [{ type: 'chart', spec: buildChart('zones', ctx) }] }),
    bouclier: () => ({ text: `Le Bouclier 2.0. Un pion d'appui creux du montage remplit le circuit d'eau pendant le surfaçage, et le flux qui sort des orifices repousse les copeaux. La simulation a montré que le débit se répartit très inégalement : l'orifice 1 ne reçoit que 0,38 fois la moyenne. ` +
      `L'IA règle donc un débit par colonne, ${o.recipe.q_cols_lpm.map(q => f(q)).join(', ')} litres par minute, qui monte un peu avant l'arrivée de la fraise, avec un alésage de ${o.pin.bore_d} millimètres. Résultat prévu : aucun copeau entré, et ${o.savingPct} % de liquide en moins qu'un débit constant.`,
      artifacts: [{ type: 'chart', spec: buildChart('consigne_colonnes', ctx) }, { type: 'image', src: '/assets/pion_creux_coupe.png', caption: 'Pion creux en coupe' }] }),
    scenarios: () => ({ text: `Le produit repose sur deux solutions. Le Bouclier 2.0 empêche les copeaux d'entrer pendant le surfaçage. La carte vivante des pièges montre où ils resteraient, règle le lavage en conséquence, et le comptage au rinçage la met à jour. ` +
      `Seul, le Bouclier laisse ${ppm(u.b2alone.ppm_escape_robust)} pièces sales par million, à cause des rares défaillances du pion ; seule, la carte en laisse ${ppm(u.mapAlone.ppm_escape_robust)}. Ensemble : ${ppm(u.best.ppm_escape_robust)}, contre ${ppm(u.today.ppm_escape_robust)} aujourd'hui.`, artifacts: [{ type: 'chart', spec: buildChart('ppm_scenarios', ctx) }] }),
    ligne: () => ({ text: `Le jumeau de ligne réunit les trois postes dans un seul simulateur : le surfaçage avec le Bouclier 2.0, puis le lavage guidé et le comptage de la carte vivante. En direct, chaque culasse suit sa vraie décision : libérée, renvoyée au lavage, ou retenue par sa signature. En simulation, on rejoue n'importe quel réglage sur des milliers de pièces.`,
      artifacts: [{ type: 'image', src: '/assets/ligne_solution_ultime.png', caption: IMAGES.ligne[1] }] }),
    tendances: () => ({ text: `Les tendances viennent de l'historian : échantillons bruts cinq fois par seconde sur les dix dernières minutes, moyennes à la seconde au-delà, conservées trente jours. On y suit le débit et sa consigne, la pression, l'ouverture de vanne, la turbidité, les copeaux et la vitesse minimale sous la fraise.`,
      artifacts: [{ type: 'chart', spec: buildChart('debit_pression', ctx) }] }),
    alarmes: () => T.alarmes.run({}),
    pieces: () => ({ text: `Chaque culasse a sa signature hydraulique : la résistance du circuit, calculée par moindres carrés sur la pression et le débit pendant le surfaçage. Plus de vingt-cinq pour cent au-dessus de la référence, un passage est bouché ; en dessous, le joint du pion fuit. ` +
      `${parts.filter(p => p.verdict === 'BLOCKED').length} pièce(s) bouchée(s) et ${parts.filter(p => p.verdict === 'LEAK').length} fuite(s) sur les vingt dernières. La colonne vérité du jumeau dit si des copeaux sont réellement restés.`, artifacts: [{ type: 'chart', spec: buildChart('signatures', ctx) }] }),
    equipements: () => ({ text: `L'ESP32 du montage mesure le débit, la pression, la turbidité et les copeaux à la vidange, et régule le débit cinquante fois par seconde. Il parle au SCADA en MQTT et à un automate en Modbus TCP, et continue seul avec sa dernière recette si le réseau tombe. L'arrêt d'urgence reste câblé sur un relais de sécurité.`, artifacts: [] }),
    rapport: () => ({ text: `Le rapport IA résume la carte, la recette, les risques et les actions. Je peux aussi produire un rapport PDF complet des deux solutions, avec leurs graphiques et leurs images.`, artifacts: [] }),
    audit: () => ({ text: `Le journal d'audit trace qui a fait quoi : connexions, commandes à l'ESP32, recettes, acquittements d'alarmes et actions de l'IA.`, artifacts: [] }),
  };
  return (X[page] || X.vue)();
}

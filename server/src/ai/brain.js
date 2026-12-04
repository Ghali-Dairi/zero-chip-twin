// Cerveau de l'assistant. Avec des identifiants Anthropic : Claude planifie et appelle les outils (boucle tool use, hébergée par le SCADA
// car les outils agissent sur l'installation locale). Sans réseau : moteur d'intentions en français qui appelle les mêmes outils.
import Anthropic from '@anthropic-ai/sdk';
import { PAGES } from './tools.js';
import { CHART_KINDS } from './charts.js';

const norm = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’']/g, ' ');
const has = (t, ...words) => words.some(w => t.includes(w));

// Connaissances d'ingénierie (réponses aux « pourquoi / comment »), tirées des simulations.
const KB = [
  { k: ['deux solutions', 'pourquoi deux', 'complementaire', 'pourquoi la carte', 'pourquoi les deux'], a: 'Le Bouclier 2.0 agit à la source : il empêche les copeaux d\'entrer pendant le surfaçage. La carte vivante des pièges agit après : elle montre où un copeau resterait, règle le lavage pour l\'en déloger, et le comptage au rinçage prouve le résultat et la met à jour. Seul, le Bouclier dépend de son joint et de sa vanne ; seule, la carte laisse les copeaux entrer. Ensemble, chacune couvre la défaillance de l\'autre.' },
  { k: ['impulsion', 'symetr', 'asymetr', 'lavage guide', 'sequence de lavage'], a: 'La carte vivante sert à régler le lavage sur le jumeau avant de toucher à la ligne. Des impulsions symétriques se compensent : le copeau avance puis recule d\'autant, et 37 % des copeaux restent, contre 10 % avec le lavage actuel. Avec un aller long de 0,25 seconde et un retour court de 0,05 seconde, dans quatre orientations, le retour décolle le copeau et l\'aller le transporte : aucun copeau ne reste sur 946.' },
  { k: ['repartition', 'inegal', 'orifice 1', 'pourquoi colonne', 'par colonne'], a: 'L\'écoulement dans le circuit réel favorise les orifices proches de l\'entrée d\'eau : l\'orifice 8 reçoit 2,2 fois la vitesse moyenne, l\'orifice 1 seulement 0,38 fois. Un débit constant réglé sur la moyenne laisse donc les orifices 1 à 4 sans protection. D\'où le débit par colonne : plus fort quand la fraise passe sur les orifices faibles.' },
  { k: ['anticip', 'lead', 'avance de consigne'], a: 'La vanne et le circuit mettent environ trois secondes à établir le débit. Le Bouclier démarre donc avec la broche, et la consigne monte quarante millimètres avant la première colonne d\'orifices. L\'optimiseur le vérifie en boucle fermée sur le jumeau : la vitesse de sortie ne passe jamais sous le seuil d\'alarme.' },
  { k: ['signature', 'moindres carres', 'r_fit', 'passage bouche', 'resistance'], a: 'La signature fait partie du Bouclier 2.0 : c\'est la résistance hydraulique du circuit, ajustée par moindres carrés sur p égale r fois Q au carré pendant le surfaçage. Plus de 25 % au-dessus de la référence : passage bouché, souvent un reste de noyau de fonderie. En dessous : fuite au joint du pion. La pièce est alors retenue.' },
  { k: ['rincage', 'tamis', 'comptage', 'compte', 'traceur'], a: 'Le comptage fait partie de la carte vivante. En fin de lavage, l\'eau est inversée : elle entre par les orifices et ressort par l\'entrée d\'eau sur un tamis filmé. Si un copeau est compté, la pièce repart pour un cycle, et la carte est mise à jour avec l\'orifice d\'origine. Une fois par équipe, dix traceurs-témoins prouvent que le lavage sort bien ce qui entre.' },
  { k: ['mujoco', 'simulation', 'comment simul', 'fiable', 'limite'], a: 'Les copeaux sont simulés dans MuJoCo, dans le volume réel du circuit d\'eau découpé en voxels de trois millimètres : mille copeaux d\'aluminium de 5 par 2 par 0,6 millimètre, avec contacts, traînée et poussée d\'Archimède. L\'eau suit un écoulement potentiel imposé, sans turbulence. La géométrie est générique : il faut recaler la carte sur une culasse Stellantis avec des traceurs.' },
  { k: ['pion', 'alesage', 'diametre'], a: 'Le pion creux a un nez de 27,6 millimètres qui entre dans l\'alésage de 28 de la sortie d\'eau, avec un joint torique FKM. L\'optimiseur choisit le plus petit alésage qui tient 0,5 bar et 3 mètres par seconde au débit de pointe : 14 millimètres.' },
  { k: ['esp32', 'firmware', 'modbus', 'mqtt'], a: 'L\'ESP32 régule le débit à cinquante hertz avec une boucle PI et une limite de pression, enregistre la signature de chaque pièce et publie en MQTT toutes les 200 millisecondes. Un automate peut le lire en Modbus TCP. Il existe en Wi-Fi et en version Ethernet industrielle.' },
  { k: ['securite', 'arret d urgence', 'aru'], a: 'L\'arrêt d\'urgence est câblé sur un relais de sécurité : l\'ESP32 le surveille seulement, ferme la vanne et passe en mode sûr. Les actions de l\'IA sur la machine demandent toujours la confirmation d\'un ingénieur.' },
  { k: ['cout', 'combien', 'temps de cycle', 'cadence', 'retour sur'], a: 'Le Bouclier 2.0 n\'ajoute aucun temps de cycle : il travaille pendant le surfaçage, avec l\'arrosage basse pression et un pion du montage existant, environ six litres de liquide filtré par pièce. Le lavage guidé et le comptage ajoutent vingt-quatre secondes au poste de lavage. Le matériel de mesure tient dans un boîtier : débitmètre, capteur de pression, vanne proportionnelle et un ESP32.' },
];

const CHART_WORDS = [
  ['vitesses_orifices', ['vitesse', 'orifice', 'jets']], ['courbe_entree', ['probabilite', 'courbe d entree', 'seuil']], ['consigne_colonnes', ['consigne', 'colonne']],
  ['strategies_bouclier', ['strategie', 'debit constant', 'compar bouclier']], ['lavages', ['lavage', 'retention', 'impulsion']], ['rincage', ['rincage', 'tamis', 'comptage']],
  ['entonnoir', ['entonnoir', 'etape', 'barriere']], ['ppm_scenarios', ['ppm', 'scenario', 'configuration', 'deux solutions']], ['zones', ['zone', 'piege']], ['debit_pression', ['debit', 'pression', 'tendance']],
  ['signatures', ['signature']], ['copeaux_pieces', ['copeaux par piece', 'pieces']], ['repartition_debit', ['repartition']],
];
const IMAGE_WORDS = [['scan', ['scan', 'zone', 'carte']], ['pion', ['pion']], ['op30', ['op30', 'lavage', 'robot']], ['op40', ['op40', 'rincage', 'tamis', 'camera', 'comptage']],
  ['ligne', ['ligne', 'solution', 'complete', 'usine']], ['montage', ['montage', 'dessus']], ['station', ['station', 'poste', 'op20', 'bouclier']], ['vue3d', ['3d', 'capture', 'direct']]];
const PAGE_WORDS = [['vue', ['vue d ensemble', 'synoptique', 'accueil']], ['jumeau', ['jumeau', '3d']], ['carte', ['carte', 'piege']], ['bouclier', ['bouclier', 'pion']],
  ['ligne', ['jumeau de ligne', 'ligne 3d', 'simulateur']], ['scenarios', ['scenario', 'deux solutions', 'solutions']], ['tendances', ['tendance', 'historique', 'courbe']], ['alarmes', ['alarme']], ['pieces', ['piece', 'signature']],
  ['equipements', ['equipement', 'esp32', 'materiel']], ['rapport', ['rapport']], ['audit', ['audit', 'journal']]];

export function planOffline(text, page) {
  const t = norm(text), plan = [];
  const pick = (table, dflt) => (table.find(([, w]) => has(t, ...w)) || [dflt])[0];
  const num = (re, d) => { const m = t.match(re); return m ? +m[1].replace(',', '.') : d; };
  const lambda = num(/(\d+(?:[.,]\d+)?)\s*copeaux?\s*(?:tombes?|par piece)/, undefined);
  const zone = t.match(/\bz\s?(\d{1,2})\b/);
  const wantImage = has(t, 'image', 'rendu', 'render', 'photo', 'visuel', 'illustr', 'blender', 'capture');
  const wantChart = has(t, 'graph', 'courbe', 'diagramme', 'histogramme', 'trace ', 'tracer', 'chart', 'barres');
  const wantPdf = has(t, 'pdf', 'rapport complet', 'document', 'imprim', 'export');
  if (has(t, 'pourquoi', 'comment', 'c est quoi', 'qu est ce', 'explique moi', 'difference', 'limite')) {
    const kb = KB.filter(e => e.k.some(k => t.includes(k)));
    if (kb.length && !has(t, 'cette page', 'la page', 'section')) plan.push({ kb: kb.slice(0, 2).map(e => e.a).join(' ') });
  }
  if (has(t, 'explique', 'presente', 'decris', 'lis la page', 'cette page', 'la page', 'section', 'resume la page') && !plan.length) plan.push({ tool: 'expliquer_page', args: { page: has(t, 'cette page', 'ici', 'la page') ? page : pick(PAGE_WORDS, page) } });
  if (has(t, 'scan', 'balay', 'analyse la carte', 'detecte', 'zones piege', 'cherche les zones')) plan.push({ tool: 'lancer_scan', args: { image: wantImage } });
  if (zone) plan.push({ tool: 'detail_zone', args: { zone: 'Z' + zone[1] } });
  else if (has(t, 'zone la plus', 'pire zone', 'zone critique')) plan.push({ tool: 'detail_zone', args: { zone: 'Z1' } });
  if (has(t, 'optimis', 'meilleur bouclier', 'dimensionn', 'recette optimale', 'meilleure recette')) plan.push({ tool: 'optimiser_bouclier', args: { marge: num(/marge\s*(?:de\s*)?(\d+(?:[.,]\d+)?)/, undefined) } });
  if ((!wantPdf || has(t, 'quelle', 'quel est', '?', 'explique')) && has(t, 'deux solutions', 'solutions ensemble', 'les deux ensemble', 'meilleure solution', 'meilleur reglage', 'resultat global', 'compare les configurations', 'quel resultat')) plan.push({ tool: 'solution_ultime', args: { lambda } });
  if (has(t, 'simule la ligne', 'simuler la ligne', 'simulation de ligne', 'simulation de la ligne', 'simule ') && has(t, 'ligne', 'piece', 'culasse')) {
    const W = ['toux_asym', 'toux', 'oriente_x3', 'oriente', 'debit_x3', 'actuel'].find(w => t.includes(w.replace('_', ' ')) || (w === 'actuel' && has(t, 'lavage actuel')) || (w === 'toux_asym' && has(t, 'asym')));
    plan.push({ tool: 'simuler_ligne', args: { pieces: num(/(\d[\d\s]*)\s*(?:pieces|culasses)/, undefined), lambda, prevention: has(t, 'sans bouclier', 'aujourd') ? 'aucune' : has(t, 'debit constant') ? 'b1' : undefined,
      lavage: W, controle: has(t, 'sans controle', 'sans rincage') ? 'aucun' : undefined } });
  }
  if (wantPdf) plan.push({ tool: 'rapport_pdf', args: { scenario: has(t, 'aujourd') ? 'aujourdhui' : has(t, 'bouclier 2.0 seul', 'bouclier seul') ? 'bouclier2' : has(t, 'carte seule', 'carte vivante seule') ? 'carte' : 'ultime', lambda } });
  if (wantChart) plan.push({ tool: 'graphique', args: { sujet: pick(CHART_WORDS, page === 'scenarios' ? 'entonnoir' : page === 'carte' ? 'zones' : 'debit_pression'), minutes: num(/(\d+)\s*min/, undefined) } });
  if (wantImage && !plan.some(p => p.tool === 'lancer_scan')) plan.push({ tool: 'generer_image', args: { sujet: pick(IMAGE_WORDS, 'ligne'), nouveau_rendu: has(t, 'nouveau', 'relance', 'regenere', 'refais', 'genere') } });
  if (has(t, 'alarme', 'defaut', 'probleme en cours') && !plan.length) plan.push({ tool: 'alarmes', args: {} });
  if (has(t, 'envoie la recette', 'envoyer la recette', 'applique la recette')) plan.push({ tool: 'proposer_action', args: { action: 'recipe_apply' } });
  if (has(t, 'applique la solution', 'appliquer la solution', 'mets en place la solution')) plan.push({ tool: 'proposer_action', args: { action: 'line_apply' } });
  if (has(t, 'etat', 'statut', 'en ce moment', 'actuellement', 'debit actuel', 'pression actuelle', 'comment va', 'ou en est') && !plan.some(p => p.tool)) plan.push({ tool: 'etat_ligne', args: {} });
  if (has(t, 'ouvre', 'va sur', 'affiche la page', 'montre la page') && !plan.length) plan.push({ tool: 'naviguer', args: { page: pick(PAGE_WORDS, page) } });
  if (!plan.length) { const kb = KB.filter(e => e.k.some(k => t.includes(k))); if (kb.length) plan.push({ kb: kb[0].a }); }
  return plan;
}

const HELP = 'Je suis l\'assistant du poste OP20. Demandez-moi par exemple : « explique cette page », « lance le scan avec une image », « détaille la zone Z2 », « optimise le Bouclier 2.0 », « que donnent les deux solutions ensemble pour 3 copeaux par pièce », « simule la ligne sur 5000 pièces », « graphique des lavages », « génère l\'image du pion », « fais le rapport PDF des deux solutions », ou « pourquoi un débit par colonne ».';

const SYSTEM = `Tu es l'assistant IA du SCADA « Bouclier 2.0 » (défi Stellantis : copeaux dans le circuit d'eau des culasses), sur un poste d'usinage OP20.
Tu parles à des opérateurs et ingénieurs ; ta réponse est lue à voix haute : phrases courtes, naturelles, en français, chiffres arrondis, pas de listes à puces, pas de markdown, pas d'emoji.
Utilise les outils pour toute donnée chiffrée (ne jamais inventer une mesure) et pour produire graphiques, images, scans et PDF quand on te les demande.
Distingue ce qui vient de la simulation (MuJoCo, géométrie générique, écoulement potentiel) de ce qui vient des capteurs.
Le produit repose sur exactement deux solutions : le Bouclier 2.0 (pion creux, débit par colonne, anticipation, signature hydraulique de chaque pièce) et la Carte vivante des pièges (zones pièges, lavage guidé par la carte, comptage au rinçage qui la met à jour, traceurs-témoins). Présente toujours les choses ainsi : tout réglage ou fonction appartient à l'une des deux ; n'évoque jamais d'autres solutions ou idées.
Tu ne modifies jamais la machine toi-même : pour une recette ou un changement de ligne, appelle proposer_action pour qu'un ingénieur confirme.
Section de l'IHM ouverte par l'utilisateur : fournie dans chaque message.`;

export class Brain {
  constructor(tools, { model, enabled }) {
    this.tools = tools; this.model = model; this.client = null;
    const creds = !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE);
    if (enabled && creds) this.client = new Anthropic();
  }
  get mode() { return this.client ? 'claude' : 'offline'; }
  async ask({ text, page = 'vue', history = [] }) {
    if (this.client) {
      try { return { ...(await this.askClaude(text, page, history)), source: 'claude' }; }
      catch (e) { const r = await this.askOffline(text, page); return { ...r, source: 'offline', note: `Claude indisponible (${e.message}), réponse du moteur local.` }; }
    }
    return { ...(await this.askOffline(text, page)), source: 'offline' };
  }
  async askOffline(text, page) {
    const plan = planOffline(text, page);
    if (!plan.length) return { text: /bonjour|salut|aide|help|que (sais|peux)/i.test(text) ? HELP : `Je n'ai pas compris la demande. ${HELP}`, artifacts: [] };
    const texts = [], artifacts = [];
    for (const step of plan.slice(0, 4)) {
      if (step.kb) { texts.push(step.kb); continue; }
      const r = await this.tools[step.tool].run(step.args || {});
      texts.push(r.text); artifacts.push(...(r.artifacts || []));
    }
    return { text: texts.join(' '), artifacts };
  }
  async askClaude(text, page, history) {
    const tools = Object.values(this.tools).map(t => ({ name: t.name, description: t.description, input_schema: t.input_schema }));
    const messages = [...history.slice(-10).map(m => ({ role: m.role === 'user' ? 'user' : 'assistant', content: String(m.text || '') })).filter(m => m.content),
      { role: 'user', content: `[section ouverte : ${PAGES[page] || page}] ${text}` }];
    while (messages.length && messages[0].role !== 'user') messages.shift();
    const artifacts = [];
    for (let turn = 0; turn < 8; turn++) {
      const res = await this.client.beta.messages.create({
        model: this.model, max_tokens: 16000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
        thinking: { type: 'adaptive' }, output_config: { effort: 'medium' }, system: SYSTEM, tools, messages,
      });
      if (res.stop_reason === 'refusal') throw new Error('refus du modèle');
      messages.push({ role: 'assistant', content: res.content });
      const uses = res.content.filter(b => b.type === 'tool_use');
      if (res.stop_reason !== 'tool_use' || !uses.length) {
        return { text: res.content.filter(b => b.type === 'text').map(b => b.text).join(' ').trim(), artifacts };
      }
      const results = [];
      for (const u of uses) {
        const tool = this.tools[u.name];
        try {
          if (!tool) throw new Error(`outil inconnu ${u.name}`);
          const r = await tool.run(u.input || {});
          artifacts.push(...(r.artifacts || []));
          results.push({ type: 'tool_result', tool_use_id: u.id, content: r.text + (r.artifacts?.length ? ` [${r.artifacts.map(a => a.type).join(', ')} affiché(s) à l'utilisateur]` : '') });
        } catch (e) { results.push({ type: 'tool_result', tool_use_id: u.id, content: `Erreur : ${e.message}`, is_error: true }); }
      }
      messages.push({ role: 'user', content: results });
    }
    return { text: 'J\'ai atteint la limite d\'étapes pour cette question ; voici ce que j\'ai produit.', artifacts };
  }
}
export { HELP, CHART_KINDS };

// Assistant IA : rapport de prévention rédigé par Claude (si des identifiants Anthropic sont disponibles),
// sinon rapport généré hors ligne à partir des mêmes données. Le SCADA ne dépend jamais du réseau pour fonctionner.
import Anthropic from '@anthropic-ai/sdk';

const REPORT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['synthese', 'zones', 'recette', 'risques', 'actions_immediates'],
  properties: {
    synthese: { type: 'string', description: '3 à 5 phrases, pour un chef d\'équipe usinage' },
    zones: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'diagnostic', 'traitement', 'priorite'],
      properties: { id: { type: 'string' }, diagnostic: { type: 'string' }, traitement: { type: 'string' }, priorite: { type: 'string', enum: ['P1', 'P2', 'P3'] } } } },
    recette: { type: 'string', description: 'avis sur la recette Bouclier 2.0 proposée et la pièce (pion creux)' },
    risques: { type: 'array', items: { type: 'string' } },
    actions_immediates: { type: 'array', items: { type: 'string' } },
  },
};

const SYSTEM = `Tu es l'ingénieur procédés et automatisme d'une ligne d'usinage de culasses (copeaux résiduels dans le circuit d'eau).
Le produit repose sur exactement deux solutions : le Bouclier 2.0 et la Carte vivante des pièges (zones, lavage guidé, comptage). N'évoque jamais d'autres solutions.
Tu analyses les données du SCADA : carte des pièges (copeaux restés après lavage, simulés dans le volume réel du circuit), recette du Bouclier 2.0
(pion d'appui creux qui alimente le circuit pendant le surfaçage, débit asservi à la position de la fraise), télémétrie de l'ESP32 et alarmes.
Écris en français, en phrases courtes et concrètes, avec les chiffres fournis. N'invente aucune mesure : si une donnée manque, dis-le.
Distingue ce qui vient de la simulation (géométrie générique, écoulement potentiel sans CFD) de ce qui vient des capteurs.`;

export class Assistant {
  constructor({ model, enabled }) {
    this.model = model; this.enabled = enabled; this.client = null; this.lastError = null;
    const hasCreds = !!(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_PROFILE);
    if (enabled && hasCreds) this.client = new Anthropic();
  }
  get mode() { return this.client ? 'claude' : 'offline'; }
  async report(ctx) {
    if (this.client) {
      try { return { source: 'claude', model: this.model, ...(await this.claudeReport(ctx)) }; }
      catch (e) { this.lastError = describe(e); }
    }
    return { source: 'offline', note: this.lastError ? `Claude indisponible (${this.lastError}) : rapport hors ligne.` : undefined, ...offlineReport(ctx) };
  }
  async claudeReport(ctx) {
    const res = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',                         // en cas de refus par un classifieur, l'API rejoue la requête sur un modèle de repli
      thinking: { type: 'adaptive' },
      output_config: { effort: 'high', format: { type: 'json_schema', schema: REPORT_SCHEMA } },
      system: SYSTEM,
      messages: [{ role: 'user', content: 'Données SCADA (JSON) :\n' + JSON.stringify(compact(ctx)) + '\n\nRédige le rapport de prévention.' }],
    });
    if (res.stop_reason === 'refusal') throw new Error('refus du modèle');
    if (res.stop_reason === 'max_tokens') throw new Error('réponse tronquée');
    const text = res.content.filter(b => b.type === 'text').map(b => b.text).join('');
    return JSON.parse(text);
  }
}

function describe(e) {
  if (e instanceof Anthropic.AuthenticationError) return 'identifiants refusés';
  if (e instanceof Anthropic.RateLimitError) return 'quota atteint';
  if (e instanceof Anthropic.APIConnectionError) return 'pas de connexion';
  if (e instanceof Anthropic.APIError) return `erreur API ${e.status}`;
  return e.message;
}

function compact(ctx) {
  return {
    zones: ctx.scan?.zones?.map(z => ({ id: z.id, niveau: z.level, severite: z.severity, copeaux: z.n, libelle: z.label, vitesse_lavage_mps: z.washSpeed,
      orifices_origine: z.originPorts, reste_si_debit_x3: z.remain?.debit, reste_si_lavage_oriente: z.remain?.rotation, traitements: z.treatments?.map(t => t.title) })),
    carte_vivante: ctx.scan?.live, pieces_evaluees: ctx.scan?.parts,
    optimisation: ctx.opt && { recette: ctx.opt.recipe, pion: ctx.opt.pin, strategies: ctx.opt.strategies, economie_pct: ctx.opt.savingPct, notes: ctx.opt.notes },
    telemetrie: ctx.telemetry, alarmes_actives: ctx.alarms, dernieres_pieces: ctx.parts?.slice(0, 10).map(p => ({ sn: p.sn, verdict: p.verdict, r_dev_pct: p.r_dev_pct, copeaux: p.chips, suite_ligne: p.line })),
    deux_solutions_ensemble: ctx.ultimate && { reglages: ctx.ultimate.best.noms, carte_seule_ppm: ctx.ultimate.mapAlone.ppm_escape_robust, ppm_robuste: ctx.ultimate.best.ppm_escape_robust, temps_ajoute_s: ctx.ultimate.best.dt_s,
      aujourdhui_ppm: ctx.ultimate.today.ppm_escape_robust, bouclier2_seul_ppm: ctx.ultimate.b2alone.ppm_escape_robust, copeaux_tombes_par_piece: ctx.ultimate.lambda },
    ligne_actuelle: ctx.line,
  };
}

export function offlineReport(ctx) {
  const zones = ctx.scan?.zones || [], opt = ctx.opt, live = Object.fromEntries((ctx.scan?.live || []).map(l => [l.id, l]));
  const crit = zones.filter(z => z.level === 'CRITIQUE');
  const b2 = opt?.strategies?.find(s => s.id === 'b2'), b1 = opt?.strategies?.find(s => s.id === 'b1'), sans = opt?.strategies?.find(s => s.id === 'sans');
  const blocked = (ctx.parts || []).filter(p => p.verdict === 'BLOCKED').length;
  return {
    synthese: [
      `Le balayage trouve ${zones.length} zones pièges dans le circuit d'eau (${crit.length} critiques), pour ${ctx.scan?.trapped ?? '?'} copeaux restés sur ${ctx.scan?.chips ?? '?'} simulés avec le lavage actuel.`,
      opt ? `Avec la recette Bouclier 2.0 (débit par colonne ${opt.recipe.q_cols_lpm.join(' / ')} L/min), le jumeau prévoit ${b2?.entered ?? '?'} copeau entré par pièce contre ${sans?.entered ?? '?'} sans bouclier et ${b1?.entered ?? '?'} avec un simple débit constant.` : 'Optimisation pas encore lancée.',
      opt ? `Le pion creux retenu a un alésage Ø${opt.pin.bore_d} mm ; pression de pointe ${opt.boreTable.find(b => b.bore_mm === opt.pin.bore_d)?.p_peak_bar} bar, ${opt.savingPct} % de liquide en moins qu'un débit constant aussi sûr.` : '',
      blocked ? `${blocked} pièce(s) récente(s) avec signature « passage bouché » : à contrôler avant la suite de la gamme.` : 'Aucune signature hydraulique anormale sur les dernières pièces.',
      ctx.ultimate ? `Les deux solutions ensemble (Bouclier 2.0 à l'usinage, Carte vivante des pièges au lavage et au comptage) : ${ctx.ultimate.best.ppm_escape_robust.toFixed(1)} ppm de pièces sales livrées en comptant une défaillance de barrière, contre ${Math.round(ctx.ultimate.b2alone.ppm_escape_robust)} ppm avec le Bouclier 2.0 seul, ${Math.round(ctx.ultimate.mapAlone.ppm_escape_robust)} ppm avec la Carte vivante seule et ${Math.round(ctx.ultimate.today.ppm_escape_robust)} ppm aujourd'hui, pour +${ctx.ultimate.best.dt_s} s de cycle.` : '',
    ].filter(Boolean).join(' '),
    zones: zones.map(z => ({ id: z.id, priorite: z.level === 'CRITIQUE' ? 'P1' : z.level === 'MAJEURE' ? 'P2' : 'P3',
      diagnostic: `${z.label} ; ${z.n} copeaux (${Math.round(z.trappedShare * 100)} % des restés), vitesse locale du lavage ${z.washSpeed} m/s ; vient surtout des orifices ${z.originPorts.slice(0, 3).join(', ')}. État carte vivante : ${live[z.id]?.status ?? 'non évaluée'}.`,
      traitement: z.treatments.map(t => t.title).join(' ; ') })),
    recette: opt ? `Recette ${opt.recipe.id} : ${opt.notes.join(' ')}` : 'Lancer l\'optimisation du Bouclier 2.0.',
    risques: [
      'Géométrie générique (3 cylindres) : recaler la carte sur une culasse Stellantis (tomographie ou traceurs colorés).',
      'Écoulement potentiel imposé, pas de CFD : les recirculations réelles peuvent créer d\'autres zones lentes.',
      'Étanchéité du nez du pion (joint torique) : pièce d\'usure, à suivre par la signature hydraulique (verdict LEAK).',
      'Planéité du plan de joint sous pression : pression de pointe à confirmer par essai avec comparateur.',
      'Lavage guidé : le jumeau montre que des impulsions symétriques ne vident pas le circuit ; garder l\'aller long / retour court et le valider avec des copeaux marqués.',
    ],
    actions_immediates: [
      ...crit.map(z => `${z.id} : ${z.treatments[1]?.title ?? z.treatments[0].title}.`),
      opt ? `Envoyer la recette ${opt.recipe.id} à l'ESP32 et valider sur 30 pièces (compteur de copeaux à la vidange = 0).` : 'Lancer l\'optimisation.',
    ],
  };
}

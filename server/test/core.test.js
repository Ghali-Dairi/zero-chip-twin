import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TwinModel, flowSetpoint, rHydraulic, PORT_AREA_M2 } from '../src/twin/model.js';
import { optimize } from '../src/ai/optimizer.js';
import { TrapScanner } from '../src/ai/scanner.js';
import { Alarms } from '../src/alarms.js';
import { Historian } from '../src/historian.js';
import { VirtualDevice } from '../src/virtualDevice.js';
import { offlineReport } from '../src/ai/assistant.js';

import { fileURLToPath } from 'node:url';
const DATA = fileURLToPath(new URL('../data/', import.meta.url));
const twin = new TwinModel(DATA);

test('jumeau : P(entrée) décroît avec la vitesse locale et vaut ~1 sans débit', () => {
  assert.ok(twin.pEnter(0) > 0.9);
  assert.equal(twin.pEnter(0.3), 0);
  for (let v = 0; v < 0.5; v += 0.01) assert.ok(twin.pEnter(v + 0.01) <= twin.pEnter(v) + 1e-9);
});

test('jumeau : conservation du débit sur les 8 orifices', () => {
  const v = twin.portVelocities(20);
  const q = v.reduce((a, x) => a + x * PORT_AREA_M2, 0) * 60000;
  assert.ok(Math.abs(q - 20) < 1e-6, `débit reconstitué ${q}`);
});

test('loi de consigne identique au firmware (INTERFACES §4)', () => {
  const r = { q_base_lpm: 2, q_port_lpm: 10, q_cols_lpm: [27.5, 22.5, 13.5, 7], port_window_mm: 68 };
  assert.equal(flowSetpoint(r, -123), 27.5);
  assert.equal(flowSetpoint(r, -82), 27.5);          // deux colonnes dans la fenêtre : max
  assert.equal(flowSetpoint(r, 123), 7);
  assert.equal(flowSetpoint(r, 199), 2);             // hors fenêtre
  assert.equal(flowSetpoint({ ...r, follow_cutter: false }, 199), 27.5);
  assert.equal(flowSetpoint({ q_base_lpm: 1, q_port_lpm: 9, port_window_mm: 68 }, 0), 9);
  // anticipation côté approche uniquement (la fraise avance vers +X)
  assert.equal(flowSetpoint({ ...r, lead_mm: 30 }, -215), 27.5);
  assert.equal(flowSetpoint({ ...r, lead_mm: 30 }, 195), 2);
});

test('jumeau dynamique : l\'anticipation supprime l\'entrée au démarrage du passage', () => {
  const run = lead => {
    const v = new VirtualDevice({ url: 'x', base: 'b', id: 'vdev-t', cycleS: 30 }, twin); v.client = { connected: true, publish: () => {} };
    v.recipe = { ...v.recipe, q_base_lpm: 2, q_port_lpm: 27.5, q_cols_lpm: [27.5, 22.5, 13.5, 7], follow_cutter: true, port_window_mm: 68, lead_mm: lead };
    v.startPart('T'); v.s.defect = null; v.s.rPart = v.recipe.r_ref; let pred = 0;
    for (let i = 0; i < 1600 && v.s.phase === 'MACHINING'; i++) { v.step(0.02); const s = twin.instant({ flow_lpm: v.s.flow, cutter_x_mm: v.s.cutter, phase: 'MACHINING' }); s.under.forEach((u, k) => { if (u) pred += 0.012 * s.p_enter[k]; }); }
    return pred;
  };
  assert.ok(run(30) < 0.02, `avec anticipation ${run(30)}`);
});

test('optimiseur : Bouclier 2.0 sans copeau entré, moins de liquide, pression admissible', () => {
  const o = optimize(twin);
  const by = Object.fromEntries(o.strategies.map(s => [s.id, s]));
  assert.ok(by.b2.entered < 0.05, `entrés ${by.b2.entered}`);
  assert.ok(by.sans.entered > 100 && by.b1.entered > 10, 'les références doivent laisser entrer des copeaux');
  assert.ok(by.b2.litres < by.const.litres);
  assert.ok(o.boreTable.find(b => b.bore_mm === o.pin.bore_d).p_peak_bar <= 1.0);
  assert.ok(o.recipe.q_cols_lpm.every((q, i, a) => i === 0 || q <= a[i - 1]), 'colonne 1 (orifices les plus faibles) doit recevoir le plus de débit');
  assert.ok(o.pin.bore_d <= 18 && o.pin.bore_d >= 12, 'alésage compatible avec le nez Ø27,6 et sa gorge de joint');
});

test('hydraulique : la perte de charge baisse avec l\'alésage', () => {
  assert.ok(rHydraulic(12) > rHydraulic(14) && rHydraulic(14) > rHydraulic(18));
});

test('scanner IA : zones triées, origine des copeaux et traitements', () => {
  const s = new TrapScanner(DATA); const r = s.scan();
  assert.ok(r.zones.length >= 3);
  assert.ok(r.zones[0].n >= r.zones.at(-1).n);
  for (const z of r.zones) {
    assert.ok(z.treatments.length >= 2 && z.treatments[0].kind === 'PREVENTION');
    assert.ok(z.originPorts.length >= 1);
    assert.ok(['CRITIQUE', 'MAJEURE', 'MINEURE'].includes(z.level));
  }
  // carte vivante : une recette qui ne laisse rien entrer neutralise toutes les zones
  for (let i = 0; i < 12; i++) s.partDone({ predictedPerPort: new Array(8).fill(0), drainChips: 0 });
  assert.ok(s.liveZones().every(z => z.status === 'NEUTRALISÉE'));
  for (let i = 0; i < 3; i++) s.partDone({ predictedPerPort: [3, 3, 0, 0, 0, 0, 0, 0], drainChips: 2 });
  assert.ok(s.liveZones().some(z => z.status === 'ACTIVE'));
});

test('alarmes ISA-18.2 : apparition, acquittement, retour à la normale, sommeil', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scada-'));
  const h = new Historian(path.join(dir, 'h.db'));
  const a = new Alarms(h);
  const ctx = p => ({ brokerUp: true, activeId: 'x', activeOnline: true, recipe: { p_max_bar: 1 }, t: { phase: 'MACHINING', pressure_bar: p, flow_lpm: 10, flow_sp_lpm: 10, q: {} } });
  a.evaluate(ctx(2)); assert.equal(a.state.get('P_HIGH').state, 'NORMAL');       // temporisation 500 ms
  a.state.get('P_HIGH').pendingSince = Date.now() - 1000; a.evaluate(ctx(2));
  assert.equal(a.state.get('P_HIGH').state, 'UNACK');
  assert.ok(a.ack('P_HIGH', 'test')); assert.equal(a.state.get('P_HIGH').state, 'ACKED');
  a.evaluate(ctx(0.3)); assert.equal(a.state.get('P_HIGH').state, 'NORMAL');
  assert.equal(a.shelve('P_HIGH', 10, 'test'), false, 'P1 ne se met pas en sommeil');
  h.close();
});

test('appareil virtuel : commandes acquittées et contrôle de la recette', () => {
  const v = new VirtualDevice({ url: 'mqtt://none', base: 'b', id: 'vdev-t', cycleS: 30 }, twin);
  const out = []; v.client = { connected: true, publish: (t, p) => out.push([t, JSON.parse(p)]) };
  const cmd = c => { v.onCmd(Buffer.from(JSON.stringify({ id: 'k' + out.length, ...c }))); return out.at(-1)[1]; };
  assert.equal(cmd({ cmd: 'SET_RECIPE', recipe: { q_port_lpm: 99, p_max_bar: 1 } }).ok, false);
  assert.equal(cmd({ cmd: 'SET_RECIPE', recipe: { id: 'R-T', q_port_lpm: 27.5, q_cols_lpm: [27.5, 22.5, 13.5, 7], q_base_lpm: 2, p_max_bar: 1, follow_cutter: true } }).ok, true);
  assert.equal(cmd({ cmd: 'VALVE', pct: 50 }).ok, false, 'vanne manuelle seulement en MANUAL');
  cmd({ cmd: 'ESTOP' }); assert.equal(v.s.mode, 'SAFE'); assert.equal(cmd({ cmd: 'START_PART' }).ok, false);
  cmd({ cmd: 'RESET' }); assert.equal(v.s.mode, 'AUTO');
  // une pièce complète avec la recette optimisée : débit régulé et aucun copeau
  cmd({ cmd: 'START_PART', part_sn: 'T-1' });
  for (let i = 0; i < 32 / 0.02 && v.s.phase !== 'IDLE'; i++) v.step(0.02);
  const end = out.map(o => o[1]).find(p => p.type === 'PART_END');
  assert.ok(end, 'PART_END publié'); assert.equal(end.data.part_sn, 'T-1');
  assert.ok(end.data.flow_mean_lpm > 5);
  assert.ok(['OK', 'BLOCKED', 'LEAK'].includes(end.data.verdict));
});

test('signature : r ajusté non biaisé avec débit par colonne (pièce saine → OK)', () => {
  const devs = [];
  for (let n = 0; n < 6; n++) {
    const v = new VirtualDevice({ url: 'x', base: 'b', id: 'vdev-t', cycleS: 30 }, twin);
    const out = []; v.client = { connected: true, publish: (t, p) => out.push(JSON.parse(p)) };
    v.recipe = { ...v.recipe, ...optimize(twin).recipe };
    v.startPart('S'); v.s.defect = null; v.s.rPart = v.recipe.r_ref;
    for (let i = 0; i < 1700 && v.s.phase !== 'IDLE'; i++) v.step(0.02);
    devs.push(out.find(e => e.type === 'PART_END').data.r_dev_pct);
  }
  assert.ok(devs.every(d => Math.abs(d) < 8), `écarts ${devs}`);
});

test('scénarios : la combinaison bat chaque barrière seule, données MuJoCo cohérentes', async () => {
  const { Scenarios } = await import('../src/ai/scenarios.js');
  const s = new Scenarios(DATA, twin, optimize(twin).recipe);
  const W = Object.fromEntries(s.wash.map(w => [w.id, w]));
  assert.ok(W.toux.r > W.actuel.r, 'la toux symétrique fait pire que le lavage actuel (simulation)');
  assert.ok(W.toux_asym.r < W.oriente.r, 'la toux asymétrique fait mieux que le lavage orienté');
  assert.ok(s.prevention.find(p => p.id === 'b2').fe > 0, 'plancher statistique : jamais exactement zéro');
  const u = s.ultimate({ lambda: 2 });
  assert.equal(u.best.prevention, 'b2');
  assert.ok(u.best.ppm_escape_robust < u.b2alone.ppm_escape_robust / 10);
  assert.ok(u.best.ppm_escape_robust < u.today.ppm_escape_robust / 1000);
  assert.ok(u.best.dt_s <= 30);
  assert.ok(!u.best.hypothese, 'le réglage retenu ne repose que sur des briques simulées');
});

test('simulateur de ligne : Monte-Carlo cohérent avec le modèle analytique', async () => {
  const { Scenarios } = await import('../src/ai/scenarios.js');
  const { simulateLine } = await import('../src/ai/lineSim.js');
  const s = new Scenarios(DATA, twin, optimize(twin).recipe);
  const today = simulateLine(s, { prevention: 'aucune', wash: 'actuel', control: 'aucun', parts: 20000, lambda: 2 });
  const ana = s.evaluate('aucune', 'actuel', 'aucun', { lambda: 2 }).ppm_escape_robust;
  assert.ok(Math.abs(today.stats.ppmDirty - ana) / ana < 0.06, `MC ${today.stats.ppmDirty} vs analytique ${ana}`);
  const ult = simulateLine(s, { prevention: 'b2', wash: 'toux_asym', control: 'rincage_traceurs', parts: 20000, lambda: 2 });
  assert.ok(ult.stats.deliveredDirty <= 3, `ultime : ${ult.stats.deliveredDirty} pièces sales`);
  assert.equal(today.trace.length, 120);
  assert.throws(() => simulateLine(s, { prevention: 'x', wash: 'actuel', control: 'aucun' }));
});

test('rapport hors ligne : structure complète sans réseau', () => {
  const s = new TrapScanner(DATA); s.scan();
  const r = offlineReport({ scan: s.summary(), opt: optimize(twin), parts: [] });
  for (const k of ['synthese', 'zones', 'recette', 'risques', 'actions_immediates']) assert.ok(r[k] && r[k].length, k);
});

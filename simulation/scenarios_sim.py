"""Scénarios des fiches simulés dans MuJoCo (circuit d'eau réel de la culasse générique) :
  - lavages : actuel, débit x3, orienté (4 orientations), orienté x3, « toux » (impulsions alternées ±3 m/s à chaque orientation)
  - rinçage compté : rinçage final inversé (sortie par l'entrée Ø28 vers le tamis) après chaque lavage, copeaux comptés / restés
  - surfaçage à sec sous bouclier d'air : air sortant des orifices (rho 1,2, pas de poussée d'Archimède), balayage de vitesse
Usage : python scenarios_sim.py N SEEDS OUT.json"""
import sys, json, time, numpy as np
import trapmap_local as T

N, SEEDS, OUT = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]

# Variante du simulateur à masse volumique de fluide réglable (air ou eau), même code que trapmap_local.Sim.run
src = open(T.__file__, encoding='utf8').read()
run_src = src[src.index('    def run(s, secs, R, vout, filled, rec=None):'):src.index('    def state(s):')]
run_src = run_src.replace('np.where(liq, 1000.0, 1.2)', 'np.where(liq, s.rho_f, 1.2)').replace('np.where(liq, 1000.0 * VOL, 0.0)', 'np.where(liq, s.rho_f * VOL, 0.0)')
ns = {}
exec('import numpy as np\nimport mujoco\nfrom trapmap_local import *\nclass FSim(Sim):\n    rho_f = 1000.0\n' + run_src, ns)
FSim = ns['FSim']

ORIENT = [('x', 180), ('x', 135), ('x', 225), ('y', 135)]
WASHES = {
    'actuel':     [('x', 180, 2.4, 1.0)],
    'debit_x3':   [('x', 180, 2.4, 3.0)],
    'oriente':    [(a, d, 0.6, 1.0) for a, d in ORIENT],
    'oriente_x3': [(a, d, 0.6, 3.0) for a, d in ORIENT],
    'toux':       [(a, d, 0.1, v) for a, d in ORIENT for _ in range(3) for v in (3.0, -3.0)],
    # impulsions asymétriques : aller long, retour court (transport net vers la sortie, le retour décolle le copeau)
    'toux_asym':  [(a, d, t, v) for a, d in ORIENT for _ in range(2) for t, v in ((0.25, 3.0), (0.05, -3.0))],
    'toux_asym_x3_oriente': [(a, d, t, v) for a, d in ORIENT for _ in range(2) for t, v in ((0.25, 3.0), (0.05, -3.0))] + [(a, d, 0.3, 3.0) for a, d in ORIENT],
}
ONLY = [x for x in sys.argv[4:]]   # optionnel : noms de lavages à (re)simuler, fusionnés dans OUT
RINSE = [('x', 180, 1.0, -1.0)]          # rinçage final inversé : entre par les orifices, sort par l'entrée Ø28 vers le tamis

def surfacage(s, v_prot=0.0, air=False):
    if air: s.rho_f = 1.2
    s.run(0.6, np.eye(3), v_prot, v_prot > 0)
    s.rho_f = 1000.0
    p, inj = s.state(); entered = int(inj.sum())
    for k in np.where(~inj & ~s.out)[0]: s.park(k)
    return entered

def wash(s, steps):
    for ax, deg, secs, v in steps: s.run(secs, T.rot(ax, deg), v, True)
    s.m.opt.gravity[:] = [0, 0, -9.81]

import os
out = json.load(open(OUT)) if ONLY and os.path.exists(OUT) else dict(note='MuJoCo 4.0.1, copeaux alu 5x2x0,6 mm, champ potentiel imposé (pas de CFD), géométrie générique', chips_per_run=N * SEEDS, washes={}, air=[])
t0 = time.time()
for name, steps in WASHES.items():
    if ONLY and name not in ONLY: continue
    t = time.time(); ent = rem = rem_r = cnt = 0; dur = sum(x[2] for x in steps)
    for sd in range(SEEDS):
        s = FSim(N, 500 + sd); s.spawn()
        ent += surfacage(s)
        wash(s, steps); p, inj = s.state(); rem += int(inj.sum())
        out_before = s.out.copy()
        wash(s, RINSE); p, inj2 = s.state(); rem_r += int(inj2.sum())
        cnt += int((s.out & ~out_before).sum())
    out['washes'][name] = dict(entered=ent, remaining=rem, retention=rem / max(1, ent), wash_s=dur,
                               rinse=dict(counted=cnt, remaining=rem_r, removed_frac=(rem - rem_r) / max(1, rem)))
    print(f'{name:11s} entrés {ent}  restés {rem} ({100*rem/max(1,ent):.2f} %)  après rinçage inversé {rem_r}, comptés {cnt}  {time.time()-t:.0f}s', flush=True)
    json.dump(out, open(OUT, 'w'), indent=1)

for v in ([] if ONLY else [0.0, 2.0, 4.0, 7.0, 10.0]):
    t = time.time(); ent = 0
    for sd in range(SEEDS):
        s = FSim(N, 700 + sd); s.spawn(); ent += surfacage(s, v, air=True)
    out['air'].append(dict(v_mean_mps=v, q_air_lpm=round(v * 8 * T.np.pi * (5.5e-3) ** 2 * 60000), entered=ent, chips=N * SEEDS))
    print(f'air {v:4.1f} m/s ({out["air"][-1]["q_air_lpm"]} L/min)  entrés {ent}/{N*SEEDS}  {time.time()-t:.0f}s', flush=True)
    json.dump(out, open(OUT, 'w'), indent=1)
print('total', round(time.time() - t0), 's ok', OUT)

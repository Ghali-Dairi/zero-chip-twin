"""Balayage MuJoCo du Bouclier 2.0 : copeaux entrés en fonction de la vitesse de sortie aux orifices,
et répartition du débit entre les 8 orifices (écoulement potentiel). Sortie : server/data/bouclier_sweep.json.
Usage : python sweep_bouclier.py N_PAR_SEED SEEDS OUT.json"""
import sys, json, time, numpy as np
sys.argv = [sys.argv[0]] + sys.argv[1:]
import trapmap_local as T
N, SEEDS, OUT = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
# part du débit par orifice : vitesse moyenne dans la colonne de chaque orifice au plan de joint
sp = np.linalg.norm(T.U1, axis=-1)
share = []
for px, py in T.PORTS:
    m = T.top & (np.abs(T.X - px) < 6.5) & (np.abs(T.Y - py) < 6.5)
    share.append(float(sp[m].mean()))
share = np.array(share); share = share / share.mean()
print('part relative par orifice', share.round(3), flush=True)
VS = [0.0, 0.03, 0.06, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.6]
rows = []
for v in VS:
    t = time.time(); ent = 0; perport = np.zeros(8, int); tot = 0
    for sd in range(SEEDS):
        s = T.Sim(N, 900 + sd); s.spawn()
        s.run(0.6, np.eye(3), v, v > 0)
        p, inj = s.state(); ent += int(inj.sum()); tot += N
        for k in np.where(inj)[0]: perport[s.port[k]] += 1
    rows.append(dict(v_mps=v, chips=tot, entered=ent, frac=ent / tot, per_port=perport.tolist()))
    print(f'v={v:.2f} m/s  entrés {ent}/{tot}  {time.time()-t:.0f}s', flush=True)
json.dump(dict(port_share=share.tolist(), port_d_mm=11.0, sweep=rows,
               note='MuJoCo 4.0.1, copeaux alu 5x2x0,6 mm, 0,6 s de surfaçage, champ potentiel imposé (pas de CFD)'), open(OUT, 'w'), indent=1)
print('ok', OUT)

"""Carte des pièges avec l'orifice d'origine de chaque copeau resté (pour relier les mesures live par orifice aux zones).
Usage : python trapmap_ports.py N SEEDS OUT.json"""
import sys, json, time, numpy as np
import trapmap_local as T
N, SEEDS, OUT = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
out = dict(ports=T.PORTS.tolist(), configs=[])
for cf in [c for c in T.CONFIGS if c['id'] in ('actuel', 'debit', 'rotation')]:
    t = time.time(); pts = []; entered = 0
    for sd in range(SEEDS):
        s = T.Sim(N, 500 + sd); s.spawn()
        s.run(0.6, np.eye(3), 0, False)
        p, inj = s.state(); entered += int(inj.sum())
        for k in np.where(~inj & ~s.out)[0]: s.park(k)
        for (ax, deg, secs) in cf['seq']: s.run(secs, T.rot(ax, deg), cf['v'], True)
        p, inj = s.state()
        for k in np.where(inj)[0]: pts.append([*p[k].round(1).tolist(), int(s.port[k])])
    out['configs'].append(dict(id=cf['id'], nom=cf['nom'], chips=N * SEEDS, entres=entered, points=pts))
    print(cf['id'], 'entrés', entered, 'restés', len(pts), f'{time.time()-t:.0f}s', flush=True)
# champ de vitesse relative du lavage (pour la sévérité des zones), grille 3 mm, float16
sp = np.linalg.norm(T.U1, axis=-1).astype(np.float16)
out['speed_grid'] = dict(origin=T.org.tolist(), voxel=T.P, shape=list(sp.shape), data=sp.ravel().tolist())
json.dump(out, open(OUT, 'w'))
print('ok', OUT)

"""Carte des pièges : MuJoCo dans le volume réel du circuit d'eau (culasse générique, position d'usinage, plan de joint en haut).
Parois du circuit = voxels de 3 mm fusionnés en boîtes MuJoCo. Écoulement du lavage = écoulement potentiel (Laplace) de la sortie
d'eau vers les 8 orifices. Copeaux = boîtes 5 x 2 x 0,6 mm, contacts et culbutes résolus par MuJoCo ; traînée et poussée d'Archimède imposées."""
import mujoco, numpy as np, trimesh, json, time, sys
t0 = time.time()
P = 3.0                                    # voxel (mm)
PORTS = np.array(json.load(open('/Users/ghalidairi/48h event UIR/carte-des-pieges/cad/paths.json'))['ports'], float)   # x, y (mm), machining attitude
DECK = 128.0
fl = trimesh.load('/Users/ghalidairi/48h event UIR/carte-des-pieges/cad/fluid_full.stl')
vg = fl.voxelized(P).fill(); ins = np.asarray(vg.matrix, bool); org = np.asarray(vg.transform)[:3, 3]
pad = 2; ins = np.pad(ins, pad); org = org - pad * P
NX, NY, NZ = ins.shape
cen = lambda i, j, k: org + P * np.array([i, j, k], float)
print('voxels fluide', int(ins.sum()), ins.shape, flush=True)

# --- ouvertures : orifices du plan de joint (haut) et sortie d'eau (x max)
ii, jj, kk = np.indices(ins.shape); X = org[0] + P * ii; Y = org[1] + P * jj; Z = org[2] + P * kk
portcol = np.zeros(ins.shape, bool)
for px, py in PORTS: portcol |= (np.abs(X - px) < 6.5) & (np.abs(Y - py) < 6.5)
xmax = X[ins].max()
outlet = (X > xmax - 0.1) & ins
# --- parois : voxels non fluides voisins (26) d'un voxel fluide, sauf au-dessus des orifices et au-delà de la sortie
nb = np.zeros(ins.shape, bool)
for a in (-1, 0, 1):
    for b in (-1, 0, 1):
        for c in (-1, 0, 1):
            nb |= np.roll(np.roll(np.roll(ins, a, 0), b, 1), c, 2)
wall = nb & ~ins
wall &= ~(portcol & (Z > DECK - 4))
wall &= ~((X > xmax - 0.1) & (np.abs(Y - Y[outlet].mean()) < 16) & (np.abs(Z - Z[outlet].mean()) < 16))
# fusion des parois en rectangles (x puis y) par couche z : moins de joints entre boîtes
boxes = []
for k in range(NZ):
    lay = wall[:, :, k].copy()
    for j in range(NY):
        i = 0
        while i < NX:
            if lay[i, j]:
                s = i
                while i < NX and lay[i, j]: i += 1
                e = i - 1; j2 = j
                while j2 + 1 < NY and lay[s:e + 1, j2 + 1].all() and (s == 0 or not lay[s - 1, j2 + 1] or True): j2 += 1
                lay[s:e + 1, j:j2 + 1] = False
                boxes.append((s, e, j, j2, k))
            else: i += 1
print('boîtes de paroi', len(boxes), flush=True)

# --- écoulement potentiel : phi = 1 à la sortie d'eau (entrée du lavage), 0 aux orifices
top = ins & portcol & (Z > DECK - 4)
import scipy.sparse as sps, scipy.sparse.linalg as spl
fix1 = outlet; fix0 = top
lin = -np.ones(ins.shape, int); cells = np.argwhere(ins); lin[ins] = np.arange(len(cells))
rows, cols, vals = [], [], []; rhs = np.zeros(len(cells)); diag = np.zeros(len(cells))
fixed = (fix1 | fix0)[ins]; fval = fix1[ins].astype(float)
for d3 in ((1,0,0),(-1,0,0),(0,1,0),(0,-1,0),(0,0,1),(0,0,-1)):
    nbc = cells + np.array(d3); okk = (nbc >= 0).all(1) & (nbc < np.array(ins.shape)).all(1)
    nl = np.full(len(cells), -1); nl[okk] = lin[nbc[okk, 0], nbc[okk, 1], nbc[okk, 2]]
    has = nl >= 0
    diag += has
    rows += list(np.where(has)[0]); cols += list(nl[has])
A = sps.csr_matrix((-np.ones(len(rows)), (rows, cols)), shape=(len(cells),) * 2) + sps.diags(diag)
# lignes fixées : phi = valeur
A = A.tolil(); fi = np.where(fixed)[0]
for r in fi: A.rows[r] = [r]; A.data[r] = [1.0]
A = A.tocsr(); rhs[fi] = fval[fi]
sol = spl.spsolve(A, rhs)
phi = np.zeros(ins.shape); phi[ins] = sol
print('laplace résolu', flush=True)
# gradient avec voisins fluides seulement (pas de composante vers les parois)
g = np.zeros(ins.shape + (3,))
for ax in range(3):
    fw = np.roll(ins, -1, ax) & ins; bw = np.roll(ins, 1, ax) & ins
    dfw = (np.roll(phi, -1, ax) - phi) / P; dbw = (phi - np.roll(phi, 1, ax)) / P
    num = np.where(fw, dfw, 0) + np.where(bw, dbw, 0); den = fw.astype(float) + bw
    g[..., ax] = -np.where(den > 0, num / np.maximum(den, 1), 0)
g[~ins] = 0
sp = np.linalg.norm(g, axis=-1)
ref = sp[top].mean()                                # vitesse unitaire = vitesse moyenne aux orifices
U1 = g / ref                                        # champ pour 1 m/s en sortie d'orifice
print('vitesse relative : médiane', float(np.median(sp[ins] / ref)), ' 10e centile', float(np.percentile(sp[ins] / ref, 10)), flush=True)
np.save('/private/tmp/claude-502/-Users-ghalidairi-48h-event-UIR/2f244c19-d818-421c-956a-20c2b4fda9b3/scratchpad/sim/speed_rel.npy', (sp / ref).astype(np.float32))

def u_at(pmm):
    idx = np.clip(np.rint((pmm - org) / P).astype(int), 0, np.array(ins.shape) - 1)
    return U1[idx[:, 0], idx[:, 1], idx[:, 2]], ins[idx[:, 0], idx[:, 1], idx[:, 2]]

# --- modèle MuJoCo (m)
L, Wd, T = 5e-3, 2e-3, 6e-4
M = L * Wd * T * 2700; VOL = L * Wd * T; DT = 2e-4; CD = 1.2
def xml(n):
    gs = []
    for (a, b, j, j2, k) in boxes:
        c0 = cen(a, j, k); c1 = cen(b, j2, k); cc = (c0 + c1) / 2
        gs.append(f'<geom type="box" pos="{cc[0]/1000:.5f} {cc[1]/1000:.5f} {cc[2]/1000:.5f}" size="{(c1[0]-c0[0]+P)/2000:.5f} {(c1[1]-c0[1]+P)/2000:.5f} {P/2000:.5f}" contype="2" conaffinity="1"/>')
    gs.append('<geom type="plane" pos="0 0 -1" size="20 20 0.1" contype="2" conaffinity="1"/>')
    b = ''.join(f'<body pos="{3+i*0.02} 3 -0.99"><freejoint/><geom type="box" size="{L/2} {Wd/2} {T/2}" mass="{M}" contype="1" conaffinity="2"/></body>' for i in range(n))
    return f'<mujoco><option timestep="{DT}" integrator="implicitfast"/><default><geom solref="0.0006 1" friction="0.4 0.005 0.0001"/></default><worldbody>{"".join(gs)}{b}</worldbody></mujoco>'

def rot(ax, deg):
    a = np.radians(deg); c, s = np.cos(a), np.sin(a)
    return {'x': np.array([[1, 0, 0], [0, c, -s], [0, s, c]]), 'y': np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])}[ax]
DOWN = np.array([0, 0, -1.0])
def grav(R): return 9.81 * (R.T @ DOWN)     # gravité dans le repère de la culasse, la culasse étant tournée de R

class Sim:
    def __init__(s, n, seed):
        s.n = n; s.m = mujoco.MjModel.from_xml_string(xml(n)); s.d = mujoco.MjData(s.m)
        s.ids = np.arange(1, n + 1); s.rng = np.random.default_rng(seed); s.out = np.zeros(n, bool); s.trace = []
    def park(s, k):
        q = s.d.qpos.reshape(s.n, 7); v = s.d.qvel.reshape(s.n, 6)
        q[k, :3] = [3 + k * 0.02, 3, -0.99]; q[k, 3:] = [1, 0, 0, 0]; v[k] = 0; s.out[k] = True
    def spawn(s):
        q = s.d.qpos.reshape(s.n, 7); v = s.d.qvel.reshape(s.n, 6); r = s.rng
        k = r.integers(0, len(PORTS), s.n)
        q[:, 0] = (PORTS[k, 0] + r.uniform(-3, 3, s.n)) / 1000; q[:, 1] = (PORTS[k, 1] + r.uniform(-3, 3, s.n)) / 1000
        q[:, 2] = (DECK + 3 + np.arange(s.n) * 0.0 + r.uniform(0, 30, s.n)) / 1000
        qq = r.normal(size=(s.n, 4)); q[:, 3:] = qq / np.linalg.norm(qq, axis=1, keepdims=True)
        v[:, :2] = r.normal(0, 0.15, (s.n, 2)); v[:, 2] = -r.uniform(0.5, 2.0, s.n); v[:, 3:] = r.uniform(-40, 40, (s.n, 3))
        s.port = k
    def run(s, secs, R, vout, filled, rec=None):
        s.m.opt.gravity[:] = grav(R); gv = grav(R); gn = gv / 9.81
        steps = int(secs / DT)
        for st in range(steps):
            p = s.d.xpos[s.ids] * 1000; vel = s.d.qvel.reshape(s.n, 6)[:, :3]; nz = s.d.xmat[s.ids][:, [2, 5, 8]]
            u, inside = u_at(p); u = u * vout
            liq = inside & filled & ~s.out
            u[~liq] = 0
            rho = np.where(liq, 1000.0, 1.2)
            w = vel - u; wn = np.linalg.norm(w, axis=1) + 1e-12
            c = np.abs((nz * w).sum(1)) / wn; A = c * L * Wd + (1 - c) * 0.5 * (L + Wd) * T
            F = -(0.5 * rho * CD * A * wn)[:, None] * w
            fn = np.linalg.norm(F, axis=1) + 1e-30; cap = 0.8 * M * wn / DT; F *= np.minimum(1, cap / fn)[:, None]
            F += np.where(liq, 1000.0 * VOL, 0.0)[:, None] * (-gv)[None, :]
            F[s.out] = 0
            s.d.xfrc_applied[s.ids, :3] = F
            mujoco.mj_step(s.m, s.d)
            if st % 25 == 0:
                p = s.d.xpos[s.ids] * 1000
                gone = ~s.out & ((p[:, 2] > DECK + 2) & (vel[:, 2] > 0) & (gn[2] > 0) | (p[:, 2] < DECK - 400) | (p[:, 0] > xmax + 3) | (p[:, 2] > DECK + 60))
                # sortie par le plan de joint : au-dessus du plan de joint et s'en éloignant dans le sens opposé à la gravité, ou tombé hors de la pièce
                vz = s.d.qvel.reshape(s.n, 6)[:, 2]
                up = (p[:, 2] > DECK + 2) & ((gn[2] > 0) | ((vz > 0.05) & (p[:, 2] > DECK + 6)))
                for k in np.where(~s.out & (up | (p[:, 0] > xmax + 3)))[0]: s.park(k)
            if rec is not None and st % 100 == 0:
                rec.append(np.where(s.out[:, None], np.nan, s.d.xpos[s.ids] * 1000).round(1))
    def state(s):
        p = s.d.xpos[s.ids] * 1000
        idx = np.clip(np.rint((p - org) / P).astype(int), 0, np.array(ins.shape) - 1)
        injac = ins[idx[:, 0], idx[:, 1], idx[:, 2]] & (p[:, 2] < DECK - 1) & ~s.out
        return p, injac

CONFIGS = [
 dict(id='actuel', nom="Lavage actuel", desc="Orifices vers le bas, 1 m/s, fixe", bouclier=0, seq=[('x', 180, 2.4)], v=1.0),
 dict(id='debit', nom="Débit x3", desc="Orifices vers le bas, 3 m/s, fixe", bouclier=0, seq=[('x', 180, 2.4)], v=3.0),
 dict(id='rotation', nom="Lavage orienté", desc="Quatre orientations, 1 m/s", bouclier=0, seq=[('x', 180, 0.6), ('x', 135, 0.6), ('x', 225, 0.6), ('y', 135, 0.6)], v=1.0),
 dict(id='bouclier01', nom="Bouclier trop faible", desc="Circuit alimenté à 0,1 m/s pendant le surfaçage, puis lavage actuel", bouclier=0.1, seq=[('x', 180, 2.4)], v=1.0),
 dict(id='bouclier', nom="Bouclier pendant l'usinage", desc="Circuit alimenté à 0,5 m/s pendant le surfaçage, puis lavage actuel", bouclier=0.5, seq=[('x', 180, 2.4)], v=1.0),
]
def rotseq(ax, deg):
    if ax == 'x': return rot('x', deg)
    return rot('y', deg)

if __name__ == '__main__':
    N = int(sys.argv[1]); SEEDS = int(sys.argv[2]); RECN = 40
    OUT = sys.argv[3]; WASH = float(sys.argv[4]); ONLY = sys.argv[5].split(',') if len(sys.argv) > 5 else None
    CONFIGS[:] = [dict(c, seq=[(a, d, t * WASH) for a, d, t in c['seq']]) for c in CONFIGS if not ONLY or c['id'] in ONLY]
    out = dict(ports=PORTS.tolist(), voxel=P, origin=org.tolist(), shape=list(ins.shape), configs=[])
    for cf in CONFIGS:
        t = time.time(); entered = 0; trapped = []; pushed = 0; traces = []; perport = np.zeros(len(PORTS), int)
        for sd in range(SEEDS):
            s = Sim(N, 500 + sd); s.spawn()
            rec = [] if sd == 0 else None
            # 1) surfaçage : plan de joint en haut, copeaux qui tombent dans les orifices
            s.run(0.6, np.eye(3), cf['bouclier'], cf['bouclier'] > 0, rec)
            p, inj = s.state(); entered += int(inj.sum()); pushed += int(s.out.sum())
            for k in np.where(~inj & ~s.out)[0]: s.park(k)      # restés sur le plan de joint : partis avec l'arrosage
            # 2) lavage
            for (ax, deg, secs) in cf['seq']: s.run(secs, rotseq(ax, deg), cf['v'], True, rec)
            s.m.opt.gravity[:] = [0, 0, -9.81]
            p, inj = s.state(); trapped += p[inj].round(1).tolist()
            for k in np.where(inj)[0]: perport[s.port[k]] += 1
            if rec is not None: traces = np.array(rec)[:, :RECN, :]
        tot = N * SEEDS
        r = dict(cf, chips=tot, entres=entered, repousses=pushed, pieges=len(trapped), points=trapped, par_orifice=perport.tolist(),
                 traces=np.where(np.isnan(traces), None, traces).tolist() if len(traces) else [])
        out['configs'].append(r)
        print(f"{cf['nom']:28s} copeaux {tot}  entrés {entered}  repoussés {pushed}  restés après lavage {len(trapped)}  {time.time()-t:.0f}s", flush=True)
        json.dump(out, open(''+OUT+'', 'w'))
    print('total', round(time.time() - t0), 's')

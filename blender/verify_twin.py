"""Checks server/public/assets/twin_scene.glb against docs/INTERFACES.md §1/§6.

    Blender -b -P verify_twin.py [-- path/to/twin_scene.glb [path/to/bouclier_params.json]]

A. parses the GLB itself (node tree, TRS, raw vertex data) and checks the contract:
   required node names, Fraise origin, pin nose inside the Ø28 bore, flange on x = 171, no Draco,
   COLOR_0 on Circuit, file size;
B. re-imports it in a fresh Blender session and prints every node with its bounding box in mm (Z up).
Exit code 1 if a check fails.
"""
import bpy, json, os, struct, sys
import numpy as np
from mathutils import Matrix, Quaternion, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..'))
ARGV = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
GLB = ARGV[0] if ARGV else os.path.join(ROOT, 'server', 'public', 'assets', 'twin_scene.glb')
PARAMS = json.load(open(ARGV[1] if len(ARGV) > 1 else os.path.join(HERE, 'bouclier_params.json')))
REQUIRED = ['Culasse', 'Circuit', 'Soupapes', 'Montage', 'PionCreux', 'Flexible', 'Debitmetre',
            'CapteurPression', 'Vanne', 'BoitierESP32', 'Fraise']
OPTIONAL = [f'Buse_{i}' for i in range(1, 9)]
FAIL = []


def check(ok, msg):
    print(('  OK   ' if ok else '  FAIL ') + msg)
    if not ok:
        FAIL.append(msg)


# ---------------------------------------------------------------- A. raw glTF
raw = open(GLB, 'rb').read()
jl = struct.unpack('<I', raw[12:16])[0]
J = json.loads(raw[20:20 + jl])
o = 20 + jl; bl = struct.unpack('<I', raw[o:o + 4])[0]; BIN = raw[o + 8:o + 8 + bl]
CT = {5126: np.float32, 5125: np.uint32, 5123: np.uint16, 5121: np.uint8, 5122: np.int16, 5120: np.int8}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


def accessor(i):
    a = J['accessors'][i]; bv = J['bufferViews'][a['bufferView']]; dt = CT[a['componentType']]; nc = NC[a['type']]
    stride = bv.get('byteStride', 0); off = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    if stride and stride != nc * np.dtype(dt).itemsize:
        rows = [np.frombuffer(BIN, dt, nc, off + k * stride) for k in range(a['count'])]
        return np.array(rows)
    return np.frombuffer(BIN, dt, a['count'] * nc, off).reshape(a['count'], nc)


def local(n):
    if 'matrix' in n:
        return Matrix(np.array(n['matrix']).reshape(4, 4).T.tolist())
    t = n.get('translation', [0, 0, 0]); r = n.get('rotation', [0, 0, 0, 1]); s = n.get('scale', [1, 1, 1])
    return Matrix.Translation(t) @ Quaternion((r[3], r[0], r[1], r[2])).to_matrix().to_4x4() @ Matrix.Diagonal((*s, 1))


WORLD, PARENT = {}, {}


def walk(i, M, parent):
    n = J['nodes'][i]; W = M @ local(n); WORLD[i] = W; PARENT[i] = parent
    for c in n.get('children', []):
        walk(c, W, n.get('name'))


for r in J['scenes'][J.get('scene', 0)]['nodes']:
    walk(r, Matrix.Identity(4), None)
to_mm = lambda P: np.stack([P[:, 0], -P[:, 2], P[:, 1]], 1) * 100.0   # glTF Y-up units -> mm Z-up


def node_points(i):
    n = J['nodes'][i]
    if 'mesh' not in n:
        return None
    pts = []
    W = np.array(WORLD[i])
    for pr in J['meshes'][n['mesh']]['primitives']:
        P = accessor(pr['attributes']['POSITION']).astype(np.float64)
        P = (W[:3, :3] @ P.T).T + W[:3, 3]
        pts.append(P)
    return to_mm(np.vstack(pts))


byname = {n.get('name'): i for i, n in enumerate(J['nodes'])}
print(f'\nGLB {GLB}\n  size {len(raw) / 1e6:.2f} MB, {len(J["nodes"])} nodes, {len(J["meshes"])} meshes, '
      f'{len(J.get("materials", []))} materials, extensionsUsed={J.get("extensionsUsed", [])}')
print(f'\n{"node":24s} {"parent":18s} {"origin mm (Z up)":>24s}   {"bbox min mm":>24s}   {"bbox max mm":>24s}')
for i, n in enumerate(J['nodes']):
    org = to_mm(np.array([WORLD[i].translation]))[0]
    P = node_points(i)
    bb = ('%8.1f %8.1f %8.1f' % tuple(P.min(0)), '%8.1f %8.1f %8.1f' % tuple(P.max(0))) if P is not None else ('(empty)', '')
    print(f'{n.get("name", "?"):24s} {str(PARENT[i]):18s} {"%7.1f %7.1f %7.1f" % tuple(org):>24s}   {bb[0]:>24s}   {bb[1]:>24s}')

print('\nContract checks')
missing = [n for n in REQUIRED if n not in byname]
check(not missing, f'required nodes present ({len(REQUIRED)})' + (f' MISSING {missing}' if missing else ''))
miss_opt = [n for n in OPTIONAL if n not in byname]
check(not miss_opt, 'optional Buse_1..8 present' + (f' missing {miss_opt}' if miss_opt else ''))
check('KHR_draco_mesh_compression' not in J.get('extensionsUsed', []), 'no Draco compression')
check(len(raw) < 25e6, f'file < 25 MB ({len(raw) / 1e6:.2f} MB)')
circ = J['meshes'][J['nodes'][byname['Circuit']]['mesh']]
check(all('COLOR_0' in p['attributes'] for p in circ['primitives']), 'Circuit has COLOR_0 vertex colours')
head = node_points(byname['Culasse']); lo, hi = head.min(0), head.max(0)
check(np.allclose(lo, [-165, -95, 0], atol=1.0) and np.allclose(hi, [171, 95, 128], atol=1.0),
      f'Culasse bbox {lo.round(1)} .. {hi.round(1)} (expected -165,-95,0 .. 171,95,128)')
fo = to_mm(np.array([WORLD[byname['Fraise']].translation]))[0]
check(np.allclose(fo, [-200, 0, 128], atol=0.05), f'Fraise origin {fo.round(2)} == (-200, 0, 128)')
fp = node_points(byname['Fraise'])
check(abs(fp[:, 2].min() - 128) < 0.05 and abs(fp[:, :2].max(0) - [-137.5, 62.5]).max() < 0.6,
      f'Fraise cutting edge at deck plane z={fp[:, 2].min():.2f}, Ø{fp[:, 1].max() * 2:.1f} mm')
c = np.array(PARAMS.get('inlet_center_mm', [171, -34, 78])); R = PARAMS.get('inlet_bore_d', 28) / 2
pin = PARAMS['pin']
pp = node_points(byname['PionCreux']); r = np.hypot(pp[:, 1] - c[1], pp[:, 2] - c[2])
po = to_mm(np.array([WORLD[byname['PionCreux']].translation]))[0]
check(np.allclose(po, c, atol=0.05), f'PionCreux origin {po.round(2)} on the inlet centre {c}')
nose = pp[:, 0] < c[0] - 1e-3
check(abs(pp[:, 0].min() - (c[0] - pin['nose_len'])) < 0.05, f'nose tip at x={pp[:, 0].min():.2f} (= {c[0]} - nose_len {pin["nose_len"]})')
check(r[nose].max() <= R + 1e-3, f'nose max radius {r[nose].max():.3f} mm <= bore radius {R} mm (inside the Ø{2 * R:g} bore)')
check(abs(r[nose].max() - pin['nose_od'] / 2) < 0.05, f'nose OD {2 * r[nose].max():.2f} mm == nose_od {pin["nose_od"]}')
fl = r > R + 0.5
check(abs(pp[fl, 0].min() - c[0]) < 0.05, f'flange face at x={pp[fl, 0].min():.2f} against the head end face x={c[0]}')
jp = node_points(byname['PionCreux_Joint']); rj = np.hypot(jp[:, 1] - c[1], jp[:, 2] - c[2])
check(rj.max() <= R and jp[:, 0].max() < c[0] and jp[:, 0].min() > c[0] - pin['nose_len'],
      f'O-ring inside the bore: r {rj.min():.2f}..{rj.max():.2f} mm, x {jp[:, 0].min():.2f}..{jp[:, 0].max():.2f}')
for nm in ('PionCreux', 'Fraise', 'Montage'):
    n = J['nodes'][byname[nm]]
    check(n.get('rotation', [0, 0, 0, 1]) == [0, 0, 0, 1] and 'scale' not in n, f'{nm} node has identity rotation/scale')

# ---------------------------------------------------------------- B. fresh Blender re-import
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=GLB)
print('\nFresh Blender import (1 unit = 100 mm, Z up) -> mm')
print(f'{"object":24s} {"type":6s} {"bbox min mm":>26s}   {"bbox max mm":>26s}')
for ob in sorted(bpy.context.scene.objects, key=lambda o: o.name):
    if ob.type == 'MESH':
        P = np.array([ob.matrix_world @ v.co for v in ob.data.vertices]) * 100
        print(f'{ob.name:24s} {"mesh":6s} {"%8.1f %8.1f %8.1f" % tuple(P.min(0)):>26s}   {"%8.1f %8.1f %8.1f" % tuple(P.max(0)):>26s}')
    else:
        t = ob.matrix_world.translation * 100
        print(f'{ob.name:24s} {ob.type.lower()[:6]:6s} {"at %7.1f %7.1f %7.1f" % tuple(t):>26s}')
names = {o.name for o in bpy.context.scene.objects}
check(all(n in names for n in REQUIRED), 'all required names survive a re-import')
print('\nRESULT:', 'ALL CHECKS PASSED' if not FAIL else f'{len(FAIL)} FAILED')
if FAIL:
    sys.exit(1)

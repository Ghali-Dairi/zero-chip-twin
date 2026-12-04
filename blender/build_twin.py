"""Bouclier 2.0 digital twin: builds the machining station scene and exports it as GLB.

    Blender -b -P build_twin.py [-- --params bouclier_params.json] [--outdir DIR]

Reads every hollow-pin dimension from bouclier_params.json (rewritten by the SCADA optimizer),
imports the cylinder head from carte-des-pieges/blender/culasse_carte.glb and models the rest
(fixture, hollow pin, hose line, sensors, valve, ESP32 box, face mill) procedurally.

Frame (docs/INTERFACES.md §1): millimetres, Z up, deck at z = 128, inlet bore Ø28 at
(171, -34, 78) axis +X. Blender scene: 1 unit = 100 mm, Z up. The glTF export is Y up, 1 glTF
unit = 100 mm, same convention as culasse_carte.glb: (x, y, z)_mm = (x, -z, y)_gltf * 100.

Outputs: server/public/assets/twin_scene.glb, server/public/assets/pion_creux_coupe.glb,
blender/twin_scene.blend (procedural materials kept for render_twin.py).
"""
import bpy, bmesh, json, math, os, sys, time
import numpy as np
from mathutils import Vector, Matrix
from mathutils.geometry import tessellate_polygon

T0 = time.time()
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..'))
ARGV = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []


def arg(flag, default):
    return ARGV[ARGV.index(flag) + 1] if flag in ARGV else default


PARAMS_PATH = arg('--params', os.path.join(HERE, 'bouclier_params.json'))
SRC_GLB = os.path.normpath(os.path.join(ROOT, '..', 'carte-des-pieges', 'blender', 'culasse_carte.glb'))
ASSETS = os.path.join(ROOT, 'server', 'public', 'assets')
OUTDIR = arg('--outdir', None)                 # test builds: write all outputs to another folder
OUT_GLB = os.path.join(OUTDIR or ASSETS, 'twin_scene.glb')
OUT_COUPE_GLB = os.path.join(OUTDIR or ASSETS, 'pion_creux_coupe.glb')
OUT_BLEND = os.path.join(OUTDIR or HERE, 'twin_scene.blend')
S = 0.01                       # Blender units per mm (1 unit = 100 mm)
TAU = 2 * math.pi

PRM = json.load(open(PARAMS_PATH))
PIN = PRM['pin']
INLET = Vector(PRM.get('inlet_center_mm', [171, -34, 78]))
INLET_AXIS = Vector(PRM.get('inlet_axis', [1, 0, 0])).normalized()
INLET_R = PRM.get('inlet_bore_d', 28) / 2

PLATE_TOP = -15.0              # fixture plate top; the head sits on 15 mm rest pads (head bottom z = 0)
DECK_Z = 128.0
PORTS = [(-123, 64), (-123, -64), (-41, 64), (-41, -64), (41, 64), (41, -64), (123, 64), (123, -64)]

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version = 0      # no twin_scene.blend1 backups
scene = bpy.context.scene


def log(*a):
    print(f'[build_twin {time.time() - T0:6.1f}s]', *a, flush=True)


# ============================================================ materials
MATS = {}


def new_mat(name, base, metal=0.0, rough=0.5, coat=0.0, emis=None, estr=0.0):
    m = bpy.data.materials.new(name)
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*base, 1)
    b.inputs['Metallic'].default_value = metal
    b.inputs['Roughness'].default_value = rough
    if coat:
        b.inputs['Coat Weight'].default_value = coat
        b.inputs['Coat Roughness'].default_value = 0.08
    if emis:
        b.inputs['Emission Color'].default_value = (*emis, 1)
        b.inputs['Emission Strength'].default_value = estr
    m.diffuse_color = (*base, 1)
    m.metallic = metal
    m.roughness = rough
    MATS[name] = m
    return m


def add_relief(m, kind, scale, strength, dist=0.02, rough_var=0.0, stretch=(1, 1, 1), loc=(0, 0, 0)):
    """Procedural micro-relief for Cycles renders (removed from the glTF export, factors stay)."""
    nt = m.node_tree; b = nt.nodes['Principled BSDF']
    tc = nt.nodes.new('ShaderNodeTexCoord')
    mp = nt.nodes.new('ShaderNodeMapping')
    mp.inputs['Scale'].default_value = stretch
    mp.inputs['Location'].default_value = loc
    nt.links.new(tc.outputs['Object'], mp.inputs['Vector'])
    if kind == 'noise':
        t = nt.nodes.new('ShaderNodeTexNoise')
        t.inputs['Scale'].default_value = scale; t.inputs['Detail'].default_value = 12; t.inputs['Roughness'].default_value = 0.65
    else:                                   # concentric face-milling marks
        t = nt.nodes.new('ShaderNodeTexWave'); t.wave_type = 'RINGS'
        t.inputs['Scale'].default_value = scale; t.inputs['Distortion'].default_value = 0.4; t.inputs['Detail'].default_value = 2
    nt.links.new(mp.outputs['Vector'], t.inputs['Vector'])
    bp = nt.nodes.new('ShaderNodeBump')
    bp.inputs['Strength'].default_value = strength; bp.inputs['Distance'].default_value = dist
    nt.links.new(t.outputs['Fac'], bp.inputs['Height']); nt.links.new(bp.outputs['Normal'], b.inputs['Normal'])
    if rough_var:
        r = b.inputs['Roughness'].default_value
        mr = nt.nodes.new('ShaderNodeMapRange')
        mr.inputs['To Min'].default_value = max(0.02, r - rough_var); mr.inputs['To Max'].default_value = min(1, r + rough_var)
        nt.links.new(t.outputs['Fac'], mr.inputs['Value']); nt.links.new(mr.outputs['Result'], b.inputs['Roughness'])


M_CAST = new_mat('Culasse_Fonderie', (0.63, 0.64, 0.66), 1.0, 0.52)
add_relief(M_CAST, 'noise', 95, 0.55, rough_var=0.16)
M_DECK = new_mat('Culasse_Usinee', (0.82, 0.83, 0.84), 1.0, 0.20)
add_relief(M_DECK, 'wave', 38, 0.06, rough_var=0.05, loc=(2.2, 0, 0))
M_WATER = new_mat('Circuit_Eau', (1, 1, 1), 0.0, 0.30, coat=0.5)
M_VALVE = new_mat('Soupapes_Acier', (0.42, 0.42, 0.44), 1.0, 0.24)
M_GROUND = new_mat('Acier_Rectifie', (0.55, 0.56, 0.57), 1.0, 0.30)
add_relief(M_GROUND, 'noise', 3, 0.05, dist=0.005, rough_var=0.07, stretch=(2, 120, 120))
M_HARD = new_mat('Acier_Trempe', (0.45, 0.46, 0.47), 1.0, 0.16)
M_BLACKOX = new_mat('Acier_Bruni', (0.06, 0.06, 0.065), 0.8, 0.36)
M_INOX = new_mat('Inox', (0.66, 0.66, 0.68), 1.0, 0.18)
add_relief(M_INOX, 'noise', 4, 0.03, dist=0.004, rough_var=0.04, stretch=(1, 160, 160))
M_INOX_CUT = new_mat('Inox_Coupe', (0.86, 0.86, 0.88), 1.0, 0.34)
add_relief(M_INOX_CUT, 'noise', 900, 0.08, dist=0.004)
M_ANOD = new_mat('Anodise_Noir', (0.025, 0.025, 0.03), 0.5, 0.40)
M_HOSE = new_mat('Flexible_Caoutchouc', (0.018, 0.018, 0.02), 0.0, 0.62)
add_relief(M_HOSE, 'noise', 400, 0.15, dist=0.003)
M_FKM = new_mat('Joint_FKM', (0.20, 0.07, 0.03), 0.0, 0.45)
M_YELLOW = new_mat('Peinture_Jaune', (0.88, 0.60, 0.02), 0.0, 0.38, coat=0.3)
M_GREY = new_mat('Plastique_Gris_RAL7035', (0.59, 0.62, 0.60), 0.0, 0.50)
M_DGREY = new_mat('Plastique_Gris_Fonce', (0.07, 0.075, 0.08), 0.0, 0.42)
M_BLACK = new_mat('Plastique_Noir', (0.015, 0.015, 0.017), 0.0, 0.45)
M_RED = new_mat('Plastique_Rouge', (0.60, 0.02, 0.02), 0.0, 0.35)
M_BRASS = new_mat('Laiton', (0.78, 0.56, 0.27), 1.0, 0.26)
M_TIN = new_mat('Carbure_TiN', (0.86, 0.62, 0.22), 1.0, 0.28)
M_ALU = new_mat('Alu_Usine', (0.80, 0.81, 0.82), 1.0, 0.25)
M_SCREEN = new_mat('Ecran', (0.01, 0.02, 0.015), 0.0, 0.08, emis=(0.15, 0.95, 0.45), estr=0.0)
M_LED = new_mat('LED_Verte', (0.10, 0.90, 0.20), 0.0, 0.20, emis=(0.1, 1.0, 0.2), estr=0.0)
M_LABEL = new_mat('Etiquette', (0.85, 0.85, 0.82), 0.0, 0.40)
M_INK = new_mat('Encre', (0.02, 0.02, 0.02), 0.0, 0.50)
M_LENS = {c: new_mat(f'Voyant_{c}', col, 0.0, 0.22, emis=col, estr=0.0)
          for c, col in (('Vert', (0.05, 0.60, 0.12)), ('Orange', (0.95, 0.45, 0.02)), ('Rouge', (0.75, 0.03, 0.02)))}

# vertex-coloured water circuit (colour attribute 'Color' from culasse_carte.glb)
_nt = M_WATER.node_tree; _b = _nt.nodes['Principled BSDF']
_ca = _nt.nodes.new('ShaderNodeVertexColor'); _ca.layer_name = 'Color'
_nt.links.new(_ca.outputs['Color'], _b.inputs['Base Color'])
_nt.links.new(_ca.outputs['Color'], _b.inputs['Emission Color'])
_b.inputs['Emission Strength'].default_value = 0.35          # renders only; 0 in the GLB


# ============================================================ geometry helpers (all in mm)
class Geo:
    """Accumulates vertices/faces/material slots (mm, world frame) before becoming one object."""

    def __init__(self):
        self.v, self.f, self.m, self.mats = [], [], [], []

    def add(self, vf, mat, M=None):
        verts, faces = vf
        if mat not in self.mats:
            self.mats.append(mat)
        mi = self.mats.index(mat); o = len(self.v)
        for p in verts:
            p = Vector(p)
            self.v.append(tuple(M @ p) if M is not None else tuple(p))
        self.f += [tuple(i + o for i in fc) for fc in faces]
        self.m += [mi] * len(faces)
        return self

    def add_split(self, verts, groups, M=None):
        """One shared vertex set, several (faces, material) groups (keeps the shell closed)."""
        o = len(self.v)
        self.v += [tuple(M @ Vector(p)) if M is not None else tuple(p) for p in verts]
        for faces, mat in groups:
            if mat not in self.mats:
                self.mats.append(mat)
            mi = self.mats.index(mat)
            self.f += [tuple(i + o for i in fc) for fc in faces]; self.m += [mi] * len(faces)
        return self


def _clean(profile):
    out = []
    for p in profile:
        if not out or (abs(p[0] - out[-1][0]) > 1e-6 or abs(p[1] - out[-1][1]) > 1e-6):
            out.append((float(p[0]), float(p[1])))
    if len(out) > 2 and abs(out[0][0] - out[-1][0]) < 1e-6 and abs(out[0][1] - out[-1][1]) < 1e-6:
        out.pop()
    return out


def _frame(axis, ref=None):
    ax = Vector(axis).normalized()
    e1 = Vector(ref) if ref is not None else ax.orthogonal()
    e1 = (e1 - ax * e1.dot(ax)).normalized()
    return ax, e1, ax.cross(e1)


def revolve(profile, center, axis, segs=48, a0=0.0, a1=TAU, ref=None, phase=0.0):
    """Revolve a closed (u, r) loop (r > 0) around `axis` through `center`.
    a1 - a0 < 2π gives a sectioned part with the two profile planes capped."""
    prof = _clean(profile); c = Vector(center); ax, e1, e2 = _frame(axis, ref)
    full = abs((a1 - a0) - TAU) < 1e-9
    nring = segs if full else segs + 1; n = len(prof)
    verts = []
    for j in range(nring):
        t = a0 + (a1 - a0) * j / segs + phase
        d = e1 * math.cos(t) + e2 * math.sin(t)
        verts += [c + ax * u + d * r for (u, r) in prof]
    faces = []
    for j in range(segs):
        j2 = (j + 1) % nring
        for i in range(n):
            i2 = (i + 1) % n
            faces.append((j * n + i, j * n + i2, j2 * n + i2, j2 * n + i))
    if not full:
        for j in (0, segs):
            for t in tessellate_polygon([[verts[j * n + i] for i in range(n)]]):
                faces.append(tuple(j * n + k for k in t))
    return verts, faces


def cylinder(p0, p1, r, segs=32, r1=None, chamfer=0.0, phase=0.0):
    """Solid cylinder/frustum from p0 to p1 with n-gon caps (optional chamfer on both ends)."""
    a = Vector(p0); b = Vector(p1); ax = b - a; L = ax.length; ax, e1, e2 = _frame(ax)
    r1 = r if r1 is None else r1
    prof = [(0, r - chamfer), (chamfer, r), (L - chamfer, r1), (L, r1 - chamfer)] if chamfer > 0 else [(0, r), (L, r1)]
    n = len(prof); verts = []
    for j in range(segs):
        t = TAU * j / segs + phase; d = e1 * math.cos(t) + e2 * math.sin(t)
        verts += [a + ax * u + d * rr for (u, rr) in prof]
    faces = []
    for j in range(segs):
        j2 = (j + 1) % segs
        for i in range(n - 1):
            faces.append((j * n + i, j * n + i + 1, j2 * n + i + 1, j2 * n + i))
    faces.append(tuple(j * n for j in range(segs))[::-1])
    faces.append(tuple(j * n + n - 1 for j in range(segs)))
    return verts, faces


def bm_vf(bm):
    bm.verts.index_update()
    return [v.co.copy() for v in bm.verts], [tuple(v.index for v in f.verts) for f in bm.faces]


def box(center, size, bevel=0.0, segs=2, rot=None):
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=segs, affect='EDGES', profile=0.5, clamp_overlap=True)
    verts, faces = bm_vf(bm); bm.free()
    R = rot.to_3x3() if rot is not None else Matrix.Identity(3)
    return [Vector(center) + R @ v for v in verts], faces


def box_span(x0, x1, y0, y1, z0, z1, bevel=0.0, segs=2):
    return box(((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), (x1 - x0, y1 - y0, z1 - z0), bevel, segs)


def prism(loops, z0, z1, M=None):
    """Extrude 2D loops (first = outline, others = holes) between local z0..z1, then transform by M."""
    loops = [_clean(lp) for lp in loops]
    verts, faces, offs = [], [], []
    for lp in loops:
        o = len(verts); offs.append(o); n = len(lp)
        verts += [Vector((x, y, z0)) for x, y in lp] + [Vector((x, y, z1)) for x, y in lp]
        faces += [(o + i, o + (i + 1) % n, o + n + (i + 1) % n, o + n + i) for i in range(n)]
    flat = [(li, i) for li, lp in enumerate(loops) for i in range(len(lp))]
    for t in tessellate_polygon([[Vector((x, y, 0)) for x, y in lp] for lp in loops]):
        faces.append(tuple(offs[flat[k][0]] + flat[k][1] for k in t))
        faces.append(tuple(offs[flat[k][0]] + len(loops[flat[k][0]]) + flat[k][1] for k in t)[::-1])
    if M is not None:
        verts = [M @ v for v in verts]
    return verts, faces


def sweep(path, r_out, r_in=None, segs=24):
    """Tube along a polyline (parallel-transport frames). With r_in: hollow tube with annular ends."""
    P = [Vector(p) for p in path]; n = len(P)
    T = [((P[min(i + 1, n - 1)] - P[max(i - 1, 0)])).normalized() for i in range(n)]
    Nv = T[0].orthogonal().normalized(); frames = []
    for i in range(n):
        Nv = (Nv - T[i] * Nv.dot(T[i])).normalized()
        frames.append((Nv.copy(), T[i].cross(Nv)))
    radii = [r_out] + ([r_in] if r_in else [])
    verts = []
    for r in radii:
        for i in range(n):
            N_, B_ = frames[i]
            verts += [P[i] + (N_ * math.cos(TAU * j / segs) + B_ * math.sin(TAU * j / segs)) * r for j in range(segs)]
    idx = lambda k, i, j: k * n * segs + i * segs + (j % segs)
    faces = [(idx(k, i, j), idx(k, i, j + 1), idx(k, i + 1, j + 1), idx(k, i + 1, j))
             for k in range(len(radii)) for i in range(n - 1) for j in range(segs)]
    if r_in:
        for i in (0, n - 1):
            faces += [(idx(0, i, j), idx(0, i, j + 1), idx(1, i, j + 1), idx(1, i, j)) for j in range(segs)]
    else:
        faces += [tuple(idx(0, 0, j) for j in range(segs)), tuple(idx(0, n - 1, j) for j in range(segs))]
    return verts, faces


def bezier(p0, p1, p2, p3, n=40):
    p0, p1, p2, p3 = map(Vector, (p0, p1, p2, p3))
    return [p0 * (1 - t) ** 3 + p1 * 3 * t * (1 - t) ** 2 + p2 * 3 * t * t * (1 - t) + p3 * t ** 3
            for t in (i / (n - 1) for i in range(n))]


def catmull(points, per=10):
    P = [Vector(p) for p in points]; P = [P[0] * 2 - P[1]] + P + [P[-1] * 2 - P[-2]]; out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        for k in range(per):
            t = k / per
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3))
    out.append(P[-2]); return out


def barb_outer(u0, length, r_barb, r_root, ridges=3, land=0.28):
    """Hose-barb outer contour from the shoulder (u0) to the free end; ridges ramp down toward the end."""
    pts = [(u0, r_root + 0.15)]
    ul = u0 + land * length; pts.append((ul, r_root + 0.15)); seg = (length - (ul - u0)) / ridges
    for k in range(ridges):
        a = ul + k * seg
        pts += [(a, r_root), (a + 0.35, r_barb), (a + seg - 0.05, r_root + 0.25)]
    pts.append((u0 + length, r_root - 0.4))
    return pts


def fitting_barb(center, axis, d_barb, r_bore, length=22.0, hex_r=13.5, hex_len=8.0):
    """Hex + barb fitting (closed revolve), starting at `center` (face) going along `axis`."""
    rr = d_barb / 2; root = max(rr - 1.2, r_bore + 1.0)
    hexpart = revolve([(0, r_bore), (0, hex_r), (hex_len, hex_r), (hex_len, r_bore)], center, axis, segs=6, phase=math.pi / 6)
    barb = revolve([(hex_len, r_bore)] + barb_outer(hex_len, length, rr, root) + [(hex_len + length, r_bore)], center, axis, segs=40)
    return hexpart, barb


# ============================================================ object factory
OBJS = {}           # name -> object
ORIG = {}           # name -> world origin (mm)
COL_MAIN = bpy.data.collections.new('Jumeau'); scene.collection.children.link(COL_MAIN)
COL_COUPE = bpy.data.collections.new('Coupe'); scene.collection.children.link(COL_COUPE)


def make(name, geo, origin=(0, 0, 0), parent=None, smooth=35.0, col=None, props=None):
    o = Vector(origin)
    me = bpy.data.meshes.new(name)
    me.from_pydata([((x - o.x) * S, (y - o.y) * S, (z - o.z) * S) for x, y, z in geo.v], [], geo.f)
    for mt in geo.mats:
        me.materials.append(mt)
    me.polygons.foreach_set('material_index', geo.m)
    me.update()
    bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me); bm.free()
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    me.set_sharp_from_angle(angle=math.radians(smooth))
    ob = bpy.data.objects.new(name, me)
    (col or COL_MAIN).objects.link(ob)
    _place(ob, name, o, parent, props)
    return ob


def empty(name, origin, parent=None, props=None):
    ob = bpy.data.objects.new(name, None); ob.empty_display_type = 'PLAIN_AXES'; ob.empty_display_size = 0.08
    COL_MAIN.objects.link(ob); _place(ob, name, Vector(origin), parent, props); return ob


def _place(ob, name, o, parent, props):
    if parent is not None:
        ob.parent = parent
        ob.location = (o - ORIG[parent.name]) * S
    else:
        ob.location = o * S
    for k, v in (props or {}).items():
        ob[k] = v
    OBJS[name] = ob; ORIG[name] = o


# ============================================================ 1. cylinder head (imported)
def build_head():
    bpy.ops.import_scene.gltf(filepath=SRC_GLB)
    for name in ('Culasse', 'Circuit', 'Soupapes'):
        ob = bpy.data.objects[name]
        for c in list(ob.users_collection):
            c.objects.unlink(ob)
        COL_MAIN.objects.link(ob)
        me = ob.data
        bm = bmesh.new(); bm.from_mesh(me)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)      # glTF split vertices -> watertight mesh
        bm.to_mesh(me); bm.free()
        if 'custom_normal' in me.attributes:
            me.attributes.remove(me.attributes['custom_normal'])
        me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
        me.set_sharp_from_angle(angle=0.6)
        OBJS[name] = ob; ORIG[name] = Vector((0, 0, 0))
    head = OBJS['Culasse']; me = head.data
    lo = np.array([min(v.co[i] for v in me.vertices) for i in range(3)]) / S
    hi = np.array([max(v.co[i] for v in me.vertices) for i in range(3)]) / S
    log('Culasse bbox mm', lo.round(1), hi.round(1))
    assert abs(lo[0] + 165) < 1 and abs(hi[0] - 171) < 1 and abs(lo[2]) < 0.5 and abs(hi[2] - 128) < 0.5, 'unexpected head frame'
    # cast vs machined faces
    n = len(me.polygons)
    C = np.empty(n * 3); me.polygons.foreach_get('center', C); C = C.reshape(-1, 3) / S
    N = np.empty(n * 3); me.polygons.foreach_get('normal', N); N = N.reshape(-1, 3)
    r_in = np.hypot(C[:, 1] - INLET.y, C[:, 2] - INLET.z)
    rch = np.min(np.hypot(C[:, 0:1] - np.array([-82.0, 0.0, 82.0])[None, :], C[:, 1:2]), axis=1)
    mach = ((N[:, 2] > 0.95) & (C[:, 2] > DECK_Z - 0.1)) | ((N[:, 2] < -0.95) & (C[:, 2] < 0.1)) \
        | ((N[:, 0] > 0.95) & (C[:, 0] > 170.9)) | ((C[:, 0] > 149) & (np.abs(r_in - INLET_R) < 0.4)) \
        | ((C[:, 2] > 113.5) & (rch < 37.6))
    for y in (-40.0, 40.0):
        mach |= (np.abs(np.hypot(C[:, 1] - y, C[:, 2]) - 13) < 0.4) & (C[:, 2] < 13.5)
    me.materials.clear(); me.materials.append(M_CAST); me.materials.append(M_DECK)
    me.polygons.foreach_set('material_index', mach.astype(np.int32))
    log('Culasse faces', n, 'machined', int(mach.sum()))
    # water circuit: its inlet stub ends at the pin nose tip (the docked nose occupies the outer part of the bore)
    circ = OBJS['Circuit'].data
    co = np.empty(len(circ.vertices) * 3); circ.vertices.foreach_get('co', co); co = co.reshape(-1, 3) / S
    r = np.hypot(co[:, 1] - INLET.y, co[:, 2] - INLET.z)
    stub = (co[:, 0] > INLET.x - 0.01) & (r < INLET_R + 0.05)
    x_tip = max(INLET.x - PIN['nose_len'], 151.0)
    co[stub, 0] = x_tip
    circ.vertices.foreach_set('co', (co * S).ravel()); circ.update()
    circ.materials.clear(); circ.materials.append(M_WATER)
    log('Circuit stub vertices moved to nose tip x =', x_tip, '(', int(stub.sum()), 'verts)')
    sv = OBJS['Soupapes'].data; sv.materials.clear(); sv.materials.append(M_VALVE)
    for nm in ('Culasse', 'Circuit', 'Soupapes'):
        m = bpy.data.materials.get(nm)
        if m is not None and m.users == 0:
            bpy.data.materials.remove(m)
    head['role'] = 'cylinder head, machining attitude, deck z=128 mm'
    OBJS['Circuit']['role'] = 'water jacket volume, vertex colours = wash speed (red slow, blue fast)'


# ============================================================ 2. hollow locating pin (Bouclier 2.0)
def pin_geometry():
    """(u, r) profile, u along +X from the head end face (u=0 at x=171); nose at u<0 inside the bore."""
    p = PIN
    rn = p['nose_od'] / 2; L = p['nose_len']; rb = p['bore_d'] / 2; cs = p['oring_cs']
    rf = p['flange_d'] / 2; tf = p['flange_t']; rbody = p['body_d'] / 2; lb = p['body_len']
    rbarb = p['barb_d'] / 2; lbarb = p['barb_len']
    ch = max(0.2, min(p['chamfer'], rn - rb - 0.8, L * 0.3))
    gw = 1.4 * cs                                   # gland width (AS568-style radial gland)
    g_bot = max(INLET_R - 0.8 * cs, rb + 1.0)       # gland bottom radius: ~20 % squeeze against the Ø28 bore
    gc = -L + p['oring_groove_from_tip']
    gc = min(max(gc, -L + ch + gw / 2 + 0.4), -gw / 2 - 1.2)
    root = max(rbarb - 1.25, rb + 1.0)
    outer = [(-L, rb + 0.5), (-L, rn - ch), (-L + ch, rn),
             (gc - gw / 2, rn), (gc - gw / 2, g_bot), (gc + gw / 2, g_bot), (gc + gw / 2, rn),
             (-0.8, rn), (-0.8, rn - 0.45), (0, rn - 0.45),
             (0, rf - 1.0), (1.0, rf), (tf - 1.0, rf), (tf, rf - 1.0),
             (tf, rbody), (tf + lb - 1.0, rbody), (tf + lb, rbody - 1.0), (tf + lb, root + 0.15)]
    outer += barb_outer(tf + lb, lbarb, rbarb, root)[1:]
    u_end = tf + lb + lbarb
    prof = outer + [(u_end, rb + 0.5), (u_end - 0.5, rb), (-L + 0.5, rb)]
    # squeezed O-ring: superellipse section filling the gland radially, bulging axially
    r_out = INLET_R - 0.02; ar = (r_out - g_bot) / 2; au = min(gw / 2 - 0.12, cs * 0.6); rc = g_bot + ar
    ring = []
    for k in range(28):
        t = TAU * k / 28; c, s = math.cos(t), math.sin(t)
        ring.append((gc + au * math.copysign(abs(c) ** 0.8, c), rc + ar * math.copysign(abs(s) ** 0.8, s)))
    info = dict(groove_center_u=gc, groove_w=gw, groove_bottom_r=g_bot, u_end=u_end, chamfer=ch, oring_rc=rc)
    return prof, ring, info


def build_pin():
    prof, ring, info = pin_geometry()
    o = INLET
    props = {'role': 'Bouclier 2.0 hollow locating pin, nose docked in the Ø28 inlet, axis +X',
             'origin_mm_zup': list(o), 'params_json': json.dumps(PIN)}
    pin = make('PionCreux', Geo().add(revolve(prof, o, INLET_AXIS, segs=96, ref=(0, 1, 0)), M_INOX), o, props=props)
    make('PionCreux_Joint', Geo().add(revolve(ring, o, INLET_AXIS, segs=96, ref=(0, 1, 0)), M_FKM), o, parent=pin,
         props={'role': 'O-ring (FKM), cs %.2f mm' % PIN['oring_cs']})
    # section variant: half kept on +Y of the axis, cut plane y = inlet y (faces -Y)
    g = Geo()
    vf = revolve(prof, o, INLET_AXIS, segs=48, a0=-math.pi / 2, a1=math.pi / 2, ref=(0, 1, 0))
    nf_side = 48 * len(_clean(prof))
    g.add_split(vf[0], [(vf[1][:nf_side], M_INOX), (vf[1][nf_side:], M_INOX_CUT)])
    cut = make('PionCreux_Coupe', g, o, col=COL_COUPE, props={'role': 'section view of PionCreux (cut plane y=inlet y)'})
    gj = Geo().add(revolve(ring, o, INLET_AXIS, segs=48, a0=-math.pi / 2, a1=math.pi / 2, ref=(0, 1, 0)), M_FKM)
    make('PionCreux_Coupe_Joint', gj, o, parent=cut, col=COL_COUPE)
    cut.hide_render = True; OBJS['PionCreux_Coupe_Joint'].hide_render = True
    log('PionCreux', {k: round(v, 2) for k, v in info.items()})
    return info


# ============================================================ 3. fixture (Montage)
def build_montage(info):
    g = Geo()
    g.add(box_span(-290, 580, -230, 230, PLATE_TOP - 40, PLATE_TOP, bevel=3, segs=2), M_GROUND)
    # rest pads under the bottom rail (head bottom z = 0)
    for x in (-145, 145):
        for y in (-89, 89):
            g.add(cylinder((x, y, PLATE_TOP), (x, y, -9), 16, 32, chamfer=0.8), M_GROUND)
            g.add(cylinder((x, y, -9), (x, y, 0), 9, 32, chamfer=0.6), M_HARD)
    # locating pins in two diagonal bolt counterbores (Ø21): round pin + diamond pin
    g.add(cylinder((-123, 46, PLATE_TOP), (-123, 46, -7), 16, 32, chamfer=0.8), M_GROUND)
    g.add(cylinder((-123, 46, -7), (-123, 46, 14), 10.45, 40, chamfer=1.8), M_HARD)
    g.add(cylinder((123, -46, PLATE_TOP), (123, -46, -7), 16, 32, chamfer=0.8), M_GROUND)
    dia = [(10.45 * math.cos(a), 10.45 * math.sin(a)) for a in np.linspace(-0.6, 0.6, 10)] + \
          [(10.45 * math.cos(a), 10.45 * math.sin(a)) for a in np.linspace(math.pi - 0.6, math.pi + 0.6, 10)]
    g.add(prism([dia], -7, 14, Matrix.Translation((123, -46, 0))), M_HARD)
    # plate fixing screws (socket heads) and lifting holes
    for x, y in ((-270, -212), (-270, 212), (566, -120), (566, 120)):
        g.add(cylinder((x, y, PLATE_TOP), (x, y, PLATE_TOP + 9), 9, 24, chamfer=0.8), M_BLACKOX)
    mont = make('Montage', g, (0, 0, 0), props={'role': 'fixture base plate (top z=-15 mm), rest pads, locating pins'})

    # --- swing clamps (side-acting), arms on the side walls, deck left free
    k = 0
    for side in (-1, 1):
        for x in (-125, 125):
            k += 1
            ya = side * 143.0
            gb = Geo()
            gb.add(box_span(x - 32, x + 32, ya - 32, ya + 32, PLATE_TOP, 5, bevel=1.5), M_GROUND)
            gb.add(box_span(x - 29, x + 29, ya - 29, ya + 29, 5, 17, bevel=2.5), M_YELLOW)
            gb.add(cylinder((x, ya, 17), (x, ya, 62), 23, 48, chamfer=1.5), M_YELLOW)
            gb.add(cylinder((x, ya, 62), (x, ya, 67), 20, 48, chamfer=0.8), M_BLACKOX)
            for dx in (-21, 21):
                for dy in (-21, 21):
                    gb.add(cylinder((x + dx, ya + dy, 17), (x + dx, ya + dy, 22), 4.5, 16, chamfer=0.5), M_BLACKOX)
            gb.add(cylinder((x + 29, ya, 30), (x + 38, ya, 30), 6, 6, phase=math.pi / 6), M_BRASS)     # hydraulic port
            clamp = make(f'Bride_{k}', gb, (x, ya, PLATE_TOP), parent=mont,
                         props={'role': 'hydraulic swing clamp body'})
            ga = Geo(); s = -side          # local direction toward the head
            ga.add(cylinder((x, ya, 67), (x, ya, 80), 10, 32), M_INOX)
            ga.add(cylinder((x, ya, 80), (x, ya, 102), 17, 40, chamfer=1.0), M_BLACKOX)
            ga.add(box(((x, ya + s * 19.5, 91)), (24, 39, 20), bevel=1.5), M_BLACKOX)
            ga.add(box(((x, ya + s * 32, 76)), (24, 14, 52), bevel=1.5), M_BLACKOX)
            ga.add(cylinder((x, ya + s * 39, 62), (x, ya + s * 44, 62), 5, 16), M_GROUND)
            ga.add(cylinder((x, ya + s * 39, 62), (x, ya + s * 42.5, 62), 8, 6, phase=math.pi / 6), M_GROUND)
            ga.add(cylinder((x, ya + s * 44, 62), (x, ya + s * 48, 62), 9, 32, chamfer=0.6), M_HARD)
            make(f'Bride_{k}_Bras', ga, (x, ya, 80), parent=clamp,
                 props={'role': 'swing arm, rotates about the clamp axis (glTF local Y)'})

    # --- pin bracket on the x = 171 side
    tf, lb, rbody = PIN['flange_t'], PIN['body_len'], PIN['body_d'] / 2
    tb = max(8.0, min(16.0, lb - 10.0))
    xb = INLET.x + tf + min(6.0, max(1.0, lb - tb - 4.0))
    ro, rh = rbody + 12.0, rbody + 0.3
    zb = PLATE_TOP + 12 - INLET.z
    outline = [(ro * math.cos(a), ro * math.sin(a)) for a in np.linspace(0, math.pi, 25)] + [(-ro, zb), (ro, zb)]
    hole = [(rh * math.cos(a), rh * math.sin(a)) for a in np.linspace(0, TAU, 48, endpoint=False)]
    Mup = Matrix(((0, 0, 1, xb), (1, 0, 0, INLET.y), (0, 1, 0, INLET.z), (0, 0, 0, 1)))
    gs = Geo()
    gs.add(prism([outline, hole], 0, tb, Mup), M_ANOD)
    gs.add(box_span(xb - 10, xb + tb + 34, INLET.y - 38, INLET.y + 38, PLATE_TOP, PLATE_TOP + 12, bevel=1.5), M_ANOD)
    Mg = lambda y0: Matrix(((1, 0, 0, 0), (0, 0, 1, y0), (0, 1, 0, 0), (0, 0, 0, 1)))
    tri = [(xb + tb - 0.5, PLATE_TOP + 11.5), (xb + tb + 30, PLATE_TOP + 11.5), (xb + tb - 0.5, INLET.z - ro * 0.55)]
    for dy in (-ro + 6, ro - 14):
        gs.add(prism([tri], INLET.y + dy, INLET.y + dy + 8, Mg(0)), M_ANOD)
    for dy in (-27, 27):
        gs.add(cylinder((xb + tb + 22, INLET.y + dy, PLATE_TOP + 12), (xb + tb + 22, INLET.y + dy, PLATE_TOP + 18), 5, 20, chamfer=0.5), M_BLACKOX)
    gs.add(cylinder((xb + tb / 2, INLET.y, INLET.z + ro - 2), (xb + tb / 2, INLET.y, INLET.z + ro + 4), 5, 20, chamfer=0.5), M_BLACKOX)
    make('SupportPion', gs, (xb + tb / 2, INLET.y, PLATE_TOP), parent=mont, props={'role': 'pin bracket (collar around the pin body)'})

    # --- machine-coolant manifold (feeds the flowmeter), spare outlets with ball valves, gauge
    gm = Geo(); X0 = 515.0; zc = 25.0
    gm.add(box_span(X0, X0 + 40, -205, 45, zc - 20, zc + 20, bevel=2), M_ALU)
    for y in (-180, 20):
        gm.add(box_span(X0 + 2, X0 + 38, y - 15, y + 15, PLATE_TOP, zc - 20, bevel=1), M_GROUND)
    for y in (-60, 0):
        gm.add(cylinder((X0, y, zc), (X0 - 10, y, zc), 12, 6, phase=math.pi / 6), M_BRASS)
        gm.add(cylinder((X0 - 10, y, zc), (X0 - 26, y, zc), 13, 32, chamfer=1), M_BRASS)
        gm.add(cylinder((X0 - 26, y, zc), (X0 - 36, y, zc), 9, 6, phase=math.pi / 6), M_BRASS)
        gm.add(cylinder((X0 - 18, y, zc + 12), (X0 - 18, y, zc + 19), 4, 16), M_INOX)
        gm.add(box((X0 - 18, y + 18, zc + 21), (8, 46, 5), bevel=1.2), M_RED)
    gm.add(cylinder((X0 + 20, -205, zc), (X0 + 20, -213, zc), 12, 6, phase=math.pi / 6), M_BRASS)
    gm.add(cylinder((X0 + 40, 20, zc), (X0 + 52, 20, zc), 12, 6, phase=math.pi / 6), M_BRASS)
    gm.add(cylinder((X0 + 52, 20, zc), (X0 + 62, 20, zc), 15, 32, chamfer=1.5), M_INOX)        # quick coupling (machine coolant in)
    gm.add(cylinder((X0 + 20, -20, zc + 20), (X0 + 20, -20, zc + 32), 5, 6), M_BRASS)
    gm.add(cylinder((X0 + 20, -20, zc + 32), (X0 + 20, -20, zc + 46), 25, 48, chamfer=1.5), M_INOX)  # pressure gauge
    gm.add(cylinder((X0 + 20, -20, zc + 46), (X0 + 20, -20, zc + 46.6), 22.5, 48), M_LABEL)
    gm.add(box((X0 + 20 + 7, -20 + 7, zc + 46.9), (16, 1.6, 0.6), rot=Matrix.Rotation(math.radians(45), 4, 'Z')), M_RED)
    make('Collecteur', gm, (X0 + 20, -80, zc), parent=mont, props={'role': 'machine coolant manifold (supply)'})
    return xb, tb


# ============================================================ 4. hose line: tee + pressure sensor, hose, valve, flowmeter
def build_line(info):
    rb = PIN['bore_d'] / 2; d_barb = PIN['barb_d']
    hose_od = d_barb + 9.0; hose_id = d_barb - 1.0
    u_end = info['u_end']; x_barb0 = INLET.x + PIN['flange_t'] + PIN['body_len']; x_barb1 = INLET.x + u_end
    y0, z0 = INLET.y, INLET.z
    xt = min(x_barb1 + 80.0, 360.0)                      # tee centre (pressure sensor), near the pin
    # --- CapteurPression: inline tee with the 4-20 mA transducer on top
    gt = Geo()
    gt.add(cylinder((xt - 17, y0, z0), (xt + 17, y0, z0), 15, 40, chamfer=1.2), M_INOX)
    gt.add(cylinder((xt, y0, z0), (xt, y0, z0 + 15), 13, 40), M_INOX)
    for sgn in (-1, 1):
        hx, bb = fitting_barb((xt + sgn * 17, y0, z0), (sgn, 0, 0), d_barb, rb * 0.8)
        gt.add(hx, M_INOX).add(bb, M_INOX)
    gt.add(cylinder((xt, y0, z0 + 15), (xt, y0, z0 + 25), 13.5, 6, phase=math.pi / 6), M_INOX)
    gt.add(cylinder((xt, y0, z0 + 25), (xt, y0, z0 + 76), 11, 48, chamfer=1.0), M_INOX)
    gt.add(cylinder((xt, y0, z0 + 52), (xt, y0, z0 + 54), 11.4, 48), M_DGREY)
    gt.add(cylinder((xt, y0, z0 + 76), (xt, y0, z0 + 92), 8.5, 24, chamfer=0.8), M_BLACK)          # M12 connector
    sens_top = Vector((xt, y0, z0 + 92))
    make('CapteurPression', gt, (xt, y0, z0), props={'role': 'pressure transducer 0-10 bar 4-20 mA on inline tee'})

    # --- valve block (Vanne) and flowmeter (Debitmetre), chain along +X to the manifold
    V = Vector((420.0, -140.0, 25.0))
    gv = Geo()
    gv.add(box(V, (50, 60, 50), bevel=2.0), M_BRASS)
    gv.add(box_span(V.x - 35, V.x + 35, V.y - 35, V.y + 35, PLATE_TOP, 0, bevel=1.5), M_ANOD)
    for dx in (-27, 27):
        for dy in (-27, 27):
            gv.add(cylinder((V.x + dx, V.y + dy, 0), (V.x + dx, V.y + dy, 5), 4, 16, chamfer=0.4), M_BLACKOX)
    hx, bb = fitting_barb((V.x, V.y + 30, V.z), (0, 1, 0), d_barb, rb * 0.8)     # outlet (to hose) on +Y face
    gv.add(hx, M_BRASS).add(bb, M_BRASS)
    gv.add(cylinder((V.x + 25, V.y, V.z), (V.x + 35, V.y, V.z), 15, 6, phase=math.pi / 6), M_BRASS)   # inlet nipple
    gv.add(box((V.x, V.y, 54), (40, 40, 8), bevel=1.0), M_GROUND)
    gv.add(cylinder((V.x, V.y, 58), (V.x, V.y, 116), 23, 48, chamfer=2.0), M_BLACK)               # proportional solenoid
    for zr in (66, 108):
        gv.add(cylinder((V.x, V.y, zr), (V.x, V.y, zr + 2), 23.6, 48), M_DGREY)
    gv.add(cylinder((V.x, V.y, 116), (V.x, V.y, 124), 10, 6, phase=math.pi / 6), M_GROUND)
    gv.add(box((V.x, V.y + 31, 90), (30, 18, 34), bevel=2.0), M_DGREY)                           # DIN connector
    gv.add(cylinder((V.x, V.y + 40, 90), (V.x, V.y + 48, 90), 6, 24, chamfer=0.6), M_BLACK)
    make('Vanne', gv, V, props={'role': 'proportional valve 0-10 V (flow control), outlet +Y to hose'})
    valve_cable = Vector((V.x, V.y + 48, 90))

    F = Vector((V.x + 65.0, V.y, V.z))
    gf = Geo()
    gf.add(cylinder((F.x - 30, F.y, F.z), (F.x - 20, F.y, F.z), 16, 6, phase=math.pi / 6), M_INOX)
    gf.add(cylinder((F.x + 20, F.y, F.z), (F.x + 30, F.y, F.z), 16, 6, phase=math.pi / 6), M_INOX)
    gf.add(cylinder((F.x - 20, F.y, F.z), (F.x + 20, F.y, F.z), 18, 48, chamfer=1.5), M_INOX)
    gf.add(cylinder((F.x, F.y, F.z + 14), (F.x, F.y, F.z + 27), 10, 32), M_INOX)
    gf.add(box((F.x, F.y, F.z + 45), (46, 40, 36), bevel=5.0, segs=3), M_DGREY)
    gf.add(box((F.x, F.y - 20.2, F.z + 47), (32, 1.0, 20), bevel=0.4), M_SCREEN)                  # display, faces -Y
    gf.add(cylinder((F.x, F.y + 20, F.z + 45), (F.x, F.y + 32, F.z + 45), 7, 24, chamfer=0.6), M_BLACK)
    make('Debitmetre', gf, F, props={'role': 'flowmeter 1-30 L/min (pulse output) between manifold and valve'})
    flow_cable = Vector((F.x, F.y + 32, F.z + 45))

    # --- Flexible: hose A (pin barb -> tee), hose B (tee -> valve outlet), worm-drive clamps
    gh = Geo(); r_o, r_i = hose_od / 2, hose_id / 2
    pa = [Vector((x, y0, z0)) for x in np.linspace(x_barb0 + 4, xt - 17 - 8 - 3, 12)]
    gh.add(sweep(pa, r_o, r_i, 40), M_HOSE)
    b0 = Vector((xt + 17 + 8 + 3, y0, z0)); b1 = Vector((xt + 50, y0, z0))
    v_end = Vector((V.x, V.y + 30 + 8 + 3, V.z)); v_in = Vector((V.x, V.y + 30 + 8 + 30, V.z))
    pb = [b0] + bezier(b1, b1 + Vector((42, 0, 0)), v_in + Vector((0, 38, 0)), v_in, 48) + [v_end]
    gh.add(sweep(pb, r_o, r_i, 40), M_HOSE)
    for c, d in ((Vector((x_barb0 + 10, y0, z0)), Vector((1, 0, 0))), (Vector((xt - 17 - 8 - 10, y0, z0)), Vector((1, 0, 0))),
                 (Vector((xt + 17 + 8 + 10, y0, z0)), Vector((1, 0, 0))), (v_end + Vector((0, 8, 0)), Vector((0, 1, 0)))):
        gh.add(revolve([(-4.5, r_o - 0.2), (4.5, r_o - 0.2), (4.5, r_o + 1.0), (-4.5, r_o + 1.0)], c, d, segs=48), M_INOX)
        ax, e1, e2 = _frame(d, (0, 0, 1))
        gh.add(box(c + e1 * (r_o + 3.5), (9, 9, 9) if d.x else (9, 9, 9), bevel=0.8,
                   rot=Matrix((ax, e1, e2)).transposed().to_4x4()), M_INOX)
    make('Flexible', gh, (x_barb1, y0, z0), props={'role': 'coolant hose ID %.0f mm, pin barb -> tee -> valve' % hose_id})
    return dict(sens_top=sens_top, valve_cable=valve_cable, flow_cable=flow_cable)


# ============================================================ 5. ESP32 control box, stack light, cables
def text_geo(body, size, M):
    cu = bpy.data.curves.new('txt', 'FONT'); cu.body = body; cu.size = size; cu.align_x = 'CENTER'; cu.align_y = 'CENTER'
    cu.extrude = 0.25
    ob = bpy.data.objects.new('txt', cu); scene.collection.objects.link(ob)
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    vf = ([M @ v.co for v in me.vertices], [tuple(p.vertices) for p in me.polygons])
    bpy.data.objects.remove(ob); bpy.data.curves.remove(cu); bpy.data.meshes.remove(me)
    return vf


def build_esp32(ends):
    B = Vector((450.0, 150.0, PLATE_TOP))
    g = Geo()
    g.add(box_span(B.x - 70, B.x + 70, B.y - 55, B.y + 55, PLATE_TOP, PLATE_TOP + 3, bevel=0.8), M_GROUND)   # mounting plate
    g.add(box_span(B.x - 60, B.x + 60, B.y - 45, B.y + 45, PLATE_TOP + 3, 31, bevel=4.0, segs=3), M_GREY)
    g.add(box_span(B.x - 58.5, B.x + 58.5, B.y - 43.5, B.y + 43.5, 31, 32.2), M_BLACK)                       # gasket
    g.add(box_span(B.x - 61, B.x + 61, B.y - 46, B.y + 46, 32.2, 46, bevel=5.0, segs=3), M_GREY)            # lid
    for dx in (-52, 52):
        for dy in (-38, 38):
            g.add(cylinder((B.x + dx, B.y + dy, 46), (B.x + dx, B.y + dy, 47.4), 3.6, 20, chamfer=0.5), M_INOX)
    g.add(box((B.x - 8, B.y - 4, 46.4), (74, 30, 0.8), bevel=0.3), M_LABEL)
    g.add(text_geo('BOUCLIER 2.0', 8.0, Matrix.Translation((B.x - 8, B.y + 2, 46.8))), M_INK)
    g.add(text_geo('ESP32  MQTT / Modbus', 4.2, Matrix.Translation((B.x - 8, B.y - 11, 46.8))), M_INK)
    g.add(cylinder((B.x + 44, B.y - 4, 46), (B.x + 44, B.y - 4, 48.5), 2.6, 16, chamfer=0.4), M_LED)
    g.add(cylinder((B.x + 44, B.y + 30, 46), (B.x + 44, B.y + 30, 56), 4.5, 6, phase=math.pi / 6), M_INOX)    # antenna
    g.add(cylinder((B.x + 44, B.y + 30, 56), (B.x + 44, B.y + 30, 104), 3.2, 20, chamfer=1.5), M_BLACK)
    glands = []
    for gx in (B.x - 40, B.x - 13, B.x + 14):
        p = Vector((gx, B.y - 45, 10.0))
        g.add(cylinder(p, p + Vector((0, -7, 0)), 9.5, 6, phase=math.pi / 6), M_BLACK)
        g.add(cylinder(p + Vector((0, -7, 0)), p + Vector((0, -15, 0)), 7.8, 24, r1=5.5, chamfer=0.5), M_BLACK)
        glands.append(p + Vector((0, -15, 0)))
    p = Vector((B.x + 60, B.y + 25, 10.0))
    g.add(cylinder(p, p + Vector((7, 0, 0)), 9.5, 6, phase=math.pi / 6), M_BLACK)
    g.add(cylinder(p + Vector((7, 0, 0)), p + Vector((15, 0, 0)), 7.8, 24, r1=5.5, chamfer=0.5), M_BLACK)
    glands.append(p + Vector((15, 0, 0)))
    box_ob = make('BoitierESP32', g, B, props={'role': 'ESP32 control box IP65 (RAL 7035), cable glands'})

    # stack light on the fixture corner
    L = Vector((550.0, 200.0, PLATE_TOP))
    gl = Geo()
    gl.add(cylinder(L, L + Vector((0, 0, 10)), 26, 48, chamfer=1.5), M_BLACK)
    gl.add(cylinder(L + Vector((0, 0, 10)), L + Vector((0, 0, 130)), 10, 32), M_ALU)
    zz = PLATE_TOP + 130
    gl.add(cylinder((L.x, L.y, zz), (L.x, L.y, zz + 7), 25, 48, chamfer=1.0), M_DGREY)
    zz += 7; lens_z = []
    for c in ('Vert', 'Orange', 'Rouge'):
        lens_z.append((c, zz)); zz += 34
        gl.add(cylinder((L.x, L.y, zz), (L.x, L.y, zz + 3), 25, 48), M_DGREY); zz += 3
    gl.add(cylinder((L.x, L.y, zz), (L.x, L.y, zz + 10), 25, 48, r1=18, chamfer=1.5), M_DGREY)
    col = make('ColonneLumineuse', gl, L, parent=box_ob, props={'role': 'stack light G/A/R (children Voyant_*)'})
    for c, z in lens_z:
        gc_ = Geo().add(cylinder((L.x, L.y, z), (L.x, L.y, z + 34), 24, 48), M_LENS[c])
        make(f'Voyant_{c}', gc_, (L.x, L.y, z + 17), parent=col,
             props={'role': f'stack light lens {c} (own material Voyant_{c}: set emissive to light it)'})

    # cables (Ø6, black) from the glands to the devices
    zc = PLATE_TOP + 3.2
    st, vc, fc = ends['sens_top'], ends['valve_cable'], ends['flow_cable']
    paths = [
        [glands[0], glands[0] + Vector((0, -14, 0)), Vector((glands[0].x - 10, 70, zc)), Vector((360, 20, zc)),
         Vector((st.x + 30, st.y + 32, zc)), Vector((st.x + 34, st.y + 30, 60)), Vector((st.x + 20, st.y + 22, st.z + 30)),
         st + Vector((0, 0, 22)), st],
        [glands[1], glands[1] + Vector((0, -14, 0)), Vector((glands[1].x, 60, zc)), Vector((vc.x + 35, -20, zc)),
         Vector((vc.x + 32, vc.y + 17, 30)), Vector((vc.x + 20, vc.y + 3, 85)), vc + Vector((0, 10, 4)), vc],
        [glands[2], glands[2] + Vector((0, -14, 0)), Vector((glands[2].x + 2, 60, zc)), Vector((fc.x + 4, fc.y + 70, zc)),
         Vector((fc.x + 2, fc.y + 26, fc.z - 8)), fc + Vector((0, 10, 0)), fc],
        [glands[3], glands[3] + Vector((12, 0, 0)), Vector((L.x - 10, glands[3].y + 2, zc)),
         Vector((L.x - 18, L.y - 14, zc)), Vector((L.x - 24, L.y - 4, PLATE_TOP + 5))],
    ]
    gcab = Geo()
    for pth in paths:
        pts = [Vector((q.x, q.y, max(q.z, PLATE_TOP + 3.05))) for q in catmull(pth, 10)]   # no spline dip into the plate
        gcab.add(sweep(pts, 3.0, None, 16), M_BLACK)
    make('Cables', gcab, B, parent=box_ob, props={'role': 'sensor/actuator cables'})


# ============================================================ 6. face mill (Fraise)
def build_fraise():
    O = Vector((-200.0, 0.0, DECK_Z))
    g = Geo(); N = 8; R_body = 54.0; d_n = 14.0; w_n = 0.30
    pts = []
    for k in range(N):
        phi = TAU * k / N; phn = TAU * (k + 1) / N
        pts += [(R_body * math.cos(t), R_body * math.sin(t)) for t in np.linspace(phi, phn - w_n, 9)]
        for rr, tt in ((R_body - 0.55 * d_n, phn - 0.8 * w_n), (R_body - d_n, phn - 0.45 * w_n), (R_body - d_n, phn)):
            pts.append((rr * math.cos(tt), rr * math.sin(tt)))
    g.add(prism([pts], 3, 40, Matrix.Translation(O)), M_BLACKOX)
    g.add(revolve([(40, 12), (40, 52), (50, 43), (62, 41), (62, 12)], O, (0, 0, 1), segs=64), M_BLACKOX)
    h = 12.7 / math.sqrt(2); rc = 62.5 - h
    for k in range(N):
        phi = TAU * k / N
        rad = Vector((math.cos(phi), math.sin(phi), 0)); tan = Vector((-math.sin(phi), math.cos(phi), 0)); up = Vector((0, 0, 1))
        corners = [(rc, 0.0), (rc + h, h), (rc, 2 * h), (rc - h, h)]
        verts = [O + rad * r + up * z + tan * s for s in (-0.15, -4.9) for (r, z) in corners]
        faces = [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)]
        g.add((verts, faces), M_TIN)
        c = O + rad * rc + up * h
        g.add(cylinder(c - tan * 4.9, c - tan * 6.2, 3.0, 16), M_BLACKOX)
    hold = [(62, 6), (62, 25), (80, 25), (82, 31.75), (86, 31.75), (90, 28.5), (94, 31.75), (98, 31.75), (100, 27),
            (100, 22.2), (170, 12.5), (170, 9.5), (176, 9.5), (176, 7), (184, 7), (186, 9), (192, 9), (192, 6)]
    g.add(revolve(hold, O, (0, 0, 1), segs=64), M_GROUND)
    make('Fraise', g, O, props={'role': 'face mill Ø125, 8 inserts; origin on spindle axis at deck plane; '
                                        'dashboard translates along X (-200..200 mm) and may spin about local Y',
                                'diametre_mm': 125.0, 'origin_mm_zup': [-200.0, 0.0, DECK_Z]})


# ============================================================ export helpers
def strip_for_gltf():
    """Keep only factor values the glTF exporter understands (procedural relief/emission are render-only)."""
    for m in bpy.data.materials:
        if not m.node_tree:
            continue
        b = m.node_tree.nodes.get('Principled BSDF')
        if b is None:
            continue
        for l in list(m.node_tree.links):
            if l.to_node == b and not (l.to_socket.name == 'Base Color' and l.from_node.bl_idname == 'ShaderNodeVertexColor'):
                m.node_tree.links.remove(l)
        b.inputs['Emission Strength'].default_value = 0.0


def export(path, objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.hide_set(False); o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    kw = dict(filepath=path, export_format='GLB', use_selection=True, export_apply=True, export_yup=True,
              export_normals=True, export_tangents=False, export_texcoords=True, export_materials='EXPORT',
              export_vertex_color='ACTIVE', export_all_vertex_colors=False, export_draco_mesh_compression_enable=False,
              export_extras=True, export_cameras=False, export_lights=False, export_animations=False)
    ok = set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
    bpy.ops.export_scene.gltf(**{k: v for k, v in kw.items() if k in ok})
    log('exported', path, round(os.path.getsize(path) / 1e6, 2), 'MB')


def report():
    dg = bpy.context.evaluated_depsgraph_get()
    for o in sorted(OBJS.values(), key=lambda o: o.name):
        if o.type != 'MESH':
            log(f'  {o.name:24s} empty at {tuple(round(c / S, 1) for c in o.matrix_world.translation)}')
            continue
        P = np.array([o.matrix_world @ Vector(c) for c in o.bound_box]) / S
        log(f'  {o.name:24s} min {P.min(0).round(1)} max {P.max(0).round(1)} tris~{sum(len(p.vertices) - 2 for p in o.data.polygons)}')


# ============================================================ main
def main():
    os.makedirs(OUTDIR or ASSETS, exist_ok=True)
    log('params', PARAMS_PATH)
    build_head()
    info = build_pin()
    build_montage(info)
    ends = build_line(info)
    build_esp32(ends)
    build_fraise()
    for i, (x, y) in enumerate(PORTS, 1):
        empty(f'Buse_{i}', (x, y, DECK_Z), props={'role': f'deck water port {i} (Ø11) at deck plane, jets along +Z'})
    scene['bouclier_params'] = json.dumps(PRM)
    report()
    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
    log('saved', OUT_BLEND)
    strip_for_gltf()
    main_objs = [o for o in COL_MAIN.objects]
    export(OUT_GLB, main_objs)
    export(OUT_COUPE_GLB, list(COL_COUPE.objects))
    log('done')


if __name__ == '__main__':      # Blender -b -P build_twin.py; build_ligne.py imports the builders instead
    main()

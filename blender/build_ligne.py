"""Line scene presenting the two solutions, Bouclier 2.0 (blue) and Carte vivante des pièges (green), as one Blender scene.

    Blender -b -P build_ligne.py            (then Blender -b -P render_ligne.py)

BOUCLIER 2.0           OP20: the build_twin.py scene (fixture, head, hollow pin, hose line, ESP32, face mill),
                       imported from build_twin.py and placed on a machining centre.
CARTE VIVANTE          OP30 wash guided by the map: open-front washer cell, 6-axis robot holding a head at 135°,
                       two nozzles with fast valves on a manifold, translucent water jets.
CARTE VIVANTE          OP40 chip count: head deck-down with a hose in the Ø28 inlet, stainless sieve tray,
                       inspection camera on a bracket, status screen '0 copeau'.
CARTE VIVANTE DES PIÈGES  wall screen showing the trap map (head + Circuit vertex colours + glowing trap zones from
                       carte-des-pieges/simulation/trapmap_results.json, config 'actuel').
Conveyors link the stations. Same frame as the twin (mm, Z up, OP20 head at the origin; floor at z = -955).
Writes blender/ligne.blend and blender/renders/ecran_carte_pieges.png (screen texture, packed in the .blend).
Importable (render_ligne.py --only): builds the scene in memory, reuses the screen texture, saves nothing.
"""
import bpy, importlib.util, json, math, os, sys, time
import numpy as np
from mathutils import Euler, Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..'))
_spec = importlib.util.spec_from_file_location('build_twin', os.path.join(HERE, 'build_twin.py'))
bt = importlib.util.module_from_spec(_spec); sys.modules['build_twin'] = bt; _spec.loader.exec_module(bt)  # resets the scene
Geo, make, box, cylinder, revolve, sweep, bezier, prism = bt.Geo, bt.make, bt.box, bt.cylinder, bt.revolve, bt.sweep, bt.bezier, bt.prism
S = bt.S
TRAPMAP = os.path.normpath(os.path.join(ROOT, '..', 'carte-des-pieges', 'simulation', 'trapmap_results.json'))
OUT_BLEND = os.path.join(HERE, 'ligne.blend')
SCREEN_PNG = os.path.join(HERE, 'renders', 'ecran_carte_pieges.png')
FLOOR = -955.0                  # factory floor (machine table top = fixture plate bottom = -55)
WORK = -105.0                   # conveyor / OP40 table top
scene = bpy.context.scene
T0 = time.time()


def log(*a):
    print(f'[build_ligne {time.time() - T0:5.1f}s]', *a, flush=True)


def coll(name):
    c = bpy.data.collections.new(name); scene.collection.children.link(c); return c


def V(*p):
    return Vector(p)


def rot_to(x_dir, up=(0, 0, 1)):
    """4x4 rotation whose local X is x_dir and local Z is as close as possible to `up`."""
    x = Vector(x_dir).normalized(); u = Vector(up)
    z = (u - x * u.dot(x)).normalized(); y = z.cross(x)
    return Matrix((x, y, z)).transposed().to_4x4()


def beam(g, p0, p1, w, h, mat, up=(0, 0, 1), bevel=6.0):
    p0, p1 = Vector(p0), Vector(p1)
    g.add(box((p0 + p1) / 2, ((p1 - p0).length, w, h), bevel=bevel, segs=3, rot=rot_to(p1 - p0, up)), mat)


# ------------------------------------------------------------------ materials (twin materials come from build_twin)
nm = bt.new_mat
M_MACH = nm('Peinture_Machine', (0.50, 0.52, 0.55), 0.0, 0.42)
M_GRAPH = nm('Peinture_Graphite', (0.035, 0.038, 0.045), 0.2, 0.45)
M_ROBOT = nm('Peinture_Robot', (0.92, 0.30, 0.02), 0.0, 0.30, coat=0.4)
M_SS = nm('Inox_Brosse', (0.55, 0.56, 0.58), 1.0, 0.32)
bt.add_relief(M_SS, 'noise', 3, 0.04, dist=0.004, rough_var=0.06, stretch=(1, 1, 140))
M_FLOOR = nm('Sol_Epoxy', (0.030, 0.034, 0.045), 0.0, 0.30)
M_WALL = nm('Mur', (0.016, 0.019, 0.030), 0.0, 0.75)
M_LINE = nm('Marquage_Sol', (0.85, 0.58, 0.02), 0.0, 0.55)
M_TABLE = nm('Table_Fonte', (0.035, 0.037, 0.042), 0.7, 0.42)
M_SLOT = nm('Rainure', (0.006, 0.006, 0.008), 0.3, 0.6)
M_GLASSRING = nm('Anneau_LED', (1, 1, 1), 0.0, 0.3, emis=(0.85, 0.92, 1.0), estr=2.5)
M_LENS = nm('Verre_Objectif', (0.01, 0.02, 0.05), 0.0, 0.05, coat=1.0)
M_SIGN = nm('Panneau', (0.012, 0.015, 0.026), 0.2, 0.35)
M_TXT = nm('Texte_Blanc', (0.92, 0.93, 0.95), 0.0, 0.4, emis=(1, 1, 1), estr=0.6)
M_SCREEN_BG = nm('Ecran_Fond', (0.004, 0.010, 0.012), 0.0, 0.12, coat=1.0, emis=(0.01, 0.05, 0.06), estr=1.0)
# two solutions, two colours: Bouclier 2.0 = blue #6fa8ff, Carte vivante des pièges = green #43c98a (linear values)
M_BOUCLIER = nm('Accent_Bouclier', (0.159, 0.3916, 1.0), 0.0, 0.35, emis=(0.159, 0.3916, 1.0), estr=2.5)
M_CARTE = nm('Accent_Carte', (0.0561, 0.5841, 0.2542), 0.0, 0.35, emis=(0.0561, 0.5841, 0.2542), estr=2.5)
ACCENT = {'1': M_BOUCLIER, '2': M_CARTE, '3': M_CARTE, '4': M_CARTE}       # keys = sign node names Panneau_1..4
M_OK = nm('Texte_OK', (0.2, 1.0, 0.45), 0.0, 0.3, emis=(0.2, 1.0, 0.45), estr=4.0)

M_POLY = bpy.data.materials.new('Polycarbonate'); _b = M_POLY.node_tree.nodes['Principled BSDF']
_b.inputs['Base Color'].default_value = (0.92, 0.96, 1.0, 1); _b.inputs['Roughness'].default_value = 0.04
_b.inputs['Transmission Weight'].default_value = 1.0; _b.inputs['IOR'].default_value = 1.58
M_JET = bpy.data.materials.new('Jet_Eau'); _b = M_JET.node_tree.nodes['Principled BSDF']
_b.inputs['Base Color'].default_value = (0.55, 0.80, 1.0, 1); _b.inputs['Roughness'].default_value = 0.1
_b.inputs['Alpha'].default_value = 0.32
_b.inputs['Emission Color'].default_value = (0.35, 0.65, 1.0, 1); _b.inputs['Emission Strength'].default_value = 1.4
M_MIST = M_JET.copy(); M_MIST.name = 'Brume_Eau'; M_MIST.node_tree.nodes['Principled BSDF'].inputs['Alpha'].default_value = 0.10
M_SIEVE = bpy.data.materials.new('Tamis_Inox'); _nt = M_SIEVE.node_tree; _b = _nt.nodes['Principled BSDF']
_b.inputs['Metallic'].default_value = 1.0; _b.inputs['Roughness'].default_value = 0.35
_br = _nt.nodes.new('ShaderNodeTexBrick'); _tc = _nt.nodes.new('ShaderNodeTexCoord')
_br.offset = 0.0; _br.squash = 1.0
_br.inputs['Color1'].default_value = (0.62, 0.63, 0.65, 1); _br.inputs['Color2'].default_value = (0.58, 0.59, 0.61, 1)
_br.inputs['Mortar'].default_value = (0.02, 0.02, 0.025, 1); _br.inputs['Scale'].default_value = 90
_br.inputs['Mortar Size'].default_value = 0.012; _br.inputs['Brick Width'].default_value = 0.5; _br.inputs['Row Height'].default_value = 0.5
_nt.links.new(_tc.outputs['Object'], _br.inputs['Vector']); _nt.links.new(_br.outputs['Color'], _b.inputs['Base Color'])


# ------------------------------------------------------------------ text helpers (3D text)
def load_font():
    for f in ('Arial Bold.ttf', 'DIN Condensed Bold.ttf'):      # Arial Bold has · Ê É « » → (DIN Alternate lacks · and →)
        p = os.path.join('/System/Library/Fonts/Supplemental', f)
        if os.path.exists(p):
            return bpy.data.fonts.load(p)
    return None


FONT = load_font()


def text(name, body, size_mm, mat, col, M, offset=(0, 0), align='LEFT', depth=1.2):
    """3D text in a local frame M (Blender units, local XY = writing plane, +Z out of it)."""
    cu = bpy.data.curves.new(name, 'FONT'); cu.body = body; cu.size = size_mm * S; cu.extrude = depth * S
    cu.align_x = align
    if FONT:
        cu.font = FONT
    cu.materials.append(mat)
    ob = bpy.data.objects.new(name, cu); col.objects.link(ob)
    ob.matrix_world = M @ Matrix.Translation((offset[0] * S, offset[1] * S, (depth + 0.4) * S))
    return ob


def text_width(ob):
    bpy.context.view_layer.update()
    return ob.dimensions.x / S


def sign(key, title, subtitle, x_center, y, z_bottom, col, tilt_deg=55.0, floor_stand=True):
    """Station sign: dark panel with an accent bar, title in the accent colour, subtitle in white."""
    R = Matrix.Rotation(math.radians(tilt_deg), 4, 'X')
    tmp = Matrix.Translation((0, 0, 0))
    t1 = text(f'Panneau_{key}_titre', title, 105, ACCENT[key], col, tmp)
    t2 = text(f'Panneau_{key}_sous_titre', subtitle, 60, M_TXT, col, tmp)
    W = max(text_width(t1), text_width(t2)) + 150; H = 320
    org = Vector((x_center - W / 2, y, z_bottom))
    M = Matrix.Translation(org * S) @ R
    t1.matrix_world = M @ Matrix.Translation((80 * S, 175 * S, 1.6 * S))
    t2.matrix_world = M @ Matrix.Translation((80 * S, 62 * S, 1.6 * S))
    Mmm = Matrix.Translation(org) @ R               # same frame in mm for Geo
    g = Geo()
    g.add(box((W / 2, H / 2, -10), (W, H, 20), bevel=4, rot=None), M_SIGN, M=Mmm)
    g.add(box((22, H / 2, 1), (28, H - 30, 4), bevel=1.5), ACCENT[key], M=Mmm)
    g.add(box((W / 2, H - 6, 1), (W - 30, 6, 3), bevel=1), ACCENT[key], M=Mmm)
    if floor_stand:
        for fx in (0.18, 0.82):
            p_top = Mmm @ Vector((W * fx, 60, -20))
            g.add(cylinder((p_top.x, p_top.y + 40, FLOOR), p_top, 18, 20), M_GRAPH)
        g.add(box((x_center, y + 70, FLOOR + 6), (W * 0.8, 260, 12), bevel=3), M_GRAPH)
        g.add(box((x_center, y + 70, FLOOR + 12.5), (W * 0.8 - 20, 240, 1.5)), ACCENT[key])
    ob = make(f'Panneau_{key}', g, (x_center, y, z_bottom), col=col, props={'role': 'sign: ' + title.title()})
    adopt(t1, ob); adopt(t2, ob)
    return ob


# ------------------------------------------------------------------ cylinder heads, frames, parenting
def head_location(center_mm, R3):
    """Object location placing the head's centre (local (3, 0, 64) mm) at center_mm with rotation R3."""
    return Vector(center_mm) - R3 @ Vector((3, 0, 64))


WORLD_BU = {}                                   # world matrices (Blender units) of framed objects, for parenting


def frame(origin, x_axis=(1, 0, 0), z_hint=(0, 0, 1)):
    """4x4 frame in mm: given origin, local X along x_axis, local Z as close as possible to z_hint."""
    M = rot_to(x_axis, z_hint); M.translation = Vector(origin); return M


def set_world(ob, F, parent=None):
    """Place ob at frame F (mm) under parent, keeping parent inverse = identity (clean glTF local transforms)."""
    Mw = F.copy(); Mw.translation = F.translation * S
    ob.parent = parent
    ob.matrix_parent_inverse = Matrix.Identity(4)
    if parent is not None:
        pw = WORLD_BU.get(parent.name, parent.matrix_basis if parent.parent is None else None)
        ob.matrix_basis = pw.inverted() @ Mw
    else:
        ob.matrix_basis = Mw
    WORLD_BU[ob.name] = Mw
    return ob


def framed(name, geo, F, parent=None, col=None, smooth=40.0, props=None):
    """Mesh object whose pivot and axes are the frame F; geo is given in world mm."""
    Fi = F.inverted(); g2 = Geo(); g2.mats, g2.f, g2.m = geo.mats, geo.f, geo.m
    g2.v = [tuple(Fi @ Vector(p)) for p in geo.v]
    return set_world(make(name, g2, (0, 0, 0), col=col, smooth=smooth, props=props), F, parent)


def empty_at(name, F, parent=None, col=None, size=0.25, props=None):
    ob = bpy.data.objects.new(name, None); ob.empty_display_size = size; (col or scene.collection).objects.link(ob)
    for k, v in (props or {}).items():
        ob[k] = v
    return set_world(ob, F, parent)


def uv_quad(name, corners_mm, mat, F, parent=None, col=None, props=None):
    """Flat display face: corners bottom-left, bottom-right, top-right, top-left as seen from the front;
    UVs (0,0) (1,0) (1,1) (0,1), so u runs left->right and v bottom->top."""
    Fi = F.inverted(); me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(Fi @ Vector(c) * S) for c in corners_mm], [], [(0, 1, 2, 3)])
    uv = me.uv_layers.new(name='UVMap')
    for i, c in enumerate(((0, 0), (1, 0), (1, 1), (0, 1))):
        uv.data[i].uv = c
    me.materials.append(mat)
    ob = bpy.data.objects.new(name, me); (col or scene.collection).objects.link(ob)
    for k, v in (props or {}).items():
        ob[k] = v
    return set_world(ob, F, parent)


def piece_mesh():
    """Cylinder head + valves as one mesh (no water circuit), origin at the centre of the bottom face
    (head local (3, 0, 0) mm). Shared by Culasse_Transit, Culasse_OP30 and Culasse_OP40."""
    verts, faces, mats, allm = [], [], [], []
    for src in ('Culasse', 'Soupapes'):
        me = bpy.data.objects[src].data; base = len(verts)
        co = np.empty(len(me.vertices) * 3); me.vertices.foreach_get('co', co)
        verts += (co.reshape(-1, 3) - np.array([3 * S, 0, 0])).tolist()
        faces += [[base + i for i in p.vertices] for p in me.polygons]
        mi = np.zeros(len(me.polygons), np.int32); me.polygons.foreach_get('material_index', mi)
        mats += (mi + len(allm)).tolist(); allm += list(me.materials)
    me = bpy.data.meshes.new('Culasse_Piece'); me.from_pydata(verts, [], faces)
    for m in allm:
        me.materials.append(m)
    me.polygons.foreach_set('material_index', mats)
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons)); me.set_sharp_from_angle(angle=0.6)
    return me


def adopt(child, parent):
    """Parent keeping the world transform, parent inverse = identity."""
    cw = WORLD_BU.get(child.name, child.matrix_basis.copy()); pw = WORLD_BU.get(parent.name, parent.matrix_basis.copy())
    child.parent = parent; child.matrix_parent_inverse = Matrix.Identity(4); child.matrix_basis = pw.inverted() @ cw
    WORLD_BU[child.name] = cw


def piece(name, F_bottom_centre, parent=None, col=None):
    ob = bpy.data.objects.new(name, PIECE); (col or scene.collection).objects.link(ob)
    ob['role'] = 'cylinder head (cast aluminium + valves, no circuit); origin = centre of its bottom face'
    return set_world(ob, F_bottom_centre, parent)


# ================================================================== OP20 = the twin scene
bt.build_head(); info = bt.build_pin(); bt.build_montage(info); ends = bt.build_line(info); bt.build_esp32(ends); bt.build_fraise()
for o in list(bt.COL_COUPE.objects):
    bpy.data.objects.remove(o)
bpy.data.collections.remove(bt.COL_COUPE)
C20 = bt.COL_MAIN; C20.name = 'OP20_Bouclier'
log('OP20 twin scene built')
PIECE = piece_mesh()

g = Geo()   # machining centre around the fixture
g.add(bt.box_span(-430, 730, -390, 390, FLOOR, -140, bevel=6), M_MACH)
g.add(bt.box_span(-440, 740, -400, 400, FLOOR, FLOOR + 90, bevel=4), M_GRAPH)
y0 = -380.0
for ys in (-240, -120, 0, 120, 240, 380):
    y1 = ys - 9 if ys < 380 else 380
    g.add(bt.box_span(-420, 720, y0, y1, -140, -55), M_TABLE); y0 = ys + 9
    if ys < 380:
        g.add(bt.box_span(-420, 720, ys - 9, ys + 9, -141, -139 + 0.5), M_SLOT)
g.add(bt.box_span(-430, 730, -392, -386, -300, -170), M_GRAPH)                             # bed front band
make('Machine_OP20', g, (0, 0, FLOOR), col=C20, props={'role': 'machining centre bed and T-slot table (static)'})
g = Geo()                                                                                   # travelling column + spindle
g.add(bt.box_span(-470, -10, 420, 780, FLOOR, 1250, bevel=8), M_MACH)                   # column
g.add(bt.box_span(-470, -10, 415, 425, 300, 1240), M_GRAPH)
for xr in (-400, -80):
    g.add(bt.box_span(xr - 18, xr + 18, 400, 416, -50, 1200, bevel=2), bt.M_GROUND)      # guide rails
g.add(bt.box_span(-330, -70, 40, 440, 560, 820, bevel=10), M_MACH)                       # ram
g.add(cylinder((-200, 0, 330), (-200, 0, 830), 115, 64, chamfer=6), M_MACH)               # spindle housing
g.add(cylinder((-200, 0, 300), (-200, 0, 330), 95, 64, chamfer=2), M_GRAPH)
g.add(cylinder((-200, 0, 228), (-200, 0, 300), 72, 64, chamfer=2), bt.M_GROUND)           # spindle nose
make('Broche_OP20', g, (-200, 0, bt.DECK_Z), col=C20,
     props={'role': 'travelling column + spindle; origin on the spindle axis at the deck plane, translate along X with Fraise'})

# ================================================================== floor, wall, markings
C_SITE = coll('Atelier')
g = Geo()
g.add(bt.box_span(-3500, 8500, -5000, 1200, FLOOR - 40, FLOOR), M_FLOOR)
make('Sol', g, (0, 0, FLOOR), col=C_SITE, smooth=10)
g = Geo().add(bt.box_span(-3500, 8500, 1200, 1260, FLOOR, FLOOR + 3400), M_WALL)
for xp in range(-3000, 8500, 1500):
    g.add(bt.box_span(xp - 4, xp + 4, 1194, 1200, FLOOR, FLOOR + 3400), M_GRAPH)
make('Mur', g, (0, 1200, FLOOR), col=C_SITE, smooth=10)
g = Geo(); lw = 50.0; zt = FLOOR + 1.5
g.add(bt.box_span(-900, 4800, -1250, -1250 + lw, FLOOR, zt), M_LINE)                       # walkway line
for (x0, x1, y0_, y1_) in ((-520, 790, -470, 840), (1100, 2700, -560, 860), (3240, 4520, -440, 420)):
    for a, b, c, d in ((x0, x1, y0_, y0_ + 40), (x0, x1, y1_ - 40, y1_), (x0, x0 + 40, y0_, y1_), (x1 - 40, x1, y0_, y1_)):
        g.add(bt.box_span(a, b, c, d, FLOOR, zt), M_LINE)
make('Marquage', g, (0, 0, FLOOR), col=C_SITE, smooth=10)


def conveyor(name, x0, x1, yc=-150.0, width=440.0, top=WORK, col=C_SITE):
    g = Geo(); r = 24.0; zc = top - r
    for sgn in (-1, 1):
        yr = yc + sgn * (width / 2 + 14)
        g.add(bt.box_span(x0, x1, yr - 14, yr + 14, zc - 70, zc + 12, bevel=2), M_GRAPH)
    n = int((x1 - x0 - 40) // 70)
    for i in range(n + 1):
        x = x0 + 20 + i * (x1 - x0 - 40) / max(n, 1)
        g.add(cylinder((x, yc - width / 2, zc), (x, yc + width / 2, zc), r, 24, chamfer=1.5), bt.M_GROUND)
    for x in (x0 + 40, x1 - 40):
        for sgn in (-1, 1):
            yr = yc + sgn * (width / 2 + 14)
            g.add(bt.box_span(x - 22, x + 22, yr - 22, yr + 22, FLOOR, zc - 70, bevel=2), M_GRAPH)
            g.add(bt.box_span(x - 45, x + 45, yr - 45, yr + 45, FLOOR, FLOOR + 8, bevel=2), M_GRAPH)
    ob = make(name, g, ((x0 + x1) / 2, yc, top), col=col, props={'role': 'roller conveyor, top surface z=%g mm' % top})
    WORLD_BU[name] = Matrix.Translation(Vector(((x0 + x1) / 2, yc, top)) * S)
    k = name[-1]; m = HEAD_L / 2 + 7                                    # path of a head origin with the head fully on the rollers
    empty_at(f'Chemin_{k}', frame((x0 + m, yc, top)), ob, col, props={'role': 'path start (head bottom-centre origin)'})
    empty_at(f'Chemin_{k}_fin', frame((x1 - m, yc, top)), ob, col, props={'role': 'path end (head bottom-centre origin)'})
    return ob


HEAD_L = 336.0
conveyor('Convoyeur_1', 760, 1560)          # OP20 -> into the OP30 cell (robot pick zone)
conveyor('Convoyeur_2', 2380, 3290)         # out of the OP30 cell -> OP40 table
piece('Culasse_Transit', frame((760 + HEAD_L / 2 + 7, -150, WORK)), col=C_SITE)

# ================================================================== OP30: cough wash cell
C30 = coll('OP30_Lavage_toux')
X0, X1, Y0, Y1, HT = 1150.0, 2650.0, -500.0, 800.0, 2100.0
g = Geo()
g.add(bt.box_span(X0, X1, Y0, Y1, FLOOR, FLOOR + 120, bevel=4), M_SS)                       # drip tray
g.add(bt.box_span(X0 + 30, X1 - 30, Y0 + 30, Y1 - 30, FLOOR + 119, FLOOR + 121), M_SIEVE)  # grating
for x in (X0 + 30, X1 - 30):
    for y in (Y0 + 30, Y1 - 30):
        g.add(bt.box_span(x - 30, x + 30, y - 30, y + 30, FLOOR + 120, FLOOR + HT, bevel=3), M_GRAPH)
for (a, b, c, d) in ((X0, X1, Y0, Y0 + 60), (X0, X1, Y1 - 60, Y1), (X0, X0 + 60, Y0, Y1), (X1 - 60, X1, Y0, Y1)):
    g.add(bt.box_span(a, b, c, d, FLOOR + HT - 60, FLOOR + HT, bevel=3), M_GRAPH)
g.add(bt.box_span(X0 + 60, X1 - 60, Y1 - 50, Y1 - 40, FLOOR + 120, FLOOR + HT - 60), M_SS)   # back panel
OPEN_Y, OPEN_Z = (-410.0, 110.0), (FLOOR + 740, FLOOR + 1080)                              # conveyor openings
for xs in (X0 + 40, X1 - 50):                                                                 # side panels (lower)
    g.add(bt.box_span(xs, xs + 10, Y0 + 60, OPEN_Y[0], FLOOR + 120, FLOOR + 1150), M_SS)
    g.add(bt.box_span(xs, xs + 10, OPEN_Y[1], Y1 - 60, FLOOR + 120, FLOOR + 1150), M_SS)
    g.add(bt.box_span(xs, xs + 10, OPEN_Y[0], OPEN_Y[1], FLOOR + 120, OPEN_Z[0]), M_SS)
    g.add(bt.box_span(xs, xs + 10, OPEN_Y[0], OPEN_Y[1], OPEN_Z[1], FLOOR + 1150), M_SS)
for x in (X0 + 75, X1 - 75):                                                                  # light-curtain posts
    g.add(bt.box_span(x - 22, x + 22, Y0 + 5, Y0 + 45, FLOOR + 120, FLOOR + 1700, bevel=3), bt.M_YELLOW)
    g.add(bt.box_span(x - 10, x + 10, Y0 + 2, Y0 + 6, FLOOR + 200, FLOOR + 1650), M_GRAPH)
make('Cabine_OP30', g, ((X0 + X1) / 2, (Y0 + Y1) / 2, FLOOR), col=C30, props={'role': 'washer cell (static)'})
g = Geo()
for xs in (X0 + 40, X1 - 50):
    g.add(bt.box_span(xs, xs + 10, Y0 + 60, Y1 - 60, FLOOR + 1150, FLOOR + HT - 60), M_POLY)
make('Vitres_OP30', g, ((X0 + X1) / 2, (Y0 + Y1) / 2, FLOOR + 1600), col=C30, props={'role': 'polycarbonate panels'})

# head held by the robot, tilted 135° about its long axis (deck facing front-down, ports draining)
R135 = Euler((math.radians(135), 0, 0)).to_matrix()
H = Vector((2000.0, -60.0, 230.0))
R4 = R135.to_4x4()
Fl = H + V(-168 - 75, 0, 0)                     # robot flange (tool axis +X)
W = Fl - V(170, 0, 0)                           # wrist centre
B = V(1480.0, 430.0, FLOOR + 450)               # robot base on its pedestal
hd = V(W.x - B.x, W.y - B.y, 0).normalized()
Sh = B + V(0, 0, 430) + hd * 160                # shoulder (J2)
L1, L2 = 640.0, 560.0
a = (W - Sh).length; u = (W - Sh) / a
up = V(0, 0, 1); vv = (up - u * up.dot(u)).normalized()
assert abs(L1 - L2) < a < L1 + L2, 'robot cannot reach the head'
al = math.acos((L1 * L1 + a * a - L2 * L2) / (2 * L1 * a))
E = Sh + (u * math.cos(al) + vv * math.sin(al)) * L1   # elbow up
nax = u.cross(up).normalized()                         # J2/J3 axis (horizontal)
d2 = (W - E).normalized()                              # forearm axis (J4)
ax5 = d2.cross(V(1, 0, 0)).normalized()                # wrist pitch axis (J5): perpendicular to forearm and tool
TOOL = V(1, 0, 0); DECKN = R135 @ V(0, 0, 1)
# kinematic chain: each link is its own object, pivot on its joint, joint axis = local X (J1: local Z = vertical)
JOINT = {'Robot_J1': 'glTF local +Y (vertical)', 'Robot_J2': 'glTF local +X (shoulder)', 'Robot_J3': 'glTF local +X (elbow)',
         'Robot_J4': 'glTF local +X (forearm roll)', 'Robot_J5': 'glTF local +X (wrist pitch)', 'Robot_J6': 'glTF local +X (flange roll)'}
jp = lambda n: {'role': '6-axis robot joint ' + n[-1], 'axe_rotation': JOINT[n]}
g = Geo()
g.add(bt.box_span(B.x - 230, B.x + 230, B.y - 230, B.y + 230, FLOOR, B.z, bevel=6), M_GRAPH)   # pedestal
g.add(cylinder(B, B + V(0, 0, 90), 210, 64, chamfer=4), M_GRAPH)
rb = framed('Robot_Base', g, frame(B), col=C30, props={'role': 'robot pedestal + base (static)'})
g = Geo()
g.add(cylinder(B + V(0, 0, 90), B + V(0, 0, 250), 175, 64, chamfer=6), M_ROBOT)
beam(g, B + V(0, 0, 200), Sh + V(0, 0, 40), 250, 280, M_ROBOT, up=hd, bevel=20)
j1 = framed('Robot_J1', g, frame(B), rb, C30, props=jp('Robot_J1'))
g = Geo()
g.add(cylinder(Sh - nax * 150, Sh + nax * 150, 135, 48, chamfer=8), M_ROBOT)
for sg in (-1, 1):
    g.add(cylinder(Sh + nax * sg * 150, Sh + nax * sg * 164, 97, 48, chamfer=3), M_GRAPH)
beam(g, Sh, E, 230, 175, M_ROBOT, up=nax, bevel=18)
g.add(sweep(bt.catmull([Sh + nax * 160 + V(0, 0, 60), (Sh + E) / 2 + nax * 150 + V(0, 0, 70), E + nax * 140 + V(0, 0, 60)], 10), 16, None, 16), bt.M_BLACK)
j2 = framed('Robot_J2', g, frame(Sh, nax, up), j1, C30, props=jp('Robot_J2'))
g = Geo()
g.add(cylinder(E - nax * 125, E + nax * 125, 112, 48, chamfer=8), M_ROBOT)
for sg in (-1, 1):
    g.add(cylinder(E + nax * sg * 125, E + nax * sg * 139, 81, 48, chamfer=3), M_GRAPH)
g.add(cylinder(E - d2 * 150, E - d2 * 260, 72, 40, chamfer=6), M_GRAPH)                     # J3/J4 motors
j3 = framed('Robot_J3', g, frame(E, nax, up), j2, C30, props=jp('Robot_J3'))
g = Geo()
beam(g, E - d2 * 150, W, 150, 145, M_ROBOT, up=nax, bevel=14)
g.add(sweep(bt.catmull([E + nax * 140 + V(0, 0, 60), (E + W) / 2 + nax * 110, W + ax5 * 100], 10), 16, None, 16), bt.M_BLACK)
j4 = framed('Robot_J4', g, frame(E, d2, ax5), j3, C30, props=jp('Robot_J4'))
g = Geo()
g.add(cylinder(W - ax5 * 85, W + ax5 * 85, 82, 48, chamfer=6), M_ROBOT)                      # J5 housing
g.add(cylinder(W, Fl - V(22, 0, 0), 66, 48, chamfer=4), M_ROBOT)                             # wrist tube
j5 = framed('Robot_J5', g, frame(W, ax5, d2), j4, C30, props=jp('Robot_J5'))
g = Geo().add(cylinder(Fl - V(22, 0, 0), Fl, 58, 48, chamfer=2), bt.M_GROUND)                # flange
j6 = framed('Robot_J6', g, frame(Fl - V(22, 0, 0), TOOL, DECKN), j5, C30, props=jp('Robot_J6'))
g = Geo()
g.add(cylinder(Fl, Fl + V(45, 0, 0), 62, 48, chamfer=3), M_GRAPH)                            # gripper body
g.add(box(H + R135 @ V(-183, 0, 0), (30, 220, 150), bevel=3, rot=R4), M_GRAPH)               # gripper plate
for sg in (-1, 1):
    g.add(box(H + R135 @ V(-153, sg * 102, 0), (95, 12, 90), bevel=2, rot=R4), bt.M_GROUND) # fingers
pince = framed('Robot_Pince', g, frame(Fl, TOOL, DECKN), j6, C30, props={'role': 'gripper (origin on the flange face)'})
F30 = R4.copy(); F30.translation = H - R135 @ V(0, 0, 64)                                     # head bottom-face centre
piece('Culasse_OP30', F30, pince, C30)

# nozzles with fast valves on a manifold, aimed at two deck ports; translucent jets (one object each)
nd = R135 @ V(0, 0, 1)                           # deck normal (front-down)
targets = [H + R135 @ V(x - 3, 64, 64) for x in (-41, 41)]   # water ports (local y = +64) on the deck
man_c = (targets[0] + targets[1]) / 2 + nd * 420
g = Geo()
g.add(cylinder(man_c - V(170, 0, 0), man_c + V(170, 0, 0), 24, 40, chamfer=3), M_SS)
for sg in (-1, 1):
    g.add(cylinder(man_c + V(sg * 170, 0, 0), man_c + V(sg * 182, 0, 0), 26, 6, phase=math.pi / 6), bt.M_BRASS)
g.add(cylinder(V(man_c.x, man_c.y, FLOOR + 120), man_c - V(0, 0, 24), 22, 32), M_GRAPH)       # stand
g.add(bt.box_span(man_c.x - 110, man_c.x + 110, man_c.y - 110, man_c.y + 110, FLOOR + 120, FLOOR + 135, bevel=2), M_GRAPH)
hose = [man_c + V(182, 0, 0), man_c + V(260, 0, 0), V(man_c.x + 320, man_c.y + 40, FLOOR + 300), V(man_c.x + 330, man_c.y + 60, FLOOR + 135)]
g.add(sweep(bt.catmull(hose, 12), 16, 10, 24), bt.M_HOSE)
make('Collecteur_OP30', g, man_c, col=C30, props={'role': 'OP30 water manifold + stand + supply hose'})
for T, sx, k in zip(targets, (-1, 1), 'AB'):
    vc = T + nd * 360; Fj = frame(T + nd * 222, -nd, (1, 0, 0))            # origin at the nozzle tip, local X = jet direction
    g = Geo()
    g.add(cylinder(T + nd * 420, T + nd * 392, 14, 24), M_SS)
    g.add(box(vc, (58, 56, 56), bevel=3, rot=rot_to(nd, (1, 0, 0))), bt.M_ANOD)               # fast valve body
    g.add(cylinder(vc + V(sx * 28, 0, 0), vc + V(sx * 88, 0, 0), 21, 32, chamfer=2), bt.M_BLACK)   # solenoid (outward)
    g.add(box(vc + V(sx * 100, 0, 0), (26, 30, 30), bevel=2), bt.M_DGREY)
    g.add(cylinder(T + nd * 332, T + nd * 250, 9, 24), M_SS)                                  # lance
    g.add(cylinder(T + nd * 250, T + nd * 222, 13, 24, r1=6, chamfer=0.5), bt.M_BRASS)       # nozzle
    framed(f'Buse_OP30_{k}', g, Fj, col=C30, props={'role': f'nozzle {k} + fast valve; origin at the nozzle tip, local +X = jet'})
    gj = Geo()
    gj.add(cylinder(T + nd * 222, T + nd * 6, 3.5, 32, r1=19), M_JET)
    gj.add(cylinder(T + nd * 222, T + nd * 4, 6, 32, r1=46), M_MIST)
    framed(f'Jet_OP30_{k}', gj, Fj, col=C30, smooth=60,
           props={'role': f'water jet {k} (216 mm long); origin at the nozzle tip, scale local X for length'})

# ================================================================== OP40: counted reverse rinse
C40 = coll('OP40_Rincage_compte')
TX0, TX1, TY = 3300.0, 4100.0, 350.0
g = Geo()
g.add(bt.box_span(TX0, TX1, -TY, TY, WORK - 20, WORK, bevel=3), M_SS)
for x in (TX0 + 40, TX1 - 40):
    for y in (-TY + 40, TY - 40):
        g.add(bt.box_span(x - 30, x + 30, y - 30, y + 30, FLOOR, WORK - 20, bevel=2), M_GRAPH)
g.add(bt.box_span(TX0 + 40, TX1 - 40, -TY + 40, TY - 40, FLOOR + 150, FLOOR + 170, bevel=2), M_GRAPH)
make('Table_OP40', g, ((TX0 + TX1) / 2, 0, WORK), col=C40)
SX0, SX1, SYA, SYB = 3560.0, 3840.0, -185.0, 135.0          # sieve tray under the head (sticks out in front)
tray_out = [(SX0, SYA), (SX1, SYA), (SX1, SYB), (SX0, SYB)]
tray_in = [(SX0 + 6, SYA + 6), (SX0 + 6, SYB - 6), (SX1 - 6, SYB - 6), (SX1 - 6, SYA + 6)]
g = Geo()
g.add(prism([tray_out, tray_in], WORK, WORK + 55), M_SS)
g.add(bt.box_span(SX0 + 6, SX1 - 6, SYA + 6, SYB - 6, WORK + 8, WORK + 10), M_SIEVE)
g.add(bt.box_span(SX0 - 20, SX1 + 20, SYA - 20, SYB + 20, WORK, WORK + 4, bevel=1), M_SS)
make('Tamis', g, ((SX0 + SX1) / 2, 0, WORK), col=C40, props={'role': 'stainless sieve tray'})
R180 = Euler((math.pi, 0, 0)).to_matrix()
HC40 = Vector((3700.0, 0.0, 104.0))                        # head centre: deck (now underneath) at z = 40
F40 = R180.to_4x4(); F40.translation = head_location(HC40, R180) + R180 @ V(3, 0, 0)          # bottom-face centre (on top)
h40 = piece('Culasse_OP40', F40, col=C40)
pin40 = bpy.data.objects['PionCreux'].copy(); pin40.name = 'PionCreux_OP40'; C40.objects.link(pin40)
Fp = F40 @ Matrix.Translation(bt.INLET - V(3, 0, 0)); set_world(pin40, Fp, h40)
j40 = bpy.data.objects['PionCreux_Joint'].copy(); j40.name = 'PionCreux_OP40_Joint'; C40.objects.link(j40); set_world(j40, Fp, pin40)
g = Geo()
for x in (3535.0, 3865.0):                                   # deck-down rest posts
    for y in (-75.0, 75.0):
        g.add(cylinder((x, y, WORK), (x, y, 28), 13, 24, chamfer=1), bt.M_GROUND)
        g.add(cylinder((x, y, 28), (x, y, 40), 17, 24, chamfer=1), bt.M_HARD)
make('Appuis_OP40', g, (3700, 0, WORK), col=C40)
L40 = head_location(HC40, R180)
inlet = L40 + R180 @ bt.INLET; barb_end = L40 + R180 @ (bt.INLET + V(info['u_end'], 0, 0))
g = Geo(); ro = (bt.PIN['barb_d'] + 9) / 2; ri = (bt.PIN['barb_d'] - 1) / 2
pipe_top = V(4050.0, barb_end.y, -40.0)
hp = [barb_end - V(24, 0, 0), barb_end + V(10, 0, 0)] + bezier(barb_end + V(10, 0, 0), barb_end + V(70, 0, 0), pipe_top + V(0, 0, 70), pipe_top, 32)[1:]
g.add(sweep(hp, ro, ri, 32), bt.M_HOSE)
g.add(revolve([(-4.5, ro - 0.2), (4.5, ro - 0.2), (4.5, ro + 1), (-4.5, ro + 1)], barb_end - V(16, 0, 0), (1, 0, 0), 40), bt.M_INOX)
g.add(cylinder(pipe_top - V(0, 0, 60), pipe_top + V(0, 0, 4), 13, 6, phase=math.pi / 6), bt.M_INOX)
g.add(cylinder(V(4050, pipe_top.y, FLOOR), pipe_top - V(0, 0, 60), 11, 24), bt.M_INOX)
g.add(box(V(4050, pipe_top.y, -300), (60, 60, 70), bevel=3), bt.M_BRASS)
g.add(cylinder(V(4050, pipe_top.y, -265), V(4050, pipe_top.y, -215), 20, 32, chamfer=2), bt.M_BLACK)
make('Flexible_OP40', g, pipe_top, col=C40, props={'role': 'reverse-rinse hose into the hollow pin'})
jets40 = empty_at('Jets_OP40', frame((3700, 0, 40)), col=C40, props={'role': 'reverse-flow streams, one child per deck port'})
for k, (px, py) in enumerate(bt.PORTS, 1):                    # reverse flow out of the deck ports into the sieve
    p = L40 + R180 @ V(px, py, 128)
    g = Geo().add(cylinder(p, V(p.x, p.y, WORK + 12), 2.6, 16, r1=4.2), M_JET)
    framed(f'Jet_OP40_{k}', g, frame(p, (0, 0, -1), (0, 1, 0)), jets40, C40, smooth=60,
           props={'role': f'stream from deck port {k} (INTERFACES §1 order); origin at the port, local +X = down'})
# inspection camera on a bracket, looking at the sieve under the head
cam_p = V(3545.0, -265.0, 70.0); look = V(3700.0, -20.0, WORK + 10)
dv = (look - cam_p).normalized(); Rc = rot_to(dv, (0, 0, 1))
g = Geo()
g.add(bt.box_span(3420, 3500, -320, -240, WORK, WORK + 8, bevel=2), M_GRAPH)
g.add(cylinder((3460, -280, WORK + 8), (3460, -280, 150), 14, 24), bt.M_GROUND)
g.add(cylinder((3460, -280, 150), cam_p - dv * 40 + V(0, 0, 30), 10, 24), bt.M_GROUND)
g.add(box(cam_p - dv * 40, (80, 48, 48), bevel=4, rot=Rc), bt.M_DGREY)
g.add(cylinder(cam_p, cam_p + dv * 38, 17, 40, chamfer=1.5), bt.M_BLACK)
g.add(cylinder(cam_p + dv * 38, cam_p + dv * 39, 13, 40), M_LENS)
g.add(revolve([(30, 20), (36, 20), (36, 30), (30, 30)], cam_p, dv, 48), M_GLASSRING)            # LED ring light
g.add(sweep(bt.catmull([cam_p - dv * 80, cam_p - dv * 120 + V(0, 0, -20), V(3470, -275, 0), V(3460, -280, WORK + 12)], 8), 3, None, 12), bt.M_BLACK)
make('Camera_OP40', g, cam_p, col=C40, props={'role': 'inspection camera on its bracket, looking at the sieve'})
# status screen '0 copeau' on a floor stand; monitor frame: x right, y into the screen, z up, tilted back 10°
SC = V(4290.0, -230.0, 470.0)
Mmon = Matrix.Translation(SC) @ Matrix.Rotation(math.radians(-10), 4, 'X')
g = Geo()
g.add(bt.box_span(4200, 4380, -330, -150, FLOOR, FLOOR + 12, bevel=3), M_GRAPH)
g.add(cylinder((4290, -215, FLOOR + 12), (4290, -215, SC.z - 40), 22, 24), bt.M_ALU)
g.add(box((0, 17, 0), (560, 34, 340), bevel=6), bt.M_BLACK, M=Mmon)
ecr40 = framed('Ecran_OP40', g, Mmon, col=C40, props={'role': 'status monitor (stand + body); origin at the display centre'})
uv_quad('Ecran_OP40_Face', [Mmon @ V(x, -1, z) for x, z in ((-260, -150), (260, -150), (260, 150), (-260, 150))], M_SCREEN_BG, Mmon, ecr40, C40,
        props={'role': 'display face 520x300 mm, UV 0-1 (u left->right, v bottom->top seen from the front), emissive'})
Mscr = Matrix.Translation(SC * S) @ Matrix.Rotation(math.radians(-10), 4, 'X') @ Matrix.Rotation(math.radians(90), 4, 'X') \
    @ Matrix.Translation((-235 * S, -130 * S, 1.0 * S))
text('OP40_txt_titre', 'OP40 · comptage', 30, M_TXT, C40, Mscr, (0, 230))
text('OP40_txt_compte', '0 copeau', 105, M_OK, C40, Mscr, (0, 85))
text('OP40_txt_detail', 'tamis 0,3 mm · CUL-0427 · OK', 26, M_OK, C40, Mscr, (0, 22))
log('OP30 and OP40 built')

# ================================================================== signs 1..3 and the learning screen (4)
sign('1', 'BOUCLIER 2.0', "OP20 · empêcher l'entrée des copeaux", 150, -900, FLOOR + 430, C_SITE)
sign('2', 'CARTE VIVANTE', 'OP30 · lavage guidé par la carte', 1900, -900, FLOOR + 430, C_SITE)
sign('3', 'CARTE VIVANTE', 'OP40 · comptage des copeaux', 3700, -900, FLOOR + 430, C_SITE)
C4 = coll('Apprendre_carte')
DW, DH = 1440.0, 810.0
DC = V(3560.0, 1196.0, 640.0)                    # display centre on the back wall
g = Geo()
g.add(bt.box_span(DC.x - DW / 2 - 30, DC.x + DW / 2 + 30, 1150, 1196, DC.z - DH / 2 - 30, DC.z + DH / 2 + 30, bevel=6), bt.M_BLACK)
g.add(bt.box_span(DC.x - 60, DC.x + 60, 1196, 1200, DC.z - 200, DC.z + 200), M_GRAPH)
ecran_carte = make('Ecran_Carte', g, DC, col=C4, props={'role': 'wall screen frame (trap map)'})
Mw = Matrix.Translation(V(DC.x - DW / 2 - 30, 1198.0, DC.z + DH / 2 + 70) * S) @ Matrix.Rotation(math.radians(90), 4, 'X')  # above the screen
t4a = text('Panneau_4_titre', 'CARTE VIVANTE DES PIÈGES', 120, ACCENT['4'], C4, Mw, (0, 110))
t4b = text('Panneau_4_sous_titre', 'les zones pièges règlent le Bouclier et le lavage', 66, M_TXT, C4, Mw, (0, 12))
fit = min(1.0, (DW + 60) / max(text_width(t4a), text_width(t4b)))       # keep the label within the screen width
for t in (t4a, t4b):
    t.data.size *= fit
g = Geo().add(bt.box_span(DC.x - DW / 2 - 60, DC.x - DW / 2 - 36, 1195, 1200, DC.z + DH / 2 + 75, DC.z + DH / 2 + 300), ACCENT['4'])
p4 = make('Panneau_4', g, DC, col=C4, props={'role': 'sign: Carte vivante des pièges (wall label above the trap-map screen)'})
for t in ('Panneau_4_titre', 'Panneau_4_sous_titre'):
    adopt(bpy.data.objects[t], p4)


# ------------------------------------------------------------------ trap-map image for the wall screen (separate scene)
def render_trap_map():
    sc = bpy.data.scenes.new('CarteEcran'); col = sc.collection
    glass = bpy.data.materials.new('Culasse_Verre'); b = glass.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (0.78, 0.82, 0.88, 1); b.inputs['Metallic'].default_value = 0.6
    b.inputs['Roughness'].default_value = 0.35; b.inputs['Alpha'].default_value = 0.09
    hm = bpy.data.objects['Culasse'].data.copy(); hm.materials.clear(); hm.materials.append(glass)
    for name, data in (('Carte_Culasse', hm), ('Carte_Circuit', bpy.data.objects['Circuit'].data),
                       ('Carte_Soupapes', bpy.data.objects['Soupapes'].data)):
        col.objects.link(bpy.data.objects.new(name, data))
    R = json.load(open(TRAPMAP)); cf = [c for c in R['configs'] if c['id'] == 'actuel'][0]
    P = np.array(cf['points'])
    key = np.floor(P / 40.0).astype(int); u_, inv, cnt = np.unique(key, axis=0, return_inverse=True, return_counts=True)
    order = np.argsort(-cnt)[:7]; mx = cnt.max()
    import bmesh
    def sphere_mesh(name, r):
        me = bpy.data.meshes.new(name); bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=32, v_segments=16, radius=r)
        bm.to_mesh(me); bm.free(); me.polygons.foreach_set('use_smooth', [True] * len(me.polygons)); return me
    for k in order:
        f = cnt[k] / mx; c = P[inv == k].mean(0); colr = (1.0, 0.55 - 0.5 * f, 0.03)
        m = bpy.data.materials.new(f'Zone_{k}'); b = m.node_tree.nodes['Principled BSDF']
        b.inputs['Base Color'].default_value = (*colr, 1); b.inputs['Alpha'].default_value = 0.55 + 0.3 * f
        b.inputs['Emission Color'].default_value = (*colr, 1); b.inputs['Emission Strength'].default_value = 0.9 + 1.6 * f
        me = sphere_mesh(f'zone_{k}', (7 + 11 * math.sqrt(f)) * S); me.materials.append(m)
        ob = bpy.data.objects.new(f'Zone_piege_{k}', me); col.objects.link(ob); ob.location = Vector(c) * S
    cm = sphere_mesh('copeau', 2.0 * S)
    mc = bpy.data.materials.new('Copeau_piege'); b = mc.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (0.9, 0.06, 0.05, 1); b.inputs['Emission Color'].default_value = (1, 0.08, 0.05, 1)
    b.inputs['Emission Strength'].default_value = 1.5; cm.materials.append(mc)
    for i, p in enumerate(P):
        ob = bpy.data.objects.new(f'copeau_{i}', cm); col.objects.link(ob); ob.location = Vector(p) * S
    w = bpy.data.worlds.new('carte'); sc.world = w
    w.node_tree.nodes['Background'].inputs[0].default_value = (0.010, 0.014, 0.040, 1)
    tgt = Vector((0.0, 0.0, 0.6))
    for nm_, loc, size, en, colr in (('k', (4.2, -3.4, 4.6), 3.5, 200, (1.0, 0.97, 0.93)), ('t', (0.2, 0.0, 5.5), 6.0, 110, (0.95, 0.97, 1.0)),
                                      ('r', (-4.5, 2.5, 2.6), 3.0, 170, (0.55, 0.35, 1.0))):
        l = bpy.data.lights.new('carte_' + nm_, 'AREA'); l.size = size; l.energy = en; l.color = colr
        o = bpy.data.objects.new('carte_' + nm_, l); col.objects.link(o); o.location = loc
        o.rotation_euler = (tgt - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    cd = bpy.data.cameras.new('carte_cam'); cd.lens = 50; co = bpy.data.objects.new('carte_cam', cd); col.objects.link(co)
    co.location = (3.0, -6.6, 4.1); co.rotation_euler = (Vector((-0.05, 0.25, 0.25)) - co.location).to_track_quat('-Z', 'Y').to_euler()
    sc.camera = co
    for name, body, size, m, xy in (('t1', 'CARTE VIVANTE DES PIÈGES', 0.095, ACCENT['4'], (-1.02, 0.47)),
                                     ('t2', f'lavage actuel : {cf["pieges"]} copeaux piégés sur {cf["chips"]} (simulation)', 0.042, M_TXT, (-1.02, 0.39)),
                                     ('t3', 'Carte vivante des pièges · zones rouges = pièges à copeaux', 0.040, M_TXT, (-1.02, -0.55))):
        cu = bpy.data.curves.new(name, 'FONT'); cu.body = body; cu.size = size
        if FONT:
            cu.font = FONT
        cu.materials.append(m); ob = bpy.data.objects.new('carte_' + name, cu); col.objects.link(ob)
        ob.parent = co; ob.location = (xy[0], xy[1], -3.0)
    sc.render.engine = 'CYCLES'
    try:
        cp = bpy.context.preferences.addons['cycles'].preferences; cp.compute_device_type = 'METAL'; cp.get_devices()
        for d in cp.devices:
            d.use = d.type == 'METAL'
        sc.cycles.device = 'GPU'
    except Exception as e:
        log('GPU unavailable', e)
    sc.cycles.samples = 64; sc.cycles.use_denoising = True; sc.cycles.transparent_max_bounces = 24
    sc.render.resolution_x, sc.render.resolution_y = 1280, 720
    sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Medium High Contrast'
    sc.render.image_settings.file_format = 'PNG'; sc.render.filepath = SCREEN_PNG
    os.makedirs(os.path.dirname(SCREEN_PNG), exist_ok=True)
    t = time.time(); bpy.ops.render.render(write_still=True, scene=sc.name)
    log(f'trap-map screen texture {SCREEN_PNG} ({time.time() - t:.1f} s), zones', [int(cnt[k]) for k in order])
    img = bpy.data.images.load(SCREEN_PNG); img.pack()
    return img


if __name__ == '__main__' or not os.path.isfile(SCREEN_PNG):
    img = render_trap_map()
else:                                   # imported by render_ligne.py --only: reuse the screen texture (saves ~10 s)
    img = bpy.data.images.load(SCREEN_PNG); img.pack()
x0, x1, z0, z1 = DC.x - DW / 2, DC.x + DW / 2, DC.z - DH / 2, DC.z + DH / 2
ms = bpy.data.materials.new('Ecran_Carte'); nt = ms.node_tree; b = nt.nodes['Principled BSDF']
tex = nt.nodes.new('ShaderNodeTexImage'); tex.image = img
nt.links.new(tex.outputs['Color'], b.inputs['Base Color']); nt.links.new(tex.outputs['Color'], b.inputs['Emission Color'])
b.inputs['Emission Strength'].default_value = 1.6; b.inputs['Roughness'].default_value = 0.15
b.inputs['Coat Weight'].default_value = 1.0
WORLD_BU['Ecran_Carte'] = Matrix.Translation(DC * S)
uv_quad('Ecran_Carte_Face', [V(x0, 1148, z0), V(x1, 1148, z0), V(x1, 1148, z1), V(x0, 1148, z1)], ms, frame(DC), ecran_carte, C4,
        props={'role': 'wall display face 1440x810 mm, UV 0-1 (u left->right, v bottom->top seen from the front), emissive'})

# ================================================================== lights and cameras (saved in the .blend)
w = bpy.data.worlds.new('atelier'); scene.world = w
w.node_tree.nodes['Background'].inputs[0].default_value = (0.012, 0.014, 0.035, 1)
C_RIG = coll('Eclairage_cameras')


def area(name, loc, target, size, energy, color, size_y=None, glossy=True):
    l = bpy.data.lights.new(name, 'AREA'); l.energy = energy; l.color = color
    if size_y:
        l.shape = 'RECTANGLE'; l.size = size * S; l.size_y = size_y * S
    else:
        l.size = size * S
    o = bpy.data.objects.new(name, l); C_RIG.objects.link(o); o.location = Vector(loc) * S
    o.rotation_euler = (Vector(target) * S - o.location).to_track_quat('-Z', 'Y').to_euler(); o.visible_glossy = glossy
    return o


area('key', (5200, -5200, 5000), (2000, 0, -200), 5000, 26000, (1.0, 0.97, 0.93))
area('rim_purple', (-3200, 2600, 3200), (1800, 0, -200), 3500, 16000, (0.55, 0.35, 1.0))
area('kick_gold', (7200, 1600, 1200), (2500, 0, -200), 2500, 9000, (1.0, 0.62, 0.12), glossy=False)
for nm_, xc in (('top_OP20', 150), ('top_OP30', 1900), ('top_OP40', 3750)):
    area(nm_, (xc, -100, 2600), (xc, -100, -500), 1800, 2600, (0.95, 0.97, 1.0), size_y=700)
area('top_OP30_interieur', (1900, 100, 1500), (1900, 0, 0), 900, 700, (1.0, 0.98, 0.95), size_y=600)


def camera(name, loc, look, lens):
    cd = bpy.data.cameras.new(name); cd.lens = lens; cd.clip_start = 0.1; cd.clip_end = 300
    o = bpy.data.objects.new(name, cd); C_RIG.objects.link(o); o.location = Vector(loc) * S
    o.rotation_euler = (Vector(look) * S - o.location).to_track_quat('-Z', 'Y').to_euler()
    return o


scene.camera = camera('Cam_Ligne', (2050, -6700, 3150), (2010, 200, 110), 37)
camera('Cam_OP30', (2420, -1420, -20), (1920, -110, 175), 30)
camera('Cam_OP40', (4700, -1750, 760), (3960, -60, 140), 32)
if __name__ == '__main__':              # Blender -b -P build_ligne.py; render_ligne.py --only imports it without saving
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=OUT_BLEND)
    log('saved', OUT_BLEND)

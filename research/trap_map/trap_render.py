"""Rendu Blender de la carte des pièges : culasse en verre dépoli, circuit d'eau en bleu, copeaux restés (rouge) et zones chaudes."""
import bpy, bmesh, numpy as np, math, sys, json, random
from mathutils import Vector
argv = sys.argv[sys.argv.index('--') + 1:]
RX, RY, SPP, OUT, CFG = int(argv[0]), int(argv[1]), int(argv[2]), argv[3], argv[4]
VIEW = argv[5] if len(argv) > 5 else 'hero'
S = 0.01
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
def tris(path):
    d = open(path, 'rb').read(); n = int(np.frombuffer(d, np.uint32, 1, 80)[0])
    rec = np.frombuffer(d, np.dtype([('n', '<f4', 3), ('v', '<f4', (3, 3)), ('a', '<u2')]), n, 84)
    return rec['v'].astype(np.float64)
def build(name, T, m):
    flat = np.round(T.reshape(-1, 3), 4); uniq, inv = np.unique(flat, axis=0, return_inverse=True)
    me = bpy.data.meshes.new(name); me.from_pydata((uniq * S).tolist(), [], inv.reshape(-1, 3).tolist()); me.update()
    me.materials.append(m)
    bm = bmesh.new(); bm.from_mesh(me)
    for f in bm.faces: f.smooth = True
    for e in bm.edges:
        if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > 0.5: e.smooth = False
    bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new(name, me); scene.collection.objects.link(ob); return ob
def principled(name, color, metal=0.0, rough=0.4, alpha=1.0, emis=None, estr=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Metallic'].default_value = metal; b.inputs['Roughness'].default_value = rough
    b.inputs['Alpha'].default_value = alpha
    if emis:
        b.inputs['Emission Color'].default_value = (*emis, 1); b.inputs['Emission Strength'].default_value = estr
    return m
M_GLASS = principled('culasse_xray', (0.78, 0.82, 0.88), 0.6, 0.35, 0.07)
M_WATER = principled('circuit', (0.02, 0.22, 0.85), 0.0, 0.25, 0.42, (0.02, 0.3, 1.0), 0.8)
M_CHIP = principled('copeau', (0.85, 0.06, 0.08), 0.7, 0.25, 1.0, (0.9, 0.05, 0.05), 1.2)
M_FLOOR = principled('sol', (0.010, 0.012, 0.028), 0.0, 0.35)
build('culasse', tris('/home/claude/zc/live/head_full.stl'), M_GLASS)
build('circuit', tris('/home/claude/zc/live/fluid_full.stl'), M_WATER)
R = json.load(open('/home/claude/zc/trap/results.json'))
cf = [c for c in R['configs'] if c['id'] == CFG][0]
pts = np.array(cf['points']) if cf['points'] else np.zeros((0, 3))
# copeaux restés
def chip_mesh():
    me = bpy.data.meshes.new('chip'); vs = []; fs = []; n = 14; arc = math.radians(260); r0, w, t = 2.2, 2.0, 0.55
    for i in range(n + 1):
        a = arc * i / n; z = 0.6 * i / n
        for dw in (0, w):
            for dt in (0, t): vs.append(((r0 + dt) * math.cos(a) * S, (r0 + dt) * math.sin(a) * S, (z + dw) * S))
    for i in range(n):
        a = i * 4; b = a + 4
        fs += [(a, a + 1, b + 1, b), (a + 2, b + 2, b + 3, a + 3), (a, b, b + 2, a + 2), (a + 1, a + 3, b + 3, b + 1)]
    me.from_pydata(vs, [], fs); me.materials.append(M_CHIP); me.update(); return me
cm = chip_mesh(); rnd = random.Random(2)
for p in pts:
    ob = bpy.data.objects.new('copeau', cm); scene.collection.objects.link(ob)
    ob.location = Vector(p) * S; ob.scale = (1.7, 1.7, 1.7); ob.rotation_euler = (rnd.uniform(0, 6.3), rnd.uniform(0, 6.3), rnd.uniform(0, 6.3))
# zones chaudes : amas de copeaux (cases de 15 mm), halo émissif proportionnel au nombre
if len(pts):
    B = 15.0; key = np.floor(pts / B).astype(int); u, inv, cnt = np.unique(key, axis=0, return_inverse=True, return_counts=True)
    mx = cnt.max()
    for k in range(len(u)):
        c = pts[inv == k].mean(0); f = cnt[k] / mx
        col = (1.0, 0.55 - 0.5 * f, 0.03)
        m = principled(f'halo{k}', col, 0, 0.5, 0.30 + 0.35 * f, col, 4.0 + 10 * f)
        bpy.ops.mesh.primitive_uv_sphere_add(radius=(5 + 9 * math.sqrt(f)) * S, location=Vector(c) * S, segments=24, ring_count=12)
        o = bpy.context.object; o.data.materials.append(m); bpy.ops.object.shade_smooth()
bpy.ops.mesh.primitive_plane_add(size=60, location=(0, 0, -0.002)); bpy.context.object.data.materials.append(M_FLOOR)
def area(name, loc, target, size, energy, color):
    l = bpy.data.lights.new(name, 'AREA'); l.size = size; l.energy = energy; l.color = color
    o = bpy.data.objects.new(name, l); scene.collection.objects.link(o); o.location = loc
    o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler(); return o
tgt = (0.0, 0.0, 0.6)
area('key', (4.2, -3.4, 4.6), tgt, 3.5, 200, (1.0, 0.97, 0.93))
area('top', (0.2, 0.0, 5.5), tgt, 6.0, 110, (0.95, 0.97, 1.0))
area('rim', (-4.5, 2.5, 2.6), tgt, 3.0, 170, (0.55, 0.35, 1.0))
w = bpy.data.worlds.new('w'); scene.world = w; w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = (0.012, 0.014, 0.035, 1)
cam = bpy.data.cameras.new('cam'); co = bpy.data.objects.new('cam', cam); scene.collection.objects.link(co); scene.camera = co
if VIEW == 'hero': co.location = (3.2, -4.6, 3.6); look = (0.05, 0.0, 0.72); cam.lens = 50
else: co.location = (0.02, -0.01, 6.6); look = (0.02, 0.0, 0.6); cam.lens = 52
co.rotation_euler = (Vector(look) - Vector(co.location)).to_track_quat('-Z', 'Y').to_euler()
scene.render.engine = 'CYCLES'; scene.cycles.device = 'CPU'; scene.cycles.samples = SPP; scene.cycles.use_denoising = True
scene.cycles.max_bounces = 8; scene.cycles.transparent_max_bounces = 24
scene.render.resolution_x = RX; scene.render.resolution_y = RY; scene.render.threads_mode = 'FIXED'; scene.render.threads = 2
scene.render.image_settings.file_format = 'PNG'; scene.render.filepath = OUT
try: scene.view_settings.view_transform = 'AgX'; scene.view_settings.look = 'AgX - Medium High Contrast'
except Exception as e: print('view', e)
if len(argv) > 6: bpy.ops.wm.save_as_mainfile(filepath=argv[6])
bpy.ops.render.render(write_still=True)
print('rendu', OUT, 'copeaux', len(pts))

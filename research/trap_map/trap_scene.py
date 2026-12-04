"""Scène Blender de la carte des pièges (culasse détaillée, soupapes, circuit d'eau coloré par la vitesse du lavage).
Mode glb  : exporte le modèle 3D pour la console web.
Mode anim : ajoute copeaux et zones chaudes, tourne autour de la culasse, rend les images.
Usage : python3 trap_scene.py -- glb OUT.glb
        python3 trap_scene.py -- anim OUTDIR RX RY SPP NFRAMES CONFIG [FRAME_START FRAME_END]"""
import bpy, bmesh, numpy as np, math, sys, json, random
from mathutils import Vector
from scipy.spatial import cKDTree
argv = sys.argv[sys.argv.index('--') + 1:]
MODE = argv[0]
S = 0.01
HD = '/home/claude/zc/hd/'; TR = '/home/claude/zc/trap/'
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
def tris(path):
    d = open(path, 'rb').read(); n = int(np.frombuffer(d, np.uint32, 1, 80)[0])
    rec = np.frombuffer(d, np.dtype([('n', '<f4', 3), ('v', '<f4', (3, 3)), ('a', '<u2')]), n, 84)
    T = rec['v'].astype(np.float64).copy()
    T[..., 1] *= -1; T[..., 2] = 128 - T[..., 2]          # position d'usinage : plan de joint en haut
    return T                                              # deux symétries = une rotation : normales conservées
def build(name, T, m, scale=S):
    flat = np.round(T.reshape(-1, 3), 4); uniq, inv = np.unique(flat, axis=0, return_inverse=True)
    me = bpy.data.meshes.new(name); me.from_pydata((uniq * scale).tolist(), [], inv.reshape(-1, 3).tolist()); me.update()
    me.materials.append(m)
    bm = bmesh.new(); bm.from_mesh(me)
    for f in bm.faces: f.smooth = True
    for e in bm.edges:
        if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > 0.6: e.smooth = False
    bm.to_mesh(me); bm.free()
    ob = bpy.data.objects.new(name, me); scene.collection.objects.link(ob); return ob, uniq
def principled(name, color, metal=0.0, rough=0.4, alpha=1.0, emis=None, estr=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True; b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Metallic'].default_value = metal; b.inputs['Roughness'].default_value = rough
    b.inputs['Alpha'].default_value = alpha
    if alpha < 1:
        try: m.surface_render_method = 'BLENDED'
        except Exception: pass
    if emis:
        b.inputs['Emission Color'].default_value = (*emis, 1); b.inputs['Emission Strength'].default_value = estr
    return m, b
M_GLASS, _ = principled('Culasse', (0.78, 0.82, 0.88), 0.6, 0.35, 0.08)
M_VALVE, _ = principled('Soupapes', (0.55, 0.57, 0.60), 1.0, 0.28)
M_WATER, bW = principled('Circuit', (1, 1, 1), 0.0, 0.3, 0.55)
nt = M_WATER.node_tree; ca = nt.nodes.new('ShaderNodeVertexColor'); ca.layer_name = 'Vitesse'
nt.links.new(ca.outputs['Color'], bW.inputs['Base Color']); nt.links.new(ca.outputs['Color'], bW.inputs['Emission Color']); bW.inputs['Emission Strength'].default_value = 0.35
head, _ = build('Culasse', tris(HD + 'head_full.stl'), M_GLASS)
valves, _ = build('Soupapes', tris(HD + 'valves_full.stl'), M_VALVE)
water, wv = build('Circuit', tris(HD + 'fluid_full.stl'), M_WATER)
# couleur du circuit = vitesse du lavage (rouge lent -> orange -> bleu rapide), voxels de la simulation
R = json.load(open(TR + 'results.json')); sp = np.load(TR + 'speed_rel.npy'); org = np.array(R['origin'])
cells = np.argwhere(sp > 0); tree = cKDTree(org + 3.0 * cells)
_, ix = tree.query(wv, k=4); s = sp[cells[ix, 0], cells[ix, 1], cells[ix, 2]].mean(1)
red, ora, blu = np.array([0.84, 0.09, 0.17]), np.array([0.94, 0.54, 0.10]), np.array([0.08, 0.44, 0.84])
def col(v):
    if v < 0.08: return red
    if v < 0.35: return red + (ora - red) * (v - 0.08) / 0.27
    return ora + (blu - ora) * min(1, (v - 0.35) / 0.5)
vc = np.array([col(v) for v in s])
attr = water.data.color_attributes.new('Vitesse', 'FLOAT_COLOR', 'POINT')
attr.data.foreach_set('color', np.hstack([vc, np.ones((len(vc), 1))]).astype(np.float32).ravel())
print('modèle : culasse', len(head.data.polygons), 'soupapes', len(valves.data.polygons), 'circuit', len(water.data.polygons))

if MODE == 'glb':
    for o in scene.objects: o.select_set(True)
    bpy.ops.export_scene.gltf(filepath=argv[1], export_format='GLB', use_selection=True, export_apply=True,
                              export_normals=True, export_vertex_color='ACTIVE', export_all_vertex_colors=False)
    print('glb', argv[1]); sys.exit(0)

OUTDIR, RX, RY, SPP, NF, CFG = argv[1], int(argv[2]), int(argv[3]), int(argv[4]), int(argv[5]), argv[6]
F0 = int(argv[7]) if len(argv) > 7 else 1; F1 = int(argv[8]) if len(argv) > 8 else NF
cf = [c for c in R['configs'] if c['id'] == CFG][0]; pts = np.array(cf['points']) if cf['points'] else np.zeros((0, 3))
M_CHIP, _ = principled('Copeau', (0.85, 0.06, 0.08), 0.7, 0.25, 1.0, (0.9, 0.05, 0.05), 1.5)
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
if len(pts):
    B = 15.0; key = np.floor(pts / B).astype(int); u, inv, cnt = np.unique(key, axis=0, return_inverse=True, return_counts=True); mx = cnt.max()
    for k in range(len(u)):
        c = pts[inv == k].mean(0); f = cnt[k] / mx; cc = (1.0, 0.55 - 0.5 * f, 0.03)
        m, _ = principled(f'zone{k}', cc, 0, 0.5, 0.25 + 0.3 * f, cc, 2.5 + 6 * f)
        bpy.ops.mesh.primitive_uv_sphere_add(radius=(5 + 9 * math.sqrt(f)) * S, location=Vector(c) * S, segments=24, ring_count=12)
        o = bpy.context.object; o.data.materials.append(m); bpy.ops.object.shade_smooth()
M_FLOOR, _ = principled('Sol', (0.010, 0.012, 0.028), 0.0, 0.35)
bpy.ops.mesh.primitive_plane_add(size=60, location=(0, 0, -0.002)); bpy.context.object.data.materials.append(M_FLOOR)
def area(name, loc, target, size, energy, color):
    l = bpy.data.lights.new(name, 'AREA'); l.size = size; l.energy = energy; l.color = color
    o = bpy.data.objects.new(name, l); scene.collection.objects.link(o); o.location = loc
    o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler(); return o
tgt = (0.0, 0.0, 0.6)
area('key', (4.2, -3.4, 4.6), tgt, 3.5, 200, (1.0, 0.97, 0.93)); area('top', (0.2, 0.0, 5.5), tgt, 6.0, 110, (0.95, 0.97, 1.0)); area('rim', (-4.5, 2.5, 2.6), tgt, 3.0, 170, (0.55, 0.35, 1.0))
w = bpy.data.worlds.new('w'); scene.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (0.012, 0.014, 0.035, 1)
cam = bpy.data.cameras.new('cam'); co = bpy.data.objects.new('cam', cam); scene.collection.objects.link(co); scene.camera = co; cam.lens = 50
piv = bpy.data.objects.new('pivot', None); scene.collection.objects.link(piv); piv.location = (0.03, 0, 0.6)
co.parent = piv; co.location = (3.0, -4.9, 3.0)
look = Vector((0, 0, 0.0)); co.rotation_euler = (look - Vector(co.location)).to_track_quat('-Z', 'Y').to_euler()
piv.rotation_euler = (0, 0, 0); piv.keyframe_insert('rotation_euler', frame=1)
piv.rotation_euler = (0, 0, 2 * math.pi * NF / (NF + 1)); piv.keyframe_insert('rotation_euler', frame=NF)
for fc in piv.animation_data.action.fcurves if hasattr(piv.animation_data.action, 'fcurves') else []:
    for kp in fc.keyframe_points: kp.interpolation = 'LINEAR'
try:
    for layer in piv.animation_data.action.layers:
        for strip in layer.strips:
            for cb in strip.channelbags:
                for fc in cb.fcurves:
                    for kp in fc.keyframe_points: kp.interpolation = 'LINEAR'
except Exception as e: print('interp', e)
scene.frame_start = 1; scene.frame_end = NF
scene.render.engine = 'CYCLES'; scene.cycles.device = 'CPU'; scene.cycles.samples = SPP; scene.cycles.use_denoising = True
scene.cycles.max_bounces = 6; scene.cycles.transparent_max_bounces = 16
scene.render.resolution_x = RX; scene.render.resolution_y = RY; scene.render.threads_mode = 'FIXED'; scene.render.threads = 2
scene.render.image_settings.file_format = 'JPEG'; scene.render.image_settings.quality = 90
try: scene.view_settings.view_transform = 'AgX'; scene.view_settings.look = 'AgX - Medium High Contrast'
except Exception as e: print('view', e)
bpy.ops.wm.save_as_mainfile(filepath=OUTDIR + '/carte_pieges_tournant.blend')
for f in range(F0, F1 + 1):
    scene.frame_set(f); scene.render.filepath = f'{OUTDIR}/f{f:03d}.jpg'; bpy.ops.render.render(write_still=True); print('image', f, flush=True)

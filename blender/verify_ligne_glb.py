"""Checks server/public/assets/ligne_scene.glb (fresh re-import) and renders check images.

    Blender -b -P verify_ligne_glb.py [-- path/to/ligne_scene.glb]

Prints every contract node with its origin and bounding box (mm, Z up; bbox includes children), checks the robot
parent chain and joint axes, the UVs and orientation of the two display faces, then renders
blender/test/check_ligne_glb.png and check_ligne_glb_op30.png from the re-imported GLB. Exit 1 if a check fails.
"""
import bpy, json, math, os, struct, sys
import numpy as np
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..'))
ARGV = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
GLB = ARGV[0] if ARGV else os.path.join(ROOT, 'server', 'public', 'assets', 'ligne_scene.glb')
REQUIRED = ['OP20', 'Fraise', 'Culasse_OP20', 'Broche_OP20', 'Convoyeur_1', 'Chemin_1', 'Chemin_1_fin', 'Convoyeur_2',
            'Chemin_2', 'Chemin_2_fin', 'Culasse_Transit', 'OP30', 'Cabine_OP30', 'Vitres_OP30', 'Robot_Base',
            'Robot_J1', 'Robot_J2', 'Robot_J3', 'Robot_J4', 'Robot_J5', 'Robot_J6', 'Robot_Pince', 'Culasse_OP30',
            'Buse_OP30_A', 'Buse_OP30_B', 'Jet_OP30_A', 'Jet_OP30_B', 'OP40', 'Culasse_OP40', 'Tamis', 'Camera_OP40',
            'Jets_OP40', 'Ecran_OP40', 'Ecran_OP40_Face', 'Ecran_Carte', 'Ecran_Carte_Face',
            'Panneau_1', 'Panneau_2', 'Panneau_3', 'Panneau_4', 'Sol', 'Decor']
FAIL = []


def check(ok, msg):
    print(('  OK   ' if ok else '  FAIL ') + msg)
    if not ok:
        FAIL.append(msg)


raw = open(GLB, 'rb').read(); jl = struct.unpack('<I', raw[12:16])[0]; J = json.loads(raw[20:20 + jl])
print(f'\nGLB {GLB}: {len(raw) / 1e6:.2f} MB, {len(J["nodes"])} nodes, {len(J["meshes"])} meshes, '
      f'{len(J.get("materials", []))} materials, extensionsUsed={J.get("extensionsUsed", [])}')
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=GLB)
O = bpy.data.objects
bpy.context.view_layer.update()


def tree_bbox(o):
    pts = []
    for d in [o] + list(o.children_recursive):
        if d.type == 'MESH' and len(d.data.vertices):
            co = np.empty(len(d.data.vertices) * 3); d.data.vertices.foreach_get('co', co)
            M = np.array(d.matrix_world); P = co.reshape(-1, 3) @ M[:3, :3].T + M[:3, 3]
            pts.append(P)
    if not pts:
        return None
    P = np.vstack(pts) * 100.0
    return P.min(0), P.max(0)


print(f'\n{"node":18s} {"parent":14s} {"origin mm (Z up)":>24s}  {"bbox min mm (incl. children)":>30s}  {"bbox max mm":>26s}')
for n in REQUIRED:
    o = O.get(n)
    if o is None:
        print(f'{n:18s} MISSING'); continue
    t = o.matrix_world.translation * 100; bb = tree_bbox(o)
    bbs = ('%8.0f %8.0f %8.0f' % tuple(bb[0]), '%8.0f %8.0f %8.0f' % tuple(bb[1])) if bb else ('(empty)', '')
    print(f'{n:18s} {(o.parent.name if o.parent else "-"):14s} {"%7.1f %7.1f %7.1f" % tuple(t):>24s}  {bbs[0]:>30s}  {bbs[1]:>26s}')

print('\nContract checks')
missing = [n for n in REQUIRED if n not in O]
check(not missing, f'{len(REQUIRED)} contract nodes present' + (f' - MISSING {missing}' if missing else ''))
check('KHR_draco_mesh_compression' not in J.get('extensionsUsed', []) and len(raw) < 30e6, f'no Draco, {len(raw) / 1e6:.1f} MB < 30 MB')
chain, o = [], O.get('Culasse_OP30')
while o is not None:
    chain.append(o.name); o = o.parent
expect = ['Culasse_OP30', 'Robot_Pince', 'Robot_J6', 'Robot_J5', 'Robot_J4', 'Robot_J3', 'Robot_J2', 'Robot_J1', 'Robot_Base', 'OP30']
check(chain == expect, 'robot chain: ' + ' <- '.join(chain))
fo = O['Fraise'].matrix_world.translation * 100
check((fo - Vector((-200, 0, 128))).length < 0.05 and O['Fraise'].parent.name == 'OP20', f'Fraise in OP20, origin {tuple(round(v, 1) for v in fo)}')
bo = O['Broche_OP20'].matrix_world.translation * 100
check((bo - fo).length < 0.05, 'Broche_OP20 origin = Fraise origin (translate both along X)')
ct = O['Culasse_Transit'].matrix_world.translation * 100; c1 = O['Chemin_1'].matrix_world.translation * 100
bb = tree_bbox(O['Culasse_Transit'])
check((ct - c1).length < 0.05 and abs(bb[0][2] - ct.z) < 0.1 and abs((bb[0][0] + bb[1][0]) / 2 - ct.x) < 0.6
      and abs((bb[0][1] + bb[1][1]) / 2 - ct.y) < 0.6,
      f'Culasse_Transit on Chemin_1, origin = centre of its bottom face ({tuple(round(v, 1) for v in ct)})')
for k in '12':
    a = O[f'Chemin_{k}'].matrix_world.translation * 100; b = O[f'Chemin_{k}_fin'].matrix_world.translation * 100
    top = tree_bbox(O[f'Convoyeur_{k}'])[1][2]
    check(abs(a.z - top) < 0.5 and abs(b.z - top) < 0.5 and abs(a.y - b.y) < 0.01,
          f'Chemin_{k} -> Chemin_{k}_fin: x {a.x:.0f} -> {b.x:.0f} mm ({b.x - a.x:.0f} mm of travel) at conveyor top z={top:.0f}')
# joint axes (world direction of the documented local axis) and position of the pivots
print('\nRobot joints (rest pose): pivot mm, rotation axis in world (Z up) and in glTF local terms')
axes = {'Robot_J1': (2, 'glTF local +Y'), 'Robot_J2': (0, 'glTF local +X'), 'Robot_J3': (0, 'glTF local +X'),
        'Robot_J4': (0, 'glTF local +X'), 'Robot_J5': (0, 'glTF local +X'), 'Robot_J6': (0, 'glTF local +X')}
W = {n: O[n].matrix_world for n in axes}
for n, (col, txt) in axes.items():
    ax = W[n].to_3x3().col[col].normalized(); p = W[n].translation * 100
    print(f'  {n:9s} pivot {tuple(round(v, 1) for v in p)}  axis world {tuple(round(v, 3) for v in ax)}  = {txt}')
check(abs(W['Robot_J1'].to_3x3().col[2].normalized().z - 1) < 1e-4, 'J1 axis vertical')
check(abs(W['Robot_J2'].to_3x3().col[0].z) < 1e-4 and (W['Robot_J2'].to_3x3().col[0] - W['Robot_J3'].to_3x3().col[0]).length < 1e-4,
      'J2 and J3 axes horizontal and parallel')
d = (W['Robot_J5'].translation - W['Robot_J4'].translation).normalized()
check((W['Robot_J4'].to_3x3().col[0].normalized() - d).length < 1e-3, 'J4 axis along the forearm (elbow -> wrist)')
a5 = W['Robot_J5'].to_3x3().col[0].normalized()
check(abs(a5.dot(W['Robot_J4'].to_3x3().col[0].normalized())) < 1e-3 and abs(a5.dot(W['Robot_J6'].to_3x3().col[0].normalized())) < 1e-3,
      'J5 axis perpendicular to forearm and tool axes')
check((W['Robot_J6'].to_3x3().col[0].normalized() - Vector((1, 0, 0))).length < 1e-4, 'J6 axis = tool axis (+X world)')
# display faces: UV range and orientation (u to the viewer's right, v up)
for n in ('Ecran_OP40_Face', 'Ecran_Carte_Face'):
    me = O[n].data; uv = me.uv_layers.active
    if uv is None:
        check(False, f'{n} has no UVs'); continue
    U = np.array([d.uv[:] for d in uv.data]); M = O[n].matrix_world
    P = [M @ me.vertices[l.vertex_index].co for l in me.loops]
    nrm = (M.to_3x3() @ me.polygons[0].normal).normalized(); right = Vector((0, 0, 1)).cross(nrm).normalized()
    i00 = int(np.argmin(U[:, 0] + U[:, 1])); i10 = int(np.argmax(U[:, 0] - U[:, 1])); i01 = int(np.argmax(U[:, 1] - U[:, 0]))
    ok_u = (P[i10] - P[i00]).dot(right) > 0; ok_v = (P[i01] - P[i00]).z > 0
    check(np.allclose(U.min(0), 0, atol=1e-4) and np.allclose(U.max(0), 1, atol=1e-4) and ok_u and ok_v and len(me.vertices) == 4 and len(me.polygons) <= 2,
          f'{n}: 4-vertex quad (2 glTF triangles), UV {U.min(0).round(3)}..{U.max(0).round(3)}, u -> right, v -> up seen from the front '
          f'(normal {tuple(round(v, 2) for v in nrm)}), emissive {tuple(round(c, 3) for c in me.materials[0].node_tree.nodes["Principled BSDF"].inputs["Emission Color"].default_value[:3])}')

# ------------------------------------------------------------------ check renders of the re-imported GLB
scene = bpy.context.scene
w = bpy.data.worlds.new('w'); scene.world = w; w.node_tree.nodes['Background'].inputs[0].default_value = (0.32, 0.34, 0.38, 1)
for nm, loc, size, en in (('key', (35, -55, 50), 40, 90000), ('fill', (-20, -30, 30), 30, 30000)):
    l = bpy.data.lights.new(nm, 'AREA'); l.size = size; l.energy = en
    o = bpy.data.objects.new(nm, l); scene.collection.objects.link(o); o.location = loc
    o.rotation_euler = (Vector((20, 0, -2)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
cd = bpy.data.cameras.new('c'); cam = bpy.data.objects.new('c', cd); scene.collection.objects.link(cam); scene.camera = cam
scene.render.engine = 'CYCLES'
try:
    cp = bpy.context.preferences.addons['cycles'].preferences; cp.compute_device_type = 'METAL'; cp.get_devices()
    for dv in cp.devices:
        dv.use = dv.type == 'METAL'
    scene.cycles.device = 'GPU'
except Exception:
    pass
scene.cycles.samples = 32; scene.cycles.use_denoising = True
scene.render.resolution_x, scene.render.resolution_y = 1280, 720
scene.view_settings.view_transform = 'AgX'
os.makedirs(os.path.join(HERE, 'test'), exist_ok=True)
for fname, loc, look, lens in (('check_ligne_glb.png', (20.5, -67, 31.5), (20.1, 2.0, 1.1), 37),
                               ('check_ligne_glb_op30.png', (27.0, -21.0, 9.0), (18.6, 0.0, 1.2), 30)):
    cam.location = loc; cd.lens = lens
    cam.rotation_euler = (Vector(look) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = os.path.join(HERE, 'test', fname)
    bpy.ops.render.render(write_still=True)
    print('  check image', scene.render.filepath)
print('\nRESULT:', 'ALL CHECKS PASSED' if not FAIL else f'{len(FAIL)} FAILED'); sys.stdout.flush()
os._exit(1 if FAIL else 0)

"""Product-film stills and a slow camera move for the jury video (Cycles, Metal GPU, OIDN). No text in any image.

    Blender -b -P render_video.py [-- --only macro,bouclier,orbit] [--samples N] [--orbit-samples N] [--frames 120]

Outputs (blender/renders/video/):
  copeau_macro.png     one curled aluminium chip at the rim of a Ø11 deck port, macro, shallow depth of field,
                       left ~45 % of the frame kept dark for the title.
  bouclier_action.png  head on its fixture during face milling, cut away under the deck: hollow pin feeding the
                       water circuit (filled, glowing blue), water welling out of the deck ports, chips pushed away.
  sans_bouclier.png    same camera/lens/framing (pixel-identical): no water, chips falling into the ports and lying
                       in the circuit (red-tinted).
  orbit/f_0000.jpg ... 30 fps camera move on the OP20 station: three-quarter wide -> push-in and ~25° arc to the
                       hollow pin docked in the Ø28 inlet (JPEG 92).
Exit 0 with 'OUT <dir>' as the last stdout line; 1 on failure (message on stderr).
"""
import bpy, bmesh, importlib.util, math, os, random, sys, time, traceback
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'renders', 'video')
ARGV = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
arg = lambda f, d: ARGV[ARGV.index(f) + 1] if f in ARGV and ARGV.index(f) + 1 < len(ARGV) else d
ONLY = arg('--only', 'macro,bouclier,orbit').split(',')
SPP = int(arg('--samples', 256))
ORBIT_SPP = int(arg('--orbit-samples', 16))
FRAMES = int(arg('--frames', 120))
RES = (1920, 1080)
T0 = time.time(); TIMES = {}


def log(*a):
    print(f'[render_video {time.time() - T0:6.1f}s]', *a, flush=True)


def cycles(scene, spp, res=RES, blur=False):
    scene.render.engine = 'CYCLES'
    try:
        cp = bpy.context.preferences.addons['cycles'].preferences; cp.compute_device_type = 'METAL'; cp.get_devices()
        for d in cp.devices:
            d.use = d.type == 'METAL'
        scene.cycles.device = 'GPU' if any(d.type == 'METAL' for d in cp.devices) else 'CPU'
    except Exception:
        scene.cycles.device = 'CPU'
    c = scene.cycles
    c.samples = spp; c.use_adaptive_sampling = True; c.adaptive_threshold = 0.015; c.use_denoising = True
    try:
        c.denoiser = 'OPENIMAGEDENOISE'; c.denoising_use_gpu = True
    except Exception:
        pass
    c.max_bounces = 10; c.glossy_bounces = 6; c.diffuse_bounces = 3; c.transmission_bounces = 10; c.transparent_max_bounces = 8
    c.caustics_reflective = False; c.caustics_refractive = False; c.blur_glossy = 0.5
    scene.render.use_persistent_data = True
    scene.render.resolution_x, scene.render.resolution_y = res; scene.render.resolution_percentage = 100
    scene.render.use_motion_blur = blur; scene.render.motion_blur_shutter = 0.5
    scene.view_settings.view_transform = 'AgX'
    try:
        scene.view_settings.look = 'AgX - Medium High Contrast'
    except Exception:
        pass


def still(scene, path):
    scene.render.image_settings.file_format = 'PNG'; scene.render.image_settings.color_mode = 'RGB'
    scene.render.filepath = path
    t = time.time(); bpy.ops.render.render(write_still=True); dt = time.time() - t
    if not os.path.isfile(path):
        raise RuntimeError(f'no output {path}')
    TIMES[os.path.basename(path)] = round(dt, 1); log(f'{path}  {dt:.1f} s')


def mat(name, base, metal=0.0, rough=0.4, emis=None, estr=0.0, transmission=0.0, ior=1.45, coat=0.0, alpha=1.0):
    m = bpy.data.materials.new(name); b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*base, 1); b.inputs['Metallic'].default_value = metal
    b.inputs['Roughness'].default_value = rough; b.inputs['Transmission Weight'].default_value = transmission
    b.inputs['IOR'].default_value = ior; b.inputs['Alpha'].default_value = alpha
    if coat:
        b.inputs['Coat Weight'].default_value = coat
    if emis:
        b.inputs['Emission Color'].default_value = (*emis, 1); b.inputs['Emission Strength'].default_value = estr
    return m


def chip_mesh(name, unit, seed=0, L=5.6, w=2.0, t=0.32, R=1.45, pitch=1.1, twist=0.5, N=90, M=12, m_list=()):
    """Curled machining chip (mm, scaled by `unit`): ribbon bent on radius R, helical pitch, twist,
    serrated free edge (saw teeth), obliquely cut ends."""
    rnd = random.Random(seed); vs = []
    for i in range(N + 1):
        s = L * i / N; th = s / R; a = twist * (s / L - 0.5)
        saw = 0.20 * ((s / 0.30 + rnd.uniform(-0.05, 0.05)) % 1.0)
        end = min(1.0, s / 0.6, (L - s) / 0.6)
        wl = -w / 2 + 0.25 * (1 - end); wr = w / 2 - saw - 0.45 * (1 - end)
        for tt in (0.0, t):
            r = R + tt * (0.85 + 0.15 * math.cos(3 * th))
            for j in range(M + 1):
                v = wl + (wr - wl) * j / M; rr = r + v * math.sin(a)
                vs.append(Vector((rr * math.cos(th), v * math.cos(a) + pitch * s / L, rr * math.sin(th))) * unit)
    idx = lambda i, k, j: (i * 2 + k) * (M + 1) + j
    fs = []
    for i in range(N):
        for j in range(M):
            fs.append((idx(i, 0, j), idx(i + 1, 0, j), idx(i + 1, 0, j + 1), idx(i, 0, j + 1)))
            fs.append((idx(i, 1, j), idx(i, 1, j + 1), idx(i + 1, 1, j + 1), idx(i + 1, 1, j)))
        for j in (0, M):
            fs.append((idx(i, 0, j), idx(i, 1, j), idx(i + 1, 1, j), idx(i + 1, 0, j)))
    for i in (0, N):
        for j in range(M):
            fs.append((idx(i, 0, j), idx(i, 0, j + 1), idx(i, 1, j + 1), idx(i, 1, j)))
    me = bpy.data.meshes.new(name); me.from_pydata([tuple(v) for v in vs], [], fs)
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons)); me.set_sharp_from_angle(angle=math.radians(40))
    for m in m_list:
        me.materials.append(m)
    return me


def look_at(ob, loc, target):
    ob.location = loc; ob.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()


def area(scene, name, loc, target, size, energy, color=(1, 1, 1), glossy=True, size_y=None):
    l = bpy.data.lights.new(name, 'AREA'); l.energy = energy; l.color = color
    if size_y:
        l.shape = 'RECTANGLE'; l.size = size; l.size_y = size_y
    else:
        l.size = size
    o = bpy.data.objects.new(name, l); scene.collection.objects.link(o); look_at(o, loc, target); o.visible_glossy = glossy
    return o


# =============================================================== 1. macro
def shot_macro():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene; mm = 0.001                       # this scene is in metres: real depth of field
    # machined deck (aluminium, face-milling arcs) around a Ø11 port with a 0.4 mm chamfer
    deck = mat('Plan_de_joint', (0.80, 0.81, 0.83), 1.0, 0.24)
    nt = deck.node_tree; b = nt.nodes['Principled BSDF']; tc = nt.nodes.new('ShaderNodeTexCoord')
    mp = nt.nodes.new('ShaderNodeMapping'); mp.inputs['Location'].default_value = (0.045, -0.055, 0)
    nt.links.new(tc.outputs['Object'], mp.inputs['Vector'])
    wv = nt.nodes.new('ShaderNodeTexWave'); wv.wave_type = 'RINGS'; wv.inputs['Scale'].default_value = 520
    wv.inputs['Distortion'].default_value = 0.0; wv.inputs['Detail'].default_value = 0.0
    nt.links.new(mp.outputs['Vector'], wv.inputs['Vector'])
    nz = nt.nodes.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = 2500; nz.inputs['Detail'].default_value = 6
    nt.links.new(tc.outputs['Object'], nz.inputs['Vector'])
    mix = nt.nodes.new('ShaderNodeMath'); mix.operation = 'MULTIPLY_ADD'; mix.inputs[1].default_value = 0.25
    nt.links.new(nz.outputs['Fac'], mix.inputs[0]); nt.links.new(wv.outputs['Fac'], mix.inputs[2])
    bp = nt.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = 0.045; bp.inputs['Distance'].default_value = 0.00002
    nt.links.new(mix.outputs[0], bp.inputs['Height']); nt.links.new(bp.outputs['Normal'], b.inputs['Normal'])
    mr = nt.nodes.new('ShaderNodeMapRange'); mr.inputs['To Min'].default_value = 0.09; mr.inputs['To Max'].default_value = 0.19
    nt.links.new(wv.outputs['Fac'], mr.inputs['Value']); nt.links.new(mr.outputs['Result'], b.inputs['Roughness'])
    prof = [(-25, 5.5), (-0.4, 5.5), (0, 5.9), (0, 7), (0, 9), (0, 13), (0, 20), (0, 40), (0, 80), (0, 160), (-25, 160)]
    segs = 512; verts, faces = [], []
    for k in range(segs):
        a = 2 * math.pi * k / segs
        verts += [(r * math.cos(a) * mm, r * math.sin(a) * mm, u * mm) for u, r in prof]
    n = len(prof)
    for k in range(segs):
        k2 = (k + 1) % segs
        for i in range(n):
            i2 = (i + 1) % n
            faces.append((k * n + i, k * n + i2, k2 * n + i2, k2 * n + i))
    bore = mat('Alesage', (0.04, 0.04, 0.045), 0.6, 0.55)                  # inside of the port: reads as a dark hole
    me = bpy.data.meshes.new('deck'); me.from_pydata(verts, [], faces); me.materials.append(deck); me.materials.append(bore)
    me.polygons.foreach_set('material_index', [1 if (f % n) == 0 else 0 for f in range(len(faces))])
    bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons)); me.set_sharp_from_angle(angle=math.radians(20))
    sc.collection.objects.link(bpy.data.objects.new('Plan_de_joint', me))
    # the chip: bright aluminium, one end over the rim of the port
    alu = mat('Copeau_alu', (0.95, 0.95, 0.97), 1.0, 0.22)
    nt = alu.node_tree; b = nt.nodes['Principled BSDF']; nz = nt.nodes.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = 4000
    mr = nt.nodes.new('ShaderNodeMapRange'); mr.inputs['To Min'].default_value = 0.14; mr.inputs['To Max'].default_value = 0.34
    nt.links.new(nz.outputs['Fac'], mr.inputs['Value']); nt.links.new(mr.outputs['Result'], b.inputs['Roughness'])
    chip = bpy.data.objects.new('Copeau', chip_mesh('copeau', mm, seed=3, m_list=(alu,))); sc.collection.objects.link(chip)
    chip.rotation_euler = (math.radians(84), math.radians(-18), math.radians(-25))
    bpy.context.view_layer.update()
    P = [chip.matrix_world @ v.co for v in chip.data.vertices]; c = sum(P, Vector()) / len(P)
    chip.location = Vector((-6.6 * mm, -2.2 * mm, 0)) - Vector((c.x, c.y, 0))
    bpy.context.view_layer.update()
    zmin = min((chip.matrix_world @ v.co).z for v in chip.data.vertices); chip.location.z -= zmin - 0.01 * mm
    bpy.context.view_layer.update()
    P = [chip.matrix_world @ v.co for v in chip.data.vertices]; c = sum(P, Vector()) / len(P)
    # world, lights (from the back-right and behind: the left of the frame stays dark)
    w = bpy.data.worlds.new('noir'); sc.world = w; w.node_tree.nodes['Background'].inputs[0].default_value = (0.0015, 0.002, 0.004, 1)
    # deck: one dim key from the back-right + a broad sheen far behind (soft gradient around the port);
    # chip: rim / kick / top lights linked to the chip only (Cycles light linking) so it pops while the deck stays dark
    cd = bpy.data.cameras.new('macro'); cd.lens = 100; cd.clip_start = 0.002; cd.clip_end = 2.0
    cam = bpy.data.objects.new('macro', cd); sc.collection.objects.link(cam); sc.camera = cam
    look_at(cam, c + Vector((-47 * mm, -66 * mm, 36 * mm)), c + Vector((3.0 * mm, 2.0 * mm, 0)))
    cd.shift_x = -0.17
    cd.dof.use_dof = True; cd.dof.focus_object = chip; cd.dof.aperture_fstop = 9.0
    chip_only = bpy.data.collections.new('copeau_seul'); chip_only.objects.link(chip)
    # key placed so that its mirror image on the deck sits just behind the port's far rim: a soft halo
    # that silhouettes the dark hole (and stays in the right half of the frame)
    C = cam.location.copy(); Mh = Vector((5.5 * mm, 8.0 * mm, 0)); Lp = C + (Mh - C) * 2.6
    area(sc, 'key', Vector((Lp.x, Lp.y, -Lp.z)), Mh, 0.022, 0.0045, (1.0, 0.97, 0.92))
    area(sc, 'sheen', c + Vector((260 * mm, 220 * mm, 38 * mm)), c + Vector((10 * mm, 20 * mm, 0)), 0.12, 0.004, (0.70, 0.80, 1.0))
    for nm_, off, size, en, col in (('rim', (22, 70, 14), 0.008, 0.030, (0.85, 0.9, 1.0)), ('kick', (45, -25, 10), 0.006, 0.012, (1.0, 0.78, 0.5)),
                                    ('dessus', (-8, -14, 45), 0.010, 0.010, (1.0, 1.0, 1.0))):
        l = area(sc, nm_, c + Vector(off) * mm, c, size, en, col)
        l.light_linking.receiver_collection = chip_only
    sc.view_settings.exposure = 0.0
    cycles(sc, SPP)
    from bpy_extras.object_utils import world_to_camera_view
    bpy.context.view_layer.update()
    for o in [o for o in sc.objects if o.type == 'LIGHT']:
        m = o.location.copy(); m.z = -m.z; cp_ = cam.location
        t = cp_.z / (cp_.z - m.z); hit = cp_ + (m - cp_) * t
        u = world_to_camera_view(sc, cam, hit); log(f'  mirror of {o.name}: frame ({u.x:.2f}, {u.y:.2f})')
    still(sc, os.path.join(OUT, 'copeau_macro.png'))


# =============================================================== twin-based shots (2, 3, 4)
def build_station():
    spec = importlib.util.spec_from_file_location('build_twin', os.path.join(HERE, 'build_twin.py'))
    bt = importlib.util.module_from_spec(spec); sys.modules['build_twin'] = bt; spec.loader.exec_module(bt)
    bt.build_head(); info = bt.build_pin(); bt.build_montage(info); ends = bt.build_line(info); bt.build_esp32(ends); bt.build_fraise()
    O = bpy.data.objects
    me = O['BoitierESP32'].data                              # no text in the video images: drop the lid label lettering
    ink = [i for i, m in enumerate(me.materials) if m and m.name == 'Encre']
    if ink:
        bm = bmesh.new(); bm.from_mesh(me)
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index in ink], context='FACES')
        bm.to_mesh(me); bm.free()
    sc = bpy.context.scene; S = bt.S; V = lambda x, y, z: Vector((x * S, y * S, z * S))
    w = bpy.data.worlds.new('studio'); sc.world = w
    w.node_tree.nodes['Background'].inputs[0].default_value = (0.012, 0.014, 0.035, 1)
    M_FLOOR = mat('sol', (0.010, 0.012, 0.028), 0.0, 0.32); M_TABLE = mat('table_fonte', (0.035, 0.037, 0.042), 0.7, 0.42)
    M_SLOT = mat('rainure', (0.006, 0.006, 0.008), 0.3, 0.6); M_MACH = mat('Peinture_Machine', (0.50, 0.52, 0.55), 0.0, 0.42)
    def box(name, lo, hi, m):
        me = bpy.data.meshes.new(name); bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.scale(bm, vec=Vector(hi) - Vector(lo), verts=bm.verts); bm.to_mesh(me); bm.free(); me.materials.append(m)
        o = bpy.data.objects.new(name, me); sc.collection.objects.link(o); o.location = (Vector(lo) + Vector(hi)) / 2; return o
    box('sol', V(-6000, -6000, -1101), V(6000, 6000, -1100), M_FLOOR)
    box('table_base', V(-700, -420, -1100), V(900, 420, -85), M_TABLE)
    y = -420.0
    for ys in (-252, -126, 0, 126, 252, 420):
        y1 = ys - 9 if ys < 420 else 420
        box(f'table_bande_{ys}', V(-700, y, -85), V(900, y1, -55), M_TABLE); y = ys + 9
        if ys < 420:
            box(f'table_rainure_{ys}', V(-700, ys - 9, -86), V(900, ys + 9, -84), M_SLOT)
    g = bt.Geo()                                              # spindle above the face mill (render-only)
    g.add(bt.cylinder((0, 0, 228), (0, 0, 300), 72, 64, chamfer=2), bt.M_GROUND)
    g.add(bt.cylinder((0, 0, 300), (0, 0, 330), 95, 64, chamfer=2), bt.M_BLACKOX)
    g.add(bt.cylinder((0, 0, 330), (0, 0, 1100), 118, 64, chamfer=6), M_MACH)
    bt.make('Broche', g, (0, 0, 0))
    tgt = V(140, 0, 60)
    area(sc, 'key', tgt + Vector((5.9, -4.8, 6.4)), tgt, 5.0, 520, (1.0, 0.97, 0.93))
    area(sc, 'top', tgt + Vector((0.0, 0.0, 8.0)), tgt, 9.0, 300, (0.95, 0.97, 1.0))
    area(sc, 'fill', tgt + Vector((5.6, 5.0, 2.2)), tgt, 4.0, 140, (0.75, 0.85, 1.0))
    area(sc, 'rim_purple', tgt + Vector((-6.3, -2.8, 4.5)), tgt, 4.0, 420, (0.55, 0.35, 1.0))
    area(sc, 'kick_gold', tgt + Vector((-3.6, 5.0, 2.0)), tgt, 3.0, 320, (1.0, 0.62, 0.12), glossy=False)
    for nm, st in (('Voyant_Vert', 9.0), ('Ecran', 2.5), ('LED_Verte', 6.0)):
        m = bpy.data.materials.get(nm)
        if m:
            m.node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value = st
    return bt, sc, S, V


def set_cutter_x(O, S, x_mm):
    O['Fraise'].location.x = x_mm * S; O['Broche'].location = (x_mm * S, 0, 0)


def key3(ob, attr, values, frames=(0, 1, 2)):
    for f, v in zip(frames, values):
        setattr(ob, attr, v); ob.keyframe_insert(attr, frame=f)


def shots_bouclier(bt, sc, S, V):
    O = bpy.data.objects
    M_SECTION = mat('Section_Coupe', (0.50, 0.52, 0.56), 1.0, 0.42)
    M_WATER = mat('Eau_circuit', (0.03, 0.30, 0.95), 0.0, 0.15, emis=(0.05, 0.38, 1.0), estr=1.2, coat=1.0)   # opaque: fast
    M_CLEAR = mat('Eau_claire', (0.86, 0.95, 1.0), 0.0, 0.02, emis=(0.35, 0.65, 1.0), estr=0.25, transmission=1.0, ior=1.33)
    M_CHIP = mat('Copeau_alu', (0.94, 0.94, 0.96), 1.0, 0.16)
    M_RED = mat('Copeau_piege', (0.85, 0.10, 0.06), 0.6, 0.3, emis=(1.0, 0.08, 0.04), estr=1.6)
    set_cutter_x(O, S, -60.0)                                  # mid-pass over the deck
    cutters = []

    def cutter(targets, lo, hi, m):
        me = bpy.data.meshes.new('decoupe'); bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.scale(bm, vec=V(*hi) - V(*lo), verts=bm.verts); bm.to_mesh(me); bm.free(); me.materials.append(m or M_SECTION)
        o = bpy.data.objects.new('decoupe', me); sc.collection.objects.link(o); o.location = (V(*lo) + V(*hi)) / 2
        o.hide_render = True; cutters.append(o)
        for t in targets:
            md = O[t].modifiers.new('coupe', 'BOOLEAN'); md.object = o; md.operation = 'DIFFERENCE'; md.solver = 'EXACT'
            md.use_self = t in ('SupportPion', 'Flexible'); md.material_mode = 'TRANSFER' if m else 'INDEX'
    # under-deck cutaway: the deck stays as a roof with its ports; the front of the water jacket is opened
    cutter(['Culasse'], (-180, -130, 52), (140, -20, 112), M_SECTION)
    cutter(['Culasse', 'SupportPion'], (140, -130, 30), (276, -34, 112), M_SECTION)   # inlet bore + pin, section y = -34
    cutter(['Flexible'], (140, -130, 30), (276, -34, 112), None)
    for n in ('PionCreux', 'PionCreux_Joint'):
        O[n].hide_render = True
    for n in ('PionCreux_Coupe', 'PionCreux_Coupe_Joint'):
        O[n].hide_render = False
    # water inside the hollow pin and the hose (half cores, same half as the section)
    gw = bt.Geo(); rb = bt.PIN['bore_d'] / 2 - 0.15; x_tip = 171 - bt.PIN['nose_len']; x_barb1 = 171 + bt.PIN['flange_t'] + bt.PIN['body_len'] + bt.PIN['barb_len']
    gw.add(bt.revolve([(x_tip - 171, 0.2), (x_tip - 171, rb), (x_barb1 - 171, rb), (x_barb1 - 171, 0.2)], bt.INLET, (1, 0, 0), 48,
                      a0=-math.pi / 2, a1=math.pi / 2, ref=(0, 1, 0)), M_WATER)
    rh = (bt.PIN['barb_d'] - 1) / 2 - 0.2
    gw.add(bt.revolve([(x_barb1 - 171, 0.2), (x_barb1 - 171, rh), (276 - 171, rh), (276 - 171, 0.2)], bt.INLET, (1, 0, 0), 48,
                      a0=-math.pi / 2, a1=math.pi / 2, ref=(0, 1, 0)), M_WATER)
    water_in = bt.make('Eau_pion', gw, tuple(bt.INLET), smooth=30)
    # water welling up out of the 8 deck ports: dome + short jet + droplets
    dome = [(0.05, 0.0), (7.6, 0.0), (7.3, 1.5), (6.4, 3.0), (5.0, 4.3), (3.6, 5.3), (2.6, 6.4), (1.9, 7.8), (1.3, 9.2), (0.7, 10.1), (0.05, 10.5)]
    gd = bt.Geo(); rnd = random.Random(5)
    for (x, y) in bt.PORTS:
        h = rnd.uniform(0.8, 1.25)
        prof = [(z * h, r) for r, z in dome]
        gd.add(bt.revolve(prof, (x, y, bt.DECK_Z - 0.05), (0, 0, 1), 48), M_CLEAR)
        for k in range(2):
            gd.add(bt.cylinder((x + rnd.uniform(-2, 2), y + rnd.uniform(-2, 2), 128 + 20 * h + 3 + 5 * k),
                               (x + rnd.uniform(-2, 2), y + rnd.uniform(-2, 2), 128 + 20 * h + 4.6 + 5 * k), 1.1, 16, chamfer=0.5), M_CLEAR)
    domes = bt.make('Eau_orifices', gd, (0, 0, 128), smooth=60)
    for o in (domes, water_in):
        o.visible_shadow = False
    O['Circuit'].data.materials.clear(); O['Circuit'].data.materials.append(M_WATER); O['Circuit'].visible_shadow = False
    # chips (with motion blur over frames 0-2, still rendered at frame 1)
    sc.frame_set(1)
    key3(O['Fraise'], 'rotation_euler', [(0, 0, math.radians(a)) for a in (32, 0, -32)])    # spinning cutter
    meshes = [chip_mesh(f'copeau_{k}', S, seed=10 + k, L=5.8, w=2.1, t=0.4, m_list=(M_CHIP,)) for k in range(6)]
    meshes_red = [chip_mesh(f'copeau_r{k}', S, seed=30 + k, L=5.8, w=2.1, t=0.4, m_list=(M_RED,)) for k in range(4)]
    rnd = random.Random(11); flying_in, flying_out, lying = [], [], []

    def chip(name, mesh, p, v, rot, dest):
        o = bpy.data.objects.new(name, mesh); sc.collection.objects.link(o); o.scale = (2.1, 2.1, 2.1)   # enlarged to read on screen
        p = Vector(p) * S; v = Vector(v) * S
        key3(o, 'location', [p - v, p, p + v]); key3(o, 'rotation_euler', [Vector(rot) - Vector((0.4, 0.2, 0.3)), Vector(rot), Vector(rot) + Vector((0.4, 0.2, 0.3))])
        dest.append(o); return o
    # (2) shield on: chips thrown up and away from the ports and the cutter, none entering
    k = 0
    for (x, y) in [(-123, -64), (-41, -64), (41, -64), (123, -64), (-41, 64), (41, 64)]:
        for j in range(2 if y < 0 else 1):
            s = -1 if y < 0 else 1
            p = (x + rnd.uniform(-14, 14), y + s * rnd.uniform(16, 34), 128 + rnd.uniform(14, 46))
            v = (rnd.uniform(-4, 4), s * rnd.uniform(8, 14), rnd.uniform(4, 10))
            chip(f'Copeau_ejecte_{k}', meshes[k % 6], p, v, (rnd.uniform(0, 6), rnd.uniform(0, 6), rnd.uniform(0, 6)), flying_out); k += 1
    for j in range(5):                                         # flung off the cutter periphery
        a = math.radians(rnd.uniform(-70, 40)); r = rnd.uniform(70, 95)
        p = (-60 + r * math.cos(a), r * math.sin(a), 128 + rnd.uniform(6, 26))
        v = (-12 * math.sin(a) + 4 * math.cos(a), 12 * math.cos(a) + 4 * math.sin(a), 3)
        chip(f'Copeau_fraise_{j}', meshes[j % 6], p, v, (rnd.uniform(0, 6), rnd.uniform(0, 6), rnd.uniform(0, 6)), flying_out)
    # (3) shield off: chips falling into the front-row ports, some already inside the circuit (red-tinted)
    for i, (x, y) in enumerate([(-123, -64), (-41, -64), (41, -64), (123, -64)]):
        for j, (dz, dxy) in enumerate([(30, 7), (14, 4), (3, 1.5)]):
            p = (x + rnd.uniform(-dxy, dxy), y + rnd.uniform(-dxy, dxy), 128 + dz)
            chip(f'Copeau_tombe_{i}_{j}', meshes[(i + j) % 6], p, (rnd.uniform(-1, 1), rnd.uniform(-1, 1), -11),
                 (rnd.uniform(0, 6), rnd.uniform(0, 6), rnd.uniform(0, 6)), flying_in)
        p = (x + rnd.uniform(-2, 2), y + rnd.uniform(-2, 2), 106)  # just below the roof, inside the port channel
        chip(f'Copeau_canal_{i}', meshes_red[i % 4], p, (0, 0, -8), (rnd.uniform(0, 6), rnd.uniform(0, 6), rnd.uniform(0, 6)), flying_in)
    hm = O['Culasse'].data                                     # chips lying on the floor of the opened water jacket
    bvh = BVHTree.FromPolygons([v.co.copy() for v in hm.vertices], [tuple(p.vertices) for p in hm.polygons])
    for i, (x, y) in enumerate([(-130, -50), (-112, -60), (-100, -42), (-55, -48), (-40, -62), (-30, -40), (30, -52), (45, -64),
                                 (60, -44), (105, -50), (118, -62), (125, -38), (-5, -45), (10, -60)]):
        hit = bvh.ray_cast(V(x, y, 100), Vector((0, 0, -1)))
        if hit[0] is None or hit[1].z < 0.5:
            continue
        p = hit[0] / S + Vector((0, 0, 0.6))
        o = chip(f'Copeau_piege_{i}', meshes_red[i % 4], tuple(p), (0, 0, 0), (math.radians(rnd.uniform(70, 110)), 0, rnd.uniform(0, 6)), lying)
    # camera: identical for both images
    cd = bpy.data.cameras.new('cam_bouclier'); cd.lens = 40; cd.clip_start = 0.05; cd.clip_end = 100
    cam = bpy.data.objects.new('cam_bouclier', cd); sc.collection.objects.link(cam); sc.camera = cam
    look_at(cam, V(600, -830, 600), V(15, -30, 95))
    cd.dof.use_dof = True; cd.dof.focus_distance = (V(15, -30, 95) - cam.location).length; cd.dof.aperture_fstop = 14
    cycles(sc, SPP, blur=True)
    sc.frame_set(1)                                            # stills at frame 1, motion blur over frames 0.75-1.25
    # (2) Bouclier
    for o in flying_out + [domes, water_in, O['Circuit']]:
        o.hide_render = False
    for o in flying_in + lying:
        o.hide_render = True
    still(sc, os.path.join(OUT, 'bouclier_action.png'))
    # (3) sans bouclier: same camera, no water, chips going in
    for o in flying_out + [domes, water_in, O['Circuit']]:
        o.hide_render = True
    for o in flying_in + lying:
        o.hide_render = False
    still(sc, os.path.join(OUT, 'sans_bouclier.png'))
    # clean up for the orbit
    for o in flying_out + flying_in + lying + cutters + [domes, water_in, cam]:
        bpy.data.objects.remove(o)
    for n in ('Culasse', 'SupportPion', 'Flexible'):
        for md in list(O[n].modifiers):
            O[n].modifiers.remove(md)
    for n in ('PionCreux', 'PionCreux_Joint'):
        O[n].hide_render = False
    for n in ('PionCreux_Coupe', 'PionCreux_Coupe_Joint'):
        O[n].hide_render = True
    O['Fraise'].animation_data_clear(); O['Fraise'].rotation_euler = (0, 0, 0)
    O['Circuit'].hide_render = False


def shot_orbit(bt, sc, S, V):
    O = bpy.data.objects
    set_cutter_x(O, S, -200.0)
    sc.render.use_motion_blur = False
    cd = bpy.data.cameras.new('cam_orbit'); cam = bpy.data.objects.new('cam_orbit', cd); sc.collection.objects.link(cam); sc.camera = cam
    cd.clip_start = 0.05; cd.clip_end = 100; cd.dof.use_dof = True; cd.dof.aperture_fstop = 8
    T0_, T1_ = Vector((150, 0, 62)), Vector((195, -34, 78))          # end target: flange on the Ø28 inlet boss
    off0 = Vector((1060, -1140, 800)) - T0_
    d0, az0, el0 = off0.length, math.atan2(off0.y, off0.x), math.asin(off0.z / off0.length)
    d1, az1, el1 = 620.0, az0 - math.radians(25), math.radians(21)  # arc 25° to the front: unobstructed side view of the pin
    n = FRAMES
    for f in range(n):
        u = f / (n - 1); e = u * u * (3 - 2 * u)               # ease in/out
        tgt = T0_.lerp(T1_, e); d = d0 + (d1 - d0) * e; az = az0 + (az1 - az0) * e; el = el0 + (el1 - el0) * e
        loc = tgt + Vector((d * math.cos(el) * math.cos(az), d * math.cos(el) * math.sin(az), d * math.sin(el)))
        look_at(cam, loc * S, tgt * S); cd.lens = 47 + (58 - 47) * e; cd.dof.focus_distance = d * S
        cam.keyframe_insert('location', frame=f); cam.keyframe_insert('rotation_euler', frame=f)
        cd.keyframe_insert('lens', frame=f); cd.dof.keyframe_insert('focus_distance', frame=f)
    cycles(sc, ORBIT_SPP)
    sc.cycles.adaptive_threshold = 0.04
    sc.frame_start, sc.frame_end = 0, n - 1
    od = os.path.join(OUT, 'orbit'); os.makedirs(od, exist_ok=True)
    sc.render.image_settings.file_format = 'JPEG'; sc.render.image_settings.quality = 92; sc.render.image_settings.color_mode = 'RGB'
    sc.render.filepath = os.path.join(od, 'f_####')
    t = time.time(); bpy.ops.render.render(animation=True); dt = time.time() - t
    TIMES['orbit'] = round(dt, 1); log(f'orbit: {n} frames in {dt:.1f} s ({dt / n:.2f} s/frame, {ORBIT_SPP} spp)')


def main():
    os.makedirs(OUT, exist_ok=True)
    if 'macro' in ONLY:
        shot_macro()
    if 'bouclier' in ONLY or 'orbit' in ONLY:
        bt, sc, S, V = build_station()
        if 'bouclier' in ONLY:
            shots_bouclier(bt, sc, S, V)
        if 'orbit' in ONLY:
            shot_orbit(bt, sc, S, V)
    log('times', TIMES)


if __name__ == '__main__':
    try:
        main()
    except Exception as e:
        traceback.print_exc(file=sys.stderr); sys.stdout.flush()
        print(f'render_video: ERROR: {type(e).__name__}: {e}', file=sys.stderr, flush=True)
        sys.exit(1)
    print(f'OUT {OUT}', flush=True); sys.stderr.flush()
    os._exit(0)

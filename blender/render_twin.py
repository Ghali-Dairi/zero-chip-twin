"""HD stills of the Bouclier 2.0 twin (Cycles, Metal GPU when available, OIDN denoise).

    Blender -b -P render_twin.py [-- --views hero,coupe,dessus --samples 192 --quick]
    Blender -b -P render_twin.py -- --only twin_hero|pion_creux_coupe|montage_dessus [--out DIR] [--samples N]

Default (no --only/--out): opens blender/twin_scene.blend (run build_twin.py first), renders the three stills
into blender/renders/ and copies them to server/public/assets/ (unchanged behaviour).
With --only and/or --out: rebuilds the scene in memory from the current bouclier_params.json (build_twin.py's
builders; the GLB and the .blend are not touched), renders only that image (default 96 spp) into DIR
(default blender/renders/; nothing is copied to the assets when --out is given).
Studio lighting, floor, machine table and the cutaways are render-only (not in the GLB).
Exit 0 with 'OUT <png>' as the last stdout line (one OUT line per image); exit 2 on bad arguments, 1 on failure.
"""
import bpy, bmesh, importlib.util, math, os, shutil, sys, time, traceback
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..'))
ARGV = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
arg = lambda f, d: ARGV[ARGV.index(f) + 1] if f in ARGV and ARGV.index(f) + 1 < len(ARGV) else d
ASSETS = os.path.join(ROOT, 'server', 'public', 'assets')
S = 0.01
FILES = {'hero': 'twin_hero.png', 'coupe': 'pion_creux_coupe.png', 'dessus': 'montage_dessus.png'}
ONLY_NAMES = {'twin_hero': 'hero', 'pion_creux_coupe': 'coupe', 'montage_dessus': 'dessus'}
INLET = Vector((171.0, -34.0, 78.0))
T0 = time.time()


class UsageError(Exception):
    pass


def fail(code, msg):
    sys.stdout.flush()
    print(f'render_twin: ERROR: {msg}', file=sys.stderr, flush=True)
    sys.exit(code)


def V(x, y, z):
    return Vector((x * S, y * S, z * S))


def log(*a):
    print('[render_twin]', *a, flush=True)


def options():
    for f in ('--only', '--out', '--samples', '--views'):
        if f in ARGV and (ARGV.index(f) + 1 >= len(ARGV) or ARGV[ARGV.index(f) + 1].startswith('--')):
            raise UsageError(f'missing value after {f}')
    quick = '--quick' in ARGV
    only = arg('--only', None); out = arg('--out', None)
    rebuild = only is not None or out is not None
    if only is not None:
        name = os.path.splitext(os.path.basename(only))[0]
        if name not in ONLY_NAMES:
            raise UsageError(f'--only must be one of {", ".join(ONLY_NAMES)} (got {only!r})')
        views = [ONLY_NAMES[name]]
    else:
        views = arg('--views', 'hero,coupe,dessus').split(',')
        bad = [v for v in views if v not in FILES]
        if bad:
            raise UsageError(f'--views accepts hero,coupe,dessus (got {bad})')
    try:
        spp = int(arg('--samples', 48 if quick else (96 if rebuild else 192))); assert spp >= 1
    except Exception:
        raise UsageError(f'--samples must be a positive integer (got {arg("--samples", None)!r})')
    return dict(quick=quick, views=views, spp=spp, res=(960, 540) if quick else (1920, 1080), rebuild=rebuild,
                out_dir=os.path.abspath(out) if out else os.path.join(HERE, 'renders'), copy_assets=out is None)


def load_scene(rebuild):
    if not rebuild:
        bpy.ops.wm.open_mainfile(filepath=os.path.join(HERE, 'twin_scene.blend'))
        return
    spec = importlib.util.spec_from_file_location('build_twin', os.path.join(HERE, 'build_twin.py'))
    bt = importlib.util.module_from_spec(spec); sys.modules['build_twin'] = bt; spec.loader.exec_module(bt)
    bt.build_head(); info = bt.build_pin(); bt.build_montage(info); ends = bt.build_line(info); bt.build_esp32(ends); bt.build_fraise()
    log(f'scene rebuilt from {bt.PARAMS_PATH} in {time.time() - T0:.1f} s')


def run(opt):
    VIEWS, SPP, RES, OUT_DIR = opt['views'], opt['spp'], opt['res'], opt['out_dir']
    load_scene(opt['rebuild'])
    scene = bpy.context.scene
    OB = bpy.data.objects

    # ------------------------------------------------------------------ engine
    scene.render.engine = 'CYCLES'
    try:
        cp = bpy.context.preferences.addons['cycles'].preferences
        cp.compute_device_type = 'METAL'; cp.get_devices()
        gpus = [d for d in cp.devices if d.type == 'METAL']
        for d in cp.devices:
            d.use = d.type == 'METAL'
        scene.cycles.device = 'GPU' if gpus else 'CPU'
        log('devices', [(d.name, d.use) for d in cp.devices])
    except Exception as e:
        log('GPU setup failed, CPU', e); scene.cycles.device = 'CPU'
    c = scene.cycles
    c.samples = SPP; c.use_adaptive_sampling = True; c.adaptive_threshold = 0.02
    c.use_denoising = True
    try:
        c.denoiser = 'OPENIMAGEDENOISE'; c.denoising_use_gpu = True
    except Exception as e:
        log('denoiser', e)
    c.max_bounces = 8; c.glossy_bounces = 6; c.diffuse_bounces = 3; c.transmission_bounces = 6; c.transparent_max_bounces = 8
    c.caustics_reflective = False; c.caustics_refractive = False; c.blur_glossy = 0.6
    scene.render.use_persistent_data = True
    scene.render.resolution_x, scene.render.resolution_y = RES; scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'; scene.render.image_settings.color_mode = 'RGB'
    scene.view_settings.view_transform = 'AgX'
    try:
        scene.view_settings.look = 'AgX - Medium High Contrast'
    except Exception as e:
        log('look', e)

    # ------------------------------------------------------------------ studio (same look as carte-des-pieges/blender/render.py)
    w = bpy.data.worlds.new('studio'); scene.world = w
    bg = w.node_tree.nodes['Background']; bg.inputs[0].default_value = (0.012, 0.014, 0.035, 1); bg.inputs[1].default_value = 1.0


    def pmat(name, col, metal=0.0, rough=0.4):
        m = bpy.data.materials.new(name); b = m.node_tree.nodes['Principled BSDF']
        b.inputs['Base Color'].default_value = (*col, 1); b.inputs['Metallic'].default_value = metal; b.inputs['Roughness'].default_value = rough
        return m


    M_FLOOR = pmat('sol', (0.010, 0.012, 0.028), 0.0, 0.32)
    M_TABLE = pmat('table_fonte', (0.035, 0.037, 0.042), 0.7, 0.42)
    M_SLOT = pmat('rainure', (0.006, 0.006, 0.008), 0.3, 0.6)
    M_SECTION = pmat('Section_Coupe', (0.50, 0.52, 0.56), 1.0, 0.42)          # cast aluminium cut (darker than the stainless pin)
    M_WATER_CUT = pmat('Eau_Coupe', (0.02, 0.30, 0.95), 0.0, 0.25)
    _b = M_WATER_CUT.node_tree.nodes['Principled BSDF']
    _b.inputs['Emission Color'].default_value = (0.02, 0.35, 1.0, 1); _b.inputs['Emission Strength'].default_value = 0.6
    _nt = M_SECTION.node_tree; _n = _nt.nodes.new('ShaderNodeTexNoise'); _n.inputs['Scale'].default_value = 600
    _bp = _nt.nodes.new('ShaderNodeBump'); _bp.inputs['Strength'].default_value = 0.05
    _nt.links.new(_n.outputs['Fac'], _bp.inputs['Height']); _nt.links.new(_bp.outputs['Normal'], _nt.nodes['Principled BSDF'].inputs['Normal'])
    COL_R = bpy.data.collections.new('Rendu'); scene.collection.children.link(COL_R)


    def add_box(name, lo, hi, mat):
        me = bpy.data.meshes.new(name); bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.scale(bm, vec=Vector(hi) - Vector(lo), verts=bm.verts); bm.to_mesh(me); bm.free()
        me.materials.append(mat); ob = bpy.data.objects.new(name, me); COL_R.objects.link(ob)
        ob.location = (Vector(lo) + Vector(hi)) / 2; return ob


    add_box('sol', V(-6000, -6000, -1101), V(6000, 6000, -1100), M_FLOOR)
    # machine table with T-slots under the fixture plate (plate bottom z = -55 mm)
    add_box('table_base', V(-700, -420, -1100), V(900, 420, -85), M_TABLE)
    y = -420.0
    for ys in (-252, -126, 0, 126, 252, 420):
        y1 = ys - 9 if ys < 420 else 420
        add_box(f'table_bande_{ys}', V(-700, y, -85), V(900, y1, -55), M_TABLE); y = ys + 9
        if ys < 420:
            add_box(f'table_rainure_{ys}', V(-700, ys - 9, -86), V(900, ys + 9, -84), M_SLOT)


    def area(name, loc, target, size, energy, color, glossy=True):
        l = bpy.data.lights.new(name, 'AREA'); l.size = size; l.energy = energy; l.color = color
        o = bpy.data.objects.new(name, l); COL_R.objects.link(o); o.location = loc
        o.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler(); o.visible_glossy = glossy
        return o


    TGT = V(140, 0, 60)
    LIGHTS_STUDIO = []
    LIGHTS_STUDIO.append(area('key', TGT + Vector((5.9, -4.8, 6.4)), TGT, 5.0, 520, (1.0, 0.97, 0.93)))
    LIGHTS_STUDIO.append(area('top', TGT + Vector((0.0, 0.0, 8.0)), TGT, 9.0, 300, (0.95, 0.97, 1.0)))
    LIGHTS_STUDIO.append(area('fill', TGT + Vector((5.6, 5.0, 2.2)), TGT, 4.0, 140, (0.75, 0.85, 1.0)))
    LIGHTS_STUDIO.append(area('rim_purple', TGT + Vector((-6.3, -2.8, 4.5)), TGT, 4.0, 420, (0.55, 0.35, 1.0)))
    LIGHTS_STUDIO.append(area('kick_gold', TGT + Vector((-3.6, 5.0, 2.0)), TGT, 3.0, 320, (1.0, 0.62, 0.12), glossy=False))
    # close-up softboxes for the section view (front of the cut plane, reflected by the metal section faces)
    PIN_C = V(200, -34, 78)
    LIGHTS_COUPE = [area('coupe_softbox', V(150, -700, 300), PIN_C, 4.0, 60, (1.0, 0.98, 0.95)),
                    area('coupe_rim', V(420, -250, 380), PIN_C, 1.5, 25, (0.55, 0.45, 1.0)),
                    # in the mirror direction of the cut plane (y = -34) as seen from the camera: lights up the metal sections
                    area('coupe_miroir', V(150, -720, -60), PIN_C, 3.5, 70, (1.0, 0.99, 0.97))]

    # emissive states for the stills: station running (green light), displays on
    for nm, st in (('Voyant_Vert', 9.0), ('Ecran', 2.5), ('LED_Verte', 6.0)):
        m = bpy.data.materials.get(nm)
        if m:
            m.node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value = st

    cam_data = bpy.data.cameras.new('cam'); cam = bpy.data.objects.new('cam', cam_data); COL_R.objects.link(cam); scene.camera = cam


    def aim(loc, look, lens=50.0, ortho=None, fstop=None):
        cam.location = loc
        cam.rotation_euler = (Vector(look) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
        if ortho:
            cam_data.type = 'ORTHO'; cam_data.ortho_scale = ortho
        else:
            cam_data.type = 'PERSP'; cam_data.lens = lens
        cam_data.clip_start = 0.05; cam_data.clip_end = 200
        cam_data.dof.use_dof = fstop is not None
        if fstop:
            cam_data.dof.focus_distance = (Vector(look) - Vector(loc)).length; cam_data.dof.aperture_fstop = fstop


    # ------------------------------------------------------------------ render-only cutaways
    CUTTERS = []


    def cut(targets, lo, hi, mat=M_SECTION):
        """Boolean-difference a box (mm) from the targets; cut faces get `mat` (None: keep the target's first material)."""
        ob = add_box(f'decoupe_{len(CUTTERS)}', V(*lo), V(*hi), mat or M_SECTION)
        ob.hide_render = True; ob.display_type = 'WIRE'; CUTTERS.append(ob)
        for t in targets:
            md = OB[t].modifiers.new('coupe', 'BOOLEAN'); md.object = ob; md.operation = 'DIFFERENCE'; md.solver = 'EXACT'
            md.use_self = t in ('SupportPion', 'Flexible')      # meshes made of overlapping closed parts
            md.material_mode = 'TRANSFER' if mat else 'INDEX'
        return ob


    def clear_cuts():
        for o in OB:
            for md in [m for m in o.modifiers if m.name.startswith('coupe')]:
                o.modifiers.remove(md)
        for ob in CUTTERS:
            bpy.data.objects.remove(ob)
        CUTTERS.clear()


    def show(names, state):
        for n in names:
            if n in OB:
                OB[n].hide_render = not state


    def render(view):
        path = os.path.join(OUT_DIR, FILES[view]); scene.render.filepath = path
        t = time.time(); bpy.context.view_layer.update(); prep = time.time() - t     # evaluates the cutaway booleans
        t = time.time(); bpy.ops.render.render(write_still=True); dt = time.time() - t
        if not os.path.isfile(path) or os.path.getsize(path) == 0:
            raise RuntimeError(f'render produced no file at {path}')
        if opt['copy_assets']:
            shutil.copyfile(path, os.path.join(ASSETS, FILES[view]))
        log(f'{view}: {path}  {dt:.1f} s render + {prep:.1f} s cutaways  ({RES[0]}x{RES[1]}, {SPP} spp)')
        WRITTEN.append(path)
        return dt


    os.makedirs(OUT_DIR, exist_ok=True)
    if opt['copy_assets']:
        os.makedirs(ASSETS, exist_ok=True)
    TIMES = {}; WRITTEN = []
    for view in VIEWS:
        clear_cuts()
        show(['PionCreux', 'PionCreux_Joint', 'Bride_2', 'Bride_2_Bras'], True)
        show(['PionCreux_Coupe', 'PionCreux_Coupe_Joint'], False)
        for l in LIGHTS_COUPE:
            l.hide_render = view != 'coupe'
        if view == 'hero':
            # front half of the head cut away (pin end kept intact) to show the water circuit and valves
            cut(['Culasse'], (-200, -140, 16), (128, -6, 150))
            aim(V(1060, -1140, 800), V(150, 0, 62), lens=47, fstop=16)
        elif view == 'coupe':
            # section plane y = inlet y through the pin, its O-ring, the bore and the barb in the hose
            show(['PionCreux', 'PionCreux_Joint', 'Bride_2', 'Bride_2_Bras'], False)
            show(['PionCreux_Coupe', 'PionCreux_Coupe_Joint'], True)
            box_lo, box_hi = (118, -260, -14), (276, INLET.y, 260)
            cut(['Culasse', 'SupportPion'], box_lo, box_hi, M_SECTION)
            cut(['Circuit'], box_lo, box_hi, M_WATER_CUT)
            cut(['Flexible'], box_lo, box_hi, None)
            aim(V(232, -400, 160), V(204, INLET.y, 76), lens=68, fstop=11)
        elif view == 'dessus':
            aim(V(140, 0, 2500), V(140, 0, 0), ortho=V(900, 0, 0).x)
        else:
            continue
        TIMES[view] = render(view)
    log('times', {k: round(v, 1) for k, v in TIMES.items()}, f'total {time.time() - T0:.1f} s')
    return WRITTEN


def main():
    try:
        opt = options()
        written = run(opt)
    except UsageError as e:
        fail(2, str(e))
    except Exception as e:
        traceback.print_exc(file=sys.stderr)
        fail(1, f'{type(e).__name__}: {e}')
    for p in written:
        print(f'OUT {p}', flush=True)
    sys.stderr.flush()
    os._exit(0)                       # sys.exit(0) would let Blender print its banner after the OUT line


main()

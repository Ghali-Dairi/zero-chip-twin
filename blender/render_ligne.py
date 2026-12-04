"""Stills of the 'ultimate solution' line (Cycles, Metal GPU when available, OIDN denoise).

    Blender -b -P render_ligne.py [-- --views ligne,op30,op40 --samples 160 --quick]
    Blender -b -P render_ligne.py -- --only ligne_solution_ultime|op30_toux|op40_rincage [--out DIR] [--samples N]

Default (no --only/--out): opens blender/ligne.blend (run build_ligne.py first), renders with its cameras
Cam_Ligne / Cam_OP30 / Cam_OP40 into blender/renders/, copied to server/public/assets/ (unchanged behaviour).
With --only and/or --out: rebuilds the line in memory from the current bouclier_params.json (build_ligne.py
imported: nothing saved, the wall-screen texture renders/ecran_carte_pieges.png is reused), renders only that
image (default 96 spp) into DIR (default blender/renders/; nothing copied to the assets when --out is given).
Exit 0 with 'OUT <png>' as the last stdout line (one OUT line per image); exit 2 on bad arguments, 1 on failure.
"""
import bpy, importlib.util, os, shutil, sys, time, traceback

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..'))
ARGV = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
arg = lambda f, d: ARGV[ARGV.index(f) + 1] if f in ARGV and ARGV.index(f) + 1 < len(ARGV) else d
SHOTS = {'ligne': ('Cam_Ligne', 'ligne_solution_ultime.png', (1920, 1080)),
         'op30': ('Cam_OP30', 'op30_toux.png', (1600, 900)),
         'op40': ('Cam_OP40', 'op40_rincage.png', (1600, 900))}
ONLY_NAMES = {'ligne_solution_ultime': 'ligne', 'op30_toux': 'op30', 'op40_rincage': 'op40'}
ASSETS = os.path.join(ROOT, 'server', 'public', 'assets')
T0 = time.time()


class UsageError(Exception):
    pass


def fail(code, msg):
    sys.stdout.flush()
    print(f'render_ligne: ERROR: {msg}', file=sys.stderr, flush=True)
    sys.exit(code)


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
        views = arg('--views', 'ligne,op30,op40').split(',')
        bad = [v for v in views if v not in SHOTS]
        if bad:
            raise UsageError(f'--views accepts ligne,op30,op40 (got {bad})')
    try:
        spp = int(arg('--samples', 40 if quick else (96 if rebuild else 160))); assert spp >= 1
    except Exception:
        raise UsageError(f'--samples must be a positive integer (got {arg("--samples", None)!r})')
    return dict(quick=quick, views=views, spp=spp, rebuild=rebuild, copy_assets=out is None,
                out_dir=os.path.abspath(out) if out else os.path.join(HERE, 'renders'))


def load_scene(rebuild):
    if not rebuild:
        bpy.ops.wm.open_mainfile(filepath=os.path.join(HERE, 'ligne.blend'))
        return
    spec = importlib.util.spec_from_file_location('build_ligne', os.path.join(HERE, 'build_ligne.py'))
    bl = importlib.util.module_from_spec(spec); sys.modules['build_ligne'] = bl; spec.loader.exec_module(bl)
    print(f'[render_ligne] line rebuilt in memory in {time.time() - T0:.1f} s', flush=True)


def run(opt):
    load_scene(opt['rebuild'])
    scene = bpy.data.scenes['Scene']
    scene.render.engine = 'CYCLES'
    try:
        cp = bpy.context.preferences.addons['cycles'].preferences
        cp.compute_device_type = 'METAL'; cp.get_devices()
        for d in cp.devices:
            d.use = d.type == 'METAL'
        scene.cycles.device = 'GPU' if any(d.type == 'METAL' for d in cp.devices) else 'CPU'
    except Exception as e:
        print('GPU setup failed, CPU', e); scene.cycles.device = 'CPU'
    c = scene.cycles
    c.samples = opt['spp']; c.use_adaptive_sampling = True; c.adaptive_threshold = 0.025; c.use_denoising = True
    try:
        c.denoiser = 'OPENIMAGEDENOISE'; c.denoising_use_gpu = True
    except Exception as e:
        print('denoiser', e)
    c.max_bounces = 8; c.glossy_bounces = 5; c.diffuse_bounces = 3; c.transmission_bounces = 6; c.transparent_max_bounces = 12
    c.caustics_reflective = False; c.caustics_refractive = False; c.blur_glossy = 0.6
    scene.render.use_persistent_data = True
    scene.render.image_settings.file_format = 'PNG'; scene.render.image_settings.color_mode = 'RGB'
    scene.view_settings.view_transform = 'AgX'; scene.view_settings.look = 'AgX - Medium High Contrast'
    for nm, st in (('Voyant_Vert', 9.0), ('Ecran', 2.5), ('LED_Verte', 6.0)):      # OP20 running
        m = bpy.data.materials.get(nm)
        if m:
            m.node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value = st
    os.makedirs(opt['out_dir'], exist_ok=True)
    if opt['copy_assets']:
        os.makedirs(ASSETS, exist_ok=True)
    times, written = {}, []
    for v in opt['views']:
        cam, fname, res = SHOTS[v]
        scene.camera = bpy.data.objects[cam]
        scene.render.resolution_x, scene.render.resolution_y = (res[0] // 2, res[1] // 2) if opt['quick'] else res
        path = os.path.join(opt['out_dir'], fname); scene.render.filepath = path
        t = time.time(); bpy.ops.render.render(write_still=True, scene=scene.name); times[v] = time.time() - t
        if not os.path.isfile(path) or os.path.getsize(path) == 0:
            raise RuntimeError(f'render produced no file at {path}')
        if opt['copy_assets']:
            shutil.copyfile(path, os.path.join(ASSETS, fname))
        written.append(path)
        print(f'[render_ligne] {v}: {path}  {times[v]:.1f} s  ({scene.render.resolution_x}x{scene.render.resolution_y}, {opt["spp"]} spp)', flush=True)
    print('[render_ligne] times', {k: round(t, 1) for k, t in times.items()}, f'total {time.time() - T0:.1f} s', flush=True)
    return written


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

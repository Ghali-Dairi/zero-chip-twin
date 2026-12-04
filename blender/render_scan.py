"""Trap-map scan render for the SCADA AI assistant (headless, fast).

    Blender -b -P render_scan.py -- --zones zones.json --out scan.png [--samples 48] [--res 1600x900]
                                    [--highlight Z1] [--title "..."] [--date "26/11/2026 16:20"] [--glb twin_scene.glb]

zones.json = list of {id, level ('CRITIQUE'|'MAJEURE'|'MINEURE'|'NEUTRALISÉE'), centroid [x,y,z] mm Z-up, radius mm,
n, points [[x,y,z],...]}, as produced by server/src/ai/scanner.js.
Renders the head as glass, the water circuit with its vertex colours, each zone as a glowing sphere coloured by level,
the trapped chips as metallic flakes, a label per zone (the highlighted one bigger and outlined), a title strip and a legend.
Cycles (Metal GPU) at low samples + OIDN: about 6–10 s on an M4 Pro.
Exit 0 and last stdout line 'OUT <png>' on success; exit 2 on bad arguments/input, 1 on render failure (message on stderr).
"""
import bpy, bmesh, json, math, os, random, sys, time, traceback
from datetime import datetime
from mathutils import Matrix, Vector

T0 = time.time()
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..'))
S = 0.01                                           # Blender units per mm (scene unit = 100 mm, like the twin)
LEVELS = {'CRITIQUE': (1.0, 0.04, 0.03), 'MAJEURE': (1.0, 0.33, 0.02), 'MINEURE': (1.0, 0.78, 0.05),
          'NEUTRALISÉE': (0.10, 0.90, 0.30)}
OTHER = (0.6, 0.6, 0.65)
FONT_PATH = '/System/Library/Fonts/Supplemental/Arial Bold.ttf'


class UsageError(Exception):
    pass


def fail(code, msg):
    sys.stdout.flush()
    print(f'render_scan: ERROR: {msg}', file=sys.stderr, flush=True)
    sys.exit(code)


def parse_args():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    opts = {'samples': '48', 'res': '1600x900', 'highlight': None, 'title': 'Carte vivante des pièges · balayage IA',
            'date': None, 'glb': os.path.join(ROOT, 'server', 'public', 'assets', 'twin_scene.glb'), 'zones': None, 'out': None}
    i = 0
    while i < len(argv):
        k = argv[i]
        if not k.startswith('--') or k[2:] not in opts:
            raise UsageError(f'unknown argument {k!r}')
        if i + 1 >= len(argv):
            raise UsageError(f'missing value after {k}')
        opts[k[2:]] = argv[i + 1]; i += 2
    if not opts['zones'] or not opts['out']:
        raise UsageError('--zones <zones.json> and --out <file.png> are required')
    try:
        opts['samples'] = int(opts['samples']); assert 1 <= opts['samples'] <= 4096
    except Exception:
        raise UsageError(f'--samples must be an integer 1..4096, got {opts["samples"]!r}')
    try:
        rx, ry = (int(v) for v in opts['res'].lower().split('x')); assert 64 <= rx <= 8192 and 64 <= ry <= 8192
        opts['res'] = (rx, ry)
    except Exception:
        raise UsageError(f'--res must look like 1600x900, got {opts["res"]!r}')
    if not os.path.isfile(opts['glb']):
        alt = os.path.normpath(os.path.join(ROOT, '..', 'carte-des-pieges', 'blender', 'culasse_carte.glb'))
        if not os.path.isfile(alt):
            raise UsageError(f'head model not found: {opts["glb"]}')
        opts['glb'] = alt
    return opts


def load_zones(path):
    try:
        zones = json.load(open(path, encoding='utf-8'))
    except FileNotFoundError:
        raise UsageError(f'zones file not found: {path}')
    except json.JSONDecodeError as e:
        raise UsageError(f'zones file is not valid JSON ({path}): {e}')
    if isinstance(zones, dict) and isinstance(zones.get('zones'), list):      # also accept the scanner summary object
        zones = zones['zones']
    if not isinstance(zones, list):
        raise UsageError('zones file must contain a JSON list of zones')
    seen = set()
    for k, z in enumerate(zones):
        try:
            z['id'] = str(z['id']); z['level'] = str(z.get('level', '')).upper()
            z['centroid'] = [float(v) for v in z['centroid']]; assert len(z['centroid']) == 3
            z['radius'] = float(z.get('radius', 14)); assert z['radius'] > 0
            z['points'] = [[float(v) for v in p[:3]] for p in z.get('points', [])]
            z['n'] = int(z.get('n', len(z['points'])))
        except Exception:
            raise UsageError(f'zone #{k} is malformed (needs id, level, centroid[3], radius>0, points): {json.dumps(z)[:160]}')
        if z['level'] in ('NEUTRALISEE',):
            z['level'] = 'NEUTRALISÉE'
        if z['id'] in seen:
            raise UsageError(f'duplicate zone id {z["id"]!r}')
        seen.add(z['id'])
    return zones


# ------------------------------------------------------------------ materials
def principled(name, color, metal=0.0, rough=0.4, alpha=1.0, emis=None, estr=0.0):
    m = bpy.data.materials.new(name); b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Metallic'].default_value = metal
    b.inputs['Roughness'].default_value = rough; b.inputs['Alpha'].default_value = alpha
    if emis:
        b.inputs['Emission Color'].default_value = (*emis, 1); b.inputs['Emission Strength'].default_value = estr
    return m


def flat(name, color, strength=1.0, alpha=1.0):
    """Unlit overlay material (emission + optional transparency)."""
    m = bpy.data.materials.new(name); nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial'); em = nt.nodes.new('ShaderNodeEmission')
    em.inputs['Color'].default_value = (*color, 1); em.inputs['Strength'].default_value = strength
    if alpha < 1:
        tr = nt.nodes.new('ShaderNodeBsdfTransparent'); mx = nt.nodes.new('ShaderNodeMixShader')
        mx.inputs['Fac'].default_value = alpha
        nt.links.new(tr.outputs[0], mx.inputs[1]); nt.links.new(em.outputs[0], mx.inputs[2]); nt.links.new(mx.outputs[0], out.inputs['Surface'])
    else:
        nt.links.new(em.outputs[0], out.inputs['Surface'])
    return m


# ------------------------------------------------------------------ mesh helpers
def mesh_from(name, verts, faces, mat):
    me = bpy.data.meshes.new(name); me.from_pydata(verts, [], faces); me.materials.append(mat); me.update(); return me


def uv_sphere(name, mat):
    me = bpy.data.meshes.new(name); bm = bmesh.new(); bmesh.ops.create_uvsphere(bm, u_segments=40, v_segments=20, radius=1.0)
    bm.to_mesh(me); bm.free(); me.polygons.foreach_set('use_smooth', [True] * len(me.polygons)); me.materials.append(mat); return me


def flake_mesh(mat):
    """Curled aluminium chip (~6 mm), as in carte-des-pieges/blender/trap_scene.py."""
    vs, fs = [], []; n = 12; arc = math.radians(250); r0, w, t = 2.4, 2.2, 0.5
    for i in range(n + 1):
        a = arc * i / n; z = 0.7 * i / n
        for dw in (0, w):
            for dt in (0, t):
                vs.append(((r0 + dt) * math.cos(a) * S, (r0 + dt) * math.sin(a) * S, (z + dw) * S))
    for i in range(n):
        a = i * 4; b = a + 4
        fs += [(a, a + 1, b + 1, b), (a + 2, b + 2, b + 3, a + 3), (a, b, b + 2, a + 2), (a + 1, a + 3, b + 3, b + 1)]
    fs += [(0, 2, 3, 1), (4 * n, 4 * n + 1, 4 * n + 3, 4 * n + 2)]
    return mesh_from('copeau', vs, fs, mat)


def rect(name, x0, y0, x1, y1, z, mat):
    return mesh_from(name, [(x0, y0, z), (x1, y0, z), (x1, y1, z), (x0, y1, z)], [(0, 1, 2, 3)], mat)


def ring(name, r, w, z, mat, seg=72):
    vs = []
    for i in range(seg):
        a = 2 * math.pi * i / seg
        vs += [((r - w / 2) * math.cos(a), (r - w / 2) * math.sin(a), z), ((r + w / 2) * math.cos(a), (r + w / 2) * math.sin(a), z)]
    fs = [(2 * i, 2 * ((i + 1) % seg), 2 * ((i + 1) % seg) + 1, 2 * i + 1) for i in range(seg)]
    return mesh_from(name, vs, fs, mat)


def disc(name, r, z, mat, seg=32):
    return mesh_from(name, [(0, 0, z)] + [(r * math.cos(2 * math.pi * i / seg), r * math.sin(2 * math.pi * i / seg), z) for i in range(seg)],
                     [(0, i + 1, (i + 1) % seg + 1) for i in range(seg)], mat)


# ------------------------------------------------------------------ scene
def build(opts, zones):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    bpy.ops.import_scene.gltf(filepath=opts['glb'])
    keep = {'Culasse', 'Circuit', 'Soupapes'}
    missing = keep - {o.name for o in bpy.data.objects}
    if missing:
        raise UsageError(f'{opts["glb"]} has no node(s) {sorted(missing)}')
    for o in list(bpy.data.objects):
        if o.name not in keep:
            bpy.data.objects.remove(o)
    for o in list(scene.collection.all_objects):
        if o.parent is not None:
            mw = o.matrix_world.copy(); o.parent = None; o.matrix_world = mw
    glass = principled('Culasse_Verre', (0.78, 0.82, 0.88), 0.6, 0.35, alpha=0.09)
    water = principled('Circuit_Eau', (1, 1, 1), 0.0, 0.3, alpha=0.42)
    nt = water.node_tree; b = nt.nodes['Principled BSDF']; ca = nt.nodes.new('ShaderNodeVertexColor')
    circ = bpy.data.objects['Circuit'].data
    ca.layer_name = circ.color_attributes[0].name if len(circ.color_attributes) else 'Color'
    nt.links.new(ca.outputs['Color'], b.inputs['Base Color']); nt.links.new(ca.outputs['Color'], b.inputs['Emission Color'])
    b.inputs['Emission Strength'].default_value = 0.25
    valves = principled('Soupapes', (0.55, 0.57, 0.60), 1.0, 0.3, alpha=0.35)
    for name, m in (('Culasse', glass), ('Circuit', water), ('Soupapes', valves)):
        ob = bpy.data.objects[name]; ob.data.materials.clear(); ob.data.materials.append(m)
        ob.visible_shadow = False            # transparent shadows through stacked alpha layers are the main render cost
    # camera (whole head, room for the title strip and the legend)
    cd = bpy.data.cameras.new('cam'); cd.lens = 50; cd.sensor_fit = 'HORIZONTAL'; cd.sensor_width = 36
    cam = bpy.data.objects.new('cam', cd); scene.collection.objects.link(cam); scene.camera = cam
    cam.location = (2.55, -6.0, 4.15)
    cam.rotation_euler = (Vector((0.08, 0.05, 0.42)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    rx, ry = opts['res']
    scene.render.resolution_x, scene.render.resolution_y = rx, ry; scene.render.resolution_percentage = 100
    bpy.context.view_layer.update()
    # world + studio lights (look of the wall-screen trap map)
    w = bpy.data.worlds.new('w'); scene.world = w
    w.node_tree.nodes['Background'].inputs[0].default_value = (0.010, 0.014, 0.040, 1)
    tgt = Vector((0.0, 0.0, 0.6))
    for nm, loc, size, en, col in (('key', (4.2, -3.4, 4.6), 3.5, 200, (1.0, 0.97, 0.93)), ('top', (0.2, 0.0, 5.5), 6.0, 110, (0.95, 0.97, 1.0)),
                                   ('rim', (-4.5, 2.5, 2.6), 3.0, 170, (0.55, 0.35, 1.0))):
        l = bpy.data.lights.new(nm, 'AREA'); l.size = size; l.energy = en; l.color = col
        o = bpy.data.objects.new(nm, l); scene.collection.objects.link(o); o.location = loc
        o.rotation_euler = (tgt - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()

    hl = opts['highlight']
    # zones: glowing spheres; chips: metallic flakes
    lvl_mat = {}
    for lvl, col in list(LEVELS.items()) + [('?', OTHER)]:
        lvl_mat[lvl] = principled(f'Zone_{lvl}', col, 0.0, 0.3, alpha=0.40, emis=col, estr=0.9)
        lvl_mat[lvl + '_hl'] = principled(f'Zone_{lvl}_hl', col, 0.0, 0.3, alpha=0.55, emis=col, estr=1.6)
    chip_mat = principled('Copeau_alu', (0.92, 0.92, 0.95), 1.0, 0.18, emis=(1.0, 0.95, 0.85), estr=0.35)
    fm = flake_mesh(chip_mat); rnd = random.Random(7)
    sph = {}
    for z in zones:
        key = (z['level'] if z['level'] in LEVELS else '?') + ('_hl' if z['id'] == hl else '')
        if key not in sph:
            sph[key] = uv_sphere('sphere_' + key, lvl_mat[key])
        o = bpy.data.objects.new(f'Zone_{z["id"]}', sph[key]); scene.collection.objects.link(o); o.visible_shadow = False
        o.location = Vector(z['centroid']) * S; o.scale = [z['radius'] * S * (1.2 if z['id'] == hl else 1.0)] * 3
        for k, p in enumerate(z['points']):
            f = bpy.data.objects.new(f'Copeau_{z["id"]}_{k}', fm); scene.collection.objects.link(f)
            f.location = Vector(p) * S; f.scale = [1.5] * 3
            f.rotation_euler = (rnd.uniform(0, 6.3), rnd.uniform(0, 6.3), rnd.uniform(0, 6.3))
    overlay(scene, cam, zones, opts)
    return scene


def overlay(scene, cam, zones, opts):
    """Labels, outline, title strip and legend: flat unlit objects parented to the camera at depth D (never occluded)."""
    D = 3.0; rx, ry = opts['res']; hw = D * 18.0 / cam.data.lens; hh = hw * ry / rx
    font = bpy.data.fonts.load(FONT_PATH) if os.path.exists(FONT_PATH) else None
    Minv = cam.matrix_world.inverted(); up = (cam.matrix_world.to_3x3() @ Vector((0, 1, 0))).normalized()
    hl = opts['highlight']

    def add(name, data, x, y, z=0.0):
        o = bpy.data.objects.new(name, data); scene.collection.objects.link(o); o.parent = cam
        o.location = (x, y, -D + z)
        o.visible_shadow = False; o.visible_diffuse = False; o.visible_glossy = False; o.visible_transmission = False
        o.visible_volume_scatter = False
        return o

    def text(name, body, size, mat, x, y, align='LEFT', z=0.0):
        cu = bpy.data.curves.new(name, 'FONT'); cu.body = body; cu.size = size; cu.align_x = align
        if font:
            cu.font = font
        cu.materials.append(mat); o = add(name, cu, x, y, z); return o

    def proj(p_world):
        pc = Minv @ p_world; k = D / max(1e-6, -pc.z); return Vector((pc.x * k, pc.y * k)), -pc.z

    M_WHITE = flat('Texte', (1, 1, 1), 1.0); M_INK = flat('Encre', (0.02, 0.02, 0.03), 1.0); M_DIM = flat('Texte_gris', (0.72, 0.76, 0.85), 1.0)
    M_PLATE = flat('Plaque', (0.006, 0.008, 0.016), 1.0, alpha=0.78)
    M_LINE = flat('Trait', (0.85, 0.88, 0.95), 1.0, alpha=0.8)
    col_m = {lvl: flat(f'Niveau_{lvl}', LEVELS.get(lvl, OTHER), 1.0) for lvl in list(LEVELS) + ['?']}
    # projected zone discs (to keep labels off the spheres)
    discs = {}
    for z in zones:
        c2, dc = proj(Vector(z['centroid']) * S)
        discs[z['id']] = (c2, z['radius'] * S * (1.2 if z['id'] == hl else 1.0) * D / dc)
    top_lim, bot_lim = hh - 0.145, -hh + 0.115                     # below the title strip, above the legend
    placed = []                                                    # label boxes (cx, cy, w, h)

    def box_hits(cx, cy, w, h, own):
        if abs(cx) + w / 2 > hw - 0.02 or cy + h / 2 > top_lim or cy - h / 2 < bot_lim:
            return 99
        hits = sum(1 for (px, py, pw, ph) in placed if abs(cx - px) < (w + pw) / 2 + 0.008 and abs(cy - py) < (h + ph) / 2 + 0.006)
        for zid, (c2, r2) in discs.items():                        # circle vs rectangle
            qx = min(max(c2.x, cx - w / 2), cx + w / 2); qy = min(max(c2.y, cy - h / 2), cy + h / 2)
            if math.hypot(c2.x - qx, c2.y - qy) < r2 * (0.55 if zid == own else 0.85):
                hits += 1
        return hits

    def leader(name, a, b, mat, wdt, z):
        d = b - a; L = d.length
        if L < 1e-4:
            return
        n = Vector((-d.y, d.x)) / L * wdt / 2
        vs = [(a.x - n.x, a.y - n.y, 0), (b.x - n.x, b.y - n.y, 0), (b.x + n.x, b.y + n.y, 0), (a.x + n.x, a.y + n.y, 0)]
        add(name, mesh_from(name, vs, [(0, 1, 2, 3)], mat), 0, 0, z)

    DIRS = [(0, 1), (0.71, 0.71), (-0.71, 0.71), (1, 0), (-1, 0), (0.71, -0.71), (-0.71, -0.71), (0, -1)]
    order = sorted(zones, key=lambda z: (z['id'] != hl, -z['n']))  # highlight first, then by chip count
    for z in order:
        big = z['id'] == hl; lvl = z['level'] if z['level'] in LEVELS else '?'
        size = 0.072 if big else 0.046; zo = 0.012 if big else 0.004  # highlight drawn in front
        body = f'{z["id"]} · {z["level"].capitalize()} · {z["n"]} copeaux' if big else z['id']
        pc = tuple(0.75 * c for c in LEVELS.get(lvl, OTHER))
        dark = big and (0.2126 * pc[0] + 0.7152 * pc[1] + 0.0722 * pc[2]) > 0.35   # light plate (yellow/green): dark text
        t = text(f'Label_{z["id"]}', body, size, M_INK if dark else M_WHITE, 0, 0, align='CENTER', z=zo + 0.002)
        bpy.context.view_layer.update()
        w_, h_ = t.dimensions.x + size * 0.7, size * 1.3
        c2, r2 = discs[z['id']]
        best = None
        for dist in ((0.9, 1.8, 3.0, 4.5) if big else (0.25, 0.8, 1.5, 2.4, 3.4)):
            for dx, dy in DIRS:
                ext = abs(dx) * w_ / 2 + abs(dy) * h_ / 2
                cx = c2.x + dx * (r2 + dist * h_ * 0.5 + ext); cy = c2.y + dy * (r2 + dist * h_ * 0.5 + ext)
                hits = box_hits(cx, cy, w_, h_, z['id'])
                if best is None or hits < best[0]:
                    best = (hits, cx, cy, dx, dy)
                if hits == 0:
                    break
            if best[0] == 0:
                break
        _, cx, cy, dx, dy = best
        placed.append((cx, cy, w_, h_))
        t.location = (cx, cy - size * 0.36, -D + zo + 0.002)       # baseline so the cap height sits centred in the plate
        pm = flat(f'Plaque_{z["id"]}', pc, 1.0, alpha=0.94) if big else M_PLATE
        add(f'Plaque_{z["id"]}', rect(f'plaque_{z["id"]}', -w_ / 2, -h_ / 2, w_ / 2, h_ / 2, 0, pm), cx, cy, zo)
        add(f'Barre_{z["id"]}', rect(f'barre_{z["id"]}', -w_ / 2, -h_ / 2, -w_ / 2 + size * 0.14, h_ / 2, 0,
                                     (M_INK if dark else M_WHITE) if big else col_m[lvl]), cx, cy, zo + 0.001)
        if big:
            add(f'Contour_{z["id"]}', ring('contour', r2 * 1.10, 0.006, 0, M_WHITE), c2.x, c2.y, 0.001)
            add(f'Contour2_{z["id"]}', ring('contour2', r2 * 1.20, 0.003, 0, col_m[lvl]), c2.x, c2.y, 0.001)
        # leader from the sphere edge to the nearest point of the label box
        qx = min(max(c2.x, cx - w_ / 2), cx + w_ / 2); qy = min(max(c2.y, cy - h_ / 2), cy + h_ / 2)
        q = Vector((qx, qy)); d = q - c2
        if d.length > r2 * (1.25 if big else 1.0) + 0.006:
            a = c2 + d.normalized() * r2 * (1.2 if big else 1.0)
            leader(f'Repere_{z["id"]}', a, q, M_WHITE if big else M_LINE, 0.004 if big else 0.0024, zo - 0.001)
    # title strip
    add('Bandeau', rect('bandeau', -hw, hh - 0.125, hw, hh, 0, flat('Bandeau', (0.008, 0.010, 0.022), 1.0, alpha=0.82)), 0, 0, -0.002)
    add('Bandeau_trait', rect('bandeau_trait', -hw, hh - 0.129, hw, hh - 0.125, 0, flat('Accent', (0.62, 0.32, 1.0), 1.0)), 0, 0, 0)
    text('Titre', opts['title'], 0.058, M_WHITE, -hw + 0.05, hh - 0.088)
    date = opts['date'] or datetime.now().strftime('%d/%m/%Y %H:%M')
    tot = sum(z['n'] for z in zones)
    text('Date', f'{date}  ·  {len(zones)} zones  ·  {tot} copeaux piégés', 0.032, M_DIM, hw - 0.05, hh - 0.080, align='RIGHT')
    # legend (levels with counts)
    x0, y0 = -hw + 0.06, -hh + 0.06
    counts = {lvl: sum(1 for z in zones if z['level'] == lvl) for lvl in LEVELS}
    add('Legende_fond', rect('legende_fond', -0.03, -0.035, 1.36, 0.05, 0, M_PLATE), x0, y0, -0.002)
    x = x0
    for lvl in LEVELS:
        add(f'Legende_{lvl}', disc(f'pastille_{lvl}', 0.016, 0, col_m[lvl]), x, y0 + 0.004, 0)
        t = text(f'Legende_txt_{lvl}', f'{lvl} ({counts[lvl]})', 0.03, M_WHITE if counts[lvl] else M_DIM, x + 0.03, y0 - 0.006)
        bpy.context.view_layer.update(); x += 0.03 + t.dimensions.x + 0.06


def render(scene, opts):
    scene.render.engine = 'CYCLES'
    try:
        cp = bpy.context.preferences.addons['cycles'].preferences; cp.compute_device_type = 'METAL'; cp.get_devices()
        metal = [d for d in cp.devices if d.type == 'METAL']
        for d in cp.devices:
            d.use = d.type == 'METAL'
        scene.cycles.device = 'GPU' if metal else 'CPU'
    except Exception:
        scene.cycles.device = 'CPU'
    c = scene.cycles
    c.samples = opts['samples']; c.use_adaptive_sampling = True; c.adaptive_threshold = 0.04; c.use_denoising = True
    try:
        c.denoiser = 'OPENIMAGEDENOISE'; c.denoising_use_gpu = True
    except Exception:
        pass
    c.max_bounces = 4; c.diffuse_bounces = 1; c.glossy_bounces = 2; c.transmission_bounces = 2; c.transparent_max_bounces = 16
    c.caustics_reflective = False; c.caustics_refractive = False
    scene.view_settings.view_transform = 'Standard'          # exact level colours (AgX turns them pastel)
    try:
        scene.view_settings.look = 'Medium High Contrast'
    except Exception:
        pass
    scene.render.image_settings.file_format = 'PNG'; scene.render.image_settings.color_mode = 'RGB'
    out = os.path.abspath(opts['out']); os.makedirs(os.path.dirname(out) or '.', exist_ok=True)
    scene.render.filepath = out
    t = time.time(); bpy.ops.render.render(write_still=True)
    if not os.path.isfile(out) or os.path.getsize(out) == 0:
        raise RuntimeError(f'render produced no file at {out}')
    print(f'render_scan: rendered {out} in {time.time() - t:.1f} s (device {scene.cycles.device}, {opts["samples"]} spp, '
          f'{scene.render.resolution_x}x{scene.render.resolution_y}); total {time.time() - T0:.1f} s', flush=True)
    return out


def main():
    try:
        opts = parse_args()
        zones = load_zones(opts['zones'])
        if opts['highlight'] and opts['highlight'] not in {z['id'] for z in zones}:
            raise UsageError(f'--highlight {opts["highlight"]!r}: no such zone (ids: {", ".join(z["id"] for z in zones)})')
        scene = build(opts, zones)
        out = render(scene, opts)
    except UsageError as e:
        fail(2, str(e))
    except Exception as e:
        traceback.print_exc(file=sys.stderr)
        fail(1, f'{type(e).__name__}: {e}')
    print(f'OUT {out}', flush=True); sys.stderr.flush()
    os._exit(0)                              # sys.exit(0) would let Blender print its banner after the OUT line


main()

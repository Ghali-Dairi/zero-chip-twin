"""Whole-line GLB for the three.js line simulator (OP20 -> OP30 -> OP40 + wall screen).

    Blender -b -P build_ligne_glb.py            (then Blender -b -P verify_ligne_glb.py)

Imports build_ligne.py (the scene is built in memory, nothing is saved; the wall-screen texture is reused),
regroups and renames the objects for the HMI contract (see README.md), converts 3D text to meshes, reduces the
procedural shading to plain PBR factors and exports server/public/assets/ligne_scene.glb
(glTF binary, +Y up, 1 glTF unit = 100 mm like twin_scene.glb, modifiers applied, no Draco).
Exit 0 with 'OUT <glb>' as the last stdout line; 1 on failure (message on stderr).
"""
import bpy, importlib.util, os, sys, time, traceback

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..'))
OUT = os.path.join(ROOT, 'server', 'public', 'assets', 'ligne_scene.glb')
MAX_MB = 30.0
T0 = time.time()


def log(*a):
    print(f'[build_ligne_glb {time.time() - T0:5.1f}s]', *a, flush=True)


def group(name, children, role):
    e = bpy.data.objects.new(name, None); e.empty_display_size = 1.0; bpy.context.scene.collection.objects.link(e)
    e['role'] = role
    for c in children:
        c.parent = e; c.matrix_parent_inverse.identity()          # group at the origin: world transforms unchanged
    return e


def text_to_mesh():
    dg = bpy.context.evaluated_depsgraph_get()
    for o in [o for o in bpy.data.objects if o.type == 'FONT']:
        me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
        if not len(me.materials):
            for m in o.data.materials:
                me.materials.append(m)
        n = bpy.data.objects.new(o.name + '__m', me)
        for c in o.users_collection:
            c.objects.link(n)
        n.parent = o.parent; n.matrix_parent_inverse = o.matrix_parent_inverse.copy(); n.matrix_basis = o.matrix_basis.copy()
        for k in o.keys():
            n[k] = o[k]
        name = o.name; bpy.data.objects.remove(o); n.name = name


def plain_materials(bt):
    bt.strip_for_gltf()                                             # factors only, emission off
    for m in bpy.data.materials:
        b = m.node_tree.nodes.get('Principled BSDF') if m.node_tree else None
        if b is None:
            continue
        if b.inputs['Transmission Weight'].default_value > 0:      # polycarbonate: transmission -> light alpha
            b.inputs['Transmission Weight'].default_value = 0.0; b.inputs['Alpha'].default_value = 0.18
        if b.inputs['Alpha'].default_value < 1.0:
            try:
                m.surface_render_method = 'BLENDED'
            except Exception:
                m.blend_method = 'BLEND'
    def emis(name, col, strength, base=None):
        m = bpy.data.materials.get(name)
        if m:
            b = m.node_tree.nodes['Principled BSDF']
            b.inputs['Emission Color'].default_value = (*col, 1); b.inputs['Emission Strength'].default_value = strength
            if base:
                b.inputs['Base Color'].default_value = (*base, 1)
    emis('Ecran_Carte', (0.04, 0.09, 0.22), 1.0, base=(0.0, 0.0, 0.0))        # displays: plain emissive, the HMI paints them
    emis('Ecran_Fond', (0.02, 0.10, 0.10), 1.0)
    emis('Texte_Blanc', (1, 1, 1), 0.6)
    emis('Anneau_LED', (0.85, 0.92, 1.0), 2.0)
    emis('Jet_Eau', (0.30, 0.60, 1.0), 0.6); emis('Brume_Eau', (0.30, 0.60, 1.0), 0.3)
    for m in [m for m in bpy.data.materials if m.name.startswith('Accent_')]:     # sign colours (Bouclier blue, Carte green)
        c = m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value
        emis(m.name, (c[0], c[1], c[2]), 1.0)
    m = bpy.data.materials.get('Tamis_Inox')
    if m:
        m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.60, 0.61, 0.63, 1)


def main():
    spec = importlib.util.spec_from_file_location('build_ligne', os.path.join(HERE, 'build_ligne.py'))
    bl = importlib.util.module_from_spec(spec); sys.modules['build_ligne'] = bl; spec.loader.exec_module(bl)
    bt = sys.modules['build_twin']; O = bpy.data.objects
    log('line scene built in memory')
    for o in [o for o in O if o.type in ('LIGHT', 'CAMERA') or o.name.startswith('OP40_txt_')]:
        bpy.data.objects.remove(o)                                  # render-only (the HMI paints the OP40 screen)
    for i, (x, y) in enumerate(bt.PORTS, 1):                        # deck-port markers, as in twin_scene.glb
        bt.empty(f'Buse_{i}', (x, y, bt.DECK_Z), parent=O['Culasse'], props={'role': f'deck water port {i} at the deck plane'})
    O['Culasse'].name = 'Culasse_OP20'; O['Circuit'].name = 'Circuit_OP20'; O['Soupapes'].name = 'Soupapes_OP20'
    for n in ('Circuit_OP20', 'Soupapes_OP20'):
        O[n].parent = O['Culasse_OP20']; O[n].matrix_parent_inverse.identity()
    top = lambda col: [o for o in bpy.data.collections[col].objects if o.parent is None]
    group('OP20', top('OP20_Bouclier'), 'OP20 Bouclier 2.0: twin_scene.glb content + machining centre (Broche_OP20 travels in X with Fraise)')
    group('OP30', top('OP30_Lavage_toux'), 'OP30 cough wash: cell, robot chain, nozzles, jets')
    group('OP40', top('OP40_Rincage_compte'), 'OP40 counted reverse rinse')
    group('Decor', [O[n] for n in ('Sol', 'Mur', 'Marquage', 'Panneau_1', 'Panneau_2', 'Panneau_3', 'Panneau_4')], 'static decor')
    text_to_mesh()
    plain_materials(bt)
    objs = [o for o in bpy.context.scene.objects if o.type in ('MESH', 'EMPTY')]
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bt.export(OUT, objs)
    mb = os.path.getsize(OUT) / 1e6
    if mb > MAX_MB:
        raise RuntimeError(f'{OUT} is {mb:.1f} MB (> {MAX_MB} MB)')
    log(f'{len(objs)} nodes, {mb:.2f} MB')
    return OUT


if __name__ == '__main__':
    try:
        out = main()
    except Exception as e:
        traceback.print_exc(file=sys.stderr); sys.stdout.flush()
        print(f'build_ligne_glb: ERROR: {type(e).__name__}: {e}', file=sys.stderr, flush=True)
        sys.exit(1)
    print(f'OUT {out}', flush=True); sys.stderr.flush()
    os._exit(0)

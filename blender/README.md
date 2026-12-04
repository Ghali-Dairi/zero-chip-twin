# Bouclier 2.0: 3D twin assets (Blender)

Machining station OP20: the cylinder head clamped on its fixture, the Bouclier 2.0 hollow pin docked in the Ø28 water inlet, the hose line (pressure tee, proportional valve, flowmeter, coolant manifold), the ESP32 IP65 box with stack light, and the Ø125 face mill.

## Rebuild

```sh
B=/Applications/Blender.app/Contents/MacOS/Blender
cd scada-jumeau/blender
$B -b -P build_twin.py              # ~2 s: twin_scene.blend + server/public/assets/twin_scene.glb (+ pion_creux_coupe.glb)
$B -b -P render_twin.py             # ~1 min on M4 Pro GPU: renders/*.png, copied to server/public/assets/
$B -b -P verify_twin.py             # contract checks + node table (exit code 1 if something is off)
```

Options:
- `build_twin.py -- --params other.json --outdir /tmp/x` builds from another parameter file into another folder (for tests; the deliverables stay untouched).
- `render_twin.py -- --views hero,coupe,dessus --samples 192 --quick`. `--quick` renders at 960x540 and 48 spp.
- `verify_twin.py -- path/to/twin_scene.glb path/to/params.json`

Inputs: `bouclier_params.json` (pin dimensions) and `../../carte-des-pieges/blender/culasse_carte.glb` (head, circuit and valves, read-only). Everything else is modelled procedurally in `build_twin.py`.

## Units and frame (same contract as `culasse_carte.glb`, docs/INTERFACES.md §1 and §6)

- Design frame: millimetres, Z up, head in machining attitude, deck at z = 128, inlet bore Ø28 centred at (171, −34, 78) on axis +X.
- Blender: 1 unit = 100 mm, Z up. glTF: Y up, 1 unit = 100 mm, so (x, y, z)ₘₘ = (x, −z, y)_gltf × 100.
- three.js: put `gltf.scene` in a group with `rotation.x = Math.PI / 2` and `scale = 100` to get Z-up millimetres. Inside the GLB, node positions are in 100 mm units:

```js
const twin = new THREE.Group(); twin.rotation.x = Math.PI / 2; twin.scale.setScalar(100); twin.add(gltf.scene);
const fraise = gltf.scene.getObjectByName('Fraise');
fraise.position.x = cutterXmm / 100;          // -200 ... 200 mm along the deck, y and z stay put
fraise.rotation.y += omega * dt;              // spindle axis = glTF +Y
gltf.scene.getObjectByName('PionCreux').position.x = (171 + strokeMm) / 100;   // undocking
gltf.scene.getObjectByName('Bride_1_Bras').rotation.y = openRad;              // swing clamp arm
const lamp = gltf.scene.getObjectByName('Voyant_Vert').material; lamp.emissive.set(0x22ff44); lamp.emissiveIntensity = 3;
```

- The metals carry metallic = 1 with no textures, so three.js needs an environment map or they render almost black: `scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture`.
- Nodes with several materials (most procedural parts, and `Culasse` with cast plus machined faces) load as a `THREE.Group` with one child mesh per material. Use `traverse()` when changing materials. Single-material meshes: `Circuit`, `Soupapes`, `PionCreux`, `PionCreux_Joint`, `Voyant_*`, `Cables`.
- `Circuit` has vertex colours (`COLOR_0`: wash speed, red = slow, blue = fast). three.js enables `vertexColors` on its own.
- The head is opaque in the GLB. To see the circuit, make the `Culasse` materials (`Culasse_Fonderie`, `Culasse_Usinee`, used by nothing else) transparent: `opacity 0.25`, `depthWrite false`.
- Every node has `userData.role` (glTF extras). `PionCreux.userData.params_json` holds the pin parameters it was built from.
- Draco is off. The GLB is 5.8 MB, about 209 k triangles, 26 materials.

## Nodes (origin = node pivot, mm, Z up)

| Node | Parent | Origin | What it is / how to animate |
|---|---|---|---|
| `Culasse` | – | 0, 0, 0 | Cylinder head imported from `culasse_carte.glb`, bbox x −165…171, y ±95, z 0…128. Materials `Culasse_Fonderie` (cast) and `Culasse_Usinee` (deck, bottom rail, boss face x = 171, inlet bore, chambers, cam bores) |
| `Circuit` | – | 0, 0, 0 | Water jacket volume with vertex colours. Its inlet stub now ends at the pin nose tip (x = 171 − nose_len), so bbox x max = 159 |
| `Soupapes` | – | 0, 0, 0 | 12 valves |
| `Montage` | – | 0, 0, 0 | Fixture: ground steel plate 870×460×40 (x −290…580, y ±230, top z = −15), 4 rest pads under the bottom rail (head bottom z = 0), round and diamond locating pins in bolt counterbores (−123, 46) and (123, −46) |
| `Bride_1`…`Bride_4` | Montage | (∓125, ∓143, −15): 1 = (−125, −143), 2 = (125, −143), 3 = (−125, 143), 4 = (125, 143) | Hydraulic swing clamp bodies (yellow) beside the long side walls |
| `Bride_k_Bras` | Bride_k | (x_k, y_k, 80) on the clamp axis | Swing arm with a side pad bearing on the wall at y = ±95, z = 62. Rotate about local Y to open. The deck stays free |
| `SupportPion` | Montage | (197, −34, −15) for default params | Black anodised bracket. Its collar holds the pin body (follows `flange_t`, `body_d`, `body_len`) |
| `Collecteur` | Montage | (535, −80, 25) | Machine-coolant manifold: supply quick coupling on +X, gauge, 2 spare outlets with ball valves, outlet to the flowmeter |
| `PionCreux` | – | **171, −34, 78** (inlet centre, flange face) | Bouclier 2.0 hollow pin, stainless. Axis +X, nose toward −X inside the bore: x 159…171 = nose_len 12, OD 27.6 in the Ø28 bore. Flange face on the boss face x = 171, then body and hose barb to x = 251 |
| `PionCreux_Joint` | PionCreux | same | FKM O-ring, squeezed in its gland (radial 11.9…13.98 mm) |
| `Flexible` | – | (251, −34, 78) = barb end | Rubber hose ID 18 / OD 28: pin barb → tee → valve outlet, with 4 worm-drive clamps. Materials `Flexible_Caoutchouc` and `Inox` |
| `CapteurPression` | – | (331, −34, 78) = tee centre (barb end + 80) | Inline stainless tee with a 0–10 bar 4–20 mA transducer and M12 connector on top |
| `Vanne` | – | (420, −140, 25) | Proportional valve: brass block, black solenoid, DIN connector. Outlet barb on +Y to the hose, inlet on +X from the flowmeter |
| `Debitmetre` | – | (485, −140, 25) | Inline flowmeter between valve and manifold. Electronics head with display (material `Ecran`) facing −Y |
| `BoitierESP32` | – | (450, 150, −15) | IP65 box (RAL 7035): lid screws, label, power LED, stub antenna, 4 M16 cable glands |
| `ColonneLumineuse` | BoitierESP32 | (550, 200, −15) | Stack light mast on the fixture corner |
| `Voyant_Vert` / `Voyant_Orange` / `Voyant_Rouge` | ColonneLumineuse | (550, 200, 139 / 176 / 213) | Lenses. Each has its own material (emissive 0 in the GLB): set `emissive` to light one |
| `Cables` | BoitierESP32 | (450, 150, −15) | Cables to the pressure sensor, valve, flowmeter and stack light |
| `Fraise` | – | **−200, 0, 128** | Ø125 face mill, 8 TiN inserts (45° lead), BT40-style holder. Origin on the spindle axis at the deck plane, insert tips at z = 128. Translate along X, spin about glTF Y |
| `Buse_1`…`Buse_8` | – | ports at z = 128, in the §1 order (−123, 64) (−123, −64) (−41, 64) … (123, −64) | Empties (no mesh) on the deck water ports, for jets and particles (+Z) |

Separate file `server/public/assets/pion_creux_coupe.glb`: `PionCreux_Coupe` + `PionCreux_Coupe_Joint`. This is the half-section of the pin (cut plane y = −34, the half on +Y kept) in the same frame and at the same origin, for a cutaway view. It is also in `twin_scene.blend`, in collection `Coupe`, hidden in renders.

## How optimizer-written parameters change the pin

`server/src/ai/optimizer.js` rewrites `bouclier_params.json`. `build_twin.py` reads every pin dimension from it (`pin.*`, plus `inlet_center_mm`, `inlet_axis`, `inlet_bore_d`), so rerun `build_twin.py` (and `render_twin.py` for new stills) after each optimizer run. Each parameter drives:

- `nose_od`, `nose_len`, `chamfer`: the nose that enters the Ø28 bore (tip at x = 171 − nose_len). The water-circuit stub is cut back to the same tip.
- `oring_cs`, `oring_groove_from_tip`: an AS568-style radial gland, width 1.4·cs, bottom radius = bore/2 − 0.8·cs (about 20 % squeeze). The O-ring is modelled squeezed to fill it. The groove is clamped so it stays between the chamfer and the flange.
- `bore_d`: the through bore.
- `flange_d`, `flange_t`: the flange that bears on the boss face x = 171 (the boss is Ø52).
- `body_d`, `body_len`: the body held by the `SupportPion` collar (the collar ID and position follow).
- `barb_d`, `barb_len`: the barb with 3 ridges. The hose ID/OD (barb_d − 1 / barb_d + 9), the tee barbs and the valve barb follow. The tee and hose move with the barb end (tee at barb end + 80 mm, max x = 360).

Check after a rebuild: `verify_twin.py` confirms the nose is inside the bore, the flange sits at x = 171, the O-ring is inside the bore, and the Fraise origin and node names are correct. Tested with an alternative set (nose 16 mm, cs 1.78, barb 16, body 34): all checks pass.

## Renders (`render_twin.py`)

| File | View | Time (M4 Pro GPU, 1920×1080, 192 spp, OIDN) |
|---|---|---|
| `renders/twin_hero.png` | Three-quarter view of the station, front half of the head cut away to show the circuit and valves | ~11 s |
| `renders/pion_creux_coupe.png` | Close-up section at y = −34: pin in the bore, O-ring in its gland, through bore, barb inside the cut hose, water in blue | ~17–25 s |
| `renders/montage_dessus.png` | Orthographic top view of the fixture | ~12 s |

The PNGs are copied to `server/public/assets/` under the same names. The look follows `carte-des-pieges/blender/render.py`: dark navy studio, purple rim and gold kick lights, AgX Medium High Contrast. The cutaways (EXACT booleans), the floor, the T-slot machine table and the studio lights exist only in the renders, not in the GLB.

## Known limitations

- The head is the generic 3-cylinder CadQuery head from `carte-des-pieges`, not the Stellantis part. It has no clamping lugs, so the swing clamps press on the side walls with side pads.
- The GLB carries PBR factors only. The procedural relief (sand-cast grain, face-milling rings, ground streaks, rubber grain) exists only in the Cycles renders, and three.js needs an environment map for the metals.
- `Circuit` is trimmed at the pin nose, so its bbox differs from `culasse_carte.glb` (x max 159 instead of 171).
- The hydraulic lines of the clamps and the coolant supply hose beyond the manifold coupling are not modelled.

## Line scene: the two solutions, Bouclier 2.0 and Carte vivante des pièges (`build_ligne.py`, `render_ligne.py`)

```sh
$B -b -P build_ligne.py     # ~12 s: blender/ligne.blend (+ renders/ecran_carte_pieges.png, the wall-screen texture, packed in the .blend)
$B -b -P render_ligne.py    # ~50 s: renders/ligne_solution_ultime.png (1920x1080), op30_toux.png and op40_rincage.png (1600x900), copied to server/public/assets/
```

`build_ligne.py` imports `build_twin.py` as a module and calls its builders. OP20 is therefore exactly the twin scene, placed on a machining centre. The script then adds:
- the factory floor and the back wall;
- roller conveyors between the stations, with one head in transit;
- OP30, an open-front washer cell. A 6-axis robot (2-link IK) holds a head tilted 135°. Two nozzles with fast valves on a manifold aim at deck ports, with translucent jets.
- OP40, the reverse rinse: the head sits deck-down with the hollow pin and a hose in the Ø28 inlet. Below it are a stainless sieve tray, an inspection camera with an LED ring, and a status screen showing "0 copeau".
- the wall screen. Its texture is rendered from the head + `Circuit` vertex colours, with glowing zones clustered from the 96 trapped chips of `carte-des-pieges/simulation/trapmap_results.json` (config `actuel`).

The line is presented as exactly two solutions, with a two-colour code: **Bouclier 2.0** in blue #6fa8ff (material `Accent_Bouclier`) and **Carte vivante des pièges** in green #43c98a (material `Accent_Carte`). The signs read:
- `Panneau_1`: "BOUCLIER 2.0 / OP20 · empêcher l'entrée des copeaux"
- `Panneau_2`: "CARTE VIVANTE / OP30 · lavage guidé par la carte"
- `Panneau_3`: "CARTE VIVANTE / OP40 · comptage des copeaux"
- `Panneau_4` (wall label): "CARTE VIVANTE DES PIÈGES / les zones pièges règlent le Bouclier et le lavage"

The OP40 status screen in the renders reads "OP40 · comptage / 0 copeau". The image file names `op30_toux.png` and `op40_rincage.png` are kept unchanged only because the dashboard is wired to them.

The signs are 3D text in Arial Bold, because DIN Alternate has no "·" or "→". Cameras `Cam_Ligne`, `Cam_OP30` and `Cam_OP40`, plus the lights, are saved in `ligne.blend`. Use `render_ligne.py -- --quick` for half-resolution previews.

## On-demand renders for the SCADA AI assistant

All three scripts exit with 0 and print `OUT <png>` as the last stdout line (one `OUT` line per image). Bad arguments or input exit with 2, render failures with 1, each with a one-line `<script>: ERROR: …` on stderr.

```sh
# trap-map scan (zones as produced by server/src/ai/scanner.js), ~8–12 s at 1600x900 / 48 spp, ~5 s at 1280x720 / 32 spp
$B -b -P render_scan.py -- --zones zones.json --out scan.png [--samples 48] [--res 1600x900] [--highlight Z1] \
                           [--title "Carte des pièges · balayage IA"] [--date "26/11/2026 16:20"] [--glb path/to/twin_scene.glb]
# one twin still, rebuilt in memory from the current bouclier_params.json (GLB/.blend untouched), 96 spp by default, ~12–17 s
$B -b -P render_twin.py -- --only twin_hero|pion_creux_coupe|montage_dessus [--out DIR] [--samples N]
# one line still, rebuilt in memory (reuses renders/ecran_carte_pieges.png), 96 spp by default, ~14–19 s
$B -b -P render_ligne.py -- --only ligne_solution_ultime|op30_toux|op40_rincage [--out DIR] [--samples N]
```

- `render_scan.py` imports `server/public/assets/twin_scene.glb` and keeps `Culasse`, `Circuit` and `Soupapes`. It renders:
  - the head as glass, with the circuit semi-transparent in its vertex colours;
  - each zone as a glowing sphere: CRITIQUE red, MAJEURE orange, MINEURE yellow, NEUTRALISÉE green;
  - each trapped point as a metallic chip flake;
  - camera-facing labels that never overlap: a candidate search around each zone avoids other labels, the zone spheres, the title strip and the legend, with leader lines;
  - a title strip with date, zone count and chip count, plus a legend with counts per level.

  With `--highlight`, that zone gets a larger callout (`Z1 · Critique · 42 copeaux`), a double outline ring and a stronger sphere. It uses the Standard view transform so the level colours stay exact.
- Test inputs: `blender/test/zones_scan.json` is the real scanner output, generated with `node` from `server/src/ai/scanner.js` on `server/data/trapmap_ports.json`. `zones_scan_neutralisees.json` is the same with Z9 and Z10 set to NEUTRALISÉE. The sample outputs are `blender/test/scan_*.png`.
- Without `--only` / `--out`, `render_twin.py` and `render_ligne.py` behave exactly as before.
- Timings depend on GPU load: with the dashboard open in Chrome, the same render can take 1.5–2× longer.

## Whole-line GLB for the HMI simulator (`build_ligne_glb.py` → `server/public/assets/ligne_scene.glb`)

```sh
$B -b -P build_ligne_glb.py     # ~3 s: builds the line in memory (build_ligne.py imported, nothing saved), exports 12.6 MB, ~100 nodes
$B -b -P verify_ligne_glb.py    # fresh re-import: node table, robot chain and axes, screen UVs, check images blender/test/check_ligne_glb*.png
```

The GLB uses the same convention as `twin_scene.glb`: glTF Y up, 1 unit = 100 mm, Z-up millimetres via `group.rotation.x = π/2; group.scale = 100`. It is glTF binary with no Draco, modifiers applied, plain PBR factors, an environment map is needed for the metals, and every node carries `userData.role`. Origins below are in mm, Z up. Nodes nested in groups keep world positions because every group sits at the origin.

| Node | Parent | Origin (mm) | Notes |
|---|---|---|---|
| `OP20` | – | 0, 0, 0 | Group: the full `twin_scene.glb` content (Montage, PionCreux, Flexible, …) plus `Machine_OP20` (static bed) and `Broche_OP20` |
| `Culasse_OP20` | OP20 | 0, 0, 0 | Twin head (twin frame). Children: `Circuit_OP20` (vertex colours), `Soupapes_OP20`, `Buse_1`…`Buse_8` |
| `Fraise` | OP20 | −200, 0, 128 | As in the twin: translate along X, spin about glTF Y |
| `Broche_OP20` | OP20 | −200, 0, 128 | Travelling column + spindle. Apply the same X translation as `Fraise` |
| `Convoyeur_1` / `Convoyeur_2` | – | 1160, −150, −105 / 2835, −150, −105 | Roller conveyors, top surface z = −105. Conveyor 1 runs from OP20 into the OP30 cell; conveyor 2 runs from the cell to OP40 |
| `Chemin_1` → `Chemin_1_fin` | Convoyeur_1 | 935 → 1385, −150, −105 | Path of a head origin (450 mm). Points are inset 175 mm from the conveyor ends so the 336 mm head sits fully on the rollers. Use `getWorldPosition()` and lerp |
| `Chemin_2` → `Chemin_2_fin` | Convoyeur_2 | 2555 → 3115, −150, −105 | 560 mm of travel |
| `Culasse_Transit` | – | 935, −150, −105 (= Chemin_1) | Standalone head (cast aluminium + valves, no circuit). Origin at the centre of its bottom face; clone it |
| `OP30` | – | 0, 0, 0 | Group: `Cabine_OP30` (cell, drip tray, light-curtain posts), `Vitres_OP30` (alpha 0.18), `Collecteur_OP30`, nozzles, jets, robot |
| `Robot_Base` → `Robot_J1` → … → `Robot_J6` → `Robot_Pince` → `Culasse_OP30` | strict chain | see the joint table below | `Culasse_OP30` uses the same mesh as `Culasse_Transit` (origin at its bottom-face centre), held at 135° |
| `Buse_OP30_A` / `_B` | OP30 | 1956 / 2038, −307.5, 73 | Nozzle + fast valve. Origin at the nozzle tip; local +X = jet direction |
| `Jet_OP30_A` / `_B` | OP30 | same as the nozzles | Translucent jet + mist, 216 mm long along local +X. Hide it, or set `scale.x` for the length |
| `OP40` | – | 0, 0, 0 | Group: `Table_OP40`, `Appuis_OP40`, `Flexible_OP40` and the nodes below |
| `Culasse_OP40` | OP40 | 3700, 0, 168 | Same head mesh, rotated 180° about X (deck down), so its bottom-face origin is on top. Children: `PionCreux_OP40` (+ `_Joint`), docked in the inlet |
| `Tamis` | OP40 | 3700, 0, −105 | Sieve tray |
| `Camera_OP40` | OP40 | 3545, −265, 70 | Inspection camera on its bracket |
| `Jets_OP40` | OP40 | 3700, 0, 40 | Group of `Jet_OP40_1`…`_8`, one per deck port in the §1 port order. Each has its origin at the port and local +X pointing down |
| `Ecran_OP40` / `Ecran_OP40_Face` | OP40 / Ecran_OP40 | 4290, −230, 470 | Status monitor, tilted back 10°. The face is 520×300 mm with an emissive material |
| `Ecran_Carte` / `Ecran_Carte_Face` | – / Ecran_Carte | 3560, 1196, 640 | Wall trap-map screen. The face is 1440×810 mm with an emissive material. `render_scan.py` output is a ready-made texture for it |
| `Decor` | – | 0, 0, 0 | Group: `Sol`, `Mur`, `Marquage`, `Panneau_1`…`Panneau_4` (sign texts are child meshes) |

**Robot joints.** Every joint pivot sits on its joint. Rotate about the joint's own local axis, with the right-hand rule, relative to the rest pose, for example `j.quaternion.copy(rest).multiply(new THREE.Quaternion().setFromAxisAngle(axis, θ))`. Don't add to `rotation.x`: the rest rotations are not identity.

| Joint | Pivot at rest (mm) | Rotation axis (glTF local) | Axis in world at rest (Z up) |
|---|---|---|---|
| `Robot_J1` (base) | 1480, 430, −505 | **+Y** | vertical (0, 0, 1) |
| `Robot_J2` (shoulder) | 1514.1, 273.7, −75.0 | **+X** | horizontal (−0.977, −0.213, 0) |
| `Robot_J3` (elbow) | 1489.7, 385.8, 554.6 | **+X** | parallel to J2 |
| `Robot_J4` (forearm roll) | 1489.7, 385.8, 554.6 | **+X** | along the forearm, elbow → wrist (0.174, −0.796, −0.580) |
| `Robot_J5` (wrist pitch) | 1587.0, −60.0, 230.0 | **+X** | perpendicular to the forearm and the tool (0, −0.589, 0.808) |
| `Robot_J6` (flange roll) | 1735.0, −60.0, 230.0 | **+X** | tool axis (1, 0, 0) |
| `Robot_Pince` | 1757, −60, 230 (flange face) | – | fixed to J6 |

**Display faces.** Each face is a single quad with UVs from 0 to 1: in Blender, u runs left → right and v bottom → top as seen from the front. Like any glTF, the file stores v flipped (top-left = (0, 0)), so for a canvas use `tex = new THREE.CanvasTexture(canvas); tex.flipY = false; mat.map = mat.emissiveMap = tex; mat.emissive.set(0xffffff)`.

Changes made to `build_ligne.py` for this export, so `ligne.blend`, the line renders and the GLB come from one source:
- the robot is built as this joint chain;
- the conveyors were lengthened into the OP30 cell, through openings in its side panels;
- nozzles, jets, the OP40 streams and both display faces are separate objects;
- the spindle is split from the machine;
- a shared head mesh is used for the transit, OP30 and OP40 heads.

The three line renders were regenerated after these changes.

## Jury video stills and camera move (`render_video.py` → `blender/renders/video/`)

```sh
$B -b -P render_video.py                       # ~10 min in all: 3 stills at 256 spp + 120-frame camera move at 16 spp
$B -b -P render_video.py -- --only macro       # or bouclier (the before/after pair) / orbit;  --samples N  --orbit-samples N  --frames N
```

There is no text in any of these images: the label lettering on the ESP32 lid is removed, and titles are added in the edit.

- `copeau_macro.png` is a separate macro scene in real metres, so the f-stop gives physical depth of field. It shows a machined deck patch with face-milling marks, a Ø11 port with a 0.4 mm chamfer, and one curled, serrated aluminium chip (about 5.6 × 2 × 0.3 mm ribbon) on the port rim.
  - The left 45 % of the frame stays dark. The key light is placed so its reflection makes a halo behind the port, which silhouettes the hole.
  - The chip lights are light-linked to the chip only.
- `bouclier_action.png` and `sans_bouclier.png` are the twin rebuilt in memory, rendered with one camera object, so they are pixel-identical for the before/after wipe.
  - The head is cut open under the deck (the deck stays as a roof with its ports), and the inlet boss and pin are cut at y = −34. The face mill is mid-pass at x = −60 with rotational motion blur.
  - With the shield: the circuit is filled with glowing blue water, there is water in the hollow pin and the hose, water domes well up on the 8 ports, and chips are thrown away from the ports and the cutter.
  - Without: the circuit is empty, chips fall into the front ports (motion blur), and red-tinted chips lie on the jacket floor (placed by ray-casting).
  - Chips are drawn about 2× real size so they read on screen.
- `orbit/f_0000.jpg … f_0119.jpg` is 4 s at 30 fps, JPEG 92. It starts on the three-quarter wide station view and eases into a push-in with a 25° arc toward the front, ending on the hollow pin docked at the Ø28 inlet (boss face, flange, collar, barb and hose).

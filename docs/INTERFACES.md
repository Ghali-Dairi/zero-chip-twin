# Bouclier 2.0 — SCADA & jumeau numérique : contrat d'interfaces

Single source of truth for firmware (`firmware/`), SCADA server (`server/`), dashboard (`server/public/`) and Blender builds (`blender/`).
Any change here must be reflected in all four.

## 1. Repère géométrique (shared by twin, Blender, simulation)

- Units: **millimetres**, right-handed, **Z up**, cylinder head in **machining attitude** (gasket deck on top).
- Head bounding box: x −165…171, y −95…95, z 0…128. Deck (plan de joint) at **z = 128**.
- 8 water ports on the deck, Ø11, at (x, y): (−123, 64) (−123, −64) (−41, 64) (−41, −64) (41, 64) (41, −64) (123, 64) (123, −64). Port index 1…8 in that order.
- Water inlet/outlet bore (sortie d'eau) **Ø28** on the end face **x = 171**, centre **(171, −34, 78)**, axis **+X**. This is where the Bouclier 2.0 hollow pin (pion creux) docks.
- Head bolts Ø11 through-holes at x ∈ {−123, −41, 41, 123}, y = ±46.
- Source meshes: `carte-des-pieges/cad/head_full.stl`, `fluid_full.stl` (water circuit volume, 1 093 cm³), `carte-des-pieges/blender/culasse_carte.glb` (nodes `Culasse`, `Circuit`, `Soupapes`; glTF is Y-up with **1 glTF unit = 100 mm** (the Blender scene is Z-up, 1 Blender unit = 100 mm); conversion used by `carte-des-pieges/console/glb2js.py`: (x, y, z)_mm = (x_gltf, −z_gltf, y_gltf) × 100. In three.js: put the loaded GLB in a group with `rotation.x = +π/2` and `scale = 100` to get Z-up millimetres).
- Face-milling cutter path during surfaçage: travels along **−X → +X**, from x = −200 to x = 200, at constant feed, centred on y = 0, cutter Ø 125 mm (covers y ±62.5, so it passes over the port rows at y = ±64 with its edge; "over a port" = |x_cutter − x_port| < 62.5 + 5.5).

## 2. MQTT (primary SCADA link)

Broker: Mosquitto, `mqtt://<host>:1883` (dev), `mqtts://<host>:8883` + username/password in production (see `docs/DEPLOIEMENT.md`).
Namespace (ISA-95 / Unified Namespace): `uir/defi04/usinage/op20/<device_id>/…` — default device id `esp32-bouclier-01`.
All payloads are JSON, UTF-8. `ts` = Unix epoch milliseconds (device uses SNTP; if no time yet, uses millis() and sets `"ts_src":"uptime"`).

| Topic (suffix) | Dir | QoS / retain | Payload |
|---|---|---|---|
| `status` | dev→SCADA | 1, **retained**, also **LWT** `{"online":false}` | `{"online":true,"fw":"1.0.0","hw":"esp32-devkitc\|esp32-poe-iso","ip":"…","rssi":-55,"uptime_s":123,"mode":"AUTO\|MANUAL\|SAFE","estop":false,"sim":false,"recipe_id":"R-…"}` — published on connect and every 10 s |
| `telemetry` | dev→SCADA | 0 | every **200 ms**: `{"ts":…,"seq":n,"part_sn":"CUL-…\|null","phase":"IDLE\|CLAMPED\|MACHINING\|DRAIN","cutter_x_mm":…,"flow_lpm":…,"flow_sp_lpm":…,"pressure_bar":…,"valve_pct":…,"turbidity_ntu":…,"chip_count":…,"temp_c":…,"q":{"flow":"GOOD\|BAD\|UNCERTAIN","pressure":"…","turbidity":"…"}}` |
| `event` | dev→SCADA | 1 | `{"ts":…,"type":"PART_START\|PART_END\|CHIP_DETECTED\|FAULT\|FAULT_CLEARED\|MODE","data":{…}}`. `PART_END.data` = **signature**: `{"part_sn","duration_s","flow_mean_lpm","p_mean_bar","r_hyd":…,"r_ref":…,"r_dev_pct":…,"verdict":"OK\|BLOCKED\|LEAK","chips":n,"curve":[[cutter_x_mm,flow_lpm,pressure_bar],…≤100 pts]}`. `FAULT.data` = `{"code":"OVERPRESSURE\|NO_FLOW\|SENSOR_FAIL\|ESTOP\|COMMS_LOST","msg":"…"}` |
| `cmd` | SCADA→dev | 1 | `{"id":"<uuid>","cmd":"SET_MODE","mode":"AUTO\|MANUAL"}` · `{"id","cmd":"SET_RECIPE","recipe":{…§4}}` · `{"id","cmd":"VALVE","pct":0-100}` (MANUAL only) · `{"id","cmd":"START_PART","part_sn":"CUL-…"}` · `{"id","cmd":"END_PART"}` · `{"id","cmd":"CUTTER","x_mm":…}` (when the CNC position comes from SCADA instead of the analog input) · `{"id","cmd":"ESTOP"}` · `{"id","cmd":"RESET"}` |
| `cmd/ack` | dev→SCADA | 1 | `{"id":"<same>","ok":true\|false,"msg":"…"}` within 1 s |

## 3. Modbus TCP (secondary, for a PLC / existing SCADA), ESP32 = server, port 502, unit id 1

Holding registers (R/W, 16-bit, scaled ints):
| HR | Name | Scale |
|---|---|---|
| 0 | mode (0 AUTO, 1 MANUAL, 2 SAFE) | 1 |
| 1 | manual valve setpoint | % ×10 |
| 2 | q_base_lpm | ×100 |
| 3 | q_port_lpm | ×100 |
| 4 | p_max_bar | ×100 |
| 5 | port_window_mm | 1 |
| 6 | cutter_x_mm (+1000 offset, if fed by PLC) | 1 |
| 7 | command (1 START_PART, 2 END_PART, 3 RESET, 9 ESTOP), auto-cleared | 1 |
| 8 | q_cols_lpm[0] (column x = −123) | ×100 |
| 9 | q_cols_lpm[1] (column x = −41) | ×100 |
| 10 | q_cols_lpm[2] (column x = 41) | ×100 |
| 11 | q_cols_lpm[3] (column x = 123) | ×100 |
| 12 | lead_mm | 1 |

HR8…HR11 read back the effective per-column setpoint (= q_port_lpm while the recipe has no `q_cols_lpm`); writing one of them creates `q_cols_lpm` (other columns initialised to q_port_lpm).

Input registers (R):
| IR | Name | Scale |
|---|---|---|
| 0 | flow_lpm | ×100 |
| 1 | pressure_bar | ×100 |
| 2 | valve_pct | ×10 |
| 3 | turbidity_ntu | ×10 |
| 4 | chip_count (this part) | 1 |
| 5 | status bits: b0 online-MQTT, b1 estop, b2 fault, b3 machining, b4 sim | — |
| 6 | heartbeat (increments every 1 s) | 1 |
| 7 | last r_dev_pct (+1000 offset) | ×10 |
| 8 | temp_c | ×10 |

## 4. Recipe (Bouclier 2.0 setpoints)

```json
{"id":"R-20261126-01","q_base_lpm":4.0,"q_port_lpm":14.0,"p_max_bar":1.0,"follow_cutter":true,"port_window_mm":68,
 "r_ref":0.0021,"r_tol_pct":25,"chip_alarm":1}
```
- Optional `"q_cols_lpm":[q1,q2,q3,q4]` — one flow setpoint per port column x = −123, −41, 41, 123 (MuJoCo shows the flow splits very unevenly between ports: relative exit speed 0.38× at port 1 up to 2.2× at port 8, so the weak columns need more flow).
- Optional `"lead_mm"` (default 0; the optimizer picks the smallest value, typically 40, for which the closed-loop twin never goes under the 0.2 m/s alarm threshold): anticipation on the approach side — the cutter feeds toward +X, so column c is active when −(port_window_mm + lead_mm) < x_cutter − x_c < port_window_mm. Without it the flow is still ramping when the cutter reaches the first ports (twin: 0.21 → 0.005 chip/part with 15 mm).
- Integration requirement: the flow loop needs ≈3 s to settle, so the shield flow must be established before the feed starts. START_PART must be sent when the spindle starts, with the cutter waiting ≥ 1.5 s at its approach position (x ≈ −230 mm) and `lead_mm` ≥ 40 so the first column is already active there.
- Flow setpoint = max over the active columns c (|x_cutter − x_c| < port_window_mm, extended by lead_mm on the approach side) of (`q_cols_lpm[c]` if present, else `q_port_lpm`); if no column is within the window → `q_base_lpm`; `follow_cutter=false` → always max(q_cols_lpm) or `q_port_lpm`.
- Valve: PI loop on flow (Kp 2.0 %/(L/min), Ti 0.8 s, 50 Hz), output clamped 0…100 %; pressure override: if pressure > p_max_bar, valve output reduced (min-select with a pressure PI).
- Hydraulic signature: `r_hyd = Σ(p·q²) / Σ(q⁴)` over the MACHINING samples (least-squares fit of p = r·q²; `mean(p)/mean(q)²` reads 12–15 % high when the flow steps between columns, so it is no longer used); `r_dev_pct = 100·(r_hyd − r_ref)/r_ref`; > +r_tol_pct → `BLOCKED` (passage bouché, e.g. leftover core sand), < −r_tol_pct → `LEAK` (seal of the pin not tight).

## 5. Hardware kit (default, see `docs/MATERIEL.md`)

| Signal | Part | ESP32 pin |
|---|---|---|
| Flow (pulses) | Hall flowmeter 1–30 L/min, K = 7.5 Hz per L/min (YF-S201 for the bench; Sika VVX15 / Gems FT-110 for the line) | GPIO 27 (PCNT) |
| Pressure | 0–10 bar 4–20 mA transducer → 150 Ω shunt → **ADS1115** A0 | I²C SDA 21 / SCL 22 |
| Turbidity / chips in drain water | Analog turbidity sensor (DFRobot SEN0189) → ADS1115 A1 (via 2/3 divider) | I²C |
| Chip counter | IR break-beam across a transparent drain tube (counts particles) | GPIO 26 (interrupt) |
| Coolant temperature | DS18B20 | GPIO 4 |
| Proportional valve 0–10 V | ESP32 DAC → op-amp ×3 (or 4–20 mA output module) | GPIO 25 (DAC1) |
| Shut-off solenoid valve | relay / SSR (NO) | GPIO 32 |
| Cutter position from CNC | 0–10 V analog → divider → ADC (or MQTT/Modbus) | GPIO 34 |
| Part clamped (fixture) | inductive sensor PNP → optocoupler | GPIO 39 |
| E-stop (NC loop) | safety relay aux contact → optocoupler | GPIO 35 |
| Stack light G / A / R | relays | GPIO 33 / 15 / 14 |

## 6. Files produced by each block

- `firmware/` PlatformIO project, envs `esp32dev` (Wi-Fi) and `esp32-poe-iso` (Ethernet, industrial); `SIM_SENSORS=1` build flag → plausible synthetic sensors on a bare board.
- `blender/build_twin.py` → `server/public/assets/twin_scene.glb` (nodes below) + renders `blender/renders/*.png`. Reads `blender/bouclier_params.json`.
  GLB node names (the dashboard animates them): `Culasse`, `Circuit`, `Soupapes`, `Montage` (fixture base + clamps), `PionCreux` (hollow pin, docked in the Ø28 inlet), `Flexible` (hose), `Debitmetre`, `CapteurPression`, `Vanne`, `BoitierESP32`, `Fraise` (face-mill cutter, origin on its axis at the deck plane, so the dashboard moves it along X), `Buse_1`…`Buse_8` optional. Same mm→unit convention as `culasse_carte.glb`, so one transform works for all.
- `server/` Node.js SCADA (MQTT client, historian SQLite, alarms ISA-18.2, twin, AI, virtual device) + `server/public/` HMI.

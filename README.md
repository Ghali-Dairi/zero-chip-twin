# Zero-Chip Twin — Bouclier 2.0 + Carte vivante des pièges

**Keeping aluminium chips out of a cylinder head's water circuit — with a hollow fixture pin, a living trap map, an ESP32, a SCADA, a digital twin and an AI assistant.**

Author: **Ghali Dairi** · © 2026, all rights reserved (see [LICENSE](LICENSE))

![Bouclier 2.0 in action](media/Bouclier2_en_action.png)

---

## The problem

When the joint face of a cylinder head is milled, aluminium chips fall into the openings of the coolant (water) circuit. Washing removes most of them, but some stay trapped in dead zones of the casting. A single chip left in the circuit can block a passage or damage the pump later in the engine's life.

In simulation (MuJoCo, 1 000 chips on a generic 3-cylinder head), **946 chips get into the circuit and 95 are still there after a standard wash.**

## Two solutions that cover each other's failure

| | Solution | What it does | Station |
|---|---|---|---|
| 1 | **Bouclier 2.0** (Shield 2.0) | Stops chips from getting in. A hollow support pin fills the circuit with water during milling; the flow is set column by column and established before the cutter arrives, so chips are pushed out instead of falling in. Each head also gets a hydraulic signature (blocked passage, leak at the pin). | OP20 — machining |
| 2 | **Carte vivante des pièges** (Living trap map) | Shows where chips would stay and where they come from (10 trap zones). The wash program (orientations, pulses) is tuned on the digital twin; a count at rinse (filmed sieve, tracer chips) updates the map, and a head is released only when the count is zero. | OP30 wash, OP40 count |

**Result (simulated, 2 chips falling into the openings per part):**

| Configuration | Dirty parts per million |
|---|---|
| Today | ≈ 174 000 |
| Bouclier 2.0 alone (a seal can leak) | ≈ 1 800 |
| Carte vivante alone (chips still get in) | ≈ 1 000 |
| **Both together** | **≈ 10** |

Cycle-time cost: **+24 s at washing, 0 s at machining.**

| Today, without the shield | Hollow pin, cut view | Living trap map |
|---|---|---|
| ![](media/Aujourdhui_sans_bouclier.png) | ![](media/Pion_creux_coupe.png) | ![](media/Carte_vivante_des_pieges.png) |

## The system

```
 ESP32 on the fixture (firmware/)       SCADA (server/)                                  Web HMI (server/public/)
 ┌───────────────────────────┐  MQTT  ┌──────────────────────────────────────────┐ WS/HTTP ┌────────────────────────────┐
 │ flow · pressure 4–20 mA   │ ─────► │ MQTT link · quality GOOD/UNCERTAIN/BAD   │ ──────► │ overview (ISA P&ID)        │
 │ turbidity · IR counter    │        │ SQLite historian (5 Hz → 1 s, 30 days)   │         │ 3D twin · line twin        │
 │ prop. valve · 50 Hz loop  │ ◄───── │ ISA-18.2 alarms · audit · roles          │ ◄────── │ living trap map            │
 │ hydraulic signature       │  cmd   │ twin: per-opening entry probability      │         │ Bouclier 2.0 · both        │
 │ Modbus TCP :502 (PLC)     │  +ack  │ AI: scanner, optimiser, line simulator,  │         │ trends · alarms · parts    │
 └───────────────────────────┘        │     voice assistant, PDF reports         │         │ AI assistant (voice)       │
        ▲ virtual device              │ Blender: regenerates pin, scene, renders │         └────────────────────────────┘
        └─ same protocol ───────────► └──────────────────────────────────────────┘
```

- **Firmware (ESP32, PlatformIO):** reads flow, pressure, turbidity and the chip counter, runs the valve control loop at 50 Hz, publishes over MQTT (TLS/ACL) and serves Modbus TCP for a PLC. A simulated mode lets it run without sensors.
- **SCADA (Node.js):** MQTT link with data quality, SQLite historian, ISA-18.2 alarm handling, user roles and audit trail, ISA-101 style HMI.
- **Digital twin:** per-opening chip-entry probabilities from the MuJoCo runs, the trap map, and a simulator of the whole line (OP20 → OP40).
- **AI assistant:** answers questions on live data, tunes set-points with the optimiser, scans the trap map, writes PDF reports. Uses Claude when `ANTHROPIC_API_KEY` is set, otherwise a local engine. Optional XTTS voice.
- **Blender pipeline:** scripts that build the line scene, the hollow pin and the twin, export the GLB models used by the HMI, and render the visuals.
- **Video pipeline:** scripted scenes, narration and subtitles for the defense video.

## Quick start

```sh
./start.sh                 # MQTT broker + SCADA, HMI on http://127.0.0.1:8095
cd server && npm test      # 13 tests: twin, set-point law, optimiser, scanner, alarms, line simulator, report…
```

Demo accounts (created on first start in `server/data/users.json`): `operateur/op2026`, `ingenieur/ing2026`, `admin/admin2026`. Change them before any real use.

No ESP32 plugged in? A **virtual device** speaks exactly the firmware's protocol; as soon as a real ESP32 comes online it becomes the active device.

Docker deployment (Mosquitto + SCADA): see `deploy/docker-compose.yml`.

## Repository map

| Folder | Contents |
|---|---|
| `server/` | SCADA, historian, alarms, twin, AI assistant, web HMI and 3D assets |
| `firmware/` | ESP32 firmware (PlatformIO) — MQTT, Modbus TCP, control loop, simulated mode |
| `simulation/` | Python scripts that produced the scenario, sweep and trap-map data used by the twin |
| `blender/` | Blender scripts and scenes for the line, the hollow pin and the twin; key renders |
| `video/` | Scripted pipeline for the defense video (scenes, narration, subtitles) |
| `deploy/` | Docker Compose and Mosquitto configuration (TLS, ACL) |
| `research/` | First prototypes: CadQuery model of the generic head (+ STEP), MuJoCo chip simulation, trap-map scene and console |
| `docs/` | Interfaces, hardware list, original French system README, technical dossier (PDF) and Business Model Canvas |
| `media/` | HD renders and a 1 min 27 s demo video |

## Documents

- [Technical dossier (PDF, French, 7 pages)](docs/dossier/Dossier_technique.pdf) — both solutions, figures, charts, limits, next steps
- [Business Model Canvas (PDF)](docs/dossier/Business_Model_Canvas.pdf)
- [Interfaces: MQTT topics, Modbus map, API](docs/INTERFACES.md) · [Hardware list](docs/MATERIEL.md)
- [Demo video, 1 min 27 s](media/demo_1min27.mp4)

## Limits and next steps

- All figures come from simulation (MuJoCo) on a **generic 3-cylinder head modelled for this project**, not on manufacturer CAD.
- Next: calibrate the trap map on 5 real heads with coloured tracer chips, then validate the hollow pin on 30 parts.
- The ESP32 firmware compiles but has not yet run on real hardware; the demo uses the virtual device, which speaks the same protocol.

## Credits

Developed by Ghali Dairi, with Abdelghafour Boutayeb as teammate during the original challenge.

## License

**All rights reserved.** This repository is public for viewing only. No permission is granted to use, copy, modify or distribute any part of it without written consent from Ghali Dairi. See [LICENSE](LICENSE).

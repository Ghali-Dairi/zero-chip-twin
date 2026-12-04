# Bouclier 2.0 — Matériel (hardware kit, wiring, power, safety)

Companion of [`INTERFACES.md`](INTERFACES.md) §5 and of the firmware in [`../firmware/`](../firmware/README.md).
Part numbers are given only where we are confident; everything else is marked **à confirmer** (check the
datasheet / distributor before ordering).

> ## Safety first
> **The E-stop is NOT an ESP32 function.** The emergency stop must be hard-wired: E-stop pushbutton (NC, turn-to-release)
> → **safety relay** (e.g. PILZ PNOZ s3) → its safety contacts cut the power of the coolant shut-off valve, the pump
> contactor and (per the machine's own risk assessment) the spindle/feed enable of the CNC. The ESP32 only **monitors**
> the safety relay through an optocoupled contact (GPIO35) to switch to SAFE, close its own outputs, light the red
> lamp and publish `FAULT ESTOP`. The ESP32, its firmware, Wi-Fi/MQTT/Modbus are **not** a safety function (no SIL /
> PL rating, no redundancy, no diagnostics in the sense of EN ISO 13849-1). Design the stop circuit to EN ISO 13850 /
> EN 60204-1 and validate it to EN ISO 13849 with the machine owner. Same for over-pressure: a mechanical
> pressure-relief valve on the coolant line is mandatory; the firmware OVERPRESSURE trip is only a process protection.

## 1. Bill of materials — bench version (desk demo, 5 V / 12 V)

| # | Function | Part | Ref. / note |
|---|---|---|---|
| 1 | Controller | Espressif **ESP32-DevKitC-32E** (or any ESP32-WROOM-32 DevKitC) | env `esp32dev` |
| 2 | Flowmeter 1–30 L/min, pulses | **YF-S201** Hall flowmeter, G1/2, K ≈ 7.5 Hz per L/min | 5 V supply, output → divider to 3.3 V |
| 3 | Pressure 0–10 bar, 4–20 mA | 2-wire transmitter G1/4, 0–10 bar, 4–20 mA (e.g. Danfoss MBS 3000 060G1124 **à confirmer**, or a generic 4–20 mA transmitter) | powered from 12–24 V |
| 4 | Shunt | 150 Ω, 0.1 %, ≥ 0.25 W, metal film | 20 mA → 3.0 V |
| 5 | ADC 16 bit | **Adafruit ADS1115 breakout (product 1085)** | I²C 0x48, VDD 3.3 V |
| 6 | Turbidity | **DFRobot SEN0189** | 5 V, analog out 0–4.5 V → 2/3 divider |
| 7 | Chip counter | IR break-beam pair, 5 mm (**Adafruit 2167**) across a transparent drain tube | receiver open collector |
| 8 | Coolant temperature | DS18B20 waterproof probe (**Adafruit 381**) + 4.7 kΩ pull-up | |
| 9 | Proportional actuator | small 12 V pump + MOSFET PWM, or a 0–10 V proportional valve (**à confirmer**) | see §4.2 |
| 10 | Shut-off | 12 V NC solenoid valve G1/2 (generic) + 1-channel relay module with optocoupler | flyback diode |
| 11 | 0–10 V output stage | LM358 (or rail-to-rail op-amp), gain ×3 (10 k / 20 k), supplied 12–24 V | DAC 0–3.3 V → 0–9.9 V |
| 12 | Cutter position | potentiometer 10 k across 0–10 V (simulates the CNC analog output) + 30 k/10 k divider | or MQTT `CUTTER` |
| 13 | Clamp / E-stop inputs | 2 × PC817 optocoupler modules (or toggle switches + 10 k pull-ups to 3.3 V on GPIO35/39) | |
| 14 | Stack light | 3 LEDs + 330 Ω, or a 3-channel relay module + 12/24 V tower | |
| 15 | Power | 12 V 3 A adapter + 5 V USB for the ESP32 | |

No hardware at all? Flash `esp32dev-sim`: the plant model replaces every sensor.

## 2. Bill of materials — line / industrial version (24 V DC, DIN rail, IP65)

| # | Function | Part | Ref. / note |
|---|---|---|---|
| 1 | Controller, wired | **Olimex ESP32-POE-ISO** (LAN8720, PoE with galvanic isolation; -EA = external antenna) | env `esp32-poe-iso`, pin map §3 |
| 2 | Flowmeter | **Sika VVX15** (vortex, pulse output) or **Gems FT-110** turbine (both cited in §5) | **K-factor ≠ 7.5 Hz/(L/min): set `FLOW_K_HZ_PER_LPM`** (à confirmer from the datasheet); 24 V pulse → opto |
| 3 | Pressure | industrial 4–20 mA 2-wire, 0–10 bar, G1/4, IP67 (e.g. WIKA A-10, Danfoss MBS 3000 — exact order code **à confirmer**) | NAMUR NE43 fault currents supported |
| 4 | 4–20 mA input isolation | loop isolator / splitter (e.g. Phoenix Contact MINI MCR-2 series — **à confirmer**) or isolated ADS1115 supply | keeps the field 0 V out of the ESP32 ground |
| 5 | ADC | ADS1115 on a carrier inside the cabinet (as bench) | |
| 6 | Turbidity / particles | DFRobot SEN0189 is a lab sensor — for the line an inline industrial turbidity sensor 4–20 mA (**à confirmer**) | keep the IR chip counter |
| 7 | Proportional valve or VFD | proportional valve DN10–15, 0–10 V, response < 1 s, Kv ≥ ~1.4 m³/h for 40 L/min at 3 bar (**à confirmer**) — or drive the **VFD of the coolant pump** with the same 0–10 V signal (often the better solution) | |
| 8 | 0–10 V output | PWM → 0–10 V converter module (POE-ISO has no free DAC pin) or MCP4725 I²C DAC (**Adafruit 935**) + op-amp ×3; isolated signal converter for long runs (**à confirmer**) | `VALVE_OUT` in `config.h` |
| 9 | Shut-off valve | 24 V DC NC 2/2 solenoid valve, servo-assisted with forced lifting (works from 0 bar), DN13 (e.g. Bürkert Type 6213 — exact code **à confirmer**) | switched by the safety relay **and** the ESP32 relay in series |
| 10 | Output relays | **Finder 38.51.7.024.0050** relay interface (24 V coil, 1 CO 6 A) or **Phoenix Contact PLC-RSC- 24DC/21 (2966171)** — driven through an opto/transistor stage, not directly from GPIO | stack light + shut-off |
| 11 | Digital inputs | DIN-rail optocoupler input module 24 V → 3.3/5 V (Phoenix Contact PLC-INTERFACE opto, **à confirmer**) or PC817 board | clamp, E-stop monitor, flow pulses |
| 12 | Clamp sensor | inductive M12 PNP NO, 24 V (any brand, **à confirmer**) | |
| 13 | Safety relay | **PILZ PNOZ s3 (750103)** — variant/terminal type **à confirmer** | must provide a contact that is closed when the machine is OK (see §4.4) |
| 14 | E-stop | **Schneider Electric XB5AS8444** (Ø40 mushroom, turn-to-release, 1 NC) | |
| 15 | Stack light | 24 V LED signal tower G/A/R (Werma KombiSIGN 71 or Patlite LR6 — **à confirmer**) | |
| 16 | 24 V PSU | **Mean Well HDR-60-24** (60 W DIN rail) | size for valves + tower + pump control |
| 17 | 24 → 5 V | **Mean Well DDR-15G-5** DIN-rail DC/DC (isolation rating **à confirmer**) | ESP32 / ADS1115 / sensors 5 V (unless PoE-powered) |
| 18 | Terminals | **Phoenix Contact PT 2,5 (3209510)** push-in + end brackets, PE terminals | |
| 19 | Enclosure | polycarbonate IP65/IP66 with DIN rail (Fibox / Spelsberg, size **à confirmer**), M16/M20 IP68 cable glands, Ethernet bulkhead RJ45 IP67 | coolant mist |
| 20 | ESP32 mounting | DIN-rail PCB carrier for the POE-ISO (**à confirmer**) | |

## 3. Pin map

| Signal | `esp32dev` (= INTERFACES §5) | `esp32-poe-iso` | Remark |
|---|---|---|---|
| Flow pulses (PCNT) | GPIO27 | **GPIO4** | |
| I²C SDA / SCL (ADS1115, MCP4725) | GPIO21 / GPIO22 | **GPIO13 / GPIO16** (UEXT) | |
| Chip counter (IRQ) | GPIO26 | **GPIO34** | POE-ISO: shared with button BUT1 (do not press during production) |
| DS18B20 | GPIO4 | **GPIO5** | |
| Valve output | GPIO25 DAC1 | **GPIO2 PWM** (1 kHz, 10 bit) | POE-ISO: GPIO25/26 (the only DACs) are RMII |
| Shut-off relay | GPIO32 | GPIO32 | |
| Cutter 0–10 V (ADC1) | GPIO34 | **GPIO36** | ADC2 is unusable with Wi-Fi |
| Clamp sensor | GPIO39 | GPIO39 | input-only, external pull-up |
| E-stop monitor | GPIO35 | GPIO35 | input-only, external pull-up |
| Stack light G / A / R | GPIO33 / 15 / 14 | GPIO33 / 15 / 14 | |

Why the POE-ISO map differs from §5: the ESP32 EMAC uses fixed RMII pins TXD0 19, TX_EN 21, TXD1 22, RXD0 25,
RXD1 26, CRS_DV 27, plus MDC 23, MDIO 18, 50 MHz clock on GPIO17 and PHY power on GPIO12 on this board. §5's
GPIO21/22/25/26/27 are therefore not available. The re-map uses the UEXT/EXT header GPIOs. **à confirmer** against the
Olimex schematic of your board revision (on some revisions GPIO35/39 can be strapped to battery/power-sense via
solder jumpers — keep those jumpers open).

ESP32 pin caveats (both boards):
- GPIO34–39 are input-only, with no internal pull-ups. The optocoupler / receiver stages must provide a 10 kΩ pull-up to 3.3 V.
- GPIO2, 5, 12 and 15 are strapping pins. Do not add strong pull-ups or pull-downs that change their boot level. GPIO2 must be low or floating to flash.
- GPIO14 and 15 toggle or emit PWM during boot, so stack-light relays may blink at power-up. This is harmless for lamps. Never wire a safety-relevant load to them.
- GPIO pins are 3.3 V and source about 12 mA at most. Relays and solenoids always go through a driver.

## 4. Interface circuits

### 4.1 Analog inputs
- **Pressure 4–20 mA (ADS1115 A0).**
  - Loop: +24 V → transmitter (+) → transmitter (−) → 150 Ω shunt → 0 V. Take A0 at the top of the shunt.
  - Add a 1 kΩ series resistor + 100 nF to ground and a 3.3 V TVS / BAT54S clamp at the ADS1115 pin.
  - Signal range: 4 mA = 0.6 V, 20 mA = 3.0 V, 21 mA = 3.15 V (< VDD + 0.3 V).
  - The firmware reports **BAD** below 3.6 mA (wire break) and above 21 mA (short circuit), per NAMUR NE43.
- **Turbidity (A1).** SEN0189 output (0–4.5 V) → 10 k / 20 k divider → A1. The firmware multiplies by 1.5.
- **Cutter position (GPIO34 / 36).**
  - CNC 0–10 V → 30 kΩ / 10 kΩ divider → 2.5 V full scale, with 100 nF and a 3.3 V clamp diode.
  - The firmware uses the eFuse-calibrated `analogReadMilliVolts`, so −200 mm = 0 V and +200 mm = 10 V.
  - If the CNC has no analog output, send the position over MQTT (`CUTTER`) or Modbus (HR6).

### 4.2 Analog output 0–10 V (valve / VFD)
- **DevKitC:** DAC1 (GPIO25, 8 bit) → non-inverting op-amp, gain 3 (R1 = 10 kΩ to GND, R2 = 20 kΩ feedback), supplied 15–24 V → 0–9.9 V. Add 100 Ω series + 10 nF at the output, plus a TVS on the field side.
- **POE-ISO:** PWM on GPIO2 → "PWM to 0–10 V" converter module, or MCP4725 (I²C 0x60, `-DVALVE_OUT=3`) + the same op-amp stage.
- **Long cable or noisy area:** use a 4–20 mA / isolated signal converter.

### 4.3 Flow pulses
- **YF-S201 (bench):** 5 V supply. Its output can reach 5 V, so add a 10 k / 20 k divider (or opto) before GPIO27/4.
- **Line meters (24 V pulse/PNP):** opto input with 2.2–4.7 kΩ in series on the 24 V side and a 10 kΩ pull-up to 3.3 V on the logic side.
- The PCNT has a 12.5 µs glitch filter. Set the meter's K-factor in `config.h`.

### 4.4 Digital inputs (opto-isolated)
- **Clamp sensor (PNP NO).**
  - Sensor output → 2.2–4.7 kΩ → opto LED → 0 V.
  - Opto transistor between GPIO39 and GND, with a 10 kΩ pull-up to 3.3 V.
  - Clamped = opto ON = **LOW** (`CLAMP_ACTIVE_LEVEL`).
- **E-stop monitor.**
  - Use a safety-relay contact that is **closed when the machine is OK**: an NO safety/aux contact, or the relay's semiconductor status output.
  - Wire it so that machine OK → opto ON → GPIO35 **LOW**.
  - E-stop pressed, safety relay off, wire broken or connector pulled → opto OFF → pull-up → **HIGH**. The firmware enters SAFE after 40 ms. This is fail-safe for the monitoring.
  - If only an NC aux contact exists, you could set `ESTOP_OPEN_LEVEL LOW`, but then a broken wire reads as "OK". Prefer an NO contact (à confirmer with the PNOZ variant's contact set).
- **Bench without sensors:** GPIO35 needs a 10 k pull-up plus a jumper to GND (loop closed). Without it the input floats and trips SAFE at random. Set `CLAMP_SENSOR_ENABLED 0` if no clamp sensor is wired.

### 4.5 Digital outputs
- Relay interfaces (Finder 38.51 / PLC-RSC) or relay modules with an optocoupler / transistor input. Use flyback diodes or varistors on solenoid coils. `OUT_ACTIVE_LEVEL` selects the input polarity of the relay module.
- The ESP32 shut-off relay contact is wired **in series** with the safety relay contact, so either can close the valve.
- Solenoid de-energised = closed (NC valve). Loss of power or a reboot therefore closes the coolant feed. The firmware also starts with every output off.

## 5. Wiring table

| From (field) | Wire / interface | To (cabinet) | ESP32 (devkit / poe-iso) |
|---|---|---|---|
| Flowmeter +V / 0 V / pulse | 3 × 0.5 mm² shielded | +5 V (bench) or +24 V, 0 V, divider/opto | GPIO27 / GPIO4 |
| Pressure transmitter (+) (−) | 2 × 0.5 mm² shielded | +24 V, shunt 150 Ω → 0 V | ADS1115 A0 (I²C 21/22 or 13/16) |
| Turbidity sensor V / G / A | 3 × 0.25 mm² | +5 V, 0 V, divider 10k/20k | ADS1115 A1 |
| IR emitter / receiver | 2 + 3 wires | +5 V (emitter), +3.3 V pull-up 10 k (receiver) | GPIO26 / GPIO34 |
| DS18B20 red / black / yellow | 3 wires | +3.3 V, 0 V, 4.7 k pull-up | GPIO4 / GPIO5 |
| Proportional valve / VFD 0–10 V | 2 × 0.5 mm² shielded | op-amp ×3 output or PWM/0–10 V module | GPIO25 (DAC) / GPIO2 (PWM) |
| Shut-off solenoid 24 V | 2 × 0.75 mm² | safety relay contact **in series with** ESP32 relay | GPIO32 |
| CNC analog out 0–10 V | 2 × 0.25 mm² shielded | divider 30k/10k | GPIO34 / GPIO36 |
| Clamp sensor M12 (BN +24, BU 0 V, BK out) | M12 cable | opto input | GPIO39 |
| PNOZ status contact | 2 wires | opto input | GPIO35 |
| Stack light G / A / R / common | 4 × 0.5 mm² | 3 relay interfaces, +24 V | GPIO33 / 15 / 14 |
| Ethernet (line) | Cat5e/6 S/FTP | PoE switch port (802.3af) | ESP32-POE-ISO RJ45 |

## 6. Block / wiring diagram (ASCII)

```
                        +24 V DC (HDR-60-24) ───────────────┬───────────────┬────────────────┐
                                                            │               │                │
  E-STOP (NC) ──► PILZ PNOZ s3 ──► safety contacts ─────────┼──► pump contactor / CNC enable │
     (hard-wired, NOT via ESP32)     │ status (closed = OK) │                                │
                                     └──► [opto]──────────────────────────────────► GPIO35  │
                                                            │                                │
  Shut-off valve 24 V NC ◄── PNOZ safety contact ◄── [ESP32 relay K1] ◄───────────── GPIO32  │
  Proportional valve / VFD ◄── 0–10 V ◄── [op-amp ×3 | PWM→0-10V] ◄──── GPIO25 (DAC) / GPIO2 │
  Stack light G/A/R ◄── [relay interfaces] ◄─────────────────────────── GPIO33 / 15 / 14     │
                                                                                             │
  Clamp sensor PNP ──► [opto] ─────────────────────────────────────────────────► GPIO39      │
  CNC 0–10 V ──► [30k/10k + clamp] ────────────────────────────────────────────► GPIO34/36   │
  Flowmeter pulses ──► [divider / opto] ───────────────────────────────────────► GPIO27/4    │
  IR break-beam rx ──► [10k pull-up] ──────────────────────────────────────────► GPIO26/34   │
  DS18B20 ──► [4.7k pull-up] ──────────────────────────────────────────────────► GPIO4/5     │
                                                                                             │
  4–20 mA P (+24 V)──► transmitter ──► [150 Ω] ──► 0 V      ┌─────────── ADS1115 ───────┐    │
                                  └──► RC + TVS ───────────►│ A0                        │    │
  Turbidity 0–4.5 V ──► [10k/20k] ─────────────────────────►│ A1      SDA/SCL ──────────┼──► GPIO21/22 (13/16)
                                                            └───────────────────────────┘    │
                         24 V ──► DDR-15G-5 ──► 5 V ──► ESP32 / sensors   (or PoE on POE-ISO)┘

  Network:  ESP32 ── Wi-Fi (esp32dev) / Ethernet + PoE (POE-ISO) ── Mosquitto ── Node.js SCADA
            Modbus TCP :502 (unit 1) for a PLC on the same network
```

## 7. 24 V industrial power and installation notes

- **Two worlds.**
  - The 24 V field side covers sensors, valves, the stack light and the safety circuit. Everything else is 3.3/5 V logic.
  - Cross between them only through optocouplers (digital inputs), relays or SSRs (outputs), an isolated DC/DC converter (logic supply), and loop isolators or an isolated ADC supply (4–20 mA). This keeps welding currents, VFD noise and miswiring (24 V on a GPIO) away from the ESP32.
- **PoE-ISO.**
  - The ESP32-POE-ISO isolates the PoE/Ethernet side from the board, so a single cable brings power and data and ground loops through Ethernet are avoided.
  - You can still connect USB for flashing while it is PoE-powered (unlike the non-ISO ESP32-POE).
  - Check the isolation rating: **à confirmer**.
- **4–20 mA everywhere possible.**
  - The live zero gives wire-break detection (< 3.6 mA = BAD), and current signals are immune to voltage drop over long cables.
  - Prefer 4–20 mA over 0–10 V for long runs, including the valve command (use a 4–20 mA output module).
- **Protection.**
  - Fuse each 24 V branch (sensors, valves, tower).
  - Add reverse-polarity protection, TVS diodes on every field-wired input, and flyback diodes on coils.
  - Use shielded cables for analog and pulse signals, with the shield grounded at the cabinet end only.
  - Separate the 24 V power ducts from the signal ducts, and use a single 0 V / PE star point.
- **Enclosure.**
  - IP65 minimum (coolant mist, chips), DIN rail, M-cable glands with drip loops, and an IP67 RJ45 bulkhead.
  - Keep the cabinet away from direct coolant spray. Consider conformal coating of the boards. The operating temperature is that of the shop floor.
- **Power budget.** ESP32 about 0.5 W (Wi-Fi peaks 2 W), ADS1115 and sensors < 0.5 W, solenoid valve 5–10 W, stack light 3–6 W, relays about 0.5 W each. A 60 W PSU leaves margin for the proportional valve.
- **Commissioning checklist.**
  1. Press the E-stop: the valve closes by hardware and the ESP32 shows SAFE (red).
  2. Pull the pressure transmitter connector: SENSOR_FAIL.
  3. Block the outlet: OVERPRESSURE (and check that the relief valve opens).
  4. Unplug the Ethernet cable during a part: control continues, then COMMS_LOST and its clear arrive on reconnection.
  5. Run a part: check `PART_END` and `r_hyd`, and calibrate `r_ref` on good parts.

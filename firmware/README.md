# Bouclier 2.0 — ESP32 edge controller firmware

Edge controller + sensor node of the Bouclier 2.0 fixture (hollow locating pin that feeds filtered
coolant into the cylinder head's water circuit during face milling). Binding contract:
[`../docs/INTERFACES.md`](../docs/INTERFACES.md) (MQTT §2, Modbus §3, recipe §4, pins §5).
Hardware, wiring and safety: [`../docs/MATERIEL.md`](../docs/MATERIEL.md).

PlatformIO, Arduino framework (espressif32 6.9.0 = arduino-esp32 2.0.17 / ESP-IDF 4.4).

| env | board | network | notes |
|---|---|---|---|
| `esp32dev` (default) | ESP32-DevKitC | Wi-Fi | pins exactly as INTERFACES §5 |
| `esp32-poe-iso` | Olimex ESP32-POE-ISO | Ethernet LAN8720 (`ETH.h`) | industrial wired option, **different pin map** (RMII uses GPIO 21/22/25/26/27, see MATERIEL.md) |
| `esp32dev-sim` | ESP32-DevKitC | Wi-Fi | `-DSIM_SENSORS=1`: plant model, runs on a bare board |

## Build, flash, monitor

```bash
cd firmware
pio run                              # builds esp32dev
pio run -e esp32dev -t upload        # flash (add --upload-port /dev/cu.usbserial-XXXX if needed)
pio device monitor -b 115200         # serial log + console (Ctrl-C to quit)
pio run -e esp32-poe-iso -t upload   # Olimex: unplug PoE / use the USB port, see Olimex notes
pio run -e esp32dev-sim -t upload    # bare board demo
pio run -t clean                     # clean
```

Libraries (pinned in `platformio.ini`): 256dpi/MQTT 2.5.2, ArduinoJson 7.4.2, emelianov/modbus-esp8266 4.1.0,
Adafruit ADS1X15 2.5.0 (+ BusIO 1.16.1), OneWire 2.3.8, DallasTemperature 3.11.0.
256dpi/MQTT is used instead of PubSubClient because PubSubClient cannot *publish* at QoS 1, which the contract
requires for `status`, `event` and `cmd/ack`.

## Configure Wi-Fi / broker

First-boot defaults are placeholders in `include/config.h` (`WIFI_SSID_DEFAULT`, `MQTT_HOST_DEFAULT`, …; device id
`esp32-bouclier-01`). Either edit them before flashing, or set them at runtime on the serial console. Console values
are stored in NVS and survive reboots and re-flashing (until `factory`):

```
wifi "Atelier OP20" MySecretPass
broker 192.168.1.10 1883              # broker <host> [port] [user] [pass]
broker scada.local 8883 bouclier s3cr3t
tls 1                                 # mqtts (no CA in config.h => certificate not verified, dev only)
id esp32-bouclier-02                  # changes the topic base
show                                  # active config, recipe, state
reboot                                # network settings apply after a reboot
factory                               # erase NVS (network + recipe), back to config.h defaults
```

Other console commands: `mode auto|manual`, `valve <pct>`, `start [sn]`, `end`, `cutter <x_mm>`, `estop`, `reset`,
`log 0|1` (1 Hz state line), and in the SIM build `sim ok|blocked|leak|nopump|overp|estop|random`.

The last recipe received (MQTT `SET_RECIPE` or Modbus HR2..5/8..12) is written to NVS ~2 s after the change and
restored at boot.

## MQTT (§2)

Base topic `uir/defi04/usinage/op20/<device_id>/`, payloads JSON.

| suffix | dir | QoS / retain | firmware behaviour |
|---|---|---|---|
| `status` | out | 1, retained + LWT `{"online":false}` | on connect and every 10 s. Extra fields: `device_id`, `net` (`wifi`/`eth`), `faults[]`. `rssi` is `null` on Ethernet |
| `telemetry` | out | 0 | every 200 ms. Extra field: `mode` |
| `event` | out | 1 | `PART_START`, `PART_END`, `CHIP_DETECTED`, `FAULT`, `FAULT_CLEARED`, `MODE`; buffered (24 max) while offline and replayed in order. When full, CHIP_DETECTED, MODE and PART_START are dropped before PART_END, and FAULT events go last |
| `cmd` | in | 1 | parsed in the comms task, executed by the control task at the next 20 ms tick |
| `cmd/ack` | out | 1 | `{"id","ok","msg"}`, typically < 50 ms after the command |

`ts` is Unix epoch ms once SNTP has synced; before that it is `millis()` and `"ts_src":"uptime"` is added.

### Test with mosquitto

```bash
BROKER=192.168.1.10
B=uir/defi04/usinage/op20/esp32-bouclier-01

mosquitto_sub -h $BROKER -t 'uir/defi04/#' -v                       # everything
mosquitto_sub -h $BROKER -t "$B/event" -t "$B/cmd/ack" -v           # events + acks only

mosquitto_pub -h $BROKER -q 1 -t $B/cmd -m '{"id":"t1","cmd":"SET_MODE","mode":"MANUAL"}'
mosquitto_pub -h $BROKER -q 1 -t $B/cmd -m '{"id":"t2","cmd":"VALVE","pct":35}'           # MANUAL only
mosquitto_pub -h $BROKER -q 1 -t $B/cmd -m '{"id":"t3","cmd":"SET_MODE","mode":"AUTO"}'
mosquitto_pub -h $BROKER -q 1 -t $B/cmd -m '{"id":"t4","cmd":"SET_RECIPE","recipe":{"id":"R-20261126-01","q_base_lpm":4.0,"q_port_lpm":14.0,"p_max_bar":1.0,"follow_cutter":true,"port_window_mm":68,"r_ref":0.00035,"r_tol_pct":25,"chip_alarm":1}}'
mosquitto_pub -h $BROKER -q 1 -t $B/cmd -m '{"id":"t5","cmd":"SET_RECIPE","recipe":{"id":"R-OPT-07","q_base_lpm":6,"q_port_lpm":30,"q_cols_lpm":[36,30,28,34],"lead_mm":30,"p_max_bar":1.0,"follow_cutter":true,"port_window_mm":68,"r_ref":0.00035,"r_tol_pct":25,"chip_alarm":1}}'
mosquitto_pub -h $BROKER -q 1 -t $B/cmd -m '{"id":"t6","cmd":"START_PART","part_sn":"CUL-000123"}'
mosquitto_pub -h $BROKER -q 1 -t $B/cmd -m '{"id":"t7","cmd":"CUTTER","x_mm":-150.0}'   # overrides the ADC for 2 s
mosquitto_pub -h $BROKER -q 0 -t $B/cmd -m '{"cmd":"CUTTER","x_mm":-149.0}'              # no id = streaming, no ack
mosquitto_pub -h $BROKER -q 1 -t $B/cmd -m '{"id":"t8","cmd":"END_PART"}'
mosquitto_pub -h $BROKER -q 1 -t $B/cmd -m '{"id":"t9","cmd":"ESTOP"}'
mosquitto_pub -h $BROKER -q 1 -t $B/cmd -m '{"id":"t10","cmd":"RESET"}'
```

To feed a moving cutter from a shell: `for x in $(seq -200 5 210); do mosquitto_pub -h $BROKER -t $B/cmd -m "{\"cmd\":\"CUTTER\",\"x_mm\":$x}"; sleep 0.2; done`
(crossing x > 200 mm ends the part).

## Modbus TCP (§3)

Server on port 502. It answers unit id 1 (and 255, the Modbus/TCP "don't care" value) and ignores other unit ids.
Registers are 0-based PDU addresses. Holding registers HR0..HR12, input registers IR0..IR8.

```bash
mbpoll -m tcp -a 1 -0 -r 0 -c 9  -t 3 -1 <ip>      # IR0..IR8
mbpoll -m tcp -a 1 -0 -r 0 -c 13 -t 4 -1 <ip>      # HR0..HR12
mbpoll -m tcp -a 1 -0 -r 7 -t 4 <ip> 1             # HR7 = 1 -> START_PART (auto serial)
mbpoll -m tcp -a 1 -0 -r 6 -t 4 <ip> 1100          # cutter x = +100 mm (valid 2 s)
```

How each register is read or written:
- HR0 write: 0 = AUTO, 1 = MANUAL, 2 = SAFE (same as ESTOP). Leaving SAFE needs HR7 = 3 (RESET).
- HR6 = x + 1000. Writing 0 is ignored (it means "not fed by the PLC"). Reads return the master's last write, not the live position: otherwise a master that reads its register block and writes it back would freeze the cutter.
- HR7 is cleared within 50 ms of the write.
- HR8..HR11 = q_cols_lpm ×100. Reads give the effective per-column setpoint, which equals q_port_lpm while the recipe has no q_cols. HR12 = lead_mm.
- A holding-register write with an unchanged value is not treated as a new command. Exception: HR6 is re-applied on every write, so a stationary cutter stays valid.
- A master that reads and writes back its whole block must keep that image current. A stale HR0 = 2 written after a RESET puts the node back in SAFE. This only ever fails toward SAFE.
- IR7 = round((r_dev_pct + 1000) × 10). Before the first part it reads 10000 (= 0 %).
- IR8 = temp_c ×10 as int16. It reads −32768 when no DS18B20 is present.
- IR5: b0 MQTT connected, b1 E-stop active, b2 process fault (OVERPRESSURE, NO_FLOW, SENSOR_FAIL or ESTOP; COMMS_LOST is excluded because b0 already shows it), b3 MACHINING, b4 SIM build.

## Behaviour

**Tasks.**
- `ctrl` runs at 50 Hz on core 1 with priority 10. It owns the recipe, the state and all outputs, and is on the task watchdog.
- `comms` runs on core 0 and handles the network and MQTT. Blocking calls (DNS, TCP connect, PUBACK waits) happen only here. `loop()` supervises it and restarts the board only if the task is stuck for more than 60 s, and never during MACHINING.
- `loop` (core 1) runs Modbus, the DS18B20, deferred NVS writes, the console and the 1 Hz log. It contains no blocking delays and is on the watchdog.
- Cross-task data goes through FreeRTOS queues and a spinlock-protected snapshot.

**Edge autonomy.** Control never depends on the broker. When the link drops, a `FAULT COMMS_LOST` event is stamped
immediately. Later events are buffered. On reconnection everything is sent in order, followed by `FAULT_CLEARED COMMS_LOST`
(with the outage duration). Reconnection uses exponential backoff from 1 s to 30 s with jitter. The MQTT session uses
clean-session, so commands sent while the node was offline are discarded on purpose (a stale `VALVE` should not be
executed late).

**Measurements.**
- Flow: the PCNT counts rising edges (12.5 µs glitch filter) and the firmware takes a 0.5 s moving average, with K = 7.5 Hz per L/min.
- Pressure: ADS1115 A0 across the 150 Ω shunt, read non-blocking at 860 SPS (about 45 Hz). Below 3.6 mA or above 21 mA (or ADS1115 missing) the quality is `BAD` and `FAULT SENSOR_FAIL` is raised. 3.6–3.8 mA and 20.5–21 mA give `UNCERTAIN`.
- Turbidity: ADS1115 A1 ×1.5, converted with the DFRobot SEN0189 curve.
- Chips: IR break-beam on an interrupt, 3 ms debounce. `CHIP_DETECTED` events are grouped, at most one per 0.5 s.
- Temperature: DS18B20, non-blocking 11-bit conversion every 1 s. `temp_c` is `null` if the probe is absent.
- Cutter position: GPIO34, 0–10 V mapped to −200…+200 mm. A `CUTTER` command or an HR6 write takes over for 2 s.

**Modes.**
- AUTO: flow PI control during MACHINING. In every other phase the valve is at 0 % and the shut-off is closed.
- MANUAL: valve = `VALVE` pct. The pressure override and the safety faults stay active.
- SAFE: valve 0 %, shut-off relay off. It is entered by:
  - the E-stop loop opening (2 consecutive samples, 40 ms),
  - `ESTOP`, HR0 = 2 or HR7 = 9,
  - OVERPRESSURE.

  Only `RESET` leaves SAFE. RESET is refused while the loop is open or the pressure is still above the limit. It then returns to the mode that was active before SAFE.

**Flow setpoint (§4).**
- Column c (x_c = −123, −41, 41, 123 mm) is active when −(port_window_mm + lead_mm) < x − x_c < port_window_mm.
- The setpoint is the maximum over the active columns of q_cols_lpm[c], or q_port_lpm if the recipe has no q_cols.
- With no active column the setpoint is q_base_lpm.
- With follow_cutter = false the setpoint is max(q_cols_lpm), or q_port_lpm.

**Control.** PI with Kp 2.0 %/(L/min) and Ti 0.8 s. Anti-windup works by back-calculation (the integrator tracks the
output actually applied). A pressure PI (30 %/bar, Ti 0.5 s) is min-selected against the flow PI. It engages as soon as
p > p_max_bar and releases when the flow loop asks for less.

**Faults.**
- `NO_FLOW`: valve above 60 % with flow below 0.5 L/min for 2 s. It clears after 1 s of normal flow.
- `OVERPRESSURE`: p above p_max + 0.5 bar for 0.5 s. It is latched and forces SAFE.
- `SENSOR_FAIL`: pressure loop out of range. It clears automatically.
- `ESTOP`: latched until RESET.
- `COMMS_LOST`: see Edge autonomy above.

**Part cycle.**
1. A `START_PART` command, HR7 = 1, or the clamp rising edge (with an auto serial `CUL-YYYYMMDD-HHMMSS`) moves the phase to **MACHINING**.
2. During MACHINING, p and q are accumulated at 50 Hz and the curve is bucket-averaged down to at most 100 points of [x, q, p].
3. `END_PART`, HR7 = 2, or the cutter crossing x > 200 mm ends the part, with at least 1 s of machining. From the 0–10 V input the crossing is detected at 197 mm, because +200 mm is exactly 10 V (full scale). The firmware publishes `PART_END` and moves to **DRAIN** for 8 s.
4. After DRAIN the phase is **CLAMPED** if the part is still clamped, otherwise **IDLE**. If a new part was clamped during DRAIN, it starts as soon as DRAIN ends.

Other transitions:
- Unclamping during MACHINING aborts the part.
- Entering SAFE during MACHINING also aborts the part.
- An aborted part still gets a `PART_END`, with `"aborted":true` and `"abort_reason"`.

**PART_END signature.**
- The contract fields are computed exactly as §4: `r_hyd = Σ(p·q²)/Σ(q⁴)`, the least-squares fit of p = r·q² over MACHINING, then `r_dev_pct = 100·(r_hyd − r_ref)/r_ref` and `verdict`. Unlike `mean(p)/mean(q)²`, this does not read high when the flow changes during the part (about +12–15 % in the SIM cycle).
- Extra fields: `recipe_id`, `valid`, `r_fit` / `r_fit_dev_pct` (aliases of `r_hyd` / `r_dev_pct`), plus `reason`, `bad_samples`, `aborted` and `abort_reason` when they apply.
- When the signature cannot be computed (fewer than 10 valid samples, or mean flow below 0.2 L/min), `r_hyd` is `null` and the verdict is `BLOCKED`, so the part goes to inspection.

**Stack light.**
- Red: on in SAFE, blinking on NO_FLOW or SENSOR_FAIL.
- Amber: on in MANUAL, blinking when MQTT is offline, the chip alarm is reached (chips in this part ≥ `chip_alarm` > 0), or a sensor quality is degraded.
- Green: on during AUTO + MACHINING, blinking slowly while AUTO and ready.

## SIM_SENSORS=1 (`esp32dev-sim`)

The sensors are replaced by a plant model, so the whole firmware (control, faults, MQTT, Modbus) runs on a bare board.
The E-stop and clamp GPIOs are not read in this build.

**Hydraulics.** A 3 bar pump feeds the valve (resistance 1.525e-3/v²), then the pin and head (r_part ≈ 3.5e-4 bar/(L/min)²).
- Steady-state flow: Q = sqrt(Ps / (Kv/v² + r)), with a first-order lag τ = 0.35 s. That is about 40 L/min at 100 %.
- Pressure: p = r·Q².
- Flowmeter pulses and the 4–20 mA signal go through the same conversion code as the real hardware.

**Cycle.** The cutter sweeps −230 → +240 mm at 25 mm/s. With `SIM_AUTO_CYCLE` the clamp closes and opens every ~31 s, so full
part cycles run on their own.

**Parts.** Each part gets r_part = nominal ±5 %. 8 % of the parts are "blocked" (×1.6) and 6 % "leak" (×0.55).
Chips are random, about 0.05/s.

**Console scenarios.**
- `sim blocked` / `sim leak` / `sim ok`: forces the next part.
- `sim nopump`: NO_FLOW.
- `sim overp`: stuck valve on a blocked circuit. Leads to OVERPRESSURE, then SAFE, then the shut-off closes.
- `sim estop`: toggles a simulated E-stop loop.
- `sim random`: back to the default mix.

## Contract notes

- **ESP32-POE-ISO pins.** The §5 pin map cannot be used on the ESP32-POE-ISO: Ethernet RMII occupies GPIO 21/22/25/26/27 and there is no free DAC pin. The `esp32-poe-iso` env re-maps the pins, and the valve output becomes PWM to a 0–10 V converter (or an MCP4725 with `-DVALVE_OUT=3`). See `include/config.h` and MATERIEL.md.
- **`SET_RECIPE` is a full replacement.** Absent fields take the `config.h` defaults, so an absent `q_cols_lpm` means uniform q_port and an absent `lead_mm` means 0. If a required field is missing, the ack says so. Modbus HR2..5/8..12 writes change individual fields.
- **End of part from the analog input.** It triggers at x > 197 mm, because the 0–10 V input saturates at the contract's +200 mm. CUTTER / HR6 / sim positions use x > 200 mm.
- **`chip_alarm`.** Interpreted as a threshold: alarm when chips in this part ≥ chip_alarm (0 = disabled).

## Not implemented / to do on the real machine

- OTA update.
- A broker CA certificate (`MQTT_CA_CERT`). Without it TLS runs unverified.
- Turbidity calibration against a reference.
- Field tuning of the PI with the real valve. With a quadratic valve characteristic, settling to ±1 L/min at 30–36 L/min takes about 3 s with the contract gains, and a static feed-forward would help.
- Pressure sensor BAD (SENSOR_FAIL): the pressure override and the OVERPRESSURE trip cannot act, and flow control continues. The mechanical relief valve is the protection in that case (MATERIEL.md). Consider capping the valve or going SAFE once the process requirements are known.
- Flowmeter K-factor for the line meters (Sika VVX15 / Gems FT-110 differ from the YF-S201 7.5 Hz per L/min): set `FLOW_K_HZ_PER_LPM`.

// =============================================================================
//  Bouclier 2.0 - edge controller firmware - user configuration
//  Contract: docs/INTERFACES.md (MQTT §2, Modbus §3, recipe §4, pins §5).
//
//  Everything below is a PLACEHOLDER. Network/broker values are only the
//  first-boot defaults: once changed from the serial console they live in NVS
//  (see README.md, "Serial console"). Do not commit real credentials here.
// =============================================================================
#pragma once

#define FW_VERSION "1.0.0"

// ---------------------------------------------------------------- identity ---
#define DEVICE_ID_DEFAULT   "esp32-bouclier-01"
#define TOPIC_PREFIX        "uir/defi04/usinage/op20/"   // + <device_id>/<suffix>

// ------------------------------------------------------------- Wi-Fi (STA) ---
#define WIFI_SSID_DEFAULT   "CHANGE_ME_SSID"
#define WIFI_PASS_DEFAULT   "CHANGE_ME_PASSWORD"
#define WIFI_RETRY_MS       30000     // full re-begin if not associated for this long

// ------------------------------------------------------------- MQTT broker ---
#define MQTT_HOST_DEFAULT   "192.168.1.10"
#define MQTT_PORT_DEFAULT   1883
#define MQTT_USER_DEFAULT   ""          // empty = anonymous
#define MQTT_PASS_DEFAULT   ""
#define MQTT_TLS_DEFAULT    0           // 1 = mqtts (usually port 8883)
// PEM CA certificate for mqtts. nullptr + TLS => certificate NOT verified (dev only).
#define MQTT_CA_CERT        nullptr
#define MQTT_KEEPALIVE_S    10
#define MQTT_TIMEOUT_MS     1500        // CONNACK / PUBACK wait
#define MQTT_BACKOFF_MIN_MS 1000
#define MQTT_BACKOFF_MAX_MS 30000
#define MQTT_BUF_RX         2048
#define MQTT_BUF_TX         6144        // PART_END with a 100-point curve is ~2.5 kB
#define EVENT_BUFFER_MAX    24          // events kept while the broker is unreachable

// -------------------------------------------------------------------- time ---
#define NTP_SERVER_1        "pool.ntp.org"
#define NTP_SERVER_2        "time.google.com"

// ------------------------------------------------------------- Modbus TCP ----
#define MODBUS_PORT         502
#define MODBUS_UNIT_ID      1           // 255 is also answered (Modbus/TCP "don't care")

// ---------------------------------------------------------------- timing -----
#define CTRL_PERIOD_MS          20      // 50 Hz control loop
#define TELEMETRY_PERIOD_MS     200
#define STATUS_PERIOD_MS        10000
#define WDT_TIMEOUT_S           5       // task watchdog (control task + loop task)
#define COMMS_STALL_RESTART_MS  60000   // comms task heartbeat supervision
#define CUTTER_EXT_TIMEOUT_MS   2000    // CUTTER cmd / HR6 overrides the ADC for this long
#define DRAIN_TIME_MS           8000    // DRAIN phase duration after PART_END
#define AUTO_START_ON_CLAMP     1       // clamp rising edge => START_PART with auto serial
#define CLAMP_SENSOR_ENABLED    1       // 0 on a bench without the clamp sensor wired
#define ESTOP_INPUT_ENABLED     1       // keep 1; bench: pull-up + jumper to GND = loop closed
#define CHIP_EVENT_MIN_MS       500     // CHIP_DETECTED events are aggregated at this rate

// --------------------------------------------------------- control laws §4 ---
#define FLOW_KP             2.0f        // %/(L/min)
#define FLOW_TI_S           0.8f
#define PRESS_KP            30.0f       // %/bar  (pressure override PI)
#define PRESS_TI_S          0.5f
#define NOFLOW_VALVE_PCT    60.0f       // NO_FLOW: valve > 60 % ...
#define NOFLOW_FLOW_LPM     0.5f        // ... and flow < 0.5 L/min ...
#define NOFLOW_TIME_MS      2000        // ... for 2 s
#define OVERP_MARGIN_BAR    0.5f        // OVERPRESSURE: p > p_max + 0.5 bar ...
#define OVERP_TIME_MS       500         // ... for 0.5 s  (latched, mode SAFE)
#define FAULT_CLEAR_MS      1000        // non-latched faults clear after 1 s healthy

// ------------------------------------------------------ default recipe §4 ----
// Used on first boot only; afterwards the last recipe received is restored from NVS.
#define RECIPE_DEFAULT_ID           "R-DEFAULT-01"
#define RECIPE_DEFAULT_Q_BASE       4.0f
#define RECIPE_DEFAULT_Q_PORT       14.0f
#define RECIPE_DEFAULT_P_MAX        1.0f
#define RECIPE_DEFAULT_FOLLOW       true
#define RECIPE_DEFAULT_WINDOW_MM    68.0f
#define RECIPE_DEFAULT_LEAD_MM      0.0f       // optional field, contract default 0
#define RECIPE_DEFAULT_R_REF        0.00035f   // bar/(L/min)^2 (pin bore dominated)
#define RECIPE_DEFAULT_R_TOL_PCT    25.0f
#define RECIPE_DEFAULT_CHIP_ALARM   1

// ------------------------------------------------------- sensor scaling ------
#define FLOW_K_HZ_PER_LPM   7.5f        // YF-S201: f[Hz] = 7.5 x Q[L/min]
#define FLOW_AVG_TICKS      25          // moving average window = 25 x 20 ms = 0.5 s
#define FLOW_PCNT_HLIM      30000
#define FLOW_PCNT_FILTER    1000        // glitch filter, APB cycles (12.5 us)
#define FLOW_MAX_VALID_LPM  45.0f       // above => quality UNCERTAIN

#define PRESS_SHUNT_OHM     150.0f      // 4-20 mA -> 0.6-3.0 V on ADS1115 A0
#define PRESS_RANGE_BAR     10.0f       // 4 mA = 0 bar, 20 mA = 10 bar
#define PRESS_MA_FAULT_LO   3.6f        // NAMUR NE43: < 3.6 mA or > 21 mA = sensor fault
#define PRESS_MA_FAULT_HI   21.0f
#define PRESS_MA_RANGE_LO   3.8f        // 3.6-3.8 / 20.5-21 mA = UNCERTAIN
#define PRESS_MA_RANGE_HI   20.5f
#define PRESS_EMA_ALPHA     0.5f

#define TURB_DIVIDER        1.5f        // 2/3 divider: V_sensor = V_adc x 1.5
#define TURB_V_DISCONNECTED 0.2f        // sensor volts below => BAD

#define CUTTER_DIVIDER      4.0f        // 0-10 V -> 0-2.5 V (30k / 10k)
#define CUTTER_X_AT_0V      (-200.0f)
#define CUTTER_X_AT_10V     (200.0f)
#define CUTTER_EMA_ALPHA    0.3f
#define CUTTER_END_X_MM     200.0f      // crossing x > 200 mm ends the part (CUTTER cmd / HR6 / sim)
#define CUTTER_END_X_ADC_MM 197.0f      // from the 0-10 V input (+200 mm = 10 V is full scale)

#define CHIP_DEBOUNCE_US    3000        // IR break-beam: min spacing between two chips

// Input levels (after the optocouplers, see docs/MATERIEL.md)
#define ESTOP_OPEN_LEVEL    HIGH        // NC loop healthy => opto ON => LOW. Open/broken => HIGH
#define CLAMP_ACTIVE_LEVEL  LOW         // PNP sensor ON => opto ON => LOW
#define OUT_ACTIVE_LEVEL    HIGH        // relay / stack-light driver input polarity

// ------------------------------------------------------------- valve output ---
#define VALVE_OUT_DAC       1           // ESP32 DAC1 (GPIO25) -> op-amp x3 -> 0-10 V
#define VALVE_OUT_PWM       2           // LEDC PWM -> PWM-to-0-10 V converter module
#define VALVE_OUT_MCP4725   3           // I2C 12-bit DAC (0x60) -> op-amp x3
#define VALVE_PWM_FREQ_HZ   1000
#define VALVE_PWM_BITS      10
#define VALVE_LEDC_CH       0
#define MCP4725_ADDR        0x60

// --------------------------------------------------------------- pin map §5 ---
#if defined(BOARD_POE_ISO)
// Olimex ESP32-POE-ISO: the LAN8720 RMII bus is hard-wired to GPIO 19/21/22/25/26/27
// (+ MDC 23, MDIO 18, clock 17, PHY power 12), so the §5 pins 21/22/25/26/27 are not
// available. Re-mapped onto the free GPIOs (UEXT / EXT headers). See MATERIEL.md.
  #define HW_NAME           "esp32-poe-iso"
  #define PIN_FLOW          4    // PCNT            (§5: 27)
  #define PIN_I2C_SDA       13   // UEXT SDA        (§5: 21)
  #define PIN_I2C_SCL       16   // UEXT SCL        (§5: 22)
  #define PIN_CHIP          34   // interrupt; BUT1 shares this pin (§5: 26)
  #define PIN_DS18B20       5    //                 (§5: 4)
  #define PIN_VALVE         2    // PWM, no DAC pin left (§5: 25 DAC1)
  #define PIN_RELAY         32
  #define PIN_CUTTER        36   // ADC1_CH0        (§5: 34, which is BUT1 here)
  #define PIN_CLAMP         39
  #define PIN_ESTOP         35
  #define PIN_LIGHT_G       33
  #define PIN_LIGHT_A       15
  #define PIN_LIGHT_R       14
  #ifndef VALVE_OUT
    #define VALVE_OUT       VALVE_OUT_PWM
  #endif
#else
// ESP32-DevKitC (esp32dev) - exactly the §5 table.
  #define HW_NAME           "esp32-devkitc"
  #define PIN_FLOW          27   // PCNT
  #define PIN_I2C_SDA       21
  #define PIN_I2C_SCL       22
  #define PIN_CHIP          26   // interrupt
  #define PIN_DS18B20       4
  #define PIN_VALVE         25   // DAC1
  #define PIN_RELAY         32
  #define PIN_CUTTER        34   // ADC1_CH6 (ADC2 is unusable with Wi-Fi)
  #define PIN_CLAMP         39
  #define PIN_ESTOP         35
  #define PIN_LIGHT_G       33
  #define PIN_LIGHT_A       15
  #define PIN_LIGHT_R       14
  #ifndef VALVE_OUT
    #define VALVE_OUT       VALVE_OUT_DAC
  #endif
#endif

#define ADS1115_ADDR        0x48

// ------------------------------------------------------- SIM_SENSORS model ---
#ifndef SIM_SENSORS
  #define SIM_SENSORS 0
#endif
#define SIM_P_SUPPLY_BAR    3.0f        // pump pressure upstream of the valve
#define SIM_KV              1.525e-3f   // valve resistance at 100 % (bar/(L/min)^2) => ~40 L/min
#define SIM_R_NOMINAL       3.5e-4f     // pin + head circuit resistance (bar/(L/min)^2)
#define SIM_R_SPREAD        0.05f       // part-to-part sigma (relative)
#define SIM_P_BLOCKED       0.08f       // probability that a part is "blocked" (r x 1.6)
#define SIM_P_LEAK          0.06f       // probability that a part "leaks" (r x 0.55)
#define SIM_TAU_S           0.35f       // valve -> flow first-order time constant
#define SIM_FEED_MM_S       25.0f       // face-milling feed
#define SIM_CHIP_RATE_HZ    0.05f       // mean chip rate during machining
#define SIM_AUTO_CYCLE      1           // simulated clamp/unclamp => full part cycles

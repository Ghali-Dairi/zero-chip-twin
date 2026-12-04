// =============================================================================
//  Bouclier 2.0 - edge controller + sensor node (ESP32, Arduino framework)
//
//  Tasks
//    ctrl  (core 1, prio 10, 50 Hz) sensors -> commands -> E-stop/clamp -> part cycle
//                                    -> flow PI + pressure override -> faults -> outputs
//    comms (core 0, prio 3)          network, MQTT session, telemetry/status/events/acks
//    loop  (core 1, prio 1)          Modbus TCP server, DS18B20, NVS writes, serial console,
//                                    comms supervision
//  Control never waits on the network: broker/network down => local control goes on
//  (edge autonomy), events are buffered and COMMS_LOST is reported on reconnection.
// =============================================================================
#include <Arduino.h>
#include <esp_task_wdt.h>
#include <time.h>

#include "config.h"
#include "console.h"
#include "control.h"
#include "io_hw.h"
#include "modbus_srv.h"
#include "mqtt_link.h"
#include "net.h"
#include "shared.h"
#include "storage.h"

static void periodicLog() {
  static uint32_t last = 0;
  if (!g_logPeriodic || millis() - last < 1000) return;
  last = millis();
  Snapshot s;
  snapshotGet(s);
  char t[8] = "--";
  if (s.tempValid) snprintf(t, sizeof t, "%.1f", s.tempC);
  Serial.printf("[%9lu][state] %-6s %-9s x=%7.1f(%s) Q=%5.2f/%5.2f P=%.3f(%s) V=%5.1f%% R=%d turb=%.1f "
                "chips=%lu T=%s faults=0x%02x mqtt=%d heap=%u\n",
                (unsigned long)millis(), modeStr(s.mode), phaseStr(s.phase), s.cutterX, s.cutterSrc, s.flow,
                s.flowSp, s.pressure, qualStr(s.qPress), s.valve, (int)s.relay, s.turbidity,
                (unsigned long)s.chipCount, t, s.faults, (int)g_mqttUp, (unsigned)ESP.getFreeHeap());
}

// The comms task may legitimately block for a few seconds (DNS, TCP/TLS connect), so it is
// not on the hardware task watchdog; it is supervised here instead. Never restart mid-part.
static void superviseComms() {
  static bool warned = false;
  uint32_t age = millis() - g_commsBeat;
  if (age < COMMS_STALL_RESTART_MS) {
    warned = false;
    return;
  }
  Snapshot s;
  snapshotGet(s);
  if (!warned) {
    LOGF("sup", "comms task stalled for %lu s", (unsigned long)(age / 1000));
    warned = true;
  }
  if (s.phase != Phase::MACHINING) {
    LOGF("sup", "restarting");
    Serial.flush();
    ESP.restart();
  }
}

void setup() {
  Serial.setTxBufferSize(2048);  // logging from the control task must not wait on the UART
  Serial.begin(115200);
  delay(50);  // setup only: let the USB-UART settle before the banner
  Serial.printf("\n=== Bouclier 2.0 edge node fw %s, hw %s, %s%s ===\n", FW_VERSION, HW_NAME,
#if defined(NET_ETH)
                "Ethernet",
#else
                "Wi-Fi",
#endif
                SIM_SENSORS ? ", SIM_SENSORS" : "");

  esp_task_wdt_init(WDT_TIMEOUT_S, true);  // reconfigures the TWDT started by the core
  esp_task_wdt_add(nullptr);               // loop task

  ioBeginOutputs();  // valve 0 %, shut-off and stack light off as early as possible
  sharedBegin();
  storageBegin();
  storageLoadNet(g_net);
  Recipe rec;
  storageLoadRecipe(rec);

  controlBegin(rec);  // local control runs from now on, whatever the network does

  netBegin();
  configTime(0, 0, NTP_SERVER_1, NTP_SERVER_2);  // UTC, SNTP in the background
  modbusBegin();
  commsBegin();
  g_commsBeat = millis();
  consolePrintHelp();
}

void loop() {
  esp_task_wdt_reset();
  modbusService();
#if !SIM_SENSORS
  ioTempService();
#endif
  storageService();
  consoleService();
  superviseComms();
  periodicLog();
  vTaskDelay(1);  // 1 tick yield to the scheduler (not a timing delay)
}

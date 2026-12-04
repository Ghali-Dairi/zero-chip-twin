#include "console.h"

#include "config.h"
#include "net.h"
#include "shared.h"
#include "sim.h"
#include "storage.h"

namespace {
char line[160];
size_t len = 0;
// Edits go to a pending copy (applied at next boot); g_net stays stable for the comms task.
NetConfig edit;
bool editInit = false;

NetConfig& pendingNet() {
  if (!editInit) {
    edit = g_net;
    editInit = true;
  }
  return edit;
}

// Splits on spaces, "double quotes" group words (SSIDs with spaces).
int tokenize(char* s, char* argv[], int maxArgs) {
  int argc = 0;
  while (*s && argc < maxArgs) {
    while (*s == ' ') s++;
    if (!*s) break;
    if (*s == '"') {
      argv[argc++] = ++s;
      while (*s && *s != '"') s++;
    } else {
      argv[argc++] = s;
      while (*s && *s != ' ') s++;
    }
    if (*s) *s++ = 0;
  }
  return argc;
}

Cmd consoleCmd(CmdType t) {
  Cmd c;
  memset(&c, 0, sizeof(c));
  c.type = t;
  c.src = CmdSrc::CONSOLE;
  strlcpy(c.id, "console", sizeof(c.id));
  return c;
}

void showConfig() {
  Snapshot s;
  snapshotGet(s);
  char ip[20];
  netIp(ip, sizeof ip);
  Serial.printf("fw %s hw %s sim %d | device_id %s | net %s %s ip %s\n", FW_VERSION, HW_NAME,
                SIM_SENSORS, g_net.device_id, netKind(), netUp() ? "UP" : "DOWN", ip);
  Serial.printf("wifi ssid \"%s\" | broker %s://%s:%u user \"%s\" | mqtt %s\n", g_net.wifi_ssid,
                g_net.mqtt_tls ? "mqtts" : "mqtt", g_net.mqtt_host, g_net.mqtt_port, g_net.mqtt_user,
                g_mqttUp ? "CONNECTED" : "offline");
  const Recipe& r = s.recipe;
  Serial.printf("recipe %s: q_base %.2f q_port %.2f p_max %.2f follow %d window %.0f lead %.0f r_ref %.3e "
                "tol %.0f%% chip_alarm %ld q_cols %s[%.2f %.2f %.2f %.2f]\n",
                r.id, r.q_base_lpm, r.q_port_lpm, r.p_max_bar, (int)r.follow_cutter, r.port_window_mm,
                r.lead_mm, r.r_ref, r.r_tol_pct, (long)r.chip_alarm, r.has_q_cols ? "" : "(effective) ",
                r.q_cols_lpm[0], r.q_cols_lpm[1], r.q_cols_lpm[2], r.q_cols_lpm[3]);
  Serial.printf("mode %s phase %s part %s faults 0x%02x estop %d\n", modeStr(s.mode), phaseStr(s.phase),
                s.hasPart ? s.partSn : "-", s.faults, (int)s.estop);
}

void saveNet() {
  if (storageSaveNet(pendingNet())) Serial.println("saved to NVS - type 'reboot' to apply");
  else Serial.println("NVS save FAILED");
}

void execute(char* l) {
  char* argv[6];
  int argc = tokenize(l, argv, 6);
  if (argc == 0) return;
  const char* k = argv[0];

  if (!strcmp(k, "help") || !strcmp(k, "?")) {
    consolePrintHelp();
  } else if (!strcmp(k, "show")) {
    showConfig();
  } else if (!strcmp(k, "wifi") && argc >= 2) {
    strlcpy(pendingNet().wifi_ssid, argv[1], sizeof pendingNet().wifi_ssid);
    strlcpy(pendingNet().wifi_pass, argc >= 3 ? argv[2] : "", sizeof pendingNet().wifi_pass);
    saveNet();
  } else if (!strcmp(k, "broker") && argc >= 2) {
    strlcpy(pendingNet().mqtt_host, argv[1], sizeof pendingNet().mqtt_host);
    if (argc >= 3) pendingNet().mqtt_port = (uint16_t)atoi(argv[2]);
    strlcpy(pendingNet().mqtt_user, argc >= 4 ? argv[3] : "", sizeof pendingNet().mqtt_user);
    strlcpy(pendingNet().mqtt_pass, argc >= 5 ? argv[4] : "", sizeof pendingNet().mqtt_pass);
    saveNet();
  } else if (!strcmp(k, "tls") && argc >= 2) {
    pendingNet().mqtt_tls = atoi(argv[1]) ? 1 : 0;
    saveNet();
  } else if (!strcmp(k, "id") && argc >= 2) {
    strlcpy(pendingNet().device_id, argv[1], sizeof pendingNet().device_id);
    saveNet();
  } else if (!strcmp(k, "reboot")) {
    Serial.println("rebooting...");
    Serial.flush();
    ESP.restart();
  } else if (!strcmp(k, "factory")) {
    storageFactoryReset();
    Serial.println("NVS cleared (network + recipe) - rebooting");
    Serial.flush();
    ESP.restart();
  } else if (!strcmp(k, "log") && argc >= 2) {
    g_logPeriodic = atoi(argv[1]) != 0;
  } else if (!strcmp(k, "mode") && argc >= 2) {
    Cmd c = consoleCmd(CmdType::SET_MODE);
    c.mode = !strcasecmp(argv[1], "manual") ? OpMode::MANUAL : OpMode::AUTO;
    postCmd(c);
  } else if (!strcmp(k, "valve") && argc >= 2) {
    Cmd c = consoleCmd(CmdType::VALVE);
    c.value = atof(argv[1]);
    postCmd(c);
  } else if (!strcmp(k, "start")) {
    Cmd c = consoleCmd(CmdType::START_PART);
    if (argc >= 2) strlcpy(c.part_sn, argv[1], sizeof c.part_sn);
    postCmd(c);
  } else if (!strcmp(k, "end")) {
    postCmd(consoleCmd(CmdType::END_PART));
  } else if (!strcmp(k, "cutter") && argc >= 2) {
    Cmd c = consoleCmd(CmdType::CUTTER);
    c.value = atof(argv[1]);
    postCmd(c);
  } else if (!strcmp(k, "estop")) {
    postCmd(consoleCmd(CmdType::ESTOP));
  } else if (!strcmp(k, "reset")) {
    postCmd(consoleCmd(CmdType::RESET));
#if SIM_SENSORS
  } else if (!strcmp(k, "sim") && argc >= 2) {
    char msg[96];
    simCommand(argv[1], msg, sizeof msg);
    Serial.println(msg);
#endif
  } else {
    Serial.printf("unknown command '%s' - type help\n", k);
  }
}
}  // namespace

void consolePrintHelp() {
  Serial.println(
      "commands:\n"
      "  show                              config, recipe, state\n"
      "  wifi \"<ssid>\" <pass>              (saved in NVS, then reboot)\n"
      "  broker <host> [port] [user] [pass]\n"
      "  tls 0|1                           mqtt / mqtts\n"
      "  id <device_id>                    changes the MQTT topic base\n"
      "  reboot | factory                  factory = erase NVS\n"
      "  log 0|1                           1 Hz status line\n"
      "  mode auto|manual  valve <pct>  start [sn]  end  cutter <x_mm>  estop  reset"
#if SIM_SENSORS
      "\n  sim ok|blocked|leak|nopump|overp|estop|random   plant scenarios"
#endif
  );
}

void consoleService() {
  while (Serial.available()) {
    char ch = (char)Serial.read();
    if (ch == '\r') continue;
    if (ch == '\n') {
      line[len] = 0;
      if (len) execute(line);
      len = 0;
    } else if (len < sizeof(line) - 1) {
      line[len++] = ch;
    }
  }
}

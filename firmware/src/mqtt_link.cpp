#include "mqtt_link.h"

#include <MQTT.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <esp_system.h>

#include <deque>

#include "config.h"
#include "net.h"
#include "shared.h"

namespace {
WiFiClient plainClient;  // lwIP socket: works over Wi-Fi and over ETH
WiFiClientSecure tlsClient;
MQTTClient mqtt(MQTT_BUF_RX, MQTT_BUF_TX);

char tStatus[112], tTelem[112], tEvent[112], tCmd[112], tAck[112];

std::deque<char*> pending;  // events waiting for the broker (QoS1, in order)
uint32_t dropped = 0;
bool everConnected = false;
bool wasConnected = false;
uint32_t backoff = MQTT_BACKOFF_MIN_MS;
uint32_t nextTry = 0;
uint32_t lostAtMs = 0;
uint32_t attempts = 0;
uint32_t seq = 0;
uint32_t nextTelem = 0;
uint32_t nextStatus = 0;

bool pub(const char* topic, const char* payload, size_t len, bool retained, int qos) {
  if (!mqtt.connected()) return false;
  return mqtt.publish(topic, payload, (int)len, retained, qos);
}

void nack(const char* id, const char* msg) {
  Ack a = {};
  strlcpy(a.id, id ? id : "", sizeof(a.id));
  a.ok = false;
  strlcpy(a.msg, msg, sizeof(a.msg));
  xQueueSend(g_ackQueue, &a, 0);
}

// ---------------------------------------------------------- cmd parsing ----
bool parseRecipe(JsonObjectConst r, Cmd& c, char* err, size_t n) {
  auto num = [&](const char* k, float& dst, uint16_t bit) -> bool {
    JsonVariantConst v = r[k];
    if (v.isNull()) return true;  // absent: the control task uses the config.h default
    if (!v.is<float>()) {
      snprintf(err, n, "recipe.%s must be a number", k);
      return false;
    }
    dst = v.as<float>();
    c.recipeMask |= bit;
    return true;
  };
  JsonVariantConst id = r["id"];
  if (!id.isNull()) {
    if (!id.is<const char*>() || strlen(id.as<const char*>()) >= sizeof(c.recipe.id)) {
      snprintf(err, n, "recipe.id must be a string < %u chars", (unsigned)sizeof(c.recipe.id));
      return false;
    }
    strlcpy(c.recipe.id, id.as<const char*>(), sizeof(c.recipe.id));
    c.recipeMask |= RF_ID;
  }
  if (!num("q_base_lpm", c.recipe.q_base_lpm, RF_Q_BASE)) return false;
  if (!num("q_port_lpm", c.recipe.q_port_lpm, RF_Q_PORT)) return false;
  if (!num("p_max_bar", c.recipe.p_max_bar, RF_P_MAX)) return false;
  if (!num("port_window_mm", c.recipe.port_window_mm, RF_WINDOW)) return false;
  if (!num("r_ref", c.recipe.r_ref, RF_R_REF)) return false;
  // lead_mm is optional (§4): absent or null => its default 0.
  c.recipe.lead_mm = 0.0f;
  c.recipeMask |= RF_LEAD;
  if (!num("lead_mm", c.recipe.lead_mm, RF_LEAD)) return false;
  if (!num("r_tol_pct", c.recipe.r_tol_pct, RF_R_TOL)) return false;
  float chip = 0;
  if (!num("chip_alarm", chip, RF_CHIP_ALARM)) return false;
  c.recipe.chip_alarm = (int32_t)lroundf(chip);
  JsonVariantConst fc = r["follow_cutter"];
  if (!fc.isNull()) {
    if (!fc.is<bool>()) {
      snprintf(err, n, "recipe.follow_cutter must be true/false");
      return false;
    }
    c.recipe.follow_cutter = fc.as<bool>();
    c.recipeMask |= RF_FOLLOW;
  }
  // q_cols_lpm is optional in a recipe: absent or null => uniform q_port_lpm.
  c.recipeMask |= RF_Q_COLS;
  JsonVariantConst qc = r["q_cols_lpm"];
  c.recipe.has_q_cols = false;
  if (!qc.isNull()) {
    JsonArrayConst a = qc.as<JsonArrayConst>();
    if (a.isNull() || a.size() != N_PORT_COLS) {
      snprintf(err, n, "recipe.q_cols_lpm must be an array of %d numbers", N_PORT_COLS);
      return false;
    }
    for (int i = 0; i < N_PORT_COLS; i++) {
      if (!a[i].is<float>()) {
        snprintf(err, n, "recipe.q_cols_lpm[%d] must be a number", i);
        return false;
      }
      c.recipe.q_cols_lpm[i] = a[i].as<float>();
    }
    c.recipe.has_q_cols = true;
  }
  return true;
}

void onMessage(MQTTClient*, char topic[], char bytes[], int length) {
  (void)topic;  // only <base>/cmd is subscribed
  JsonDocument doc;
  if (deserializeJson(doc, bytes, length)) {
    nack("", "invalid JSON");
    return;
  }
  Cmd c;
  memset(&c, 0, sizeof(c));
  c.src = CmdSrc::MQTT;
  c.wantAck = true;
  strlcpy(c.id, doc["id"] | "", sizeof(c.id));
  const char* cmd = doc["cmd"] | "";
  char err[96] = "";

  if (!strcmp(cmd, "SET_MODE")) {
    c.type = CmdType::SET_MODE;
    const char* md = doc["mode"] | "";
    if (!strcmp(md, "AUTO")) c.mode = OpMode::AUTO;
    else if (!strcmp(md, "MANUAL")) c.mode = OpMode::MANUAL;
    else snprintf(err, sizeof err, "SET_MODE: mode must be AUTO or MANUAL");
  } else if (!strcmp(cmd, "SET_RECIPE")) {
    c.type = CmdType::SET_RECIPE;
    JsonObjectConst r = doc["recipe"].as<JsonObjectConst>();
    if (r.isNull()) snprintf(err, sizeof err, "SET_RECIPE: recipe object missing");
    else parseRecipe(r, c, err, sizeof err);
  } else if (!strcmp(cmd, "VALVE")) {
    c.type = CmdType::VALVE;
    if (!doc["pct"].is<float>()) snprintf(err, sizeof err, "VALVE: pct missing");
    else {
      c.value = doc["pct"].as<float>();
      if (c.value < 0 || c.value > 100) snprintf(err, sizeof err, "VALVE: pct out of 0..100");
    }
  } else if (!strcmp(cmd, "START_PART")) {
    c.type = CmdType::START_PART;
    const char* sn = doc["part_sn"] | "";
    if (strlen(sn) >= sizeof(c.part_sn)) snprintf(err, sizeof err, "START_PART: part_sn too long");
    else strlcpy(c.part_sn, sn, sizeof(c.part_sn));
  } else if (!strcmp(cmd, "END_PART")) {
    c.type = CmdType::END_PART;
  } else if (!strcmp(cmd, "CUTTER")) {
    c.type = CmdType::CUTTER;
    c.wantAck = c.id[0] != 0;  // CUTTER without id = position stream, no ack
    if (!doc["x_mm"].is<float>()) snprintf(err, sizeof err, "CUTTER: x_mm missing");
    else c.value = doc["x_mm"].as<float>();
  } else if (!strcmp(cmd, "ESTOP")) {
    c.type = CmdType::ESTOP;
  } else if (!strcmp(cmd, "RESET")) {
    c.type = CmdType::RESET;
  } else {
    snprintf(err, sizeof err, "unknown cmd \"%.40s\"", cmd);
  }

  if (err[0]) {
    if (c.wantAck || c.type != CmdType::CUTTER) nack(c.id, err);
    return;
  }
  if (!postCmd(c)) nack(c.id, "command queue full");
}

// ----------------------------------------------------------- publishers ----
void publishStatus() {
  Snapshot s;
  snapshotGet(s);
  JsonDocument d;
  char ip[20];
  netIp(ip, sizeof ip);
  int rssi = 0;
  d["online"] = true;
  d["fw"] = FW_VERSION;
  d["hw"] = HW_NAME;
  d["ip"] = ip;
  if (netRssi(&rssi)) d["rssi"] = rssi;
  else d["rssi"] = nullptr;  // Ethernet
  d["uptime_s"] = millis() / 1000;
  d["mode"] = modeStr(s.mode);
  d["estop"] = s.estop;
  d["sim"] = (bool)SIM_SENSORS;
  d["recipe_id"] = s.recipe.id;
  d["device_id"] = g_net.device_id;
  d["net"] = netKind();
  JsonArray f = d["faults"].to<JsonArray>();
  for (int i = 0; i < FC_COUNT; i++)
    if (i != FC_COMMS_LOST && (s.faults & (1u << i))) f.add(faultStr((FaultCode)i));
  char buf[512];
  size_t n = serializeJson(d, buf, sizeof buf);
  pub(tStatus, buf, n, true, 1);
}

void publishTelemetry() {
  Snapshot s;
  snapshotGet(s);
  JsonDocument d;
  bool epoch = false;
  d["ts"] = tsNowMs(&epoch);
  if (!epoch) d["ts_src"] = "uptime";
  d["seq"] = seq++;
  if (s.hasPart) d["part_sn"] = s.partSn;
  else d["part_sn"] = nullptr;
  d["phase"] = phaseStr(s.phase);
  d["cutter_x_mm"] = r1(s.cutterX);
  d["flow_lpm"] = r2(s.flow);
  d["flow_sp_lpm"] = r2(s.flowSp);
  d["pressure_bar"] = r3(s.pressure);
  d["valve_pct"] = r1(s.valve);
  d["turbidity_ntu"] = r1(s.turbidity);
  d["chip_count"] = s.chipCount;
  if (s.tempValid) d["temp_c"] = r1(s.tempC);
  else d["temp_c"] = nullptr;
  JsonObject q = d["q"].to<JsonObject>();
  q["flow"] = qualStr(s.qFlow);
  q["pressure"] = qualStr(s.qPress);
  q["turbidity"] = qualStr(s.qTurb);
  d["mode"] = modeStr(s.mode);
  char buf[512];
  size_t n = serializeJson(d, buf, sizeof buf);
  pub(tTelem, buf, n, false, 0);
}

void publishAck(const Ack& a) {
  JsonDocument d;
  if (a.id[0]) d["id"] = a.id;
  else d["id"] = nullptr;
  d["ok"] = a.ok;
  d["msg"] = a.msg;
  char buf[256];
  size_t n = serializeJson(d, buf, sizeof buf);
  if (!pub(tAck, buf, n, false, 1)) LOGF("mqtt", "ack %s not delivered", a.id);
}

// Drop order when the offline buffer is full: CHIP_DETECTED, MODE, PART_START, PART_END,
// FAULT / FAULT_CLEARED last (oldest first within a class).
int eventRank(const char* j) {
  if (strstr(j, "\"type\":\"CHIP_DETECTED\"")) return 0;
  if (strstr(j, "\"type\":\"MODE\"")) return 1;
  if (strstr(j, "\"type\":\"PART_START\"")) return 2;
  if (strstr(j, "\"type\":\"PART_END\"")) return 3;
  return 4;
}

void pushPending(char* json) {
  if (!json) return;
  while (pending.size() >= EVENT_BUFFER_MAX) {
    size_t victim = 0;
    int best = 99;
    for (size_t i = 0; i < pending.size(); i++) {
      int r = eventRank(pending[i]);
      if (r < best) {
        best = r;
        victim = i;
      }
    }
    free(pending[victim]);
    pending.erase(pending.begin() + victim);
    dropped++;
  }
  pending.push_back(json);
}

void drainEventQueue() {
  char* ev;
  while (xQueueReceive(g_eventQueue, &ev, 0) == pdTRUE) pushPending(ev);
}

void flushPending() {
  for (int budget = 8; budget > 0 && !pending.empty() && mqtt.connected(); budget--) {
    char* j = pending.front();
    if (!mqtt.publish(tEvent, j, (int)strlen(j), false, 1)) {
      LOGF("mqtt", "event publish failed (err %d), kept for retry", (int)mqtt.lastError());
      break;
    }
    free(j);
    pending.pop_front();
  }
}

// --------------------------------------------------------- session mgmt ----
void onConnected() {
  g_mqttUp = true;
  wasConnected = true;
  backoff = MQTT_BACKOFF_MIN_MS;
  attempts = 0;
  if (!mqtt.subscribe(tCmd, 1)) LOGF("mqtt", "subscribe %s failed", tCmd);
  publishStatus();
  nextStatus = millis() + STATUS_PERIOD_MS;
  nextTelem = millis();
  if (everConnected) {
    EventMsg e("FAULT_CLEARED");
    char msg[96];
    snprintf(msg, sizeof msg, "MQTT link restored after %lu s, %u events buffered, %lu dropped",
             (unsigned long)((millis() - lostAtMs) / 1000), (unsigned)pending.size(), (unsigned long)dropped);
    e.data()["code"] = faultStr(FC_COMMS_LOST);
    e.data()["msg"] = msg;
    pushPending(e.release());
    dropped = 0;
  }
  everConnected = true;
  LOGF("mqtt", "connected, base topic %.*s", (int)(strlen(tCmd) - 4), tCmd);
}

void onLost() {
  g_mqttUp = false;
  wasConnected = false;
  lostAtMs = millis();
  // Stamped now, delivered (in order) as soon as the broker is back.
  EventMsg e("FAULT");
  char msg[96];
  snprintf(msg, sizeof msg, "MQTT link lost (network %s, lwmqtt err %d) - edge control continues",
           netUp() ? "up" : "down", (int)mqtt.lastError());
  e.data()["code"] = faultStr(FC_COMMS_LOST);
  e.data()["msg"] = msg;
  pushPending(e.release());
  LOGF("mqtt", "%s", msg);
  nextTry = millis() + backoff;
}

bool tryConnect() {
  attempts++;
  LOGF("mqtt", "connecting %s://%s:%u as %s (attempt %lu)", g_net.mqtt_tls ? "mqtts" : "mqtt",
       g_net.mqtt_host, g_net.mqtt_port, g_net.device_id, (unsigned long)attempts);
  const char* user = g_net.mqtt_user[0] ? g_net.mqtt_user : nullptr;
  const char* pass = g_net.mqtt_pass[0] ? g_net.mqtt_pass : nullptr;
  if (mqtt.connect(g_net.device_id, user, pass)) return true;
  LOGF("mqtt", "connect failed (err %d, rc %d), next try in %lu ms", (int)mqtt.lastError(),
       (int)mqtt.returnCode(), (unsigned long)backoff);
  return false;
}

void commsTask(void*) {
  for (;;) {
    const uint32_t now = millis();
    g_commsBeat = now;
    netService();

    if (mqtt.connected()) mqtt.loop();
    bool up = mqtt.connected();
    if (!up && wasConnected) onLost();
    if (!up && netUp() && (int32_t)(now - nextTry) >= 0) {
      drainEventQueue();  // connect may block several seconds: free the queue first
      if (tryConnect()) {
        onConnected();
        up = true;
      } else {
        nextTry = millis() + backoff + (esp_random() % 250);  // exponential backoff + jitter
        backoff = backoff * 2 > MQTT_BACKOFF_MAX_MS ? MQTT_BACKOFF_MAX_MS : backoff * 2;
      }
    }
    g_commsBeat = millis();

    drainEventQueue();
    Ack a;
    while (xQueueReceive(g_ackQueue, &a, 0) == pdTRUE)
      if (up) publishAck(a);  // offline: no ack possible (the cmd came over MQTT anyway)

    if (up) {
      flushPending();
      const uint32_t t = millis();
      if ((int32_t)(t - nextTelem) >= 0) {
        publishTelemetry();
        nextTelem += TELEMETRY_PERIOD_MS;
        if ((int32_t)(t - nextTelem) > 0) nextTelem = t + TELEMETRY_PERIOD_MS;  // fell behind
      }
      if ((int32_t)(t - nextStatus) >= 0) {
        publishStatus();
        nextStatus = t + STATUS_PERIOD_MS;
      }
    }
    vTaskDelay(pdMS_TO_TICKS(5));
  }
}
}  // namespace

void commsBegin() {
  char base[96];
  snprintf(base, sizeof base, "%s%s/", TOPIC_PREFIX, g_net.device_id);
  snprintf(tStatus, sizeof tStatus, "%sstatus", base);
  snprintf(tTelem, sizeof tTelem, "%stelemetry", base);
  snprintf(tEvent, sizeof tEvent, "%sevent", base);
  snprintf(tCmd, sizeof tCmd, "%scmd", base);
  snprintf(tAck, sizeof tAck, "%scmd/ack", base);

  Client* client = &plainClient;
  if (g_net.mqtt_tls) {
    const char* ca = MQTT_CA_CERT;
    if (ca) tlsClient.setCACert(ca);
    else tlsClient.setInsecure();  // dev only: broker certificate not verified
    tlsClient.setHandshakeTimeout(10);
    client = &tlsClient;
  }
  mqtt.begin(g_net.mqtt_host, g_net.mqtt_port, *client);
  mqtt.setWill(tStatus, "{\"online\":false}", true, 1);  // LWT, retained, QoS1
  mqtt.setOptions(MQTT_KEEPALIVE_S, true, MQTT_TIMEOUT_MS);
  mqtt.onMessageAdvanced(onMessage);
  xTaskCreatePinnedToCore(commsTask, "comms", 12288, nullptr, 3, nullptr, 0);
  LOGF("mqtt", "comms task started, broker %s:%u", g_net.mqtt_host, g_net.mqtt_port);
}

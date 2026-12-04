#include "shared.h"

#include <sys/time.h>
#include <time.h>

NetConfig g_net;
QueueHandle_t g_cmdQueue = nullptr;
QueueHandle_t g_ackQueue = nullptr;
QueueHandle_t g_eventQueue = nullptr;

volatile bool g_mqttUp = false;
volatile uint32_t g_commsBeat = 0;
volatile uint32_t g_recipeVersion = 0;
volatile bool g_tempValid = false;
volatile float g_tempC = 0.0f;
volatile bool g_logPeriodic = true;

static portMUX_TYPE s_snapMux = portMUX_INITIALIZER_UNLOCKED;
static Snapshot s_snap;

const char* modeStr(OpMode m) {
  switch (m) {
    case OpMode::AUTO: return "AUTO";
    case OpMode::MANUAL: return "MANUAL";
    default: return "SAFE";
  }
}

const char* phaseStr(Phase p) {
  switch (p) {
    case Phase::IDLE: return "IDLE";
    case Phase::CLAMPED: return "CLAMPED";
    case Phase::MACHINING: return "MACHINING";
    default: return "DRAIN";
  }
}

const char* qualStr(Qual q) {
  switch (q) {
    case Qual::GOOD: return "GOOD";
    case Qual::UNCERTAIN: return "UNCERTAIN";
    default: return "BAD";
  }
}

const char* faultStr(FaultCode f) {
  switch (f) {
    case FC_OVERPRESSURE: return "OVERPRESSURE";
    case FC_NO_FLOW: return "NO_FLOW";
    case FC_SENSOR_FAIL: return "SENSOR_FAIL";
    case FC_ESTOP: return "ESTOP";
    default: return "COMMS_LOST";
  }
}

const char* srcStr(CmdSrc s) {
  switch (s) {
    case CmdSrc::MQTT: return "mqtt";
    case CmdSrc::MODBUS: return "modbus";
    default: return "console";
  }
}

void sharedBegin() {
  g_cmdQueue = xQueueCreate(16, sizeof(Cmd));
  g_ackQueue = xQueueCreate(16, sizeof(Ack));
  g_eventQueue = xQueueCreate(32, sizeof(char*));
  memset(&s_snap, 0, sizeof(s_snap));
  s_snap.cutterSrc = "adc";
}

void snapshotGet(Snapshot& out) {
  portENTER_CRITICAL(&s_snapMux);
  out = s_snap;
  portEXIT_CRITICAL(&s_snapMux);
}

void snapshotPut(const Snapshot& in) {
  portENTER_CRITICAL(&s_snapMux);
  s_snap = in;
  portEXIT_CRITICAL(&s_snapMux);
}

bool timeValid() { return time(nullptr) > 1700000000; }  // after Nov 2023 => SNTP synced

uint64_t tsNowMs(bool* epoch) {
  if (timeValid()) {
    struct timeval tv;
    gettimeofday(&tv, nullptr);
    if (epoch) *epoch = true;
    return (uint64_t)tv.tv_sec * 1000ULL + (uint64_t)(tv.tv_usec / 1000);
  }
  if (epoch) *epoch = false;
  return (uint64_t)millis();
}

bool postCmd(const Cmd& c) { return g_cmdQueue && xQueueSend(g_cmdQueue, &c, 0) == pdTRUE; }

EventMsg::EventMsg(const char* type) {
  bool epoch = false;
  doc_["ts"] = tsNowMs(&epoch);
  if (!epoch) doc_["ts_src"] = "uptime";
  doc_["type"] = type;
  data_ = doc_["data"].to<JsonObject>();
}

char* EventMsg::release() {
  size_t n = measureJson(doc_);
  char* buf = (char*)malloc(n + 1);
  if (!buf) return nullptr;
  serializeJson(doc_, buf, n + 1);
  return buf;
}

bool EventMsg::send() {
  char* buf = release();
  if (!buf) {
    LOGF("evt", "out of memory, event dropped");
    return false;
  }
  if (!g_eventQueue || xQueueSend(g_eventQueue, &buf, 0) != pdTRUE) {
    LOGF("evt", "event queue full, dropped: %.60s", buf);
    free(buf);
    return false;
  }
  return true;
}

// Cross-task plumbing: queues, snapshot, time base, logging, event builder.
#pragma once
#include <ArduinoJson.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>

#include "app_types.h"

#define LOGF(tag, fmt, ...) \
  Serial.printf("[%9lu][%-5s] " fmt "\n", (unsigned long)millis(), tag, ##__VA_ARGS__)

// Network / broker settings (NVS blob, editable from the serial console).
struct NetConfig {
  uint32_t magic;
  char device_id[33];
  char wifi_ssid[33];
  char wifi_pass[65];
  char mqtt_host[65];
  uint16_t mqtt_port;
  char mqtt_user[33];
  char mqtt_pass[65];
  uint8_t mqtt_tls;
};

extern NetConfig g_net;
extern QueueHandle_t g_cmdQueue;    // Cmd    -> control task
extern QueueHandle_t g_ackQueue;    // Ack    -> comms task
extern QueueHandle_t g_eventQueue;  // char*  -> comms task (heap JSON, comms frees it)

extern volatile bool g_mqttUp;
extern volatile uint32_t g_commsBeat;      // comms task heartbeat (millis)
extern volatile uint32_t g_recipeVersion;  // bumped by control on every recipe change
extern volatile bool g_tempValid;          // DS18B20 (written by loop task)
extern volatile float g_tempC;
extern volatile bool g_logPeriodic;

void sharedBegin();
void snapshotGet(Snapshot& out);
void snapshotPut(const Snapshot& in);

bool timeValid();
uint64_t tsNowMs(bool* epoch);  // epoch ms if SNTP synced, else millis()

// Post a command from any task (non-blocking). Returns false if the queue is full.
bool postCmd(const Cmd& c);

inline double r1(double v) { return round(v * 10.0) / 10.0; }
inline double r2(double v) { return round(v * 100.0) / 100.0; }
inline double r3(double v) { return round(v * 1000.0) / 1000.0; }

// Builds {"ts":..,"type":..,"data":{..}} and hands it to the comms task.
class EventMsg {
 public:
  explicit EventMsg(const char* type);
  JsonObject data() { return data_; }
  char* release();  // serialized heap copy (caller frees)
  bool send();      // queue to comms (from control / loop tasks)

 private:
  JsonDocument doc_;
  JsonObject data_;
};

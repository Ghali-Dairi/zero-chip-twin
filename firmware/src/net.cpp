#include "net.h"

#include <WiFi.h>

#include "config.h"
#include "shared.h"

#if defined(NET_ETH)
#include <ETH.h>  // ETH_PHY_* / ETH_CLK_MODE come from the esp32-poe-iso variant
#endif

namespace {
bool lastUp = false;
#if defined(NET_ETH)
volatile bool ethUp = false;
#else
uint32_t lastAssocMs = 0;
#endif
}  // namespace

#if defined(NET_ETH)
static void onNetEvent(WiFiEvent_t event) {
  switch (event) {
    case ARDUINO_EVENT_ETH_START:
      ETH.setHostname(g_net.device_id);
      break;
    case ARDUINO_EVENT_ETH_CONNECTED:
      LOGF("net", "Ethernet link up %u Mbps %s", ETH.linkSpeed(), ETH.fullDuplex() ? "FD" : "HD");
      break;
    case ARDUINO_EVENT_ETH_GOT_IP:
      ethUp = true;
      break;
    case ARDUINO_EVENT_ETH_DISCONNECTED:
    case ARDUINO_EVENT_ETH_STOP:
      ethUp = false;
      break;
    default:
      break;
  }
}
#endif

void netBegin() {
#if defined(NET_ETH)
  WiFi.onEvent(onNetEvent);
  WiFi.mode(WIFI_OFF);
  if (!ETH.begin()) LOGF("net", "ETH.begin failed (LAN8720 not detected?)");
#else
  WiFi.persistent(false);
  WiFi.setHostname(g_net.device_id);
  WiFi.mode(WIFI_STA);
  WiFi.setSleep(false);  // lower latency for the 200 ms telemetry
  WiFi.setAutoReconnect(true);
  WiFi.begin(g_net.wifi_ssid, g_net.wifi_pass);
  lastAssocMs = millis();
  LOGF("net", "Wi-Fi connecting to \"%s\"", g_net.wifi_ssid);
#endif
}

bool netUp() {
#if defined(NET_ETH)
  return ethUp;
#else
  return WiFi.status() == WL_CONNECTED;
#endif
}

void netService() {
  bool up = netUp();
  if (up != lastUp) {
    char ip[20];
    netIp(ip, sizeof ip);
    if (up) LOGF("net", "%s up, IP %s", netKind(), ip);
    else LOGF("net", "%s down", netKind());
    lastUp = up;
  }
#if !defined(NET_ETH)
  if (up) {
    lastAssocMs = millis();
  } else if (millis() - lastAssocMs > WIFI_RETRY_MS) {  // auto-reconnect gave up: start over
    LOGF("net", "Wi-Fi re-begin");
    WiFi.disconnect();
    WiFi.begin(g_net.wifi_ssid, g_net.wifi_pass);
    lastAssocMs = millis();
  }
#endif
}

void netIp(char* out, size_t n) {
#if defined(NET_ETH)
  IPAddress ip = ETH.localIP();
#else
  IPAddress ip = WiFi.localIP();
#endif
  snprintf(out, n, "%u.%u.%u.%u", ip[0], ip[1], ip[2], ip[3]);
}

bool netRssi(int* rssi) {
#if defined(NET_ETH)
  (void)rssi;
  return false;
#else
  *rssi = WiFi.RSSI();
  return true;
#endif
}

const char* netKind() {
#if defined(NET_ETH)
  return "eth";
#else
  return "wifi";
#endif
}

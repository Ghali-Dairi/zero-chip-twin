#include "storage.h"

#include <Preferences.h>

#include "config.h"

namespace {
Preferences prefs;
constexpr uint32_t NET_MAGIC = 0xB0C1E201;
constexpr uint32_t RCP_MAGIC = 0xB0C1E303;  // bump when struct Recipe changes

struct RecipeBlob {
  uint32_t magic;
  Recipe r;
};

uint32_t savedVersion = 0;
uint32_t seenVersion = 0;
uint32_t changedAt = 0;
}  // namespace

void recipeDefaults(Recipe& r) {
  memset(&r, 0, sizeof(r));
  strlcpy(r.id, RECIPE_DEFAULT_ID, sizeof(r.id));
  r.q_base_lpm = RECIPE_DEFAULT_Q_BASE;
  r.q_port_lpm = RECIPE_DEFAULT_Q_PORT;
  r.p_max_bar = RECIPE_DEFAULT_P_MAX;
  r.follow_cutter = RECIPE_DEFAULT_FOLLOW;
  r.port_window_mm = RECIPE_DEFAULT_WINDOW_MM;
  r.lead_mm = RECIPE_DEFAULT_LEAD_MM;
  r.r_ref = RECIPE_DEFAULT_R_REF;
  r.r_tol_pct = RECIPE_DEFAULT_R_TOL_PCT;
  r.chip_alarm = RECIPE_DEFAULT_CHIP_ALARM;
  r.has_q_cols = false;
  for (int c = 0; c < N_PORT_COLS; c++) r.q_cols_lpm[c] = r.q_port_lpm;
}

static void netDefaults(NetConfig& c) {
  memset(&c, 0, sizeof(c));
  c.magic = NET_MAGIC;
  strlcpy(c.device_id, DEVICE_ID_DEFAULT, sizeof(c.device_id));
  strlcpy(c.wifi_ssid, WIFI_SSID_DEFAULT, sizeof(c.wifi_ssid));
  strlcpy(c.wifi_pass, WIFI_PASS_DEFAULT, sizeof(c.wifi_pass));
  strlcpy(c.mqtt_host, MQTT_HOST_DEFAULT, sizeof(c.mqtt_host));
  c.mqtt_port = MQTT_PORT_DEFAULT;
  strlcpy(c.mqtt_user, MQTT_USER_DEFAULT, sizeof(c.mqtt_user));
  strlcpy(c.mqtt_pass, MQTT_PASS_DEFAULT, sizeof(c.mqtt_pass));
  c.mqtt_tls = MQTT_TLS_DEFAULT;
}

void storageBegin() {
  if (!prefs.begin("bouclier", false)) LOGF("nvs", "Preferences.begin failed - running on defaults");
}

void storageLoadNet(NetConfig& cfg) {
  if (prefs.getBytesLength("net") == sizeof(NetConfig)) {
    prefs.getBytes("net", &cfg, sizeof(NetConfig));
    if (cfg.magic == NET_MAGIC) return;
  }
  netDefaults(cfg);
  LOGF("nvs", "no network config in NVS, using config.h defaults");
}

bool storageSaveNet(const NetConfig& cfg) {
  NetConfig c = cfg;
  c.magic = NET_MAGIC;
  return prefs.putBytes("net", &c, sizeof(c)) == sizeof(c);
}

void storageLoadRecipe(Recipe& r) {
  RecipeBlob b;
  if (prefs.getBytesLength("recipe") == sizeof(RecipeBlob)) {
    prefs.getBytes("recipe", &b, sizeof(b));
    if (b.magic == RCP_MAGIC) {
      r = b.r;
      r.id[sizeof(r.id) - 1] = 0;
      LOGF("nvs", "recipe %s restored from NVS", r.id);
      return;
    }
  }
  recipeDefaults(r);
  LOGF("nvs", "no recipe in NVS, default %s", r.id);
}

bool storageSaveRecipe(const Recipe& r) {
  RecipeBlob b;
  b.magic = RCP_MAGIC;
  b.r = r;
  return prefs.putBytes("recipe", &b, sizeof(b)) == sizeof(b);
}

void storageFactoryReset() { prefs.clear(); }

void storageService() {
  uint32_t v = g_recipeVersion;
  if (v != seenVersion) {  // a change happened: restart the debounce timer
    seenVersion = v;
    changedAt = millis();
  }
  if (v != savedVersion && millis() - changedAt > 2000) {
    Snapshot s;
    snapshotGet(s);
    if (storageSaveRecipe(s.recipe)) LOGF("nvs", "recipe %s saved", s.recipe.id);
    else LOGF("nvs", "recipe save FAILED");
    savedVersion = v;
  }
}

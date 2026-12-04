#include "sim.h"

#if SIM_SENSORS
#include <esp_system.h>
#include <math.h>

#include "shared.h"

// Hydraulics: pump at SIM_P_SUPPLY_BAR -> proportional valve (resistance SIM_KV / v^2)
// -> hollow pin + head circuit (resistance r_part). Steady state:
//   P_s = (SIM_KV / v^2 + r) Q^2   =>   Q = v * sqrt(P_s / SIM_KV) * sqrt(1 / (1 + r v^2 / SIM_KV))
// i.e. the "Q = Qmax * valve * sqrt(1/(1+r))" form with Qmax ~ 44 L/min, ~40 L/min at 100 %.
// Pressure at the pin: p = r * Q^2 (so the firmware's r_hyd estimates r_part).

namespace {
// Cycle timeline (s): clamp, feed -230 -> +240 mm, dwell, unclamp, rapid return.
constexpr float X_START = -230.0f, X_END = 240.0f;
constexpr float T_CLAMP = 0.5f;
constexpr float T_FEED_START = 1.5f;
constexpr float T_FEED_END = T_FEED_START + (X_END - X_START) / SIM_FEED_MM_S;  // 20.3
constexpr float T_UNCLAMP = 28.0f;  // after the 8 s DRAIN that starts at x = 200 (18.7 s)
constexpr float T_RET_START = 28.5f;
constexpr float T_RET_END = 30.5f;
constexpr float T_PERIOD = 31.5f;

float tCycle = 0.0f;
float flow = 0.0f;
float rPart = SIM_R_NOMINAL;
double pulseAcc = 0.0;
FlowAverager flowAvg;
float pressFilt = 0.0f;
float turb = 2.0f;
float tempT = 0.0f;
bool lastMachining = false;

volatile int forcedNext = 0;  // 0 random, 1 ok, 2 blocked, 3 leak
volatile bool noPump = false;
volatile bool overp = false;  // valve stuck open + strongly blocked part
volatile bool estopSim = false;

float urand() { return (float)(esp_random() & 0xFFFFFF) / 16777216.0f; }
float gauss() {
  float u1 = urand();
  if (u1 < 1e-6f) u1 = 1e-6f;
  return sqrtf(-2.0f * logf(u1)) * cosf(2.0f * (float)M_PI * urand());
}

void newPart() {
  int f = forcedNext;
  forcedNext = 0;
  float r = SIM_R_NOMINAL * (1.0f + SIM_R_SPREAD * gauss());
  float u = urand();
  const char* kind = "nominal";
  if (f == 2 || (f == 0 && u < SIM_P_BLOCKED)) {
    r *= 1.6f;
    kind = "BLOCKED";
  } else if (f == 3 || (f == 0 && u < SIM_P_BLOCKED + SIM_P_LEAK)) {
    r *= 0.55f;
    kind = "LEAK";
  }
  rPart = r;
  LOGF("sim", "new part: r_part = %.3e (%s)", r, kind);
}

float cutterAt(float t) {
  if (t < T_FEED_START) return X_START;
  if (t < T_FEED_END) return X_START + SIM_FEED_MM_S * (t - T_FEED_START);
  if (t < T_RET_START) return X_END;
  if (t < T_RET_END) return X_END + (X_START - X_END) * (t - T_RET_START) / (T_RET_END - T_RET_START);
  return X_START;
}
}  // namespace

void simBegin() {
  LOGF("sim", "SIM_SENSORS=1: plant model active (r_nom %.2e, Qmax %.1f L/min)", SIM_R_NOMINAL,
       sqrtf(SIM_P_SUPPLY_BAR / (SIM_KV + SIM_R_NOMINAL)));
}

void simStep(float dt, float valvePct, bool relayOn, bool machining, bool extCutter, Meas& m) {
  // ---- cutter + clamp timeline (frozen while the CNC position comes from CUTTER / HR6)
  if (!extCutter) {
    tCycle += dt;
    if (tCycle >= T_PERIOD) tCycle -= T_PERIOD;
  }
  m.cutterMm = cutterAt(tCycle);
  m.clamp = SIM_AUTO_CYCLE ? (tCycle >= T_CLAMP && tCycle < T_UNCLAMP) : false;
  if (machining && !lastMachining) newPart();
  lastMachining = machining;

  // ---- valve -> flow, first order
  float v = valvePct / 100.0f;
  if (overp) v = 1.0f;         // proportional valve stuck open
  if (!relayOn) v = 0.0f;      // shut-off solenoid closed
  const float ps = noPump ? 0.0f : SIM_P_SUPPLY_BAR;
  const float r = rPart * (overp ? 5.0f : 1.0f);
  float qss = 0.0f;
  if (v > 0.005f && ps > 0.0f) qss = sqrtf(ps / (SIM_KV / (v * v) + r));
  float a = dt / SIM_TAU_S;
  if (a > 1.0f) a = 1.0f;
  flow += (qss - flow) * a;
  if (flow < 0.0f) flow = 0.0f;

  // ---- flowmeter pulses through the same moving average as the real PCNT path
  pulseAcc += (double)flow * FLOW_K_HZ_PER_LPM * dt;
  uint32_t pulses = (uint32_t)pulseAcc;
  pulseAcc -= pulses;
  m.flow = flowAvg.push(pulses);
  m.qFlow = (m.flow > FLOW_MAX_VALID_LPM) ? Qual::UNCERTAIN : Qual::GOOD;

  // ---- pressure p = r Q^2 -> 4-20 mA -> same conversion as the ADS1115 path
  float p = r * flow * flow + 0.002f * gauss();
  float ma = 4.0f + p / PRESS_RANGE_BAR * 16.0f;
  float bar;
  pressureFromMa(ma, bar, m.qPress);
  pressFilt += PRESS_EMA_ALPHA * (bar - pressFilt);
  m.pressure = pressFilt;
  m.pressureMa = ma;

  // ---- chips + turbidity of the drain water
  m.chipsNew = 0;
  if (machining && urand() < SIM_CHIP_RATE_HZ * dt) {
    m.chipsNew = 1;
    turb += 40.0f;
  }
  turb = 2.0f + (turb - 2.0f) * expf(-dt / 3.0f);
  m.turb = turb + 0.2f * gauss();
  if (m.turb < 0.0f) m.turb = 0.0f;
  m.qTurb = Qual::GOOD;

  // ---- discrete inputs, temperature
  m.estopOpen = estopSim;
  tempT += dt;
  m.tempC = 21.5f + 1.5f * sinf(2.0f * (float)M_PI * tempT / 900.0f) + 0.05f * gauss();
  m.tempValid = true;
}

void simCommand(const char* arg, char* msg, size_t n) {
  if (!strcmp(arg, "ok")) forcedNext = 1;
  else if (!strcmp(arg, "blocked")) forcedNext = 2;
  else if (!strcmp(arg, "leak")) forcedNext = 3;
  else if (!strcmp(arg, "nopump")) noPump = !noPump;
  else if (!strcmp(arg, "overp")) overp = !overp;
  else if (!strcmp(arg, "estop")) estopSim = !estopSim;
  else if (!strcmp(arg, "random")) {
    forcedNext = 0;
    noPump = overp = estopSim = false;
  } else {
    snprintf(msg, n, "usage: sim ok|blocked|leak|nopump|overp|estop|random");
    return;
  }
  snprintf(msg, n, "sim: next=%d nopump=%d overp=%d estop_open=%d", (int)forcedNext, (int)noPump,
           (int)overp, (int)estopSim);
}
#endif  // SIM_SENSORS

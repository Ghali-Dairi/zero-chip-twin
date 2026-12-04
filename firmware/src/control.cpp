#include "control.h"

#include <esp_task_wdt.h>
#include <math.h>
#include <stdarg.h>
#include <time.h>

#include "config.h"
#include "io_hw.h"
#include "shared.h"
#include "sim.h"
#include "storage.h"

namespace {

constexpr float DT = CTRL_PERIOD_MS / 1000.0f;
constexpr int CURVE_BUF = 200;  // bucket buffer, halved (pairs merged) when full
constexpr int CURVE_OUT = 100;  // contract: <= 100 points in PART_END.curve

struct CurvePt {
  float x, q, p;
};

inline uint8_t fbit(FaultCode f) { return (uint8_t)(1u << f); }

// ------------------------------------------------------------------ state ---
Recipe rec;
OpMode mode = OpMode::AUTO;
OpMode modeBeforeSafe = OpMode::AUTO;
Phase phase = Phase::IDLE;
uint8_t faults = 0;

float manualPct = 0.0f;
float valve = 0.0f;
bool relay = false;
float flowSp = 0.0f;
float iFlow = 0.0f;
float iPress = 0.0f;
bool pressActive = false;
bool bumplessAuto = false;  // MANUAL -> AUTO: initialise the integrator from the valve

float cutterX = 0.0f;
float prevCutterX = 0.0f;
float cutterExt = 0.0f;
uint32_t cutterExtMs = 0;
bool cutterExtSeen = false;
const char* cutterSrc = "adc";

uint8_t estopOpenCnt = 0;
bool estopInput = false;  // debounced NC loop state, true = open
bool clampState = false;
bool clampInit = false;
uint8_t clampCnt = 0;

uint32_t noFlowSince = 0, noFlowOkSince = 0, overpSince = 0, sensBadSince = 0, sensOkSince = 0;
uint32_t drainStart = 0;
bool startAfterDrain = false;  // new part clamped while the previous one was draining

bool hasPart = false;
char partSn[32] = "";
uint32_t partStartMs = 0;
uint32_t autoSerialN = 0;
double sumP = 0.0, sumQ = 0.0;
double sumPQ2 = 0.0, sumQ4 = 0.0;  // least-squares fit p = r q^2 (extra r_fit)
uint32_t nSig = 0, nSigBad = 0;
uint32_t chipsPart = 0, chipsTotal = 0, chipsPendingEvt = 0, lastChipEvtMs = 0;
bool hasLastRdev = false;
float lastRdev = 0.0f;

CurvePt curve[CURVE_BUF];
int nCurve = 0;
int bucketTicks = 5;  // 100 ms per point to start with
int bucketN = 0;
double bx = 0.0, bq = 0.0, bp = 0.0;

Meas m = {};
uint32_t tick = 0;

// ---------------------------------------------------------------- helpers ---
double sig(double v, int digits) {  // round to significant digits (clean JSON)
  if (v == 0.0 || !isfinite(v)) return 0.0;
  double p = pow(10.0, digits - 1 - (int)floor(log10(fabs(v))));
  return round(v * p) / p;
}

float clampf(float v, float lo, float hi) { return v < lo ? lo : (v > hi ? hi : v); }

bool chipAlarm() { return rec.chip_alarm > 0 && hasPart && chipsPart >= (uint32_t)rec.chip_alarm; }

void reply(const Cmd& c, bool ok, const char* msg) {
  if (c.src == CmdSrc::MQTT) {
    if (!c.wantAck) return;
    Ack a = {};
    strlcpy(a.id, c.id, sizeof(a.id));
    a.ok = ok;
    strlcpy(a.msg, msg, sizeof(a.msg));
    if (xQueueSend(g_ackQueue, &a, 0) != pdTRUE) LOGF("ctrl", "ack queue full");
  } else if (c.src == CmdSrc::CONSOLE || !ok) {
    LOGF("cmd", "%s %s: %s", srcStr(c.src), ok ? "OK" : "REFUSED", msg);
  }
}

void raiseFault(FaultCode f, const char* msg) {
  if (faults & fbit(f)) return;
  faults |= fbit(f);
  EventMsg e("FAULT");
  e.data()["code"] = faultStr(f);
  e.data()["msg"] = msg;
  e.send();
  LOGF("fault", "FAULT %s: %s", faultStr(f), msg);
}

void clearFault(FaultCode f, const char* msg) {
  if (!(faults & fbit(f))) return;
  faults &= ~fbit(f);
  EventMsg e("FAULT_CLEARED");
  e.data()["code"] = faultStr(f);
  e.data()["msg"] = msg;
  e.send();
  LOGF("fault", "FAULT_CLEARED %s: %s", faultStr(f), msg);
}

void setMode(OpMode nm, const char* src) {
  if (nm == mode) return;
  OpMode prev = mode;
  if (nm == OpMode::SAFE) modeBeforeSafe = prev;
  if (nm == OpMode::MANUAL) manualPct = valve;  // bumpless AUTO -> MANUAL
  if (nm == OpMode::AUTO && prev == OpMode::MANUAL) bumplessAuto = true;  // and back
  mode = nm;
  EventMsg e("MODE");
  e.data()["mode"] = modeStr(mode);
  e.data()["prev"] = modeStr(prev);
  e.data()["src"] = src;
  e.send();
  LOGF("ctrl", "mode %s -> %s (%s)", modeStr(prev), modeStr(mode), src);
}

// Flow setpoint law §4 (incl. optional per-column q_cols_lpm and lead_mm).
// Column c active when -(port_window_mm + lead_mm) < x - x_c < port_window_mm.
float setpointLaw(float x) {
  if (!rec.follow_cutter) {
    if (!rec.has_q_cols) return rec.q_port_lpm;
    float mx = rec.q_cols_lpm[0];
    for (int c = 1; c < N_PORT_COLS; c++) mx = fmaxf(mx, rec.q_cols_lpm[c]);
    return mx;
  }
  float sp = -1.0f;
  for (int c = 0; c < N_PORT_COLS; c++) {
    const float d = x - PORT_COL_X[c];
    if (d > -(rec.port_window_mm + rec.lead_mm) && d < rec.port_window_mm) {
      float q = rec.has_q_cols ? rec.q_cols_lpm[c] : rec.q_port_lpm;
      if (q > sp) sp = q;
    }
  }
  return sp < 0.0f ? rec.q_base_lpm : sp;
}

const char* validateRecipe(const Recipe& r) {
  auto bad = [](float v, float lo, float hi) { return !isfinite(v) || v < lo || v > hi; };
  if (!r.id[0]) return "recipe.id empty";
  if (bad(r.q_base_lpm, 0, 60)) return "q_base_lpm out of 0..60";
  if (bad(r.q_port_lpm, 0, 60)) return "q_port_lpm out of 0..60";
  if (bad(r.p_max_bar, 0.05f, 10)) return "p_max_bar out of 0.05..10";
  if (bad(r.port_window_mm, 0, 400)) return "port_window_mm out of 0..400";
  if (bad(r.lead_mm, 0, 400)) return "lead_mm out of 0..400";
  if (bad(r.r_ref, 1e-7f, 1.0f)) return "r_ref out of (0..1]";
  if (bad(r.r_tol_pct, 0.1f, 1000)) return "r_tol_pct out of 0.1..1000";
  if (r.chip_alarm < 0 || r.chip_alarm > 100000) return "chip_alarm out of 0..100000";
  if (r.has_q_cols)
    for (int c = 0; c < N_PORT_COLS; c++)
      if (bad(r.q_cols_lpm[c], 0, 60)) return "q_cols_lpm[] out of 0..60";
  return nullptr;
}

void applyPatch(Recipe& r, const Recipe& p, uint16_t mask) {
  if (mask & RF_ID) strlcpy(r.id, p.id, sizeof(r.id));
  if (mask & RF_Q_BASE) r.q_base_lpm = p.q_base_lpm;
  if (mask & RF_Q_PORT) r.q_port_lpm = p.q_port_lpm;
  if (mask & RF_P_MAX) r.p_max_bar = p.p_max_bar;
  if (mask & RF_FOLLOW) r.follow_cutter = p.follow_cutter;
  if (mask & RF_WINDOW) r.port_window_mm = p.port_window_mm;
  if (mask & RF_LEAD) r.lead_mm = p.lead_mm;
  if (mask & RF_R_REF) r.r_ref = p.r_ref;
  if (mask & RF_R_TOL) r.r_tol_pct = p.r_tol_pct;
  if (mask & RF_CHIP_ALARM) r.chip_alarm = p.chip_alarm;
  if (mask & RF_Q_COLS) {
    r.has_q_cols = p.has_q_cols;
    for (int c = 0; c < N_PORT_COLS; c++) r.q_cols_lpm[c] = p.has_q_cols ? p.q_cols_lpm[c] : r.q_port_lpm;
  }
  if (!r.has_q_cols)  // keep the "effective column setpoints" coherent for Modbus HR8..11
    for (int c = 0; c < N_PORT_COLS; c++) r.q_cols_lpm[c] = r.q_port_lpm;
}

// -------------------------------------------------------- signature curve ---
void curveReset() {
  nCurve = 0;
  bucketTicks = 5;
  bucketN = 0;
  bx = bq = bp = 0.0;
}

void curveMergePairs() {
  int j = 0;
  for (int i = 0; i < nCurve; i += 2, j++) {
    if (i + 1 < nCurve) {
      curve[j].x = 0.5f * (curve[i].x + curve[i + 1].x);
      curve[j].q = 0.5f * (curve[i].q + curve[i + 1].q);
      curve[j].p = 0.5f * (curve[i].p + curve[i + 1].p);
    } else {
      curve[j] = curve[i];
    }
  }
  nCurve = j;
}

void curvePush() {
  curve[nCurve].x = (float)(bx / bucketN);
  curve[nCurve].q = (float)(bq / bucketN);
  curve[nCurve].p = (float)(bp / bucketN);
  nCurve++;
  bucketN = 0;
  bx = bq = bp = 0.0;
}

void curveAdd(float x, float q, float p) {
  bx += x;
  bq += q;
  bp += p;
  if (++bucketN >= bucketTicks) {
    curvePush();
    if (nCurve >= CURVE_BUF) {
      curveMergePairs();
      bucketTicks *= 2;
    }
  }
}

void curveFinish() {
  if (bucketN > 0) curvePush();
  while (nCurve > CURVE_OUT) curveMergePairs();
}

// ------------------------------------------------------------- part cycle ---
void makeAutoSerial(char* out, size_t n) {
  if (timeValid()) {
    time_t t = time(nullptr);
    struct tm tmv;
    gmtime_r(&t, &tmv);
    strftime(out, n, "CUL-%Y%m%d-%H%M%S", &tmv);
  } else {
    snprintf(out, n, "CUL-UP%lu-%lu", (unsigned long)(millis() / 1000), (unsigned long)++autoSerialN);
  }
}

void startPart(const char* sn, const char* src) {
  strlcpy(partSn, sn, sizeof(partSn));
  hasPart = true;
  phase = Phase::MACHINING;
  partStartMs = millis();
  sumP = sumQ = 0.0;
  sumPQ2 = sumQ4 = 0.0;
  nSig = nSigBad = 0;
  chipsPart = 0;
  chipsPendingEvt = 0;
  curveReset();
  iFlow = 0.0f;
  pressActive = false;
  startAfterDrain = false;

  EventMsg e("PART_START");
  JsonObject d = e.data();
  d["part_sn"] = partSn;
  d["recipe_id"] = rec.id;
  d["src"] = src;
  d["cutter_x_mm"] = r1(cutterX);
  e.send();
  LOGF("part", "PART_START %s (%s), recipe %s", partSn, src, rec.id);
}

// Computes the hydraulic signature §4, publishes PART_END, goes to DRAIN.
const char* endPart(bool aborted, const char* reason) {
  curveFinish();
  const float dur = (millis() - partStartMs) / 1000.0f;
  const double meanQ = nSig ? sumQ / nSig : 0.0;
  const double meanP = nSig ? sumP / nSig : 0.0;
  const bool valid = nSig >= 10 && meanQ >= 0.2 && sumQ4 > 0.0;
  // §4: r_hyd = sum(p q^2) / sum(q^4), least-squares fit of p = r q^2 over MACHINING
  // (unbiased when the flow varies, unlike mean(p)/mean(q)^2).
  const double rhyd = valid ? sumPQ2 / sumQ4 : 0.0;
  const double rdev = valid ? 100.0 * (rhyd - rec.r_ref) / rec.r_ref : 0.0;
  // A part whose signature cannot be computed is not passed: BLOCKED (=> inspection).
  const char* verdict = !valid                      ? "BLOCKED"
                        : (rdev > rec.r_tol_pct)    ? "BLOCKED"
                        : (rdev < -rec.r_tol_pct)   ? "LEAK"
                                                    : "OK";

  EventMsg e("PART_END");
  JsonObject d = e.data();
  d["part_sn"] = partSn;
  d["duration_s"] = r1(dur);
  d["flow_mean_lpm"] = r2(meanQ);
  d["p_mean_bar"] = round(meanP * 10000.0) / 10000.0;
  if (valid) d["r_hyd"] = sig(rhyd, 5);
  else d["r_hyd"] = nullptr;
  d["r_ref"] = sig(rec.r_ref, 5);
  if (valid) d["r_dev_pct"] = r1(rdev);
  else d["r_dev_pct"] = nullptr;
  d["verdict"] = verdict;
  d["chips"] = chipsPart;
  JsonArray c = d["curve"].to<JsonArray>();
  for (int i = 0; i < nCurve; i++) {
    JsonArray pt = c.add<JsonArray>();
    pt.add(r1(curve[i].x));
    pt.add(r2(curve[i].q));
    pt.add(r3(curve[i].p));
  }
  d["recipe_id"] = rec.id;
  if (valid) {  // aliases of r_hyd / r_dev_pct (kept for compatibility)
    d["r_fit"] = sig(rhyd, 5);
    d["r_fit_dev_pct"] = r1(rdev);
  }
  d["valid"] = valid;
  if (!valid) d["reason"] = nSig < 10 ? "not enough valid samples" : "no flow";
  if (nSigBad) d["bad_samples"] = nSigBad;
  if (aborted) {
    d["aborted"] = true;
    d["abort_reason"] = reason ? reason : "?";
  }
  e.send();

  if (valid) {
    hasLastRdev = true;
    lastRdev = (float)rdev;
  }
  LOGF("part", "PART_END %s %s: Qm=%.2f Pm=%.4f r=%.3e dev=%+.1f%% chips=%lu pts=%d%s", partSn,
       verdict, meanQ, meanP, rhyd, rdev, (unsigned long)chipsPart, nCurve, aborted ? " (aborted)" : "");

  if (aborted) {
    phase = clampState ? Phase::CLAMPED : Phase::IDLE;
    if (phase == Phase::IDLE) hasPart = false;
  } else {
    phase = Phase::DRAIN;
    drainStart = millis();
  }
  return verdict;
}

void enterSafe(const char* src, FaultCode f, const char* msg) {
  ioWriteOutputs(0.0f, false, false, false, true);  // de-energise first, report afterwards
  raiseFault(f, msg);
  if (phase == Phase::MACHINING) endPart(true, faultStr(f));
  setMode(OpMode::SAFE, src);
  valve = 0.0f;
  relay = false;
  iFlow = 0.0f;
  pressActive = false;
  manualPct = 0.0f;
}

bool doReset(const char* src, char* msg, size_t n) {
  if (estopInput || m.estopOpen) {
    snprintf(msg, n, "RESET refused: E-stop loop still open");
    return false;
  }
  if (m.qPress != Qual::BAD && m.pressure > rec.p_max_bar + OVERP_MARGIN_BAR) {
    snprintf(msg, n, "RESET refused: pressure %.2f bar still above limit", m.pressure);
    return false;
  }
  clearFault(FC_ESTOP, "reset");
  clearFault(FC_OVERPRESSURE, "reset");
  if (mode == OpMode::SAFE) setMode(modeBeforeSafe == OpMode::SAFE ? OpMode::AUTO : modeBeforeSafe, src);
  iFlow = 0.0f;
  pressActive = false;
  snprintf(msg, n, "reset done, mode %s", modeStr(mode));
  return true;
}

// Modbus holding-register writes HR1..5, HR8..12 (HR0/6/7 are mapped to plain commands).
bool handleHreg(const Cmd& c, char* msg, size_t n) {
  const float v = c.hval;
  if (c.hreg == 1) {
    if (mode != OpMode::MANUAL) {
      snprintf(msg, n, "HR1 ignored: mode %s (MANUAL only)", modeStr(mode));
      return false;
    }
    manualPct = clampf(v / 10.0f, 0, 100);
    snprintf(msg, n, "valve %.1f %%", manualPct);
    return true;
  }
  Recipe r = rec;
  switch (c.hreg) {
    case 2: r.q_base_lpm = v / 100.0f; break;
    case 3: r.q_port_lpm = v / 100.0f; break;
    case 4: r.p_max_bar = v / 100.0f; break;
    case 5: r.port_window_mm = v; break;
    case 12: r.lead_mm = v; break;
    case 8: case 9: case 10: case 11:
      if (!r.has_q_cols) {
        for (int k = 0; k < N_PORT_COLS; k++) r.q_cols_lpm[k] = r.q_port_lpm;
        r.has_q_cols = true;
      }
      r.q_cols_lpm[c.hreg - 8] = v / 100.0f;
      break;
    default:
      snprintf(msg, n, "HR%u not writable", c.hreg);
      return false;
  }
  if (!r.has_q_cols)
    for (int k = 0; k < N_PORT_COLS; k++) r.q_cols_lpm[k] = r.q_port_lpm;
  const char* err = validateRecipe(r);
  if (err) {
    snprintf(msg, n, "HR%u refused: %s", c.hreg, err);
    return false;
  }
  rec = r;
  g_recipeVersion = g_recipeVersion + 1;
  snprintf(msg, n, "HR%u = %u applied to recipe %s", c.hreg, c.hval, rec.id);
  return true;
}

void handleCmd(const Cmd& c) {
  char msg[96] = "ok";
  bool ok = true;
  const char* src = srcStr(c.src);
  switch (c.type) {
    case CmdType::SET_MODE:
      if (mode == OpMode::SAFE) {
        ok = false;
        snprintf(msg, sizeof msg, "mode SAFE: RESET required first");
      } else if (c.mode == OpMode::SAFE) {
        ok = false;
        snprintf(msg, sizeof msg, "use ESTOP to enter SAFE");
      } else {
        setMode(c.mode, src);
        snprintf(msg, sizeof msg, "mode %s", modeStr(mode));
      }
      break;

    case CmdType::SET_RECIPE: {
      // SET_RECIPE carries a whole recipe (§4): absent fields take the config.h defaults.
      Recipe r;
      recipeDefaults(r);
      applyPatch(r, c.recipe, c.recipeMask);
      const uint16_t required = RF_ID | RF_Q_BASE | RF_Q_PORT | RF_P_MAX | RF_FOLLOW | RF_WINDOW |
                                RF_R_REF | RF_R_TOL | RF_CHIP_ALARM;
      const int defaulted = __builtin_popcount(required & ~c.recipeMask);
      const char* err = validateRecipe(r);
      if (err) {
        ok = false;
        snprintf(msg, sizeof msg, "recipe refused: %s", err);
      } else {
        rec = r;
        g_recipeVersion = g_recipeVersion + 1;
        snprintf(msg, sizeof msg, "recipe %s applied%s%s", rec.id, rec.has_q_cols ? " (q_cols)" : "",
                 defaulted ? " - some fields missing, defaults used" : "");
        LOGF("ctrl", "recipe %s: base %.2f port %.2f pmax %.2f win %.0f lead %.0f rref %.3e tol %.0f%% cols %d",
             rec.id, rec.q_base_lpm, rec.q_port_lpm, rec.p_max_bar, rec.port_window_mm, rec.lead_mm,
             rec.r_ref, rec.r_tol_pct, (int)rec.has_q_cols);
      }
      break;
    }

    case CmdType::VALVE:
      if (mode != OpMode::MANUAL) {
        ok = false;
        snprintf(msg, sizeof msg, "VALVE refused: mode %s (MANUAL only)", modeStr(mode));
      } else {
        manualPct = clampf(c.value, 0, 100);
        snprintf(msg, sizeof msg, "valve %.1f %%", manualPct);
      }
      break;

    case CmdType::START_PART:
      if (mode == OpMode::SAFE) {
        ok = false;
        snprintf(msg, sizeof msg, "START_PART refused: mode SAFE");
      } else if (phase == Phase::MACHINING) {
        ok = false;
        snprintf(msg, sizeof msg, "START_PART refused: part %s in progress", partSn);
      } else {
        char sn[32];
        if (c.part_sn[0]) strlcpy(sn, c.part_sn, sizeof sn);
        else makeAutoSerial(sn, sizeof sn);
        startPart(sn, src);
        snprintf(msg, sizeof msg, "PART_START %s", partSn);
      }
      break;

    case CmdType::END_PART:
      if (phase != Phase::MACHINING) {
        ok = false;
        snprintf(msg, sizeof msg, "END_PART refused: no part in progress (phase %s)", phaseStr(phase));
      } else {
        char sn[32];
        strlcpy(sn, partSn, sizeof sn);
        const char* v = endPart(false, nullptr);
        snprintf(msg, sizeof msg, "PART_END %s verdict %s", sn, v);
      }
      break;

    case CmdType::CUTTER:
      cutterExt = clampf(c.value, -1000, 1000);
      cutterExtMs = millis();
      cutterExtSeen = true;
      snprintf(msg, sizeof msg, "cutter %.1f mm", cutterExt);
      break;

    case CmdType::ESTOP: {
      char why[48];
      snprintf(why, sizeof why, "software ESTOP (%s)", src);
      enterSafe(src, FC_ESTOP, why);
      snprintf(msg, sizeof msg, "mode SAFE, valve 0 %%, shut-off closed");
      break;
    }

    case CmdType::RESET:
      ok = doReset(src, msg, sizeof msg);
      break;

    case CmdType::MB_HREG:
      ok = handleHreg(c, msg, sizeof msg);
      break;
  }
  reply(c, ok, msg);
}

// ---------------------------------------------------------- control laws ---
void runControl() {
  flowSp = 0.0f;
  if (mode == OpMode::AUTO && phase == Phase::MACHINING) flowSp = setpointLaw(cutterX);

  if (mode == OpMode::SAFE) {
    valve = 0.0f;
    relay = false;
    iFlow = 0.0f;
    pressActive = false;
    return;
  }

  float uReq, eF = 0.0f;
  if (mode == OpMode::AUTO) {
    if (flowSp <= 0.0f) {  // no part in MACHINING: valve and shut-off closed
      bumplessAuto = false;
      valve = 0.0f;
      relay = false;
      iFlow = 0.0f;
      pressActive = false;
      return;
    }
    eF = flowSp - m.flow;
    if (bumplessAuto) {  // first AUTO tick after MANUAL: start from the current valve opening
      iFlow = valve - FLOW_KP * eF;
      bumplessAuto = false;
    }
    uReq = FLOW_KP * eF + iFlow;  // PI, Kp 2 %/(L/min), Ti 0.8 s
  } else {                        // MANUAL
    uReq = manualPct;
    if (uReq <= 0.0f) {
      valve = 0.0f;
      relay = false;
      pressActive = false;
      return;
    }
  }

  // Pressure override PI, min-selected; engages as soon as p > p_max (bumpless from
  // the last output), releases when it would allow more than the flow loop asks for.
  const bool pOk = m.qPress != Qual::BAD;
  const float eP = rec.p_max_bar - m.pressure;
  float uP = 1e9f;
  if (pOk) {
    if (!pressActive && eP < 0.0f) {
      pressActive = true;
      iPress = valve;
    }
    if (pressActive) uP = PRESS_KP * eP + iPress;
  } else {
    pressActive = false;
  }

  const float u = fminf(uReq, uP);
  const float uc = clampf(u, 0.0f, 100.0f);

  if (mode == OpMode::AUTO) {
    if (uReq <= uP && u == uc) iFlow += FLOW_KP * DT / FLOW_TI_S * eF;  // active & unsaturated
    else iFlow = uc - FLOW_KP * eF;  // anti-windup: back-calculation / tracking of the real output
  }
  if (pressActive) {
    if (uP <= uReq) {
      const bool satLow = (uc <= 0.0f && eP < 0.0f);
      const bool satHigh = (uc >= 100.0f && eP > 0.0f);
      if (!satLow && !satHigh) iPress += PRESS_KP * DT / PRESS_TI_S * eP;
    } else {
      pressActive = false;
    }
  }
  valve = uc;
  relay = true;
}

void sensorFaults(uint32_t now) {
  if (m.qPress == Qual::BAD) {
    sensOkSince = 0;
    if (!sensBadSince) sensBadSince = now | 1;
    if (now - sensBadSince >= 200 && !(faults & fbit(FC_SENSOR_FAIL))) {
      char msg[80];
      snprintf(msg, sizeof msg, "pressure loop %.2f mA (valid %.1f..%.1f mA)", m.pressureMa,
               PRESS_MA_FAULT_LO, PRESS_MA_FAULT_HI);
      raiseFault(FC_SENSOR_FAIL, msg);
    }
  } else {
    sensBadSince = 0;
    if (faults & fbit(FC_SENSOR_FAIL)) {
      if (!sensOkSince) sensOkSince = now | 1;
      if (now - sensOkSince >= FAULT_CLEAR_MS) clearFault(FC_SENSOR_FAIL, "pressure loop back in range");
    }
  }
}

void processFaults(uint32_t now) {
  // NO_FLOW: valve > 60 % for 2 s with flow < 0.5 L/min (auto-clears).
  if (valve > NOFLOW_VALVE_PCT && m.flow < NOFLOW_FLOW_LPM) {
    noFlowOkSince = 0;
    if (!noFlowSince) noFlowSince = now | 1;
    if (now - noFlowSince >= NOFLOW_TIME_MS && !(faults & fbit(FC_NO_FLOW))) {
      char msg[80];
      snprintf(msg, sizeof msg, "valve %.0f %% but flow %.2f L/min for %d s", valve, m.flow,
               NOFLOW_TIME_MS / 1000);
      raiseFault(FC_NO_FLOW, msg);
    }
  } else {
    noFlowSince = 0;
    if (faults & fbit(FC_NO_FLOW)) {
      if (!noFlowOkSince) noFlowOkSince = now | 1;
      if (now - noFlowOkSince >= FAULT_CLEAR_MS) {
        char msg[64];
        snprintf(msg, sizeof msg, "flow %.2f L/min, valve %.0f %%", m.flow, valve);
        clearFault(FC_NO_FLOW, msg);
      }
    }
  }

  // OVERPRESSURE: p > p_max + 0.5 bar for 0.5 s => latched, SAFE (valve 0, shut-off closed).
  if (m.qPress != Qual::BAD && m.pressure > rec.p_max_bar + OVERP_MARGIN_BAR) {
    if (!overpSince) overpSince = now | 1;
    if (now - overpSince >= OVERP_TIME_MS && !(faults & fbit(FC_OVERPRESSURE))) {
      char msg[80];
      snprintf(msg, sizeof msg, "pressure %.2f bar > p_max %.2f + %.1f bar", m.pressure, rec.p_max_bar,
               OVERP_MARGIN_BAR);
      enterSafe("fault", FC_OVERPRESSURE, msg);
    }
  } else {
    overpSince = 0;
  }
}

void handleChips(uint32_t now) {
  if (m.chipsNew) {
    chipsTotal += m.chipsNew;
    if (hasPart) chipsPart += m.chipsNew;
    chipsPendingEvt += m.chipsNew;
  }
  if (chipsPendingEvt && now - lastChipEvtMs >= CHIP_EVENT_MIN_MS) {
    EventMsg e("CHIP_DETECTED");
    JsonObject d = e.data();
    d["count"] = chipsPendingEvt;
    d["chip_count"] = chipsPart;
    d["total"] = chipsTotal;
    if (hasPart) d["part_sn"] = partSn;
    else d["part_sn"] = nullptr;
    d["phase"] = phaseStr(phase);
    d["cutter_x_mm"] = r1(cutterX);
    d["turbidity_ntu"] = r1(m.turb);
    d["alarm"] = chipAlarm();
    e.send();
    chipsPendingEvt = 0;
    lastChipEvtMs = now;
  }
}

void driveOutputs(uint32_t now) {
  const bool blink = (now / 500) & 1;
  const bool slow = (now / 1000) & 1;
  const bool processFault = faults & (fbit(FC_NO_FLOW) | fbit(FC_SENSOR_FAIL));
  const bool warn = !g_mqttUp || chipAlarm() || m.qPress == Qual::UNCERTAIN || m.qTurb != Qual::GOOD;
  const bool red = mode == OpMode::SAFE || (processFault && blink);
  const bool amber = mode == OpMode::MANUAL || (warn && blink);
  const bool green = mode == OpMode::AUTO && (phase == Phase::MACHINING || slow);
  ioWriteOutputs(valve, relay, green, amber, red);
}

void publishSnapshot() {
  Snapshot s;
  s.tick = tick;
  s.mode = mode;
  s.phase = phase;
  s.estop = faults & fbit(FC_ESTOP);
  s.estopInput = estopInput;
  s.faults = faults | (g_mqttUp ? 0 : fbit(FC_COMMS_LOST));
  s.hasPart = hasPart;
  strlcpy(s.partSn, partSn, sizeof(s.partSn));
  s.cutterX = cutterX;
  s.cutterSrc = cutterSrc;
  s.flow = m.flow;
  s.flowSp = flowSp;
  s.pressure = m.pressure;
  s.valve = valve;
  s.relay = relay;
  s.manualPct = manualPct;
  s.turbidity = m.turb;
  s.chipCount = chipsPart;
  s.tempValid = m.tempValid;
  s.tempC = m.tempC;
  s.qFlow = (faults & fbit(FC_NO_FLOW)) ? Qual::UNCERTAIN : m.qFlow;
  s.qPress = m.qPress;
  s.qTurb = m.qTurb;
  s.hasLastRdev = hasLastRdev;
  s.lastRdev = lastRdev;
  s.recipe = rec;
  snapshotPut(s);
}

void step() {
  tick++;
  const uint32_t now = millis();
  bool extFresh = cutterExtSeen && (now - cutterExtMs) < CUTTER_EXT_TIMEOUT_MS;

#if SIM_SENSORS
  simStep(DT, valve, relay, phase == Phase::MACHINING, extFresh, m);
#else
  ioRead(m);
#endif

  Cmd c;
  while (xQueueReceive(g_cmdQueue, &c, 0) == pdTRUE) handleCmd(c);
  extFresh = cutterExtSeen && (millis() - cutterExtMs) < CUTTER_EXT_TIMEOUT_MS;

  // Cutter position: CUTTER cmd / HR6 if received in the last 2 s, else analog input (or sim).
  prevCutterX = cutterX;
  cutterX = extFresh ? cutterExt : m.cutterMm;
  cutterSrc = extFresh ? "ext" : (SIM_SENSORS ? "sim" : "adc");

  // E-stop NC loop: 2 consecutive open samples (40 ms) => SAFE. Leaving SAFE needs RESET.
  estopOpenCnt = m.estopOpen ? (uint8_t)(estopOpenCnt < 255 ? estopOpenCnt + 1 : 255) : 0;
  if (estopOpenCnt >= 2 && !estopInput) {
    estopInput = true;
    enterSafe("estop", FC_ESTOP, "E-stop loop open");
  } else if (!m.estopOpen && estopInput) {
    estopInput = false;
    LOGF("ctrl", "E-stop loop closed again - RESET required to leave SAFE");
  }

  // Clamp sensor, 100 ms debounce, edges drive the part cycle.
  if (!clampInit) {  // part already clamped at boot: no auto-start, just CLAMPED
    clampState = m.clamp;
    clampInit = true;
    if (clampState && phase == Phase::IDLE) phase = Phase::CLAMPED;
  } else if (m.clamp != clampState) {
    if (++clampCnt >= 5) {
      clampCnt = 0;
      clampState = m.clamp;
      LOGF("part", "clamp %s", clampState ? "ON" : "OFF");
      if (clampState) {
        if (phase == Phase::DRAIN) {
          startAfterDrain = true;  // part swapped during DRAIN: start it when DRAIN ends
        } else if (phase == Phase::IDLE) {
          if (AUTO_START_ON_CLAMP && mode != OpMode::SAFE) {
            char sn[32];
            makeAutoSerial(sn, sizeof sn);
            startPart(sn, "clamp");
          } else {
            phase = Phase::CLAMPED;
          }
        }
      } else {
        if (phase == Phase::CLAMPED) {
          phase = Phase::IDLE;
          hasPart = false;
        } else if (phase == Phase::MACHINING) {
          endPart(true, "UNCLAMPED");
        } else if (phase == Phase::DRAIN) {
          startAfterDrain = false;
          hasPart = false;  // drained part removed
        }
      }
    }
  } else {
    clampCnt = 0;
  }

  // End of part when the cutter passes x > 200 mm (after at least 1 s of machining).
  // The analog input tops out at exactly +200 mm (10 V), so from the ADC the end is detected at
  // CUTTER_END_X_ADC_MM; CUTTER / HR6 / sim positions use the contract's x > 200 mm.
  const float endX = extFresh || SIM_SENSORS ? CUTTER_END_X_MM : CUTTER_END_X_ADC_MM;
  if (phase == Phase::MACHINING && prevCutterX <= endX && cutterX > endX && now - partStartMs > 1000)
    endPart(false, nullptr);

  if (phase == Phase::DRAIN && now - drainStart >= DRAIN_TIME_MS) {
    phase = clampState ? Phase::CLAMPED : Phase::IDLE;
    if (phase == Phase::IDLE) hasPart = false;
    LOGF("part", "drain done -> %s", phaseStr(phase));
    if (startAfterDrain && clampState && AUTO_START_ON_CLAMP && mode != OpMode::SAFE) {
      char sn[32];
      makeAutoSerial(sn, sizeof sn);
      startPart(sn, "clamp");
    }
    startAfterDrain = false;
  }

  sensorFaults(now);
  runControl();
  processFaults(now);

  if (phase == Phase::MACHINING) {
    if (m.qPress != Qual::BAD && m.qFlow != Qual::BAD) {
      sumP += m.pressure;
      sumQ += m.flow;
      const double q2 = (double)m.flow * m.flow;
      sumPQ2 += m.pressure * q2;
      sumQ4 += q2 * q2;
      nSig++;
    } else {
      nSigBad++;
    }
    curveAdd(cutterX, m.flow, m.pressure);
  }

  handleChips(now);
  driveOutputs(now);
  publishSnapshot();
}

void controlTask(void*) {
  esp_task_wdt_add(nullptr);
  TickType_t last = xTaskGetTickCount();
  for (;;) {
    vTaskDelayUntil(&last, pdMS_TO_TICKS(CTRL_PERIOD_MS));
    step();
    esp_task_wdt_reset();
  }
}

}  // namespace

void controlBegin(const Recipe& r) {
  rec = r;
  if (!rec.has_q_cols)
    for (int k = 0; k < N_PORT_COLS; k++) rec.q_cols_lpm[k] = rec.q_port_lpm;
  if (const char* err = validateRecipe(rec)) {
    LOGF("ctrl", "stored recipe invalid (%s), using defaults", err);
    recipeDefaults(rec);
  }
#if SIM_SENSORS
  simBegin();
#else
  ioBeginSensors();
#endif
  publishSnapshot();
  xTaskCreatePinnedToCore(controlTask, "ctrl", 8192, nullptr, 10, nullptr, 1);
  LOGF("ctrl", "control task started (%d Hz), recipe %s", 1000 / CTRL_PERIOD_MS, rec.id);
}

// Shared types for all tasks (control, comms, modbus, console).
#pragma once
#include <Arduino.h>

enum class OpMode : uint8_t { AUTO = 0, MANUAL = 1, SAFE = 2 };
enum class Phase : uint8_t { IDLE = 0, CLAMPED, MACHINING, DRAIN };
enum class Qual : uint8_t { GOOD = 0, UNCERTAIN, BAD };

enum FaultCode : uint8_t {
  FC_OVERPRESSURE = 0,
  FC_NO_FLOW,
  FC_SENSOR_FAIL,
  FC_ESTOP,
  FC_COMMS_LOST,
  FC_COUNT
};

static constexpr int N_PORT_COLS = 4;
// Port columns of the 8 water ports (§1): x = -123, -41, 41, 123 mm.
static constexpr float PORT_COL_X[N_PORT_COLS] = {-123.0f, -41.0f, 41.0f, 123.0f};

// Recipe §4. POD: persisted as an NVS blob.
struct Recipe {
  char id[32];
  float q_base_lpm;
  float q_port_lpm;
  float p_max_bar;
  bool follow_cutter;
  float port_window_mm;
  float lead_mm;  // optional, default 0: window extended on the approach side (-X)
  float r_ref;
  float r_tol_pct;
  int32_t chip_alarm;
  bool has_q_cols;
  float q_cols_lpm[N_PORT_COLS];
};

enum RecipeField : uint16_t {
  RF_ID = 1u << 0,
  RF_Q_BASE = 1u << 1,
  RF_Q_PORT = 1u << 2,
  RF_P_MAX = 1u << 3,
  RF_FOLLOW = 1u << 4,
  RF_WINDOW = 1u << 5,
  RF_R_REF = 1u << 6,
  RF_R_TOL = 1u << 7,
  RF_CHIP_ALARM = 1u << 8,
  RF_Q_COLS = 1u << 9,
  RF_LEAD = 1u << 10,
};

enum class CmdType : uint8_t {
  SET_MODE,
  SET_RECIPE,
  VALVE,
  START_PART,
  END_PART,
  CUTTER,
  ESTOP,
  RESET,
  MB_HREG,  // Modbus holding-register write (HR1..5, HR8..11)
};

enum class CmdSrc : uint8_t { MQTT, MODBUS, CONSOLE };

// Command posted to the control task (by comms, modbus, console).
struct Cmd {
  CmdType type;
  CmdSrc src;
  bool wantAck;
  char id[48];
  OpMode mode;
  float value;
  uint16_t hreg;
  uint16_t hval;
  char part_sn[32];
  uint16_t recipeMask;
  Recipe recipe;
};

struct Ack {
  char id[48];
  bool ok;
  char msg[96];
};

// State published by the control task every tick (read by comms / modbus / console).
struct Snapshot {
  uint32_t tick;
  OpMode mode;
  Phase phase;
  bool estop;          // E-stop active (loop open or software ESTOP not yet RESET)
  bool estopInput;     // raw loop state: true = open
  uint8_t faults;      // bit per FaultCode
  bool hasPart;
  char partSn[32];
  float cutterX;
  const char* cutterSrc;  // "adc" | "ext" | "sim"
  float flow;
  float flowSp;
  float pressure;
  float valve;
  bool relay;
  float manualPct;
  float turbidity;
  uint32_t chipCount;  // this part
  bool tempValid;
  float tempC;
  Qual qFlow, qPress, qTurb;
  bool hasLastRdev;
  float lastRdev;
  Recipe recipe;
};

const char* modeStr(OpMode m);
const char* phaseStr(Phase p);
const char* qualStr(Qual q);
const char* faultStr(FaultCode f);
const char* srcStr(CmdSrc s);

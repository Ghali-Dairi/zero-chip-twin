#include "modbus_srv.h"

#include <ModbusIP_ESP8266.h>
#include <WiFi.h>

#include "config.h"
#include "shared.h"

// Holding registers (R/W)                         Input registers (R)
//  0 mode 0 AUTO 1 MANUAL 2 SAFE                   0 flow_lpm x100
//  1 manual valve % x10                            1 pressure_bar x100
//  2 q_base_lpm x100                               2 valve_pct x10
//  3 q_port_lpm x100                               3 turbidity_ntu x10
//  4 p_max_bar x100                                4 chip_count (this part)
//  5 port_window_mm                                5 bits: b0 MQTT b1 estop b2 fault b3 machining b4 sim
//  6 cutter_x_mm + 1000 (last master write)       6 heartbeat (1 s)
//  7 command 1 START 2 END 3 RESET 9 ESTOP         7 (last r_dev_pct + 1000) x10
//  8..11 q_cols_lpm[0..3] x100                     8 temp_c x10 (int16)
// 12 lead_mm

namespace {
ModbusIP mb;
constexpr uint16_t N_HREG = 13;
constexpr uint16_t N_IREG = 9;
uint16_t heartbeat = 0;
uint32_t lastBeat = 0;
uint32_t lastMirror = 0;
// HR6 holds what the master last wrote (0 = not fed). It is NOT refreshed with the live position,
// otherwise a master that reads and writes back its register block would freeze the cutter.
uint16_t hr6 = 0;

uint16_t u16(float v) {
  long r = lroundf(v);
  return (uint16_t)(r < 0 ? 0 : (r > 65535 ? 65535 : r));
}

Modbus::ResultCode onRaw(uint8_t* data, uint8_t len, void* custom) {
  (void)data;
  (void)len;
  auto* src = (Modbus::frame_arg_t*)custom;
  if (src->to_server && src->unitId != MODBUS_UNIT_ID && src->unitId != 255)
    return Modbus::EX_DEVICE_FAILED_TO_RESPOND;  // not for us: no reply
  return Modbus::EX_PASSTHROUGH;
}

Cmd baseCmd(CmdType t) {
  Cmd c;
  memset(&c, 0, sizeof(c));
  c.type = t;
  c.src = CmdSrc::MODBUS;
  c.wantAck = false;
  strlcpy(c.id, "modbus", sizeof(c.id));
  return c;
}

// Called by the library for every register written by a client.
uint16_t onSetHreg(TRegister* reg, uint16_t val) {
  const uint16_t a = reg->address.address;
  // PLCs often block-write HR0..11 every scan: an unchanged value is not a new command
  // (HR6 excepted: a stationary cutter keeps refreshing its position).
  if (a != 6 && a != 7 && val == reg->value) return val;
  bool post = true;
  Cmd c = baseCmd(CmdType::MB_HREG);
  switch (a) {
    case 0:
      if (val == 0 || val == 1) {
        c = baseCmd(CmdType::SET_MODE);
        c.mode = val == 0 ? OpMode::AUTO : OpMode::MANUAL;
      } else if (val == 2) {
        c = baseCmd(CmdType::ESTOP);
      } else {
        post = false;
      }
      break;
    case 6:
      hr6 = val;
      if (val == 0) {  // 0 (= -1000 mm) means "not fed by the PLC": keep the analog input
        post = false;
        break;
      }
      c = baseCmd(CmdType::CUTTER);
      c.value = (float)val - 1000.0f;
      break;
    case 7:
      if (val == 1) c = baseCmd(CmdType::START_PART);  // auto serial
      else if (val == 2) c = baseCmd(CmdType::END_PART);
      else if (val == 3) c = baseCmd(CmdType::RESET);
      else if (val == 9) c = baseCmd(CmdType::ESTOP);
      else post = false;
      break;
    default:  // 1..5, 8..12
      c.hreg = a;
      c.hval = val;
      break;
  }
  if (post && !postCmd(c)) LOGF("mb", "command queue full, HR%u write dropped", a);
  return val;  // HR7 is cleared by the next mirror pass (auto-clear)
}

void mirror() {
  Snapshot s;
  snapshotGet(s);
  mb.cbDisable();  // local writes must not re-trigger onSetHreg
  mb.Hreg(0, (uint16_t)s.mode);
  mb.Hreg(1, u16(s.manualPct * 10.0f));
  mb.Hreg(2, u16(s.recipe.q_base_lpm * 100.0f));
  mb.Hreg(3, u16(s.recipe.q_port_lpm * 100.0f));
  mb.Hreg(4, u16(s.recipe.p_max_bar * 100.0f));
  mb.Hreg(5, u16(s.recipe.port_window_mm));
  mb.Hreg(6, hr6);
  mb.Hreg(7, 0);
  for (int c = 0; c < N_PORT_COLS; c++) mb.Hreg(8 + c, u16(s.recipe.q_cols_lpm[c] * 100.0f));
  mb.Hreg(12, u16(s.recipe.lead_mm));

  mb.Ireg(0, u16(s.flow * 100.0f));
  mb.Ireg(1, u16(s.pressure * 100.0f));
  mb.Ireg(2, u16(s.valve * 10.0f));
  mb.Ireg(3, u16(s.turbidity * 10.0f));
  mb.Ireg(4, (uint16_t)(s.chipCount > 65535 ? 65535 : s.chipCount));
  const uint8_t processFaults = s.faults & ~(1u << FC_COMMS_LOST);
  uint16_t bits = 0;
  if (g_mqttUp) bits |= 1u << 0;
  if (s.estop) bits |= 1u << 1;
  if (processFaults) bits |= 1u << 2;
  if (s.phase == Phase::MACHINING) bits |= 1u << 3;
  if (SIM_SENSORS) bits |= 1u << 4;
  mb.Ireg(5, bits);
  mb.Ireg(6, heartbeat);
  mb.Ireg(7, u16(((s.hasLastRdev ? s.lastRdev : 0.0f) + 1000.0f) * 10.0f));
  mb.Ireg(8, s.tempValid ? (uint16_t)(int16_t)lroundf(s.tempC * 10.0f) : (uint16_t)(int16_t)-32768);
  mb.cbEnable();
}
}  // namespace

void modbusBegin() {
  mb.server(MODBUS_PORT);
  mb.addHreg(0, 0, N_HREG);
  mb.addIreg(0, 0, N_IREG);
  mb.onSetHreg(0, onSetHreg, N_HREG);
  mb.onRaw(onRaw);
  mirror();
  LOGF("mb", "Modbus TCP server on port %d, unit id %d", MODBUS_PORT, MODBUS_UNIT_ID);
}

void modbusService() {
  const uint32_t now = millis();
  if (now - lastBeat >= 1000) {
    lastBeat += 1000;
    if (now - lastBeat > 1000) lastBeat = now;
    heartbeat++;
  }
  mb.task();
  if (now - lastMirror >= 50) {
    lastMirror = now;
    mirror();
  }
}

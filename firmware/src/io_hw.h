// Field I/O: sensors (real hardware) and actuator outputs, plus the conversions
// shared with the SIM_SENSORS plant model (flowmeter averaging, 4-20 mA, turbidity).
#pragma once
#include "app_types.h"
#include "config.h"

// One measurement frame, produced every control tick (real hardware or sim).
struct Meas {
  float flow;          // L/min (moving average)
  Qual qFlow;
  float pressure;      // bar (filtered)
  float pressureMa;    // loop current, raw
  Qual qPress;
  float turb;          // NTU
  Qual qTurb;
  uint32_t chipsNew;   // chips detected since last tick
  bool estopOpen;      // NC loop open (debounce done by control)
  bool clamp;          // part clamped (raw)
  float cutterMm;      // cutter x from the analog input (or sim)
  bool tempValid;
  float tempC;
};

// Moving average of flowmeter pulses over FLOW_AVG_TICKS control ticks.
class FlowAverager {
 public:
  float push(uint32_t pulses) {
    sum_ -= buf_[idx_];
    buf_[idx_] = (uint16_t)pulses;
    sum_ += buf_[idx_];
    idx_ = (idx_ + 1) % FLOW_AVG_TICKS;
    const float window_s = FLOW_AVG_TICKS * (CTRL_PERIOD_MS / 1000.0f);
    return (float)sum_ / window_s / FLOW_K_HZ_PER_LPM;
  }

 private:
  uint16_t buf_[FLOW_AVG_TICKS] = {0};
  uint32_t sum_ = 0;
  uint8_t idx_ = 0;
};

// 4-20 mA -> bar + NAMUR NE43 quality (<3.6 / >21 mA = BAD).
void pressureFromMa(float ma, float& bar, Qual& q);
// DFRobot SEN0189 transfer curve (sensor-side volts) -> NTU + quality.
void turbFromVolts(float vSensor, float& ntu, Qual& q);

void ioBeginOutputs();
void ioWriteOutputs(float valvePct, bool relay, bool green, bool amber, bool red);

#if !SIM_SENSORS
void ioBeginSensors();
void ioRead(Meas& m);    // control task, every tick
void ioTempService();    // loop task (DS18B20, non-blocking)
#endif

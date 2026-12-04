// SIM_SENSORS=1: plausible plant model replacing every sensor read, so control,
// MQTT and Modbus run unchanged on a bare board.
#pragma once
#include "io_hw.h"

#if SIM_SENSORS
void simBegin();
// dt [s]; valve command [%]; shut-off relay; part in MACHINING; external cutter feed active.
void simStep(float dt, float valvePct, bool relayOn, bool machining, bool extCutter, Meas& m);
// Console "sim <ok|blocked|leak|nopump|overp|estop|random>"; writes a reply into msg.
void simCommand(const char* arg, char* msg, size_t n);
#endif

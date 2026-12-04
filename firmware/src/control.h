// 50 Hz control task: modes, flow PI + pressure override, faults, part cycle,
// hydraulic signature. Owns the recipe and all actuator outputs.
#pragma once
#include "app_types.h"

void controlBegin(const Recipe& r);  // starts the control task (core 1, high priority)

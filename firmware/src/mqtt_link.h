// MQTT link (comms task, core 0): status/LWT, telemetry, events (store-and-forward),
// command subscription + acks. Blocking network calls never touch the control loop.
#pragma once

void commsBegin();

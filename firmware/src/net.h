// Network abstraction: Wi-Fi STA (esp32dev) or LAN8720 Ethernet (esp32-poe-iso).
#pragma once
#include <Arduino.h>

void netBegin();                 // uses g_net (device id = hostname, Wi-Fi credentials)
void netService();               // comms task: Wi-Fi re-association watchdog, logs
bool netUp();                    // link up + IP address
void netIp(char* out, size_t n);
bool netRssi(int* rssi);         // false on Ethernet
const char* netKind();           // "wifi" | "eth"

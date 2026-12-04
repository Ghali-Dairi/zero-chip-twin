// NVS persistence (Preferences): recipe + network/broker settings survive reboot.
#pragma once
#include "app_types.h"
#include "shared.h"

void storageBegin();
void storageLoadNet(NetConfig& cfg);  // defaults from config.h if absent
bool storageSaveNet(const NetConfig& cfg);
void storageLoadRecipe(Recipe& r);    // defaults from config.h if absent
bool storageSaveRecipe(const Recipe& r);
void storageFactoryReset();
void recipeDefaults(Recipe& r);
// Called from loop(): writes the recipe ~2 s after the last change (flash wear).
void storageService();

#!/bin/sh
# Démarre le poste de démonstration : broker MQTT local + SCADA (IHM sur http://127.0.0.1:8095).
# Usage : ./start.sh            (appareil virtuel actif tant qu'aucun ESP32 réel n'est en ligne)
#         VDEV=off ./start.sh   (ESP32 réel uniquement)
cd "$(dirname "$0")/server" || exit 1
if ! pgrep -x mosquitto >/dev/null 2>&1; then
  MOSQ=$(command -v mosquitto || echo /opt/homebrew/sbin/mosquitto)
  "$MOSQ" -c ../deploy/mosquitto/dev.conf -d && echo "broker MQTT (banc d essai) démarré sur :1883"
fi
[ -d node_modules ] || npm ci
exec node src/index.js

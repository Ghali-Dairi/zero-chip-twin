#!/bin/sh
# Refait la vidéo de défense avec la voix neuronale locale (XTTS-v2, « Ana Florence ») : voix off → rendu → MP4 (~15 min).
set -e
cd "$(dirname "$0")"
curl -s -o /dev/null http://127.0.0.1:8780/stage/index.html || (python3 -m http.server 8780 --bind 127.0.0.1 >/dev/null 2>&1 &) ; sleep 1
node narrate_xtts.mjs
OUT=Bouclier2_defense.mp4 node render.mjs
cp build/narration.srt Bouclier2_defense.srt
echo "Vidéo : $(pwd)/Bouclier2_defense.mp4"

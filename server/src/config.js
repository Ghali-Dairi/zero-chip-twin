// Configuration : variables d'environnement, valeurs par défaut sûres pour un poste de démonstration.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..');
export const PROJECT = path.resolve(ROOT, '..');

const env = (k, d) => (process.env[k] ?? d);
const num = (k, d) => (process.env[k] !== undefined ? Number(process.env[k]) : d);
const bool = (k, d) => (process.env[k] !== undefined ? /^(1|true|yes|on)$/i.test(process.env[k]) : d);

export const config = {
  http: { host: env('HMI_HOST', '127.0.0.1'), port: num('HMI_PORT', 8095) },
  mqtt: {
    url: env('MQTT_URL', 'mqtt://127.0.0.1:1883'),
    username: env('MQTT_USER', undefined),
    password: env('MQTT_PASS', undefined),
    base: env('MQTT_BASE', 'uir/defi04/usinage/op20'),
  },
  // Appareil virtuel : même protocole que l'ESP32, pour tourner sans carte. "auto" = démarre, se met en veille si un vrai ESP32 est en ligne.
  virtualDevice: { mode: env('VDEV', 'auto'), id: env('VDEV_ID', 'vdev-bouclier-01'), cycleS: num('VDEV_CYCLE_S', 32) },
  historian: { file: env('HISTORIAN_DB', path.join(ROOT, 'data', 'historian.db')), retentionDays: num('HISTORIAN_DAYS', 30) },
  data: path.join(ROOT, 'data'),
  blender: {
    bin: env('BLENDER_BIN', '/Applications/Blender.app/Contents/MacOS/Blender'),
    dir: path.join(PROJECT, 'blender'),
  },
  ai: { model: env('CLAUDE_MODEL', 'claude-opus-5-5'), enabled: bool('AI_CLAUDE', true), voice: env('TTS_VOICE', 'Thomas'),
    // voix neuronale (la même que la vidéo) : interpréteur Python où coqui-tts est installé, et port du service local
    ttsPy: env('TTS_PY', '/private/tmp/claude-502/-Users-ghalidairi-48h-event-UIR/2f244c19-d818-421c-956a-20c2b4fda9b3/scratchpad/tts/bin/python'), ttsPort: Number(env('TTS_PORT', '8791')) },
  // Comptes de démonstration ; en production : HMI_USERS_FILE (JSON {login:{role, scrypt}}) ou SSO.
  usersFile: env('HMI_USERS_FILE', path.join(ROOT, 'data', 'users.json')),
  // Démonstration ouverte sur Internet (Tailscale Funnel) : commandes limitées à l'appareil virtuel, Blender limité
  publicDemo: bool('PUBLIC_DEMO', true),
  staleMs: 2000, offlineMs: 10000,
};

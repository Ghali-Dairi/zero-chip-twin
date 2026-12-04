"""Voix de l'assistant : la même que la vidéo (XTTS-v2, « Ana Florence »), chargée une fois et servie en local.
Usage : python xtts_server.py [port]   →   GET /say?text=...  renvoie un WAV 24 kHz ; GET /health"""
import sys, os, io, json, threading
os.environ['COQUI_TOS_AGREED'] = '1'
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs
import numpy as np, torch, soundfile as sf
from TTS.api import TTS
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8791
SPEAKER = os.environ.get('TTS_SPEAKER', 'Ana Florence')
torch.set_num_threads(max(2, (os.cpu_count() or 4) - 2))
tts = TTS('tts_models/multilingual/multi-dataset/xtts_v2').to('cpu')
lock = threading.Lock()

def trim(w, thr=0.012, pad=0.06):
    """Retire les silences de début et de fin : les phrases s'enchaînent sans longue pause."""
    idx = np.where(np.abs(w) > thr)[0]
    if not len(idx): return w
    a = max(0, idx[0] - int(0.02 * 24000)); b = min(len(w), idx[-1] + int(pad * 24000))
    w = w[a:b].copy(); n = min(len(w), 240); w[-n:] *= np.linspace(1, 0, n)
    return w

def synth(text):
    best = None
    for attempt in range(3):
        torch.manual_seed(1234 + attempt * 77 + len(text))
        # mêmes réglages que la voix off de la vidéo
        w = np.array(tts.tts(text=text, speaker=SPEAKER, language='fr', split_sentences=False,
                             temperature=0.8 if attempt == 0 else 0.65, speed=1.08, repetition_penalty=5.0), dtype=np.float32)
        w = trim(w); dur = len(w) / 24000; expected = 0.3 + 0.062 * len(text)
        # une durée très supérieure à l'attendu trahit une répétition ou un bafouillage ; trop courte, des mots avalés
        score = abs(dur - expected) / expected
        if best is None or score < best[0]: best = (score, w)
        if 0.55 * expected <= dur <= 1.55 * expected: break
    return best[1]

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        u = urlparse(self.path)
        if u.path == '/health':
            b = json.dumps({'ok': True, 'speaker': SPEAKER}).encode(); self.send_response(200); self.send_header('Content-Type', 'application/json'); self.end_headers(); self.wfile.write(b); return
        text = (parse_qs(u.query).get('text') or [''])[0].strip()[:300]
        if u.path != '/say' or not text: self.send_response(400); self.end_headers(); return
        try:
            with lock: w = synth(text)
            buf = io.BytesIO(); sf.write(buf, w, 24000, format='WAV', subtype='PCM_16'); b = buf.getvalue()
            self.send_response(200); self.send_header('Content-Type', 'audio/wav'); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)
        except Exception as e:
            self.send_response(500); self.end_headers(); self.wfile.write(str(e).encode())

srv = ThreadingHTTPServer(('127.0.0.1', PORT), H)
print('voix prête', flush=True)
srv.serve_forever()

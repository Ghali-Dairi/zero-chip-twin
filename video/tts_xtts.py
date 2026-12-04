"""Voix off neuronale locale (XTTS-v2, licence Coqui non commerciale). Usage : python tts_xtts.py manifest.json [speaker]
Chaque bloc est réécouté par reconnaissance vocale (Whisper) : s'il contient une répétition, un mot en trop ou en moins, il est régénéré."""
import sys, json, os, re, unicodedata, difflib
os.environ['COQUI_TOS_AGREED'] = '1'
import torch, soundfile as sf, numpy as np, whisper
from TTS.api import TTS
items = json.load(open(sys.argv[1])); speaker = sys.argv[2] if len(sys.argv) > 2 else 'Ana Florence'
tts = TTS('tts_models/multilingual/multi-dataset/xtts_v2').to('cpu')
asr = whisper.load_model('small')
norm = lambda s: re.sub(r"[^a-z0-9 ]", " ", unicodedata.normalize('NFD', s.lower()).encode('ascii', 'ignore').decode()).split()
def check(wav, text):
    w16 = np.interp(np.arange(0, len(wav), 1.5), np.arange(len(wav)), wav).astype(np.float32)
    heard = norm(asr.transcribe(w16, language='fr', fp16=False, condition_on_previous_text=False)['text']); want = norm(text)
    sim = difflib.SequenceMatcher(None, want, heard).ratio()
    return sim, len(heard) - len(want), ' '.join(heard)
def good(sim, extra, heard, text):
    digits = any(c.isdigit() for c in heard)                 # la transcription écrit les nombres en chiffres : moins de mots, c'est normal
    if 'deux-point-zéro' in text and '2 0' not in heard: return False
    if 'copeau' in text and not any(w in heard for w in ('copeau', 'copeaux', 'copot', 'copo', 'copots', 'copos')): return False
    return sim >= (0.6 if digits else 0.85) and -(6 if digits else 1) <= extra <= 1
bad = 0
for k, it in enumerate(items):
    text = it['text']; best = None
    for attempt in range(6):
        torch.manual_seed(1234 + attempt * 77 + k)
        wav = np.array(tts.tts(text=text, speaker=speaker, language='fr', split_sentences=False, temperature=0.8 if attempt < 3 else 0.65, speed=1.08, repetition_penalty=5.0), dtype=np.float32)
        sim, extra, heard = check(wav, text)
        score = sim - 0.05 * abs(extra)
        if best is None or score > best[0]: best = (score, wav, sim, extra, heard, attempt)
        if good(sim, extra, heard, text): break
    ok = good(best[2], best[3], best[4], text); bad += not ok
    sf.write(it['file'], best[1], 24000)
    print(f"{k+1}/{len(items)} {'OK ' if ok else 'À VÉRIFIER'} sim {best[2]:.2f} mots {best[3]:+d} essai {best[5]+1} · {text[:44]}" + ('' if ok else f"\n     entendu : {best[4]}"), flush=True)
print('blocs à vérifier :', bad)

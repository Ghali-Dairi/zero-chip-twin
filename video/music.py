"""Nappe musicale d'ambiance, composée procéduralement (aucun échantillon externe) : accords lents, basse douce, réverbération.
Usage : python music.py DUREE_S out.wav"""
import sys, numpy as np
from scipy.signal import fftconvolve, lfilter
from scipy.io import wavfile

SR = 48000
dur = float(sys.argv[1]); out = sys.argv[2]
n = int(dur * SR); t = np.arange(n) / SR
A4 = 440.0
note = lambda m: A4 * 2 ** ((m - 69) / 12)
# progression (MIDI) : Am(add9) – Fmaj7 – C(add9) – G6sus, 8 s par accord, voix médium et grave
chords = [[57, 64, 67, 71, 72], [53, 60, 64, 67, 69], [48, 55, 62, 64, 67], [55, 62, 64, 67, 71]]
bass = [45, 41, 48, 43]
seg = 8.0
L = np.zeros(n); R = np.zeros(n)
rng = np.random.default_rng(7)

def voice(freq, start, length, amp, pan):
    i0, i1 = int(start * SR), min(n, int((start + length + 3.0) * SR))
    if i0 >= n: return
    tt = np.arange(i1 - i0) / SR
    env = np.minimum(1, tt / 2.2) * np.where(tt < length, 1.0, np.exp(-(tt - length) / 1.1))   # attaque lente, extinction douce
    sig = np.zeros_like(tt)
    for k, a in [(1, 1.0), (2, 0.32), (3, 0.12), (4, 0.05)]:                                     # timbre « pad » chaud, peu d'harmoniques
        for det in (-0.06, 0.06):                                                               # léger désaccord = chorus
            sig += a * np.sin(2 * np.pi * freq * k * (1 + det / 100) * tt + rng.uniform(0, 6.28))
    sig *= env * amp * (1 + 0.08 * np.sin(2 * np.pi * 0.15 * tt))
    L[i0:i1] += sig * (1 - pan); R[i0:i1] += sig * (1 + pan)

i = 0; s = 0.0
while s < dur:
    ch = chords[i % 4]
    for j, m in enumerate(ch): voice(note(m), s, seg, 0.022, (j - 2) * 0.18)
    voice(note(bass[i % 4] - 12), s, seg, 0.05, 0.0)
    s += seg; i += 1

# filtre passe-bas doux (une coupure qui s'ouvre lentement au début)
def lowpass(x, fc):
    a = np.exp(-2 * np.pi * fc / SR); return lfilter([1 - a], [1, -a], x)
L = lowpass(L, 1800); R = lowpass(R, 1800)
# réverbération : réponse impulsionnelle de bruit décroissant (2,8 s)
ir_t = np.arange(int(2.8 * SR)) / SR
irL = rng.standard_normal(ir_t.size) * np.exp(-ir_t / 0.9); irR = rng.standard_normal(ir_t.size) * np.exp(-ir_t / 0.9)
irL /= np.abs(irL).sum() ** 0.5 * 30; irR /= np.abs(irR).sum() ** 0.5 * 30
L = 0.7 * L + fftconvolve(L, irL)[:n]; R = 0.7 * R + fftconvolve(R, irR)[:n]
# fondu d'entrée et de sortie
fade = np.minimum(1, t / 4.0) * np.minimum(1, (dur - t) / 5.0)
st = np.stack([L * fade, R * fade], 1)
st /= np.abs(st).max() + 1e-9; st *= 0.5
wavfile.write(out, SR, (st * 32767).astype(np.int16))
print('ok', out, f'{dur:.1f} s')

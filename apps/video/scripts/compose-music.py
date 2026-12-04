# /// script
# requires-python = ">=3.10"
# dependencies = [
#   "numpy==2.2.6",
#   "scipy==1.15.3",
# ]
# ///
"""Synthesize the music bed for the laqi intro video (apps/video).

Every sound is generated here with numpy and scipy: no samples, no AI model.
The RNG is seeded, so the same code writes the same WAV, byte for byte.

Usage:  python compose-music.py out.wav
Then loudness-normalise and encode with ffmpeg (see apps/video/README.md).

Tempo math
----------
96 BPM, 4/4: one beat is 0.625 s, one bar is 2.5 s, one 16th step is 0.15625 s.
The scene slots are 15 s, 12.5 s, 10 s and a closing scene, so their starts sit
on bar starts:

    diagram  0.0 s = bar 0      terminal 15.0 s = bar 6
    todo    27.5 s = bar 11     close    37.5 s = bar 15
    npx laqi card 47.5 s = bar 19 (the final chord)

The composition is 1507 frames at 30 fps = 50.2333 s.

Structure (the story the music follows)
---------------------------------------
- bars 0-3   diagram "before": a dark, filtered pad on tense chords, a sub
             heartbeat and soft ticks. No kick. A riser builds through bar 3.
- bar 4      10.0 s: laqi has just appeared, the beat comes in (lift).
- bar 6+     terminal and todo: steady groove, the arpeggio joins at the cut.
- 34.667 s   the todo response flips 200 -> 500: a short low dissonant hit,
             placed on the exact frame rather than on the grid.
- bars 15-18 close: the groove continues under the URL change.
- 43.7 s     laqi goes grey: drums, bass and arpeggio stop, and a low-pass
             sweep closes the whole mix down (laqi switching off).
- 47.5 s     the `npx laqi` card: the filter snaps open on a resolved C add9
             chord with bell notes, ringing out to the end.
"""

import sys
import wave

import numpy as np
from scipy.signal import butter, lfilter, sosfilt

SR = 48000
FPS = 30
FRAMES = 1507  # INTRO_FRAMES in src/LaqiIntro.tsx
DUR = FRAMES / FPS
BPM = 96
BEAT = 60 / BPM
BAR = 4 * BEAT
STEP = BAR / 16
N = int(round(DUR * SR))
rng = np.random.default_rng(7)

# Event times in seconds, from the frame constants in src/. Local frames are
# converted against the scene start.
CUTS = {  # scene starts and the final card; each should sit on a bar start
    "terminal": 15.0,
    "todo": 27.5,
    "close": 37.5,
    "npx laqi card": 37.5 + 300 / FPS,
}
LAQI_IN = 292 / FPS  # DiagramScene: laqi eases in
FLIP = 27.5 + 215 / FPS  # TodoScene FLIP_AT
INACTIVE = 37.5 + 186 / FPS  # CloseScene T.inactive[0]
SETTLE_END = 37.5 + 272 / FPS  # CloseScene T.settle[1]
FINAL = 37.5 + 300 / FPS  # CloseScene T.final
BEAT_IN_BAR = 4  # the groove enters on bar 4 (10.0 s)
GROOVE_FROM = BEAT_IN_BAR * BAR
FINAL_BAR = round(FINAL / BAR)


def mtof(m):
    return 440.0 * 2 ** ((m - 69) / 12)


def t_of(bar, step=0):
    return bar * BAR + step * STEP


def add(buf, sig, start, gain=1.0):
    i = int(round(start * SR))
    if i >= len(buf) or i < 0:
        return
    j = min(len(buf), i + len(sig))
    buf[i:j] += gain * sig[: j - i]


def filt(sig, kind, freq, order=2):
    sos = butter(order, freq, btype=kind, fs=SR, output="sos")
    return sosfilt(sos, sig)


def env(n, a, d, curve=1.0):
    t = np.arange(n) / SR
    e = np.minimum(1.0, t / max(a, 1e-4))
    return e * np.exp(-t / d) ** curve


def saw(freq, n, phase=0.0):
    t = np.arange(n) / SR
    return 2 * ((freq * t + phase) % 1.0) - 1


def square(freq, n, duty=0.5):
    t = np.arange(n) / SR
    return np.where((freq * t) % 1.0 < duty, 1.0, -1.0)


def tri(freq, n):
    return 2 * np.abs(saw(freq, n)) - 1


def sine(freq, n):
    return np.sin(2 * np.pi * freq * np.arange(n) / SR)


# ---------- instruments ----------
def kick():
    n = int(0.5 * SR)
    t = np.arange(n) / SR
    f = 46 + 90 * np.exp(-t / 0.04)
    ph = 2 * np.pi * np.cumsum(f) / SR
    body = np.sin(ph) * np.exp(-t / 0.24)
    click = filt(rng.standard_normal(n), "highpass", 2500) * np.exp(-t / 0.003) * 0.15
    return np.tanh(1.3 * (body + click)) * 0.9


def clap():
    n = int(0.3 * SR)
    t = np.arange(n) / SR
    noise = filt(rng.standard_normal(n), "bandpass", [900, 3800])
    e = np.zeros(n)
    for k, off in enumerate([0.0, 0.011]):
        i = int(off * SR)
        e[i:] += np.exp(-(t[: n - i]) / (0.009 if k < 1 else 0.09))
    return noise * e * 0.4


def hat():
    n = int(0.06 * SR)
    t = np.arange(n) / SR
    noise = filt(rng.standard_normal(n), "highpass", 8000)
    return noise * np.exp(-t / 0.012) * 0.16


def tick():
    """A soft dry click, the diagram's quiet pulse."""
    n = int(0.05 * SR)
    t = np.arange(n) / SR
    noise = filt(rng.standard_normal(n), "bandpass", [2500, 6000])
    return noise * np.exp(-t / 0.006) * 0.18


def crash():
    n = int(2.5 * SR)
    t = np.arange(n) / SR
    noise = filt(rng.standard_normal(n), "highpass", 4500)
    return noise * np.exp(-t / 0.6) * 0.1


def bass_note(m, length):
    n = int(length * SR)
    f = mtof(m)
    s = filt(0.7 * saw(f, n) + 0.3 * square(f * 0.5, n), "lowpass", 600)
    e = env(n, 0.004, length * 0.9)
    e[-200:] *= np.linspace(1, 0, 200)
    return np.tanh(1.2 * (0.45 * s + 0.75 * sine(f, n))) * e * 0.5


def stab(notes, length=0.2):
    n = int(length * SR)
    s = np.zeros(n)
    for m in notes:
        f = mtof(m)
        s += saw(f * 1.004, n) + saw(f * 0.996, n, 0.3)
    s = filt(s / len(notes), "lowpass", 2200)
    return s * env(n, 0.004, 0.08) * 0.26


def pad(notes, length, release=0.4):
    n = int(length * SR)
    s = np.zeros(n)
    for m in notes:
        f = mtof(m)
        for det, ph in [(1.006, 0.1), (0.994, 0.6), (1.0, 0.35)]:
            s += saw(f * det, n, ph)
    s = s / (len(notes) * 3)
    t = np.arange(n) / SR
    e = np.minimum(1, t / 0.4) * np.minimum(1, (length - t) / release).clip(0)
    return s * e


def pluck(m, length, gain=0.1):
    n = int(length * SR)
    f = mtof(m)
    s = 0.6 * tri(f, n) + 0.4 * square(f, n, 0.3)
    return filt(s, "lowpass", 3800) * env(n, 0.003, 0.09) * gain


def bell(m, length, gain=0.12):
    n = int(length * SR)
    f = mtof(m)
    s = sine(f, n) + 0.35 * sine(f * 2.01, n) + 0.15 * sine(f * 3.99, n)
    return s * env(n, 0.004, length * 0.4) * gain


def riser(length, gain=0.3):
    n = int(length * SR)
    t = np.arange(n) / SR
    lo = filt(rng.standard_normal(n), "bandpass", [300, 1200])
    hi = filt(rng.standard_normal(n), "bandpass", [2500, 9000])
    x = t / length
    return ((1 - x) * lo + x * hi) * (x**2) * gain


def dissonant_hit():
    """Low cluster (A, Bb, Eb) with a short noise thump: the 200 -> 500 flip."""
    n = int(1.4 * SR)
    t = np.arange(n) / SR
    s = np.zeros(n)
    for f, g in [(55.0, 1.0), (58.27, 0.9), (77.78, 0.7), (155.6, 0.25)]:
        fd = f * (1 + 0.5 * np.exp(-t / 0.05))
        s += g * np.sin(2 * np.pi * np.cumsum(fd) / SR)
    thump = filt(rng.standard_normal(n), "lowpass", 400) * np.exp(-t / 0.05)
    out = np.tanh(1.5 * (s * np.exp(-t / 0.45) + 0.8 * thump)) * 0.55
    out[-400:] *= np.linspace(1, 0, 400)
    return out


# ---------- song data ----------
CHORDS = {
    "Am": [57, 60, 64],
    "F": [53, 57, 60, 64],
    "C": [48, 55, 60, 64],
    "G": [55, 59, 62, 67],
    # tense colours for the diagram: Am with a b9, and a suspended E
    "Am_b9": [57, 58, 60, 64],
    "Esus": [52, 57, 59, 64],
    "Cadd9": [48, 55, 60, 64, 67, 74],
}
ROOT = {"Am": 45, "F": 41, "C": 48, "G": 43, "Am_b9": 45, "Esus": 40}
PROG = ["Am", "F", "C", "G"]
TENSE = ["Am", "F", "Am_b9", "Esus"]


def chord_at(bar):
    return TENSE[bar] if bar < BEAT_IN_BAR else PROG[(bar - BEAT_IN_BAR) % 4]


drums = np.zeros(N)
bass = np.zeros(N)
keys = np.zeros(N)
pads = np.zeros(N)
lead = np.zeros(N)
fx = np.zeros(N)
kick_times = []

K, CL, HT, TK, CR = kick(), clap(), hat(), tick(), crash()

# Diagram "before": pad only, a sub heartbeat on beat 1, ticks on beats 2 and 4.
for b in range(BEAT_IN_BAR):
    notes = CHORDS[chord_at(b)]
    add(pads, filt(pad(notes, BAR + 0.5), "lowpass", 650 + 250 * b), t_of(b), 0.45 + 0.1 * b)
    add(bass, bass_note(ROOT[chord_at(b)] - 12, BEAT * 1.6) * 0.9, t_of(b))
    if b >= 1:
        for s in (4, 12):
            add(drums, TK, t_of(b, s), 0.6 + 0.15 * b)
add(fx, riser(BAR * 1.0), GROOVE_FROM - BAR)
# laqi eases in a little before the lift: a soft rising pluck on its frame
add(lead, pluck(81, 0.5, 0.1), LAQI_IN)
add(lead, pluck(88, 0.6, 0.08), LAQI_IN + STEP * 2)

BASS_PAT = [(0, 0, 3), (4, 0, 1), (6, 12, 1), (8, 0, 3), (12, 7, 1), (14, 12, 1)]
ARP_PAT = [0, 2, 1, 3, 2, 1, 0, 2, 3, 1, 2, 0, 1, 2, 3, 2]

for b in range(BEAT_IN_BAR, FINAL_BAR):
    name = chord_at(b)
    arp = b >= 6
    for s in range(16):
        t = t_of(b, s)
        if t >= INACTIVE:
            break  # laqi is off: everything rhythmic stops
        if s % 4 == 0:
            add(drums, K, t, 0.85)
            kick_times.append(t)
        if s in (4, 12):
            add(drums, CL, t, 0.8)
        add(drums, HT, t, 1.0 if s % 2 else 0.55)
        if arp:
            tones = CHORDS[name]
            add(lead, pluck(tones[ARP_PAT[s] % len(tones)] + 12, STEP * 0.95), t)
    for s, off, ln in BASS_PAT:
        t = t_of(b, s)
        if t < INACTIVE:
            add(bass, bass_note(ROOT[name] + off, STEP * ln * 0.95), t)
    for s in (2, 10):
        t = t_of(b, s)
        if t < INACTIVE:
            add(keys, stab(CHORDS[name]), t)
    add(pads, pad(CHORDS[name], BAR + 0.3) * 0.5, t_of(b))

# Bars 18 and 19 after laqi greys out: a held G under the closing filter.
add(pads, pad(CHORDS["G"], FINAL - t_of(FINAL_BAR - 1) + 0.3, 0.5), t_of(FINAL_BAR - 1), 0.5)
add(bass, bass_note(ROOT["G"] - 12, FINAL - t_of(FINAL_BAR - 1) - 0.2) * 0.8, t_of(FINAL_BAR - 1))

# Lift and cut markers.
add(fx, CR, GROOVE_FROM, 1.0)
add(fx, CR, CUTS["terminal"], 0.7)
add(fx, riser(BEAT * 2, 0.22), FINAL - BEAT * 2)

# The 200 -> 500 flip, on its exact frame.
add(fx, dissonant_hit(), FLIP)

# The `npx laqi` card: a resolved chord ringing out to the end.
rest = DUR - FINAL
add(drums, K, FINAL, 0.9)
kick_times.append(FINAL)
add(fx, CR, FINAL, 1.2)
add(bass, bass_note(36, 2.2) * 1.2, FINAL)
add(pads, pad(CHORDS["Cadd9"], rest, 1.8), FINAL, 0.7)
add(keys, stab(CHORDS["Cadd9"][:4], 0.9) * 1.1, FINAL)
for k, m in enumerate([72, 76, 79, 84, 86, 79]):
    add(lead, bell(m, 2.4 - 0.2 * k), FINAL + k * BEAT * 0.5)

# ---------- mix ----------
side = np.ones(N)
for kt in kick_times:
    i = int(kt * SR)
    n = min(int(0.3 * SR), N - i)
    t = np.arange(n) / SR
    side[i : i + n] = np.minimum(side[i : i + n], 1 - 0.55 * np.exp(-t / 0.09))

pads = filt(pads, "lowpass", 2200) * side
bass = bass * (0.55 + 0.45 * side)
keys = keys * side


def comb(x, delay, g):
    d = int(delay * SR)
    a = np.zeros(d + 1)
    a[0], a[d] = 1, -g
    return lfilter([1], a, x)


def allpass(x, delay, g):
    d = int(delay * SR)
    b = np.zeros(d + 1)
    a = np.zeros(d + 1)
    b[0], b[d] = -g, 1
    a[0], a[d] = 1, -g
    return lfilter(b, a, x)


def reverb(x, offs):
    y = sum(comb(x, dl + offs, 0.82) for dl in (0.0297, 0.0371, 0.0411, 0.0437))
    y = allpass(allpass(y, 0.005, 0.7), 0.0017, 0.7)
    return filt(y, "lowpass", 5000) * 0.14


send = keys * 0.8 + pads * 0.6 + lead * 0.9 + drums * 0.05
rev_l, rev_r = reverb(send, 0.0), reverb(send, 0.0023)

dry_mid = drums * 0.8 + bass * 0.9 + fx * 0.8
left = dry_mid + keys * 1.0 + pads * 0.8 + lead * 0.6 + rev_l
right = dry_mid + keys * 0.85 + pads * 0.95 + lead * 1.0 + rev_r
st = np.stack([left, right], axis=0)


def sweep(x, cutoff):
    """Time-varying low-pass: blend pre-filtered copies along a log scale."""
    grid = np.geomspace(180, 18000, 16)
    copies = [filt(x, "lowpass", f, 2) for f in grid]
    pos = np.interp(np.log(cutoff), np.log(grid), np.arange(len(grid)))
    lo = np.floor(pos).astype(int).clip(0, len(grid) - 2)
    frac = pos - lo
    out = np.zeros_like(x)
    for k in range(len(grid) - 1):
        m = lo == k
        out[:, m] = copies[k][:, m] * (1 - frac[m]) + copies[k + 1][:, m] * frac[m]
    return out


# Cutoff curve: open, then closing from the "inactive" frame, then open again
# on the final card; the diagram opens up as the groove arrives.
tt = np.arange(N) / SR
cut = np.full(N, 18000.0)
cut = np.where(tt < GROOVE_FROM, 2500 + (9000 - 2500) * (tt / GROOVE_FROM) ** 2, cut)
x = np.clip((tt - INACTIVE) / (SETTLE_END + 0.4 - INACTIVE), 0, 1)
cut = np.where((tt >= INACTIVE) & (tt < FINAL), 18000 * (200 / 18000) ** x, cut)
cut = np.where(
    (tt >= FINAL - 0.04) & (tt < FINAL + 0.2),
    200 + (18000 - 200) * np.clip((tt - (FINAL - 0.04)) / 0.24, 0, 1),
    cut,
)
st = sweep(st, cut)
st = filt(st, "highpass", 30)
st = np.tanh(st / np.max(np.abs(st)) * 1.3) * 0.9
st = st.T

out = sys.argv[1]
with wave.open(out, "wb") as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes((st * 32767).astype("<i2").tobytes())

print(f"tempo {BPM} BPM, beat {BEAT * 1000:.1f} ms, bar {BAR * 1000:.1f} ms, step {STEP * 1000:.2f} ms")
print(f"wrote {out}, {st.shape[0] / SR:.3f} s ({FRAMES} frames at {FPS} fps = {DUR:.3f} s)")
for name, t in CUTS.items():
    bar = round(t / BAR)
    print(f"  {name:14s} {t:7.3f} s  nearest bar start {bar:2d} = {bar * BAR:7.3f} s  offset {1000 * (t - bar * BAR):+6.1f} ms")
print(f"  lift on bar {BEAT_IN_BAR} = {GROOVE_FROM:.3f} s; laqi appears at {LAQI_IN:.3f} s")

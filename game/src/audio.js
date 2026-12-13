// Procedural WebAudio sound for NEON CIRCUIT. No audio files: every
// blip is a short synth oscillator or noise burst shaped by an
// envelope — square-wave chirps for pickups, a zap for portals, an
// alarm sting for sentries — and the ambient music is a slow detuned
// synth pad, a mainframe hum that starts on first input, toggles with M.

let ctx = null;
let master = null;

export function ensureAudio() {
  if (ctx) {
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = 0.32;
  master.connect(ctx.destination);
  return ctx;
}

function tone(freq, dur, type, gain, slideTo, delay) {
  if (!ctx || !master) return;
  const t0 = ctx.currentTime + (delay || 0);
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type || 'sine';
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur);
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain || 0.5, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  osc.connect(g);
  g.connect(master);
  osc.start(t0);
  osc.stop(t0 + dur + 0.05);
}

function noiseBurst(dur, gain, filterFreq) {
  if (!ctx || !master) return;
  const t0 = ctx.currentTime;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = filterFreq || 900;
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain || 0.3, t0);
  g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  src.connect(filter);
  filter.connect(g);
  g.connect(master);
  src.start(t0);
}

// --- Ambient pad music -----------------------------------------------------
// A slow four-chord drift (Am – F – C – G) voiced as soft triangle pads.
// Each chord fades in over two seconds and out over the next; the loop
// schedules one chord at a time so stopping is clean.

const PAD_CHORDS = [
  [110.0, 164.8, 261.6, 329.6],
  [87.3, 130.8, 220.0, 349.2],
  [98.0, 196.0, 261.6, 392.0],
  [98.0, 146.8, 246.9, 392.0],
];
const PAD_CHORD_SECONDS = 5.2;

let musicOn = true;
let musicPlaying = false;
let musicTimer = null;
let chordIndex = 0;
let padVoices = [];

function playPadChord(freqs) {
  if (!ctx || !master) return;
  const t0 = ctx.currentTime;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(420, t0);
  filter.frequency.linearRampToValueAtTime(760, t0 + PAD_CHORD_SECONDS * 0.5);
  filter.frequency.linearRampToValueAtTime(420, t0 + PAD_CHORD_SECONDS);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, t0);
  gain.gain.linearRampToValueAtTime(0.055, t0 + 2.0);
  gain.gain.setValueAtTime(0.055, t0 + PAD_CHORD_SECONDS - 1.6);
  gain.gain.linearRampToValueAtTime(0, t0 + PAD_CHORD_SECONDS + 0.4);
  filter.connect(gain);
  gain.connect(master);
  for (const freq of freqs) {
    for (const detune of [-4, 4]) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      osc.detune.value = detune;
      osc.connect(filter);
      osc.start(t0);
      osc.stop(t0 + PAD_CHORD_SECONDS + 0.5);
      padVoices.push(osc);
    }
  }
}

function scheduleNextChord() {
  if (!musicPlaying) return;
  playPadChord(PAD_CHORDS[chordIndex % PAD_CHORDS.length]);
  chordIndex++;
  musicTimer = setTimeout(scheduleNextChord, PAD_CHORD_SECONDS * 1000);
}

export function startMusic() {
  if (!ctx || musicPlaying || !musicOn) return;
  musicPlaying = true;
  scheduleNextChord();
}

export function stopMusic() {
  musicPlaying = false;
  if (musicTimer) clearTimeout(musicTimer);
  musicTimer = null;
  for (const osc of padVoices) {
    try { osc.stop(); } catch { /* already stopped */ }
  }
  padVoices = [];
}

export function toggleMusic() {
  musicOn = !musicOn;
  if (musicOn) startMusic();
  else stopMusic();
  return musicOn;
}

export function musicEnabled() {
  return musicOn;
}

export const sfx = {
  step() {
    noiseBurst(0.05, 0.10, 700);
  },
  bump() {
    tone(110, 0.12, 'sine', 0.5, 60);
    noiseBurst(0.08, 0.22, 500);
  },
  shard() {
    tone(880, 0.1, 'square', 0.22);
    tone(1318, 0.16, 'square', 0.18, null, 0.05);
  },
  key() {
    tone(660, 0.1, 'triangle', 0.45);
    tone(990, 0.14, 'triangle', 0.4, null, 0.07);
    tone(1320, 0.2, 'triangle', 0.35, null, 0.14);
  },
  gate() {
    tone(180, 0.35, 'sawtooth', 0.18, 90);
    noiseBurst(0.3, 0.25, 400);
    tone(523, 0.25, 'sine', 0.3, null, 0.18);
  },
  locked() {
    tone(220, 0.1, 'square', 0.18, 180);
    tone(220, 0.1, 'square', 0.18, 180, 0.13);
  },
  win() {
    const notes = [523, 659, 784, 1046, 1318];
    notes.forEach((f, i) => tone(f, 0.32, 'triangle', 0.4, null, i * 0.09));
  },
  start() {
    tone(392, 0.12, 'triangle', 0.35);
    tone(587, 0.18, 'triangle', 0.35, null, 0.08);
  },
  charge() {
    tone(520, 0.1, 'sine', 0.35, 780);
    tone(1040, 0.16, 'sine', 0.28, null, 0.07);
    noiseBurst(0.12, 0.1, 1600);
  },
  pad() {
    noiseBurst(0.22, 0.2, 900);
    tone(440, 0.2, 'triangle', 0.3, 660, 0.04);
  },
  shield() {
    tone(740, 0.14, 'sine', 0.35);
    tone(1108, 0.22, 'sine', 0.3, null, 0.06);
  },
  shieldPop() {
    tone(900, 0.16, 'sine', 0.4, 240);
    noiseBurst(0.14, 0.25, 2000);
  },
  spike() {
    tone(300, 0.14, 'square', 0.3, 140);
    noiseBurst(0.1, 0.3, 1200);
  },
  hunterTouch() {
    tone(196, 0.4, 'sawtooth', 0.22, 65);
    noiseBurst(0.3, 0.2, 300);
  },
  droneNear() {
    tone(233, 0.25, 'sine', 0.16, 220);
  },
  laser() {
    noiseBurst(0.5, 0.16, 500);
    tone(174, 0.45, 'sine', 0.14, 130);
  },
  lowBattery() {
    tone(880, 0.09, 'sine', 0.2);
    tone(880, 0.09, 'sine', 0.2, null, 0.14);
  },
  portal() {
    tone(300, 0.22, 'sine', 0.35, 1400);
    tone(1500, 0.18, 'sine', 0.2, 500, 0.1);
    noiseBurst(0.16, 0.12, 2400);
  },
  sentryAlarm() {
    tone(1046, 0.09, 'square', 0.2);
    tone(1046, 0.09, 'square', 0.2, null, 0.11);
    tone(784, 0.14, 'square', 0.2, null, 0.22);
  },
  sentryCatch() {
    tone(220, 0.3, 'sawtooth', 0.2, 80);
    noiseBurst(0.2, 0.2, 900);
  },
  dash() {
    noiseBurst(0.14, 0.1, 3000);
    tone(600, 0.12, 'sine', 0.12, 900);
  },
  stamp() {
    tone(140, 0.18, 'sine', 0.55, 70);
    noiseBurst(0.12, 0.3, 700);
    tone(784, 0.25, 'triangle', 0.3, null, 0.1);
  },
};

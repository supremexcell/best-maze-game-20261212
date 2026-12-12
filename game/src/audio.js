// Procedural WebAudio sounds for Lantern Deep. No audio files: every blip is
// a short oscillator or noise burst shaped by an envelope.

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

export const sfx = {
  step() {
    noiseBurst(0.05, 0.10, 700);
  },
  bump() {
    tone(110, 0.12, 'sine', 0.5, 60);
    noiseBurst(0.08, 0.22, 500);
  },
  gem() {
    tone(880, 0.12, 'sine', 0.4);
    tone(1318, 0.18, 'sine', 0.35, null, 0.06);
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
};

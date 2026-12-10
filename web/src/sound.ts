// All sound is synthesized with the Web Audio API: no audio files.
// Sound effects + a looping lo-fi "chalkboard jazz" background track. Both can be muted (saved in localStorage).

let ctx: AudioContext | null = null;
let sfxBus: GainNode, musicBus: GainNode, noiseBuf: AudioBuffer;
export const prefs = {
  sfx: localStorage.getItem('so.sfx') !== '0',
  music: localStorage.getItem('so.music') !== '0',
};

function init() {
  if (ctx) return;
  ctx = new AudioContext();
  const master = ctx.createGain();
  master.gain.value = 0.9;
  const comp = ctx.createDynamicsCompressor();
  master.connect(comp).connect(ctx.destination);
  sfxBus = ctx.createGain();
  sfxBus.gain.value = prefs.sfx ? 1 : 0;
  sfxBus.connect(master);
  musicBus = ctx.createGain();
  musicBus.gain.value = prefs.music ? 0.55 : 0;
  musicBus.connect(master);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 1.5, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
}

/** Call from a user gesture (browsers block audio until then). */
export function unlock() {
  init();
  if (ctx!.state === 'suspended') ctx!.resume();
  if (prefs.music) startMusic();
}
document.addEventListener('pointerdown', unlock, { once: false, passive: true });
document.addEventListener('keydown', unlock, { passive: true });

export function setSfx(on: boolean) {
  prefs.sfx = on;
  localStorage.setItem('so.sfx', on ? '1' : '0');
  if (ctx) sfxBus.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, 0.05);
}
export function setMusic(on: boolean) {
  prefs.music = on;
  localStorage.setItem('so.music', on ? '1' : '0');
  init();
  musicBus.gain.setTargetAtTime(on ? 0.55 : 0, ctx!.currentTime, 0.3);
  if (on) startMusic();
}

// ------------------------------------------------------------------ building blocks
type Osc = OscillatorType;
function tone(freq: number, dur: number, opts: { type?: Osc; vol?: number; at?: number; to?: number; attack?: number; bus?: AudioNode; lp?: number; detune?: number } = {}) {
  if (!ctx) return;
  const t = ctx.currentTime + (opts.at ?? 0);
  const o = ctx.createOscillator();
  o.type = opts.type ?? 'sine';
  o.frequency.setValueAtTime(freq, t);
  if (opts.detune) o.detune.value = opts.detune;
  if (opts.to) o.frequency.exponentialRampToValueAtTime(opts.to, t + dur);
  const g = ctx.createGain();
  const v = opts.vol ?? 0.2, a = opts.attack ?? 0.005;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(v, t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  let node: AudioNode = o;
  if (opts.lp) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = opts.lp; node.connect(f); node = f; }
  node.connect(g).connect(opts.bus ?? sfxBus);
  o.start(t);
  o.stop(t + dur + 0.05);
}

function noise(dur: number, opts: { vol?: number; at?: number; freq?: number; type?: BiquadFilterType; q?: number; sweepTo?: number; bus?: AudioNode } = {}) {
  if (!ctx) return;
  const t = ctx.currentTime + (opts.at ?? 0);
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = opts.type ?? 'bandpass';
  f.frequency.setValueAtTime(opts.freq ?? 2000, t);
  if (opts.sweepTo) f.frequency.exponentialRampToValueAtTime(opts.sweepTo, t + dur);
  f.Q.value = opts.q ?? 1;
  const g = ctx.createGain();
  g.gain.setValueAtTime(opts.vol ?? 0.2, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f).connect(g).connect(opts.bus ?? sfxBus);
  s.start(t, Math.random() * 0.5);
  s.stop(t + dur + 0.05);
}

const N = (semi: number) => 440 * Math.pow(2, (semi - 69) / 12); // MIDI note -> Hz

// ------------------------------------------------------------------ sound effects
export const sfx = {
  click() { noise(0.03, { freq: 3500, vol: 0.12, q: 3 }); tone(900, 0.04, { type: 'triangle', vol: 0.05 }); },
  /** one rattle of dice in a cup; call repeatedly while rolling */
  rattle() {
    for (let i = 0; i < 3; i++) noise(0.035, { at: i * 0.045 + Math.random() * 0.02, freq: 2500 + Math.random() * 2500, q: 6, vol: 0.18 });
  },
  diceLand() {
    noise(0.09, { freq: 400, type: 'lowpass', vol: 0.5 });
    tone(140, 0.12, { vol: 0.25, to: 70 });
    noise(0.05, { at: 0.09, freq: 3200, q: 5, vol: 0.15 });
    noise(0.07, { at: 0.13, freq: 350, type: 'lowpass', vol: 0.35 });
    noise(0.04, { at: 0.2, freq: 2800, q: 5, vol: 0.1 });
  },
  hop(step = 0) { tone(N(72 + (step % 8) * 2), 0.09, { type: 'triangle', vol: 0.12, to: N(76 + (step % 8) * 2) }); noise(0.03, { freq: 1800, q: 2, vol: 0.05 }); },
  coin() { tone(N(83), 0.08, { type: 'square', vol: 0.06, lp: 4000 }); tone(N(88), 0.35, { type: 'square', vol: 0.06, at: 0.075, lp: 4000 }); },
  pay() { tone(N(76), 0.12, { type: 'triangle', vol: 0.12 }); tone(N(71), 0.12, { type: 'triangle', vol: 0.12, at: 0.1 }); tone(N(64), 0.25, { type: 'triangle', vol: 0.12, at: 0.2 }); },
  buy() {
    noise(0.06, { freq: 5000, q: 2, vol: 0.2 });
    tone(N(84), 0.7, { vol: 0.12 }); tone(N(91), 0.7, { vol: 0.08, at: 0.02 });
    [72, 76, 79, 84].forEach((n, i) => tone(N(n), 0.25, { type: 'triangle', vol: 0.12, at: 0.08 + i * 0.07 }));
  },
  takeover() {
    [48, 55, 60, 64].forEach(n => tone(N(n), 0.9, { type: 'sawtooth', vol: 0.07, attack: 0.08, lp: 1400 }));
    [72, 76, 79, 84, 88].forEach((n, i) => tone(N(n), 0.3, { type: 'square', vol: 0.05, at: 0.25 + i * 0.07, lp: 3000 }));
  },
  card() { noise(0.18, { freq: 800, sweepTo: 5000, q: 1.5, vol: 0.25 }); },
  good() { [72, 76, 79, 84].forEach((n, i) => tone(N(n), 0.3, { type: 'triangle', vol: 0.14, at: i * 0.09 })); tone(N(96), 0.5, { vol: 0.05, at: 0.36 }); },
  bad() { [67, 66, 65, 63].forEach((n, i) => tone(N(n - 12), i === 3 ? 0.6 : 0.22, { type: 'sawtooth', vol: 0.08, at: i * 0.2, lp: 900 })); },
  tick() { noise(0.02, { freq: 4000, q: 8, vol: 0.2 }); tone(1600, 0.02, { type: 'square', vol: 0.02 }); },
  whoosh() { noise(0.6, { freq: 300, sweepTo: 3500, q: 2, vol: 0.3 }); tone(N(60), 0.6, { type: 'triangle', vol: 0.06, to: N(84) }); },
  bell() { [0, 0.25].forEach(at => { tone(N(88), 0.8, { vol: 0.1, at }); tone(N(100), 0.5, { vol: 0.04, at }); }); },
  bust() { [60, 55, 51, 48].forEach((n, i) => tone(N(n), 0.35, { type: 'triangle', vol: 0.15, at: i * 0.18, to: N(n - 1) })); },
  notify() { tone(N(79), 0.15, { vol: 0.1 }); tone(N(84), 0.4, { vol: 0.1, at: 0.12 }); setTimeout(() => sfx.coin(), 200); },
  chalk() { noise(0.12, { freq: 6000, q: 0.8, vol: 0.06, sweepTo: 3000 }); },
};

/** Wheel: ticks that slow down over `ms`, like a real spinning wheel. */
export function wheelTicks(ms: number) {
  if (!ctx) return;
  let t = 0, gap = 0.04;
  while (t < ms / 1000) {
    const at = t;
    setTimeout(() => sfx.tick(), at * 1000);
    t += gap;
    gap *= 1.09;
  }
}

// ------------------------------------------------------------------ music
// 84 BPM jazzy lo-fi loop: soft electric-piano chords, round bass, brushed hats, gentle kick, and a
// pentatonic melody that improvises a little each bar.
let musicOn = false;
let nextStep = 0, step = 0, timer: number | undefined;
const BPM = 84, STEP = 60 / BPM / 2; // eighth notes
const CHORDS = [
  [53, 57, 60, 64], // Fmaj7
  [52, 55, 59, 62], // Em7
  [50, 53, 57, 60], // Dm7
  [48, 52, 55, 59], // Cmaj7
  [53, 57, 60, 64], // Fmaj7
  [52, 55, 59, 62], // Em7
  [50, 53, 57, 60], // Dm7
  [55, 59, 62, 65], // G7
];
const SCALE = [72, 74, 76, 79, 81, 84, 86]; // C major pentatonic-ish

function startMusic() {
  if (!ctx || musicOn) return;
  musicOn = true;
  nextStep = ctx.currentTime + 0.1;
  timer = window.setInterval(schedule, 60);
}

function schedule() {
  if (!ctx) return;
  if (!prefs.music) { musicOn = false; clearInterval(timer); return; }
  while (nextStep < ctx.currentTime + 0.25) {
    playStep(step, nextStep - ctx.currentTime);
    nextStep += STEP * (step % 2 === 0 ? 1.12 : 0.88); // swing
    step = (step + 1) % 64;
  }
}

function playStep(s: number, at: number) {
  const bar = Math.floor(s / 8), beat = s % 8;
  const chord = CHORDS[bar];
  const bus = musicBus;
  if (beat === 0) chord.forEach((n, i) => { tone(N(n), 2.6, { type: 'triangle', vol: 0.035, at: at + i * 0.012, attack: 0.04, lp: 1800, bus }); tone(N(n + 12), 1.2, { vol: 0.012, at, bus }); });
  if (beat === 5) chord.slice(1).forEach(n => tone(N(n), 0.6, { type: 'triangle', vol: 0.02, at, attack: 0.02, lp: 1500, bus }));
  if (beat === 0 || beat === 4) tone(N(chord[0] - 24), 0.5, { vol: 0.11, at, attack: 0.01, bus });
  if (beat === 6) tone(N(chord[2] - 24), 0.25, { vol: 0.07, at, bus });
  if (beat === 0 || beat === 5) { tone(90, 0.18, { vol: 0.12, at, to: 45, bus }); }
  if (beat === 2 || beat === 6) noise(0.12, { freq: 1800, q: 0.7, vol: 0.035, at, bus }); // brush snare
  noise(0.03, { freq: 8000, type: 'highpass', vol: beat % 2 ? 0.012 : 0.02, at, bus }); // hats
  if (bar % 2 === 1 && Math.random() < 0.45 && beat !== 7) {
    const n = SCALE[Math.floor(Math.random() * SCALE.length)];
    tone(N(n), 0.35, { type: 'sine', vol: 0.03, at, bus });
    tone(N(n + 12), 0.2, { type: 'sine', vol: 0.008, at, bus });
  }
}

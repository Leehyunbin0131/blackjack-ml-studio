// Synthesized Web Audio cues (blueprint §5 cue map). One lazily created AudioContext, master gain 0.5.
export type Cue =
  | "deal" | "flip" | "chip" | "chips_stack" | "shuffle" | "win" | "blackjack"
  | "push" | "lose" | "bust" | "click" | "streak";

const MUTE_KEY = "bj_muted";

function readMuted(): boolean {
  try { return localStorage.getItem(MUTE_KEY) === "1"; } catch { return false; }
}

class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private listeners = new Set<(m: boolean) => void>();
  muted = readMuted();

  private ensure(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    this.ctx = new Ctor();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.5;
    this.master.connect(this.ctx.destination);
    const len = this.ctx.sampleRate;
    this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return this.ctx;
  }

  /** Call from a user gesture to unlock audio. */
  unlock() {
    const c = this.ensure();
    if (c && c.state === "suspended") void c.resume();
  }

  setMuted(m: boolean) {
    this.muted = m;
    try { localStorage.setItem(MUTE_KEY, m ? "1" : "0"); } catch { /* storage blocked */ }
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.5, this.ctx.currentTime, 0.02);
    this.listeners.forEach((l) => l(m));
  }

  subscribe(l: (m: boolean) => void) {
    this.listeners.add(l);
    return () => { this.listeners.delete(l); };
  }

  play(cue: Cue, delaySec = 0) {
    if (this.muted) return;
    const c = this.ensure();
    if (!c || !this.master) return;
    if (c.state === "suspended") void c.resume();
    const t = c.currentTime + Math.max(0, delaySec) + 0.01;
    switch (cue) {
      case "deal": this.noise(t, 0.06, 2500, 1.2, 0.9); break;
      case "flip":
        this.noise(t, 0.025, 3200, 2, 0.7);
        this.noise(t + 0.04, 0.025, 3200, 2, 0.7);
        this.tone(t + 0.02, 900, 0.06, "sine", 0.25);
        break;
      case "chip": this.chip(t, 1); break;
      case "chips_stack": for (let i = 0; i < 3; i++) this.chip(t + i * 0.045, 0.92 + Math.random() * 0.16); break;
      case "shuffle": this.shuffle(t); break;
      case "win": [523.25, 659.25, 783.99].forEach((f, i) => this.tone(t + i * 0.09, f, 0.22, "triangle", 0.35)); break;
      case "blackjack":
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(t + i * 0.09, f, 0.3, "triangle", 0.38));
        this.shimmer(t + 0.36);
        break;
      case "push": this.tone(t, 440, 0.14, "sine", 0.3); this.tone(t + 0.18, 440, 0.14, "sine", 0.3); break;
      case "lose": [392, 311.13, 261.63].forEach((f, i) => this.tone(t + i * 0.14, f, 0.22, "sawtooth", 0.18, 1200)); break;
      case "bust": this.thud(t); this.noise(t + 0.05, 0.18, 600, 0.7, 0.35); break;
      case "click": this.tone(t, 1000, 0.015, "square", 0.12); break;
      case "streak": this.sweep(t); break;
    }
  }

  private env(g: GainNode, t: number, peak: number, dur: number) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  }

  private noise(t: number, dur: number, freq: number, q: number, peak: number) {
    const c = this.ctx!;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = c.createBiquadFilter();
    bp.type = "bandpass"; bp.frequency.value = freq; bp.Q.value = q;
    const g = c.createGain();
    this.env(g, t, peak, dur);
    src.connect(bp).connect(g).connect(this.master!);
    src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.02);
  }

  private tone(t: number, f: number, dur: number, type: OscillatorType, peak: number, lowpass?: number) {
    const c = this.ctx!;
    const o = c.createOscillator();
    o.type = type; o.frequency.value = f;
    const g = c.createGain();
    this.env(g, t, peak, dur);
    let node: AudioNode = o;
    if (lowpass) {
      const lp = c.createBiquadFilter();
      lp.type = "lowpass"; lp.frequency.value = lowpass;
      node = node.connect(lp);
    }
    node.connect(g).connect(this.master!);
    o.start(t); o.stop(t + dur + 0.05);
  }

  private chip(t: number, k: number) {
    this.tone(t, 2800 * k, 0.12, "sine", 0.22);
    this.tone(t, 4100 * k, 0.1, "sine", 0.14);
  }

  private shuffle(t: number) {
    const c = this.ctx!;
    const src = c.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = c.createBiquadFilter();
    bp.type = "bandpass"; bp.frequency.value = 1800; bp.Q.value = 1.4;
    const lfo = c.createOscillator();
    lfo.frequency.value = 22;
    const lfoGain = c.createGain();
    lfoGain.gain.value = 900;
    lfo.connect(lfoGain).connect(bp.frequency);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.05);
    g.gain.setValueAtTime(0.5, t + 0.55);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.7);
    src.connect(bp).connect(g).connect(this.master!);
    src.start(t); src.stop(t + 0.72);
    lfo.start(t); lfo.stop(t + 0.72);
  }

  private shimmer(t: number) {
    const c = this.ctx!;
    [1046.5, 1318.5, 1568].forEach((f, i) => {
      [-6, 6].forEach((det) => {
        const o = c.createOscillator();
        o.type = "sine"; o.frequency.value = f; o.detune.value = det;
        const vib = c.createOscillator(); vib.frequency.value = 6;
        const vg = c.createGain(); vg.gain.value = 8;
        vib.connect(vg).connect(o.frequency);
        const g = c.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.06, t + 0.05 + i * 0.04);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
        o.connect(g).connect(this.master!);
        o.start(t); o.stop(t + 1.25); vib.start(t); vib.stop(t + 1.25);
      });
    });
  }

  private thud(t: number) {
    const c = this.ctx!;
    const o = c.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(110, t);
    o.frequency.exponentialRampToValueAtTime(40, t + 0.3);
    const g = c.createGain();
    this.env(g, t, 0.8, 0.35);
    o.connect(g).connect(this.master!);
    o.start(t); o.stop(t + 0.4);
  }

  private sweep(t: number) {
    const c = this.ctx!;
    const o = c.createOscillator();
    o.type = "triangle";
    o.frequency.setValueAtTime(600, t);
    o.frequency.exponentialRampToValueAtTime(1800, t + 0.25);
    const g = c.createGain();
    this.env(g, t, 0.3, 0.3);
    o.connect(g).connect(this.master!);
    o.start(t); o.stop(t + 0.32);
  }
}

export const audio = new AudioEngine();

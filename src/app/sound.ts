import { EVENT_STRIDE, Ev } from '../sim/engine';

/** Every sound is made on the spot: no audio files. */
export class Sound {
  muted = localStorage.getItem('bastion.muted') === '1';
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private film: MediaStreamAudioDestinationNode | null = null;
  private wet: GainNode | null = null;
  private raining = false;
  private readonly lastAt = new Map<string, number>();

  /** Browsers only allow sound after a click or a key. */
  wake() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      const limit = this.ctx.createDynamicsCompressor();
      limit.connect(this.ctx.destination);
      this.film = this.ctx.createMediaStreamDestination();
      limit.connect(this.film);
      this.out = this.ctx.createGain();
      this.out.gain.value = this.muted ? 0 : 0.5;
      this.out.connect(limit);
      this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const f = this.ctx.createBiquadFilter();
      f.type = 'highpass';
      f.frequency.value = 1500;
      this.wet = this.ctx.createGain();
      this.wet.gain.value = this.raining ? 0.035 : 0;
      src.connect(f).connect(this.wet).connect(this.out);
      src.start();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  rain(on: boolean) {
    this.raining = on;
    if (this.wet && this.ctx) this.wet.gain.setTargetAtTime(on ? 0.035 : 0, this.ctx.currentTime, 0.4);
  }

  /** The sound for a video. */
  track(): MediaStreamTrack | null {
    return this.film?.stream.getAudioTracks()[0] ?? null;
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    localStorage.setItem('bastion.muted', muted ? '1' : '0');
    if (this.out) this.out.gain.value = muted ? 0 : 0.5;
  }

  /** False when this sound played too recently: 200 bows make one volley, not 200. */
  private ready(name: string, wait: number) {
    if (!this.ctx || this.muted) return false;
    const now = this.ctx.currentTime;
    if (now - (this.lastAt.get(name) ?? -9) < wait) return false;
    this.lastAt.set(name, now);
    return true;
  }

  private hiss(freq: number, q: number, volume: number, seconds: number, to = freq, type: BiquadFilterType = 'bandpass') {
    const { ctx, out, noise } = this;
    if (!ctx || !out || !noise) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noise;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + seconds);
    const g = ctx.createGain();
    g.gain.setValueAtTime(volume, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    src.connect(f).connect(g).connect(out);
    src.start(t, Math.random() * 0.5);
    src.stop(t + seconds);
  }

  private tone(freq: number, to: number, volume: number, seconds: number, type: OscillatorType = 'sine', delay = 0) {
    const { ctx, out } = this;
    if (!ctx || !out) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + seconds);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(volume, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + seconds + 0.02);
  }

  hear(events: Float32Array) {
    if (!this.ctx || this.muted) return;
    for (let k = 0; k < events.length; k += EVENT_STRIDE) this.play(events[k] as Ev, events[k + 3]);
  }

  private play(kind: Ev, size: number) {
    switch (kind) {
      case Ev.Volley:
        if (this.ready('volley', 0.09)) this.hiss(2600, 1.2, 0.05, 0.22, 1100);
        break;
      case Ev.Bolt:
        if (this.ready('bolt', 0.12)) {
          this.tone(180, 70, 0.16, 0.14, 'triangle');
          this.hiss(1700, 2, 0.08, 0.16, 700);
        }
        break;
      case Ev.Catapult:
        if (this.ready('catapult', 0.15)) this.tone(130, 50, 0.22, 0.24, 'triangle');
        break;
      case Ev.Trebuchet:
        this.tone(90, 34, 0.3, 0.5, 'triangle');
        this.hiss(500, 0.8, 0.1, 0.6, 180);
        break;
      case Ev.Stone:
        if (this.ready('stone', 0.08)) {
          this.hiss(700, 0.7, 0.2 * size, 0.28, 120, 'lowpass');
          this.tone(95, 40, 0.18 * size, 0.2);
        }
        break;
      case Ev.Boulder:
        this.hiss(900, 0.5, 0.5, 0.7, 60, 'lowpass');
        this.tone(70, 26, 0.6, 0.6);
        break;
      case Ev.Destroyed:
        if (this.ready('crumble', 0.12)) this.hiss(420 + 120 * size, 0.6, 0.26, 0.75, 70, 'lowpass');
        break;
      case Ev.Breach:
        if (this.ready('breach', 3)) {
          this.tone(233, 220, 0.2, 0.55, 'sawtooth');
          this.tone(311, 294, 0.16, 0.8, 'sawtooth', 0.28);
        }
        break;
      case Ev.Fire:
      case Ev.Pour:
        if (this.ready('fire', 0.2)) this.hiss(900, 0.6, 0.2, 0.9, 260);
        break;
      case Ev.Blast:
        this.hiss(1400, 0.4, 0.7, 0.9, 50, 'lowpass');
        this.tone(110, 24, 0.7, 0.7);
        break;
      case Ev.Clash:
        if (this.ready('clash', 0.07)) this.hiss(3200 + Math.random() * 2600, 9, 0.07, 0.09);
        break;
      case Ev.Built:
      case Ev.Latched:
        if (this.ready('wood', 0.2)) this.tone(210, 120, 0.18, 0.12, 'square');
        break;
      case Ev.Drowned:
        if (this.ready('splash', 0.25)) this.hiss(1300, 0.8, 0.14, 0.45, 300);
        break;
    }
  }

  place() {
    if (this.ready('place', 0.04)) this.tone(320, 240, 0.09, 0.07, 'triangle');
  }

  horn() {
    if (!this.ready('horn', 1)) return;
    this.tone(147, 147, 0.2, 0.9, 'sawtooth');
    this.tone(220, 220, 0.18, 1.2, 'sawtooth', 0.35);
  }

  ending(good: boolean) {
    const notes = good ? [262, 330, 392, 523] : [262, 233, 196, 147];
    notes.forEach((n, i) => this.tone(n, n, 0.18, 0.5, 'triangle', i * 0.17));
  }
}

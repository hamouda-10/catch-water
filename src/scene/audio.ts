import type { SoundLayer } from '../data/players';

interface LayerNode {
  gain: GainNode;
  lfoGain?: GainNode;
  target: number;
}

export class AmbientSoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private masterGain: GainNode | null = null;
  private layers: Record<string, LayerNode> = {};
  private enabled = false;
  private rain = false;
  private night = 0;
  private pondness = 0;
  private activeLayer: SoundLayer | null = null;
  private chirpTimer: number | null = null;
  private cricketOsc1: OscillatorNode | null = null;
  private cricketOsc2: OscillatorNode | null = null;
  private disposed = false;

  private ensureContext(): AudioContext | null {
    if (this.disposed) return null;
    if (this.ctx) return this.ctx;
    const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return null;

    const ctx = new AudioCtor();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = 0.0001;
    master.connect(ctx.destination);
    this.masterGain = master;

    // 5-second stereo white noise buffer — sole source for ambient layers
    const length = ctx.sampleRate * 5;
    const buf = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
    }
    this.noiseBuffer = buf;

    const makeFilteredNoise = (
      name: string,
      type: BiquadFilterType,
      freq: number,
      q: number,
      lfoRate: number,
      lfoDepth: number,
    ) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = freq;
      filter.Q.value = q;

      const gain = ctx.createGain();
      gain.gain.value = 0;

      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = lfoRate;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = lfoDepth;
      lfo.connect(lfoGain);
      lfoGain.connect(gain.gain);
      lfo.start();

      src.connect(filter);
      filter.connect(gain);
      gain.connect(master);
      src.start(Math.random() * 4);

      this.layers[name] = { gain, lfoGain, target: 0 };
    };

    makeFilteredNoise('water', 'lowpass', 420, 0.8, 0.17, 0.015);
    makeFilteredNoise('rainPond', 'highpass', 1800, 0.7, 0.23, 0.018);
    makeFilteredNoise('rain', 'bandpass', 2600, 1.1, 0.31, 0.015);
    makeFilteredNoise('stream', 'bandpass', 900, 0.9, 0.19, 0.02);
    makeFilteredNoise('leaves', 'bandpass', 3400, 1.4, 0.14, 0.018);
    makeFilteredNoise('wind', 'bandpass', 380, 1.2, 0.11, 0.022);
    makeFilteredNoise('cicadas', 'bandpass', 4800, 3.0, 16.0, 0.01);

    // Purr layer: noise under 260 Hz chopped at 25 Hz
    {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 260;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const chop = ctx.createOscillator();
      chop.frequency.value = 25;
      const chopGain = ctx.createGain();
      chopGain.gain.value = 0.03;
      chop.connect(chopGain);
      chopGain.connect(gain.gain);
      chop.start();
      src.connect(filter);
      filter.connect(gain);
      gain.connect(master);
      src.start();
      this.layers['purr'] = { gain, target: 0 };
    }

    // Night crickets: two sine tones chopped at 15 and 38 Hz
    {
      const cg = ctx.createGain();
      cg.gain.value = 0;
      const o1 = ctx.createOscillator();
      o1.type = 'sine';
      o1.frequency.value = 4300;
      const o2 = ctx.createOscillator();
      o2.type = 'sine';
      o2.frequency.value = 5600;
      const g1 = ctx.createGain();
      const g2 = ctx.createGain();
      g1.gain.value = 0.015;
      g2.gain.value = 0.01;
      const c1 = ctx.createOscillator();
      c1.frequency.value = 15;
      const c1g = ctx.createGain();
      c1g.gain.value = 0.012;
      c1.connect(c1g).connect(g1.gain);
      const c2 = ctx.createOscillator();
      c2.frequency.value = 38;
      const c2g = ctx.createGain();
      c2g.gain.value = 0.008;
      c2.connect(c2g).connect(g2.gain);
      o1.connect(g1).connect(cg);
      o2.connect(g2).connect(cg);
      cg.connect(master);
      o1.start();
      o2.start();
      c1.start();
      c2.start();
      this.cricketOsc1 = o1;
      this.cricketOsc2 = o2;
      this.layers['crickets'] = { gain: cg, target: 0 };
    }

    this.scheduleBirdChirp();
    return ctx;
  }

  private scheduleBirdChirp() {
    if (this.disposed) return;
    const delay = 850 + Math.random() * 1450;
    this.chirpTimer = window.setTimeout(() => {
      if (this.enabled && this.ctx && this.masterGain && this.ctx.state === 'running') {
        const birdWeight =
          this.activeLayer === 'birds' ? 1.0 : this.activeLayer ? 0.12 : this.pondness * (1 - this.night * 0.85);
        if (birdWeight > 0.18 && Math.random() < birdWeight * 0.72) {
          this.playChirp(birdWeight);
        }
      }
      this.scheduleBirdChirp();
    }, delay);
  }

  private playChirp(volumeScale: number) {
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master) return;
    const notes = 1 + Math.floor(Math.random() * 3);
    let t = ctx.currentTime + 0.01;
    for (let i = 0; i < notes; i++) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const baseFreq = 2100 + Math.random() * 1600;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseFreq, t);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * (1.18 + Math.random() * 0.25), t + 0.065);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.022 * volumeScale, t + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
      osc.connect(gain).connect(master);
      osc.start(t);
      osc.stop(t + 0.1);
      t += 0.09 + Math.random() * 0.05;
    }
  }

  setEnabled(next: boolean) {
    this.enabled = next;
    if (next) {
      const ctx = this.ensureContext();
      if (ctx && ctx.state === 'suspended') {
        void ctx.resume();
      }
      if (this.masterGain && ctx) {
        this.masterGain.gain.cancelScheduledValues(ctx.currentTime);
        this.masterGain.gain.setTargetAtTime(0.85, ctx.currentTime, 0.25);
      }
      this.updateMix();
    } else if (this.masterGain && this.ctx) {
      this.masterGain.gain.cancelScheduledValues(this.ctx.currentTime);
      this.masterGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.18);
    }
  }

  setState(rain: boolean, night: number, pondness: number, activeLayer: SoundLayer | null) {
    this.rain = rain;
    this.night = night;
    this.pondness = pondness;
    this.activeLayer = activeLayer;
    if (this.enabled) {
      this.updateMix();
    }
  }

  private updateMix() {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const focused = this.activeLayer !== null;
    const pondBase = focused ? 0.18 : 0.35 + this.pondness * 0.65;

    const setLayer = (name: string, target: number) => {
      const node = this.layers[name];
      if (!node) return;
      node.target = target;
      node.gain.gain.setTargetAtTime(target, now, 0.35);
    };

    setLayer('water', 0.14 * pondBase);
    setLayer('rainPond', this.rain ? 0.13 * pondBase : 0);
    setLayer('crickets', this.night * 0.35 * pondBase);
    setLayer('rain', this.activeLayer === 'rain' ? 0.14 : 0);
    setLayer('stream', this.activeLayer === 'stream' ? 0.13 : 0);
    setLayer('leaves', this.activeLayer === 'leaves' ? 0.11 : 0);
    setLayer('wind', this.activeLayer === 'wind' ? 0.13 : 0);
    setLayer('purr', this.activeLayer === 'purr' ? 0.08 : 0);
    setLayer('cicadas', this.activeLayer === 'cicadas' ? 0.07 : 0);
  }

  playPlop(pitch = 1) {
    if (!this.enabled) return;
    const ctx = this.ctx;
    const master = this.masterGain;
    if (!ctx || !master || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const startF = (180 + Math.random() * 55) * pitch;
    osc.frequency.setValueAtTime(startF, now);
    osc.frequency.exponentialRampToValueAtTime(startF * 2.55, now + 0.095);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    osc.connect(gain).connect(master);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  playWhoosh(intensity = 1) {
    if (!this.enabled) return;
    const ctx = this.ctx;
    const master = this.masterGain;
    const buf = this.noiseBuffer;
    if (!ctx || !master || !buf || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.6;
    filter.frequency.setValueAtTime(340, now);
    filter.frequency.exponentialRampToValueAtTime(1650, now + 0.18);
    filter.frequency.exponentialRampToValueAtTime(420, now + 0.42);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.09 * intensity, now + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.44);
    src.connect(filter).connect(gain).connect(master);
    src.start(now);
    src.stop(now + 0.45);
  }

  dispose() {
    this.disposed = true;
    if (this.chirpTimer !== null) {
      window.clearTimeout(this.chirpTimer);
      this.chirpTimer = null;
    }
    try {
      this.cricketOsc1?.stop();
      this.cricketOsc2?.stop();
    } catch {
      // Ignore
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}

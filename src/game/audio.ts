import type { SurfaceType, VehiclePhysicsConfig } from './types';

/**
 * Procedural Web Audio synthesizer for Battle Drive:
 * - RPM-reactive engine oscillator stack
 * - Surface-aware drift tire screech / gravel slide
 * - Collision crunch, takedown impact, supply drop plane hum & pickup chord
 */
export class GameAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private driftGain: GainNode | null = null;
  private driftFilter: BiquadFilterNode | null = null;
  private planeGain: GainNode | null = null;
  private planeOsc: OscillatorNode | null = null;
  private muted = false;
  private initialized = false;
  private noiseBuffer: AudioBuffer | null = null;

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.36;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Engine synth
      const engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 320;
      engineFilter.Q.value = 3.2;

      const engineGain = ctx.createGain();
      engineGain.gain.value = 0;

      const osc1 = ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.value = 55;

      const osc2 = ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = 110;

      const osc2Gain = ctx.createGain();
      osc2Gain.gain.value = 0.45;

      osc1.connect(engineFilter);
      osc2.connect(osc2Gain);
      osc2Gain.connect(engineFilter);
      engineFilter.connect(engineGain);
      engineGain.connect(master);

      osc1.start();
      osc2.start();

      this.engineOsc1 = osc1;
      this.engineOsc2 = osc2;
      this.engineFilter = engineFilter;
      this.engineGain = engineGain;

      // Shared white noise buffer for tires, gravel, explosions
      const sampleRate = ctx.sampleRate;
      const bufferLen = sampleRate * 2;
      const noiseBuf = ctx.createBuffer(1, bufferLen, sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < bufferLen; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = noiseBuf;

      // Continuous drift/skid noise
      const driftSrc = ctx.createBufferSource();
      driftSrc.buffer = noiseBuf;
      driftSrc.loop = true;

      const driftFilter = ctx.createBiquadFilter();
      driftFilter.type = 'bandpass';
      driftFilter.frequency.value = 1100;
      driftFilter.Q.value = 2.8;

      const driftGain = ctx.createGain();
      driftGain.gain.value = 0;

      driftSrc.connect(driftFilter);
      driftFilter.connect(driftGain);
      driftGain.connect(master);
      driftSrc.start();

      this.driftFilter = driftFilter;
      this.driftGain = driftGain;

      // Cargo plane prop hum
      const planeOsc = ctx.createOscillator();
      planeOsc.type = 'sawtooth';
      planeOsc.frequency.value = 64;
      const planeFilter = ctx.createBiquadFilter();
      planeFilter.type = 'lowpass';
      planeFilter.frequency.value = 180;
      const planeGain = ctx.createGain();
      planeGain.gain.value = 0;
      planeOsc.connect(planeFilter);
      planeFilter.connect(planeGain);
      planeGain.connect(master);
      planeOsc.start();

      this.planeOsc = planeOsc;
      this.planeGain = planeGain;

      this.initialized = true;
    } catch {
      // Audio unavailable in headless / restricted environments
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.36, this.ctx.currentTime, 0.04);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public updateVehicleAudio(
    active: boolean,
    rpmRatio: number,
    throttle: number,
    driftIntensity: number,
    surface: SurfaceType,
    physics: VehiclePhysicsConfig,
    planeProximity: number,
  ): void {
    if (!this.initialized || !this.ctx || !this.engineGain || !this.engineOsc1 || !this.engineOsc2 || !this.engineFilter || !this.driftGain || !this.driftFilter || !this.planeGain || !this.planeOsc) {
      return;
    }
    const now = this.ctx.currentTime;
    if (!active) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.08);
      this.driftGain.gain.setTargetAtTime(0, now, 0.06);
      this.planeGain.gain.setTargetAtTime(0, now, 0.1);
      return;
    }

    const r = Math.max(0, Math.min(1.15, rpmRatio));
    const freq = physics.engineBaseFreq + (physics.engineTopFreq - physics.engineBaseFreq) * r;
    this.engineOsc1.type = physics.engineWave;
    this.engineOsc1.frequency.setTargetAtTime(freq, now, 0.035);
    this.engineOsc2.frequency.setTargetAtTime(freq * 1.98, now, 0.035);
    this.engineFilter.frequency.setTargetAtTime(220 + r * 780 + throttle * 260, now, 0.04);
    const eVol = 0.075 + throttle * 0.085 + r * 0.055;
    this.engineGain.gain.setTargetAtTime(eVol, now, 0.04);

    // Drift & slide audio differs by asphalt screech vs loose gravel/sand/dirt
    const isAsphalt = surface === 'asphalt';
    const isLoose = surface === 'gravel' || surface === 'sand';
    const dTargetFreq = isAsphalt
      ? 1250 + driftIntensity * 380
      : isLoose
        ? 560 + driftIntensity * 240
        : 420 + driftIntensity * 180;
    const dTargetQ = isAsphalt ? 4.2 : isLoose ? 1.5 : 1.1;
    const dVol = Math.min(0.24, driftIntensity * (isAsphalt ? 0.19 : 0.22));
    this.driftFilter.frequency.setTargetAtTime(dTargetFreq, now, 0.05);
    this.driftFilter.Q.setTargetAtTime(dTargetQ, now, 0.05);
    this.driftGain.gain.setTargetAtTime(dVol, now, 0.04);

    // Cargo plane flyover
    const pVol = Math.max(0, Math.min(0.11, planeProximity * 0.11));
    this.planeOsc.frequency.setTargetAtTime(58 + planeProximity * 14, now, 0.1);
    this.planeGain.gain.setTargetAtTime(pVol, now, 0.12);
  }

  public playImpact(strength: number): void {
    if (!this.initialized || !this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const s = Math.max(0.15, Math.min(1, strength));

    // Low crunch thump
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(110 + s * 40, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + 0.18);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.32 * s, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.24);

    // Metallic burst noise
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(800 + s * 700, now);
    filter.Q.value = 1.6;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.24 * s, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    src.connect(filter);
    filter.connect(ng);
    ng.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.18);
  }

  public playTakedown(): void {
    if (!this.initialized || !this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    this.playImpact(1.0);
    const now = this.ctx.currentTime;

    // Punchy reward power chord
    const notes = [196, 293.66, 392];
    notes.forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now + idx * 0.03);
      osc.frequency.exponentialRampToValueAtTime(f * 1.04, now + 0.34);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.14, now + idx * 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now + idx * 0.03);
      osc.stop(now + 0.42);
    });
  }

  public playSupplyPickup(): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      const t = now + idx * 0.065;
      osc.frequency.setValueAtTime(f, t);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.18, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.46);
    });
  }

  public playBankDrift(combo: number): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const base = 340 + Math.min(8, combo) * 45;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 1.35, now + 0.14);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  public playCoinPickup(streak = 1, bonus = false): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const pitchBoost = Math.min(10, Math.max(0, streak - 1)) * 42;
    const f1 = (bonus ? 740 : 660) + pitchBoost;
    const f2 = f1 * (bonus ? 1.5 : 1.26);

    [f1, f2].forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      osc.type = bonus ? 'triangle' : 'sine';
      const t = now + idx * 0.045;
      osc.frequency.setValueAtTime(freq, t);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(bonus ? 0.16 : 0.12, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.19);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.21);
    });
  }

  public playRewardClaim(): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const chord = [587.33, 739.99, 880, 1174.66];
    chord.forEach((f, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      const t = now + idx * 0.06;
      osc.frequency.setValueAtTime(f, t);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.15, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.38);
    });
  }

  public playClick(): void {
    if (!this.initialized || !this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(280, now + 0.045);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.08, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  public dispose(): void {
    try {
      this.engineOsc1?.stop();
      this.engineOsc2?.stop();
      this.planeOsc?.stop();
      void this.ctx?.close();
    } catch {
      // ignore
    }
    this.initialized = false;
    this.ctx = null;
  }
}

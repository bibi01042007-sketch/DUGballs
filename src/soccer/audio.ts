export class StadiumAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private musicTimer: number | null = null;
  private musicStep = 0;

  public muted = false;
  public musicEnabled = true;

  public unlock(): void {
    this.ensureContext();
    if (this.musicEnabled && !this.muted && this.musicTimer === null) {
      this.startMusicLoop();
    }
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(mute ? 0 : 0.9, this.ctx.currentTime, 0.02);
    }
    if (mute) {
      this.stopMusicLoop();
    } else if (this.musicEnabled && this.ctx) {
      this.startMusicLoop();
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public toggleMusic(): boolean {
    this.musicEnabled = !this.musicEnabled;
    if (this.musicEnabled && !this.muted) {
      this.ensureContext();
      this.startMusicLoop();
    } else {
      this.stopMusicLoop();
    }
    return this.musicEnabled;
  }

  private ensureContext(): AudioContext | null {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.9;
      this.masterGain.connect(this.ctx.destination);

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.85;
      this.sfxGain.connect(this.masterGain);

      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = 0.16;
      this.musicGain.connect(this.masterGain);

      this.buildNoiseBuffers();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private buildNoiseBuffers(): void {
    if (!this.ctx) return;
    const sr = this.ctx.sampleRate;
    const len = sr * 2;
    this.noiseBuffer = this.ctx.createBuffer(1, len, sr);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    this.pinkNoiseBuffer = this.ctx.createBuffer(1, len, sr);
    const pink = this.pinkNoiseBuffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      pink[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.045;
      b6 = white * 0.115926;
    }
  }

  /** Punchy leather football kick thump */
  public playKick(power = 0.65, isPowerShot = false): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const p = Math.max(0.25, Math.min(1.2, power));

    // Sub-bass leather body thump
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isPowerShot ? 165 : 135, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + (isPowerShot ? 0.17 : 0.11));
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime((isPowerShot ? 0.55 : 0.35) * p, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (isPowerShot ? 0.19 : 0.12));
    osc.connect(gain).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.21);

    // Crisp cleat-to-ball slap
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(isPowerShot ? 1600 : 1200, now);
      filter.Q.setValueAtTime(1.4, now);
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.001, now);
      nGain.gain.linearRampToValueAtTime((isPowerShot ? 0.28 : 0.16) * p, now + 0.004);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
      src.connect(filter).connect(nGain).connect(this.sfxGain);
      src.start(now, Math.random() * 0.4, 0.065);
    }

    // Power-shot whoosh shimmer
    if (isPowerShot) {
      const shimmer = ctx.createOscillator();
      const sGain = ctx.createGain();
      shimmer.type = 'triangle';
      shimmer.frequency.setValueAtTime(420, now);
      shimmer.frequency.exponentialRampToValueAtTime(980, now + 0.14);
      sGain.gain.setValueAtTime(0.001, now);
      sGain.gain.linearRampToValueAtTime(0.11, now + 0.02);
      sGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      shimmer.connect(sGain).connect(this.sfxGain);
      shimmer.start(now);
      shimmer.stop(now + 0.2);
    }
  }

  /** Soft turf bounce */
  public playBounce(intensity = 0.7): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.075);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14 * Math.min(1, intensity), now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
    osc.connect(gain).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  /** Metallic goalpost / crossbar clang */
  public playPostClang(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const freqs = [440, 812, 1340];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.22 / (idx + 1), now + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.48 - idx * 0.08);
      osc.connect(gain).connect(this.sfxGain!);
      osc.start(now);
      osc.stop(now + 0.5);
    });
  }

  /** Net ripple swish */
  public playNetSwish(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain || !this.pinkNoiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.pinkNoiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1600, now);
    filter.frequency.exponentialRampToValueAtTime(650, now + 0.25);
    filter.Q.setValueAtTime(1.2, now);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.26, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    src.connect(filter).connect(gain).connect(this.sfxGain);
    src.start(now, Math.random() * 0.4, 0.3);
  }

  /** Referee trill whistle: 'short' (kickoff) | 'double' (halftime) | 'long' (fulltime) */
  public playWhistle(kind: 'short' | 'double' | 'long' = 'short'): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;

    const triggerBlast = (start: number, dur: number) => {
      const carrier = ctx.createOscillator();
      const harmonic = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      const env = ctx.createGain();

      carrier.type = 'sine';
      carrier.frequency.setValueAtTime(2820, start);
      harmonic.type = 'triangle';
      harmonic.frequency.setValueAtTime(3040, start);

      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(34, start);
      lfoGain.gain.setValueAtTime(115, start);
      lfo.connect(lfoGain).connect(carrier.frequency);

      env.gain.setValueAtTime(0.001, start);
      env.gain.linearRampToValueAtTime(0.14, start + 0.02);
      env.gain.setValueAtTime(0.13, start + dur - 0.04);
      env.gain.exponentialRampToValueAtTime(0.001, start + dur);

      carrier.connect(env);
      harmonic.connect(env);
      env.connect(this.sfxGain!);

      carrier.start(start);
      harmonic.start(start);
      lfo.start(start);
      carrier.stop(start + dur + 0.02);
      harmonic.stop(start + dur + 0.02);
      lfo.stop(start + dur + 0.02);
    };

    if (kind === 'short') {
      triggerBlast(now, 0.28);
    } else if (kind === 'double') {
      triggerBlast(now, 0.18);
      triggerBlast(now + 0.24, 0.32);
    } else {
      triggerBlast(now, 0.22);
      triggerBlast(now + 0.28, 0.22);
      triggerBlast(now + 0.56, 0.62);
    }
  }

  /** Stadium crowd roar + celebratory chord for goals, or gasp for saves */
  public playCrowd(kind: 'goal' | 'save' | 'cheer' = 'goal'): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain || !this.pinkNoiseBuffer) return;
    const now = ctx.currentTime;

    const dur = kind === 'goal' ? 2.4 : kind === 'cheer' ? 1.2 : 0.75;
    const src = ctx.createBufferSource();
    src.buffer = this.pinkNoiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(kind === 'save' ? 2.0 : 0.9, now);
    filter.frequency.setValueAtTime(kind === 'save' ? 880 : 620, now);
    filter.frequency.exponentialRampToValueAtTime(kind === 'save' ? 420 : 1450, now + dur * 0.35);
    filter.frequency.exponentialRampToValueAtTime(700, now + dur);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(kind === 'goal' ? 0.34 : 0.18, now + 0.14);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(filter).connect(gain).connect(this.sfxGain);
    src.start(now, 0, dur + 0.05);

    if (kind === 'goal') {
      // Celebratory stadium brass fanfare arpeggio
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((freq, idx) => {
        const t = now + idx * 0.085;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sawtooth';
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(2100, t);
        osc.frequency.setValueAtTime(freq, t);
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.09, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
        osc.connect(lp).connect(g).connect(this.sfxGain!);
        osc.start(t);
        osc.stop(t + 0.58);
      });
    }
  }

  public playUiClick(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.exponentialRampToValueAtTime(920, now + 0.045);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.09, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(g).connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  /** Lightweight upbeat arcade football bass & synth pulse */
  private startMusicLoop(): void {
    if (this.musicTimer !== null) return;
    const bassLine = [130.81, 130.81, 164.81, 196.0, 146.83, 146.83, 174.61, 196.0];
    const leadLine = [523.25, 0, 659.25, 587.33, 523.25, 0, 392.0, 440.0];

    this.musicTimer = window.setInterval(() => {
      if (this.muted || !this.musicEnabled || !this.ctx || !this.musicGain) return;
      if (this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      const idx = this.musicStep % bassLine.length;
      this.musicStep++;

      // Warm bass pluck
      const bass = this.ctx.createOscillator();
      const bGain = this.ctx.createGain();
      bass.type = 'triangle';
      bass.frequency.setValueAtTime(bassLine[idx], now);
      bGain.gain.setValueAtTime(0.001, now);
      bGain.gain.linearRampToValueAtTime(0.32, now + 0.015);
      bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.21);
      bass.connect(bGain).connect(this.musicGain);
      bass.start(now);
      bass.stop(now + 0.22);

      // Bright arcade synth chord stab on offbeats
      const leadFreq = leadLine[idx];
      if (leadFreq > 0) {
        const lead = this.ctx.createOscillator();
        const lGain = this.ctx.createGain();
        lead.type = 'sine';
        lead.frequency.setValueAtTime(leadFreq, now);
        lGain.gain.setValueAtTime(0.001, now);
        lGain.gain.linearRampToValueAtTime(0.16, now + 0.012);
        lGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
        lead.connect(lGain).connect(this.musicGain);
        lead.start(now);
        lead.stop(now + 0.18);
      }
    }, 240);
  }

  private stopMusicLoop(): void {
    if (this.musicTimer !== null) {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }

  public dispose(): void {
    this.stopMusicLoop();
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}

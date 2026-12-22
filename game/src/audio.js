// Volcano Rush sound: everything is synthesised with WebAudio — engine,
// drift screech, item chimes, countdown beeps and a little bass-driven tune.
// No audio files, no network. Created lazily on the first user gesture.

export class Sfx {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.musicOn = true;
    this.nextNoteAt = 0;
    this.step = 0;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.55;
    this.master.connect(ctx.destination);

    // Engine: two detuned saws through a lowpass, pitch follows speed.
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 420;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineOsc = ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc.frequency.value = 55;
    this.engineSub = ctx.createOscillator();
    this.engineSub.type = 'square';
    this.engineSub.frequency.value = 28;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.5;
    this.engineOsc.connect(this.engineFilter);
    this.engineSub.connect(subGain).connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain).connect(this.master);
    this.engineOsc.start();
    this.engineSub.start();

    // Drift screech: looped noise through a bandpass, gain ridden by update().
    const noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = noiseBuf;
    this.driftSrc = ctx.createBufferSource();
    this.driftSrc.buffer = noiseBuf;
    this.driftSrc.loop = true;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 1150;
    band.Q.value = 2.2;
    this.driftGain = ctx.createGain();
    this.driftGain.gain.value = 0;
    this.driftSrc.connect(band).connect(this.driftGain).connect(this.master);
    this.driftSrc.start();
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : 0.55;
  }

  tone(freq, dur, { type = 'square', vol = 0.16, slideTo = null, delay = 0 } = {}) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  noise(dur, { freq = 900, vol = 0.2, type = 'lowpass', delay = 0, slideTo = null } = {}) {
    if (!this.ctx) return;
    const t0 = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(freq, t0);
    if (slideTo) filter.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter).connect(gain).connect(this.master);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  pickup() { [660, 880, 1320].forEach((f, i) => this.tone(f, 0.11, { type: 'triangle', vol: 0.18, delay: i * 0.06 })); }
  itemReady() { this.tone(1560, 0.14, { type: 'triangle', vol: 0.16 }); }
  shoot() { this.noise(0.35, { freq: 2400, slideTo: 300, vol: 0.22 }); this.tone(320, 0.3, { type: 'sawtooth', vol: 0.08, slideTo: 90 }); }
  drop() { this.tone(240, 0.22, { type: 'sine', vol: 0.18, slideTo: 90 }); }
  hit() { this.noise(0.3, { freq: 500, vol: 0.3 }); this.tone(120, 0.3, { type: 'square', vol: 0.14, slideTo: 45 }); }
  boost() { this.noise(0.7, { freq: 500, slideTo: 3200, vol: 0.2, type: 'bandpass' }); }
  bump() { this.noise(0.12, { freq: 700, vol: 0.16 }); }
  countBeep(final) { this.tone(final ? 1046 : 523, final ? 0.5 : 0.18, { type: 'square', vol: 0.2 }); }
  lapJingle(finalLap) {
    const notes = finalLap ? [784, 988, 1175, 1568] : [659, 880, 1175];
    notes.forEach((f, i) => this.tone(f, 0.16, { type: 'triangle', vol: 0.18, delay: i * 0.09 }));
  }
  fanfare() {
    [523, 659, 784, 1046, 784, 1046].forEach((f, i) =>
      this.tone(f, 0.24, { type: 'triangle', vol: 0.2, delay: i * 0.14 }));
  }

  // Called every frame while racing: engine pitch, drift level, music steps.
  update(speedPercent, drifting, racing) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const rpm = 52 + speedPercent * 165;
    this.engineOsc.frequency.setTargetAtTime(rpm, t, 0.05);
    this.engineSub.frequency.setTargetAtTime(rpm / 2, t, 0.05);
    this.engineFilter.frequency.setTargetAtTime(380 + speedPercent * 1500, t, 0.08);
    this.engineGain.gain.setTargetAtTime(racing ? 0.055 + speedPercent * 0.05 : 0, t, 0.1);
    this.driftGain.gain.setTargetAtTime(drifting ? 0.05 : 0, t, 0.06);
    if (this.musicOn && racing) this.scheduleMusic();
  }

  scheduleMusic() {
    const ctx = this.ctx;
    if (this.nextNoteAt < ctx.currentTime) this.nextNoteAt = ctx.currentTime + 0.05;
    // Driving minor-key bassline with a sparse ember-bright lead on top.
    const bass = [110, 0, 110, 131, 0, 110, 0, 98, 110, 0, 110, 147, 0, 131, 0, 98];
    const lead = [440, 0, 0, 523, 0, 0, 659, 0, 587, 0, 523, 0, 440, 0, 392, 0];
    while (this.nextNoteAt < ctx.currentTime + 0.18) {
      const i = this.step % 16;
      const delay = Math.max(0, this.nextNoteAt - ctx.currentTime);
      if (bass[i]) this.tone(bass[i], 0.16, { type: 'triangle', vol: 0.13, delay });
      if (lead[i] && this.step % 32 >= 16) this.tone(lead[i], 0.2, { type: 'square', vol: 0.035, delay });
      if (i % 4 === 2) this.noise(0.04, { freq: 6000, type: 'highpass', vol: 0.03, delay });
      this.step++;
      this.nextNoteAt += 0.155;
    }
  }
}

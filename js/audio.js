(function () {
  'use strict';

  window.RB = window.RB || {};
  const CONFIG = window.RB.CONFIG;

  // Helper: MIDI note to Hz
  function mtof(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.noiseBuffer = null;
      this.masterComp = null;
      this.bgmGain = null;
      this.bgmFilter = null;
      this.sfxGain = null;
      this.delayInput = null;

      // Master clock & scheduler state
      this.isPlayingBGM = false;
      this.songStartTime = 0;
      this.nextSixteenth = 0;
      this.schedulerTimer = null;
      this.scheduleAheadSec = 0.130; // 130ms lookahead
      this.schedulerIntervalMs = 20; // 20ms check loop

      // Dynamic music state
      this.currentPhase = 1;
      this.isBreakMode = false;

      // Scheduled gameplay audio cues queue: { time, fn }
      this.cueQueue = [];
      this.onSixteenthScheduled = null;

      // Calibration mode
      this.isCalibrating = false;
      this.calibStartTime = 0;
      this.calibNextBeat = 0;
      this.calibTimer = null;

      // Offset in ms (-100 to +100)
      this.offsetMs = this.loadOffsetMs();
    }

    loadOffsetMs() {
      try {
        const raw = localStorage.getItem(CONFIG.STORAGE_KEY_OFFSET);
        if (raw !== null) {
          const parsed = parseInt(raw, 10);
          if (!Number.isNaN(parsed)) {
            return Math.max(CONFIG.OFFSET_MIN_MS, Math.min(CONFIG.OFFSET_MAX_MS, parsed));
          }
        }
      } catch (_) {
        // Ignore storage errors
      }
      return 0;
    }

    setOffsetMs(val) {
      const clamped = Math.max(CONFIG.OFFSET_MIN_MS, Math.min(CONFIG.OFFSET_MAX_MS, Math.round(val)));
      this.offsetMs = clamped;
      try {
        localStorage.setItem(CONFIG.STORAGE_KEY_OFFSET, String(clamped));
      } catch (_) {
        // Ignore storage errors
      }
      return clamped;
    }

    getOffsetSec() {
      return this.offsetMs / 1000;
    }

    init() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        this.ctx = new AudioCtx({ latencyHint: 'interactive' });

        // Master compressor/limiter for clean, punchy output
        this.masterComp = this.ctx.createDynamicsCompressor();
        this.masterComp.threshold.value = -10;
        this.masterComp.knee.value = 12;
        this.masterComp.ratio.value = 6;
        this.masterComp.attack.value = 0.002;
        this.masterComp.release.value = 0.14;
        this.masterComp.connect(this.ctx.destination);

        // BGM chain with dynamic lowpass filter (ducks smoothly during BOSS BREAK)
        this.bgmFilter = this.ctx.createBiquadFilter();
        this.bgmFilter.type = 'lowpass';
        this.bgmFilter.frequency.value = 18000;
        this.bgmFilter.Q.value = 0.8;

        this.bgmGain = this.ctx.createGain();
        this.bgmGain.gain.value = 0.68;
        this.bgmGain.connect(this.bgmFilter);
        this.bgmFilter.connect(this.masterComp);

        // Dotted-8th / 8th synth echo send
        this.delayInput = this.ctx.createGain();
        this.delayInput.gain.value = 0.28;
        const delay = this.ctx.createDelay(1.0);
        delay.delayTime.value = CONFIG.BEAT_SEC * 0.75; // Dotted 8th groove
        const feedback = this.ctx.createGain();
        feedback.gain.value = 0.34;
        const delayFilter = this.ctx.createBiquadFilter();
        delayFilter.type = 'bandpass';
        delayFilter.frequency.value = 1900;
        delayFilter.Q.value = 0.7;

        this.delayInput.connect(delay);
        delay.connect(delayFilter);
        delayFilter.connect(feedback);
        feedback.connect(delay);
        delayFilter.connect(this.bgmFilter);

        // SFX chain (unfiltered, hits right into master compressor)
        this.sfxGain = this.ctx.createGain();
        this.sfxGain.gain.value = 0.92;
        this.sfxGain.connect(this.masterComp);

        // Pre-generate 2 seconds of white noise buffer
        const sampleRate = this.ctx.sampleRate;
        const length = sampleRate * 2;
        this.noiseBuffer = this.ctx.createBuffer(1, length, sampleRate);
        const data = this.noiseBuffer.getChannelData(0);
        for (let i = 0; i < length; i++) {
          data[i] = Math.random() * 2 - 1;
        }
      }

      if (this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
    }

    getRawTime() {
      return this.ctx ? this.ctx.currentTime : 0;
    }

    // Effective player judgment clock (compensating user-configured audio offset)
    getJudgmentTime() {
      if (!this.ctx) return 0;
      return this.ctx.currentTime - this.getOffsetSec();
    }

    getCurrentBeat() {
      if (!this.ctx || !this.isPlayingBGM) return 0;
      return (this.ctx.currentTime - this.songStartTime) / CONFIG.BEAT_SEC;
    }

    // Visual beat accounting for audio offset so visual rings & bottom pulse match perceived audio
    getPerceivedBeat() {
      if (!this.ctx || !this.isPlayingBGM) return 0;
      return (this.getJudgmentTime() - this.songStartTime) / CONFIG.BEAT_SEC;
    }

    getTimeForBeat(beat) {
      return this.songStartTime + beat * CONFIG.BEAT_SEC;
    }

    startCombatMusic(initialPhase = 1) {
      this.stopCalibration();
      this.init();
      this.stopCombatMusic();

      this.currentPhase = initialPhase;
      this.isBreakMode = false;
      this.cueQueue = [];

      const now = this.ctx.currentTime;
      this.bgmFilter.frequency.cancelScheduledValues(now);
      this.bgmFilter.frequency.setValueAtTime(18000, now);
      this.bgmGain.gain.cancelScheduledValues(now);
      this.bgmGain.gain.setValueAtTime(0.68, now);

      // Start song cleanly 80ms ahead so beat 0.0 is scheduled without clipping
      this.songStartTime = now + 0.080;
      this.nextSixteenth = 0;
      this.isPlayingBGM = true;

      this.runScheduler();
      this.schedulerTimer = setInterval(() => this.runScheduler(), this.schedulerIntervalMs);
      return this.songStartTime;
    }

    stopCombatMusic() {
      this.isPlayingBGM = false;
      this.cueQueue = [];
      if (this.schedulerTimer) {
        clearInterval(this.schedulerTimer);
        this.schedulerTimer = null;
      }
      if (this.ctx && this.bgmGain && this.ctx.state === 'running') {
        const now = this.ctx.currentTime;
        this.bgmGain.gain.cancelScheduledValues(now);
        this.bgmGain.gain.setValueAtTime(this.bgmGain.gain.value, now);
        this.bgmGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
      }
    }

    async pause() {
      if (this.ctx && this.ctx.state === 'running') {
        await this.ctx.suspend();
      }
    }

    async resume() {
      if (this.ctx && this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
    }

    setPhase(phase) {
      this.currentPhase = phase;
      if (this.ctx && this.isPlayingBGM) {
        this.playCrash(this.ctx.currentTime + 0.01, 0.35);
      }
    }

    setBreakMode(active) {
      this.isBreakMode = active;
      if (!this.ctx) return;
      const now = this.ctx.currentTime;
      this.bgmFilter.frequency.cancelScheduledValues(now);
      this.bgmFilter.frequency.setValueAtTime(this.bgmFilter.frequency.value, now);
      if (active) {
        // Dramatic submerged tension during Boss Break while keeping rhythm clock untouched!
        this.bgmFilter.frequency.exponentialRampToValueAtTime(850, now + 0.15);
      } else {
        this.bgmFilter.frequency.exponentialRampToValueAtTime(18000, now + 0.20);
      }
    }

    scheduleAudioEvent(audioTime, callback) {
      this.cueQueue.push({ time: audioTime, fn: callback });
      this.cueQueue.sort((a, b) => a.time - b.time);
    }

    clearPendingCues() {
      this.cueQueue = [];
    }

    runScheduler() {
      if (!this.isPlayingBGM || !this.ctx || this.ctx.state !== 'running') return;

      const horizon = this.ctx.currentTime + this.scheduleAheadSec;

      // 1. Schedule 16th-note BGM grid
      while (true) {
        const stepTime = this.songStartTime + this.nextSixteenth * CONFIG.SIXTEENTH_SEC;
        if (stepTime >= horizon) break;

        this.scheduleBGMStep(this.nextSixteenth, stepTime);
        if (this.onSixteenthScheduled) {
          this.onSixteenthScheduled(this.nextSixteenth, stepTime);
        }
        this.nextSixteenth++;
      }

      // 2. Schedule exact-timestamp gameplay telegraph/swing cues (including triplets!)
      while (this.cueQueue.length > 0 && this.cueQueue[0].time < horizon) {
        const item = this.cueQueue.shift();
        const fireTime = Math.max(this.ctx.currentTime + 0.002, item.time);
        item.fn(fireTime);
      }
    }

    // =========================================================================
    // PROCEDURAL SYNTHESIZER BGM (D Minor / D Phrygian Dominant @ 128 BPM)
    // =========================================================================
    scheduleBGMStep(step, time) {
      const stepInBar = step % 16;          // 0..15 (1 bar = 4 beats)
      const barIndex = Math.floor(step / 16);
      const chordIdx = barIndex % 4;        // 4-bar progression: Dm -> Bb -> Gm -> A

      // Root MIDI notes per bar: D2(38), Bb1(34), G1(31), A1(33)
      const bassRoots = [38, 34, 31, 33];
      const rootMidi = bassRoots[chordIdx];

      // 1. KICK DRUM
      const isMainKick = (stepInBar % 4 === 0);
      const isSyncKick = (this.currentPhase >= 2 && stepInBar === 14) ||
                         (this.currentPhase >= 3 && stepInBar === 10);
      if (isMainKick || isSyncKick) {
        this.synthKick(time, isMainKick ? 0.95 : 0.68);
      }

      // 2. SNARE DRUM
      if (!this.isBreakMode) {
        if (stepInBar === 4 || stepInBar === 12) {
          this.synthSnare(time, 0.78);
        } else if (this.currentPhase >= 3 && stepInBar === 15 && barIndex % 2 === 1) {
          this.synthSnare(time, 0.36);
        }
      }

      // 3. HI-HATS (Phase 2 adds crisp groove; Phase 1 keeps minimal offbeat pulse)
      if (this.currentPhase === 1) {
        if (stepInBar % 4 === 2) {
          this.synthHiHat(time, false, 0.16);
        }
      } else if (this.currentPhase === 2) {
        const isOpen = (stepInBar % 4 === 2);
        const vel = isOpen ? 0.30 : (stepInBar % 2 === 0 ? 0.22 : 0.13);
        this.synthHiHat(time, isOpen, vel);
      } else {
        const isOpen = (stepInBar % 4 === 2);
        const vel = isOpen ? 0.38 : (stepInBar % 2 === 0 ? 0.26 : 0.18);
        this.synthHiHat(time, isOpen, vel);
        if (step % 64 === 0) {
          this.playCrash(time, 0.26);
        }
      }

      // 4. DRIVING SYNTH BASS
      if (this.currentPhase === 1) {
        // Spacious 8th-note sub/saw pulse
        if (stepInBar % 2 === 0) {
          const octaveShift = (stepInBar === 6 || stepInBar === 14) ? 12 : 0;
          this.synthBass(time, mtof(rootMidi + octaveShift), CONFIG.SIXTEENTH_SEC * 1.7, 0.52, 520);
        }
      } else if (this.currentPhase === 2) {
        // Rolling 16th octave cyber-bass
        const oct = (stepInBar % 2 === 1) ? 12 : 0;
        const fifth = (stepInBar === 11 || stepInBar === 15) ? 7 : 0;
        this.synthBass(time, mtof(rootMidi + oct + fifth), CONFIG.SIXTEENTH_SEC * 0.88, 0.50, 980);
      } else {
        // Phase 3 aggressive acid/FM bassline
        const patternOffsets = [0, 12, 0, 12, 0, 7, 12, 10, 0, 12, 0, 15, 12, 7, 12, 19];
        const note = rootMidi + patternOffsets[stepInBar];
        this.synthBass(time, mtof(note), CONFIG.SIXTEENTH_SEC * 0.86, 0.54, 1550);
      }

      // 5. ARPEGGIO & LEAD MELODY
      if (!this.isBreakMode) {
        // Chord tones in D minor / Phrygian Dominant (D, F, A, Bb, C#)
        const arpTables = [
          [62, 65, 69, 74, 72, 69, 65, 69, 62, 65, 69, 76, 74, 69, 65, 62], // Dm
          [58, 62, 65, 70, 74, 70, 65, 62, 58, 62, 65, 72, 70, 65, 62, 58], // Bb
          [55, 58, 62, 67, 70, 67, 62, 58, 55, 58, 62, 69, 67, 62, 58, 55], // Gm
          [57, 61, 64, 69, 73, 70, 69, 64, 57, 61, 64, 76, 73, 70, 69, 61]  // A7b9 (Phrygian!)
        ];

        if (this.currentPhase === 1) {
          // Atmospheric dark pluck on beat 1 and 2.5
          if (stepInBar === 0 || stepInBar === 6 || stepInBar === 12) {
            const note = arpTables[chordIdx][stepInBar];
            this.synthArp(time, mtof(note), CONFIG.SIXTEENTH_SEC * 2.2, 0.14, 'triangle');
          }
        } else if (this.currentPhase === 2) {
          // Crisp 16th arpeggiator
          const note = arpTables[chordIdx][stepInBar];
          const accent = (stepInBar % 4 === 0) ? 0.22 : 0.14;
          this.synthArp(time, mtof(note), CONFIG.SIXTEENTH_SEC * 0.9, accent, 'sawtooth');
        } else {
          // Phase 3: Arpeggio + Soaring Climax Lead Melody!
          const arpNote = arpTables[chordIdx][stepInBar];
          this.synthArp(time, mtof(arpNote), CONFIG.SIXTEENTH_SEC * 0.85, 0.16, 'sawtooth');

          // Heroic climax lead motif on key steps
          const leadMotif = [
            // Bar 0 (Dm)
            { 0: 74, 3: 77, 6: 81, 8: 82, 10: 81, 12: 77, 14: 76 },
            // Bar 1 (Bb)
            { 0: 74, 4: 70, 6: 74, 8: 77, 12: 81, 14: 79 },
            // Bar 2 (Gm)
            { 0: 79, 3: 77, 6: 74, 8: 70, 12: 74, 14: 77 },
            // Bar 3 (A7b9)
            { 0: 76, 4: 73, 8: 76, 10: 79, 12: 82, 14: 85 }
          ];
          const leadNote = leadMotif[chordIdx][stepInBar];
          if (leadNote !== undefined) {
            this.synthLead(time, mtof(leadNote), CONFIG.SIXTEENTH_SEC * 2.4, 0.21);
          }
        }
      }
    }

    synthKick(time, velocity = 0.9) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(158, time);
      osc.frequency.exponentialRampToValueAtTime(42, time + 0.085);
      osc.frequency.exponentialRampToValueAtTime(34, time + 0.18);

      gain.gain.setValueAtTime(velocity, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 0.21);

      osc.connect(gain);
      gain.connect(this.bgmGain);
      osc.start(time);
      osc.stop(time + 0.22);

      // Punchy click transient
      const click = this.ctx.createOscillator();
      const clickGain = this.ctx.createGain();
      click.type = 'triangle';
      click.frequency.setValueAtTime(920, time);
      click.frequency.exponentialRampToValueAtTime(110, time + 0.016);
      clickGain.gain.setValueAtTime(velocity * 0.45, time);
      clickGain.gain.exponentialRampToValueAtTime(0.001, time + 0.018);
      click.connect(clickGain);
      clickGain.connect(this.bgmGain);
      click.start(time);
      click.stop(time + 0.02);
    }

    synthSnare(time, velocity = 0.75) {
      // Noise snap
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(1100, time);
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(velocity * 0.65, time);
      nGain.gain.exponentialRampToValueAtTime(0.001, time + 0.145);

      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(this.bgmGain);
      noise.start(time);
      noise.stop(time + 0.15);

      // Body tone
      const body = this.ctx.createOscillator();
      const bGain = this.ctx.createGain();
      body.type = 'triangle';
      body.frequency.setValueAtTime(210, time);
      body.frequency.exponentialRampToValueAtTime(98, time + 0.065);
      bGain.gain.setValueAtTime(velocity * 0.55, time);
      bGain.gain.exponentialRampToValueAtTime(0.001, time + 0.08);
      body.connect(bGain);
      bGain.connect(this.bgmGain);
      body.start(time);
      body.stop(time + 0.09);
    }

    synthHiHat(time, isOpen = false, velocity = 0.22) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(6800, time);

      const dur = isOpen ? 0.14 : 0.038;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(velocity, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

      src.connect(hp);
      hp.connect(gain);
      gain.connect(this.bgmGain);
      src.start(time);
      src.stop(time + dur + 0.01);
    }

    playCrash(time, velocity = 0.28) {
      if (!this.ctx || !this.noiseBuffer) return;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(5200, time);
      bp.Q.value = 0.6;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(velocity, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 0.65);
      src.connect(bp);
      bp.connect(gain);
      gain.connect(this.bgmGain);
      src.start(time);
      src.stop(time + 0.68);
    }

    synthBass(time, freq, dur, velocity, cutoffMax) {
      const osc = this.ctx.createOscillator();
      const sub = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      sub.type = 'sine';
      osc.frequency.setValueAtTime(freq, time);
      sub.frequency.setValueAtTime(freq, time);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.value = 3.2;
      filter.frequency.setValueAtTime(cutoffMax, time);
      filter.frequency.exponentialRampToValueAtTime(140, time + dur);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, time);
      gain.gain.linearRampToValueAtTime(velocity, time + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

      osc.connect(filter);
      sub.connect(filter);
      filter.connect(gain);
      gain.connect(this.bgmGain);

      osc.start(time);
      sub.start(time);
      osc.stop(time + dur + 0.015);
      sub.stop(time + dur + 0.015);
    }

    synthArp(time, freq, dur, velocity, wave = 'sawtooth') {
      const osc = this.ctx.createOscillator();
      osc.type = wave;
      osc.frequency.setValueAtTime(freq, time);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(3400, time);
      filter.frequency.exponentialRampToValueAtTime(700, time + dur);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, time);
      gain.gain.linearRampToValueAtTime(velocity, time + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.bgmGain);
      gain.connect(this.delayInput);

      osc.start(time);
      osc.stop(time + dur + 0.02);
    }

    synthLead(time, freq, dur, velocity) {
      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc2.type = 'square';
      osc1.frequency.setValueAtTime(freq, time);
      osc2.frequency.setValueAtTime(freq * 1.004, time); // Slight detune chorus

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(4200, time);
      filter.frequency.exponentialRampToValueAtTime(1400, time + dur);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, time);
      gain.gain.linearRampToValueAtTime(velocity, time + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.001, time + dur);

      osc1.connect(filter);
      osc2.connect(filter);
      filter.connect(gain);
      gain.connect(this.bgmGain);
      gain.connect(this.delayInput);

      osc1.start(time);
      osc2.start(time);
      osc1.stop(time + dur + 0.02);
      osc2.stop(time + dur + 0.02);
    }

    // =========================================================================
    // PROCEDURAL TELEGRAPH & COMBAT SOUND EFFECTS
    // =========================================================================

    // Cyan normal slash / projectile prep cue (1-2 beats ahead)
    playCueCyan(time, heavyDelay = false) {
      if (!this.ctx) return;
      const t = Math.max(this.ctx.currentTime, time);

      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      if (heavyDelay) {
        // Rising tension charge whistle for delayed heavy attack
        osc.frequency.setValueAtTime(740, t);
        osc.frequency.exponentialRampToValueAtTime(1980, t + CONFIG.BEAT_SEC * 1.4);
        gain.gain.setValueAtTime(0.001, t);
        gain.gain.linearRampToValueAtTime(0.32, t + 0.08);
        gain.gain.exponentialRampToValueAtTime(0.001, t + CONFIG.BEAT_SEC * 1.45);
        osc.connect(gain);
        gain.connect(this.sfxGain);
        osc.start(t);
        osc.stop(t + CONFIG.BEAT_SEC * 1.5);
      } else {
        // Crisp cyan blade glint chime
        osc.frequency.setValueAtTime(1480, t);
        osc.frequency.exponentialRampToValueAtTime(2217, t + 0.055);
        gain.gain.setValueAtTime(0.30, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
        osc.connect(gain);
        gain.connect(this.sfxGain);
        osc.start(t);
        osc.stop(t + 0.13);
      }
    }

    // Orange flurry call-and-response cue ("ピ・ピ・ピッ")
    playCueFlurry(time, seqIndex = 1, seqTotal = 3) {
      if (!this.ctx) return;
      const t = Math.max(this.ctx.currentTime, time);
      const isLast = seqIndex === seqTotal;
      const baseFreq = isLast ? 1318.5 : (seqIndex % 2 === 1 ? 987.8 : 1108.7); // B5 / C#6 / E6

      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(baseFreq, t);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.12, t + 0.03);

      gain.gain.setValueAtTime(0.38, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.085);

      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.095);
    }

    // Crimson Unblockable danger alarm ("危" warning sound)
    playCueCrimson(time, stage = 1) {
      if (!this.ctx) return;
      const t = Math.max(this.ctx.currentTime, time);

      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      osc1.type = 'sawtooth';
      osc2.type = 'sawtooth';

      // Dissonant tritone danger horn
      const f1 = stage === 1 ? 587.3 : 698.5;
      const f2 = stage === 1 ? 830.6 : 987.8;
      osc1.frequency.setValueAtTime(f1, t);
      osc2.frequency.setValueAtTime(f2, t);
      osc1.frequency.linearRampToValueAtTime(f1 * 0.94, t + 0.19);
      osc2.frequency.linearRampToValueAtTime(f2 * 0.94, t + 0.19);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1350;
      filter.Q.value = 1.8;

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.42, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.21);

      osc1.connect(filter);
      osc2.connect(filter);
      filter.connect(gain);
      gain.connect(this.sfxGain);

      osc1.start(t);
      osc2.start(t);
      osc1.stop(t + 0.22);
      osc2.stop(t + 0.22);
    }

    // JUST PARRY: Hard Metallic Katana Clash (High-freq sines + decaying spark noise + chest thump)
    playJustParry(streakCount = 0) {
      this.init();
      const t = this.ctx.currentTime;
      // Subtle pitch rise during rapid multi-parries (clamped to +5 semitones)
      const pitchMult = Math.pow(2, Math.min(streakCount, 5) * 0.8 / 12);

      // 1. Inharmonic tempered-steel katana partials
      const partials = [
        { f: 1520, amp: 0.36, dur: 0.28 },
        { f: 2465, amp: 0.32, dur: 0.34 },
        { f: 3890, amp: 0.26, dur: 0.24 },
        { f: 5640, amp: 0.18, dur: 0.18 }
      ];

      partials.forEach((p) => {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(p.f * pitchMult * 1.04, t);
        osc.frequency.exponentialRampToValueAtTime(p.f * pitchMult, t + 0.015);

        g.gain.setValueAtTime(p.amp, t);
        g.gain.exponentialRampToValueAtTime(0.0008, t + p.dur);

        osc.connect(g);
        g.connect(this.sfxGain);
        osc.start(t);
        osc.stop(t + p.dur + 0.01);
      });

      // 2. Ultra-crisp metallic transient ping
      const ping = this.ctx.createOscillator();
      const pingGain = this.ctx.createGain();
      ping.type = 'triangle';
      ping.frequency.setValueAtTime(4200 * pitchMult, t);
      ping.frequency.exponentialRampToValueAtTime(1180 * pitchMult, t + 0.022);
      pingGain.gain.setValueAtTime(0.55, t);
      pingGain.gain.exponentialRampToValueAtTime(0.001, t + 0.026);
      ping.connect(pingGain);
      pingGain.connect(this.sfxGain);
      ping.start(t);
      ping.stop(t + 0.03);

      // 3. Decaying spark noise burst
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(4600, t);
      bp.Q.value = 1.9;
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.62, t);
      nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.085);
      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.sfxGain);
      noise.start(t);
      noise.stop(t + 0.095);

      // 4. Tight low-end impact punch
      const sub = this.ctx.createOscillator();
      const subGain = this.ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(185, t);
      sub.frequency.exponentialRampToValueAtTime(46, t + 0.065);
      subGain.gain.setValueAtTime(0.55, t);
      subGain.gain.exponentialRampToValueAtTime(0.001, t + 0.075);
      sub.connect(subGain);
      subGain.connect(this.sfxGain);
      sub.start(t);
      sub.stop(t + 0.08);
    }

    // GUARD: Duller heavy block thud
    playGuard() {
      this.init();
      const t = this.ctx.currentTime;

      const osc1 = this.ctx.createOscillator();
      const osc2 = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc1.type = 'triangle';
      osc2.type = 'square';
      osc1.frequency.setValueAtTime(420, t);
      osc1.frequency.exponentialRampToValueAtTime(170, t + 0.07);
      osc2.frequency.setValueAtTime(645, t);
      osc2.frequency.exponentialRampToValueAtTime(280, t + 0.06);

      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1400, t);

      g.gain.setValueAtTime(0.42, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);

      osc1.connect(lp);
      osc2.connect(lp);
      lp.connect(g);
      g.connect(this.sfxGain);
      osc1.start(t);
      osc2.start(t);
      osc1.stop(t + 0.1);
      osc2.stop(t + 0.1);
    }

    // Empty Parry Whiff
    playWhiff() {
      this.init();
      const t = this.ctx.currentTime;
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1400, t);
      bp.frequency.exponentialRampToValueAtTime(450, t + 0.065);
      bp.Q.value = 1.6;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.22, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
      noise.connect(bp);
      bp.connect(g);
      g.connect(this.sfxGain);
      noise.start(t);
      noise.stop(t + 0.08);
    }

    // Step Dodge / Just Dodge
    playDodge(isJust = false) {
      this.init();
      const t = this.ctx.currentTime;

      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(600, t);
      bp.frequency.exponentialRampToValueAtTime(2600, t + 0.09);
      bp.Q.value = 1.4;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.32, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
      noise.connect(bp);
      bp.connect(g);
      g.connect(this.sfxGain);
      noise.start(t);
      noise.stop(t + 0.13);

      if (isJust) {
        // Crystalline resonance chord for Just Dodge!
        const notes = [1174.7, 1760, 2349.3, 2960]; // D6, A6, D7, F#7
        notes.forEach((freq, idx) => {
          const osc = this.ctx.createOscillator();
          const cg = this.ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, t + idx * 0.012);
          cg.gain.setValueAtTime(0.22, t + idx * 0.012);
          cg.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
          osc.connect(cg);
          cg.connect(this.sfxGain);
          osc.start(t + idx * 0.012);
          osc.stop(t + 0.30);
        });
      }
    }

    // Light Check Slash (L / Enter during normal state)
    playLightSlash() {
      this.init();
      const t = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1900, t);
      osc.frequency.exponentialRampToValueAtTime(520, t + 0.055);
      g.gain.setValueAtTime(0.26, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.065);
    }

    // Player Hit (MISS)
    playPlayerHit(isUnblockable = false) {
      this.init();
      const t = this.ctx.currentTime;

      const sub = this.ctx.createOscillator();
      const sg = this.ctx.createGain();
      sub.type = 'sawtooth';
      sub.frequency.setValueAtTime(isUnblockable ? 150 : 120, t);
      sub.frequency.exponentialRampToValueAtTime(32, t + 0.28);

      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(650, t);

      sg.gain.setValueAtTime(0.7, t);
      sg.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
      sub.connect(lp);
      lp.connect(sg);
      sg.connect(this.sfxGain);
      sub.start(t);
      sub.stop(t + 0.31);

      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.5, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      noise.connect(ng);
      ng.connect(this.sfxGain);
      noise.start(t);
      noise.stop(t + 0.17);
    }

    // Boss Posture BREAK!
    playBossBreak() {
      this.init();
      const t = this.ctx.currentTime;

      // Shattering harmonic cascade + sub boom
      const freqs = [2093, 2637, 3136, 4186, 1568];
      freqs.forEach((f, idx) => {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(f, t + idx * 0.018);
        osc.frequency.exponentialRampToValueAtTime(f * 0.72, t + 0.45);
        g.gain.setValueAtTime(0.32, t + idx * 0.018);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.5);
        osc.connect(g);
        g.connect(this.sfxGain);
        osc.start(t + idx * 0.018);
        osc.stop(t + 0.52);
      });

      const boom = this.ctx.createOscillator();
      const bg = this.ctx.createGain();
      boom.type = 'sine';
      boom.frequency.setValueAtTime(140, t);
      boom.frequency.exponentialRampToValueAtTime(28, t + 0.55);
      bg.gain.setValueAtTime(0.85, t);
      bg.gain.exponentialRampToValueAtTime(0.001, t + 0.58);
      boom.connect(bg);
      bg.connect(this.sfxGain);
      boom.start(t);
      boom.stop(t + 0.6);
    }

    // FINISH EXECUTION SLASH!
    playFinishSlash(isFinalBlow = false) {
      this.init();
      const t = this.ctx.currentTime;

      // 1. Dimensional katana cleave
      const sweep = this.ctx.createOscillator();
      const sg = this.ctx.createGain();
      sweep.type = 'sawtooth';
      sweep.frequency.setValueAtTime(3400, t);
      sweep.frequency.exponentialRampToValueAtTime(55, t + 0.35);
      sg.gain.setValueAtTime(0.65, t);
      sg.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
      sweep.connect(sg);
      sg.connect(this.sfxGain);
      sweep.start(t);
      sweep.stop(t + 0.4);

      // 2. Massive noise burst
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'highpass';
      bp.frequency.setValueAtTime(900, t);
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.75, t);
      ng.gain.exponentialRampToValueAtTime(0.001, t + (isFinalBlow ? 0.75 : 0.42));
      noise.connect(bp);
      bp.connect(ng);
      ng.connect(this.sfxGain);
      noise.start(t);
      noise.stop(t + 0.78);

      // 3. Heroic D-major/minor power resonance chord
      const chord = isFinalBlow ? [293.66, 440, 587.33, 739.99, 1174.66] : [293.66, 440, 587.33, 880];
      chord.forEach((f) => {
        const osc = this.ctx.createOscillator();
        const cg = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(f, t + 0.05);
        cg.gain.setValueAtTime(0.24, t + 0.05);
        cg.gain.exponentialRampToValueAtTime(0.001, t + (isFinalBlow ? 1.4 : 0.75));
        osc.connect(cg);
        cg.connect(this.sfxGain);
        osc.start(t + 0.05);
        osc.stop(t + 1.45);
      });
    }

    // =========================================================================
    // TITLE SCREEN TAP CALIBRATION METRONOME
    // =========================================================================
    startCalibration() {
      this.init();
      this.stopCalibration();
      this.isCalibrating = true;
      this.calibStartTime = this.ctx.currentTime + 0.1;
      this.calibNextBeat = 0;

      const tickLoop = () => {
        if (!this.isCalibrating || !this.ctx) return;
        const horizon = this.ctx.currentTime + 0.12;
        while (this.calibStartTime + this.calibNextBeat * CONFIG.BEAT_SEC < horizon) {
          const bt = this.calibStartTime + this.calibNextBeat * CONFIG.BEAT_SEC;
          const isAccent = (this.calibNextBeat % 4 === 0);
          this.playMetronomeClick(bt, isAccent);
          this.calibNextBeat++;
        }
      };

      tickLoop();
      this.calibTimer = setInterval(tickLoop, 20);
    }

    stopCalibration() {
      this.isCalibrating = false;
      if (this.calibTimer) {
        clearInterval(this.calibTimer);
        this.calibTimer = null;
      }
    }

    playMetronomeClick(time, isAccent) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(isAccent ? 1760 : 1174.7, time);
      g.gain.setValueAtTime(isAccent ? 0.38 : 0.24, time);
      g.gain.exponentialRampToValueAtTime(0.001, time + 0.045);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(time);
      osc.stop(time + 0.05);
    }

    measureCalibrationTap() {
      if (!this.isCalibrating || !this.ctx) return null;
      const now = this.ctx.currentTime;
      const exactBeats = (now - this.calibStartTime) / CONFIG.BEAT_SEC;
      const nearestBeat = Math.round(exactBeats);
      if (nearestBeat < 0) return null;
      const nearestTime = this.calibStartTime + nearestBeat * CONFIG.BEAT_SEC;
      const deltaMs = Math.round((now - nearestTime) * 1000);
      return Math.max(-200, Math.min(200, deltaMs));
    }
  }

  window.RB.AudioEngine = AudioEngine;
})();

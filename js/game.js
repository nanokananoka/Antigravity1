(function () {
  'use strict';

  const CONFIG = window.RB.CONFIG;
  const AudioEngine = window.RB.AudioEngine;
  const VFXManager = window.RB.VFXManager;
  const Renderer = window.RB.Renderer;

  class Game {
    constructor() {
      this.canvas = document.getElementById('gameCanvas');
      this.audio = new AudioEngine();
      this.vfx = new VFXManager();
      this.renderer = new Renderer(this.canvas);

      // Game modes: 'TITLE' | 'PLAYING' | 'PAUSED' | 'RESULT'
      this.mode = 'TITLE';

      // Combat state
      this.phaseIndex = 0; // 0 = Phase 1, 1 = Phase 2, 2 = Phase 3
      this.playerHp = CONFIG.PLAYER_MAX_HP;
      this.playerHpTrail = CONFIG.PLAYER_MAX_HP;
      this.bossBreak = 0;
      this.bossBreakActive = false;
      this.breakExpiresAtBeat = 0;
      this.victorySequenceUntil = 0;

      // Combo & Stats
      this.combo = 0;
      this.maxCombo = 0;
      this.parryStreak = 0;
      this.combatStartAudioTime = 0;
      this.combatElapsedSec = 0;
      this.stats = {
        justParry: 0,
        justDodge: 0,
        guard: 0,
        miss: 0
      };

      // Pattern & Attack Queue (all timestamps in AudioContext.currentTime seconds)
      this.activeAttacks = [];
      this.nextPatternBeat = 4;
      this.patternCursor = 0;
      this.attackIdCounter = 1;

      // Action Timers & 70ms Input Buffer (all in AudioContext.currentTime seconds)
      this.whiffCooldownUntil = 0;
      this.actionLockUntil = 0;
      this.dodgeCooldownUntil = 0;
      this.dodgeIframeStart = -1;
      this.dodgeIframeEnd = -1;
      this.lightSlashCooldownUntil = 0;
      this.bufferedInput = null; // { action: 'parry' | 'dodge' | 'slash', expiresAt: rawAudioTime }

      // Visual animation & Hitstop state (performance.now() ms for hitstop so AudioContext NEVER pauses!)
      this.hitstopUntilPerf = 0;
      this.lastFramePerf = performance.now();
      this.visualTime = 0;
      this.lastClashPoint = null;
      this.lastClashColor = CONFIG.COLORS.CYAN;
      this.parryAltToggle = false;

      // Positions & poses
      this.playerOffsetX = 0;
      this.bossOffsetX = 0;
      this.playerPose = 'idle';
      this.playerPoseTimer = 0;
      this.bossPose = 'idle';
      this.bossPoseTimer = 0;

      // Phase Banner
      this.bannerTitle = '';
      this.bannerSub = '';
      this.bannerTimer = 0;

      // Calibration helper taps
      this.calibTaps = [];
      this.resultOpenedPerf = 0;

      // Bind audio scheduler hook
      this.audio.onSixteenthScheduled = (sixteenthIdx, stepTime) => {
        this.onSixteenthScheduled(sixteenthIdx, stepTime);
      };

      this.bindUI();
      this.bindInputs();
      this.syncOffsetUI(this.audio.offsetMs);

      requestAnimationFrame((t) => this.loop(t));
    }

    // =========================================================================
    // UI & OFFSET CALIBRATION BINDINGS
    // =========================================================================
    bindUI() {
      this.titleOverlay = document.getElementById('titleOverlay');
      this.pauseOverlay = document.getElementById('pauseOverlay');
      this.resultOverlay = document.getElementById('resultOverlay');
      this.hudPauseBtn = document.getElementById('hudPauseBtn');

      this.titleOffsetSlider = document.getElementById('titleOffsetSlider');
      this.pauseOffsetSlider = document.getElementById('pauseOffsetSlider');
      this.titleOffsetValue = document.getElementById('titleOffsetValue');
      this.pauseOffsetValue = document.getElementById('pauseOffsetValue');

      this.tapCalibBtn = document.getElementById('tapCalibBtn');
      this.calibFeedback = document.getElementById('calibFeedback');
      this.calibDeltaText = document.getElementById('calibDeltaText');

      const blurActive = () => {
        if (document.activeElement && typeof document.activeElement.blur === 'function') {
          document.activeElement.blur();
        }
      };

      document.getElementById('startBtn').addEventListener('click', () => { blurActive(); this.startCombat(); });
      this.hudPauseBtn.addEventListener('click', () => { blurActive(); this.togglePause(); });
      document.getElementById('resumeBtn').addEventListener('click', () => { blurActive(); this.resumeCombat(); });
      document.getElementById('pauseRetryBtn').addEventListener('click', () => { blurActive(); this.startCombat(); });
      document.getElementById('pauseTitleBtn').addEventListener('click', () => { blurActive(); this.returnToTitle(); });

      document.getElementById('retryBtn').addEventListener('click', () => { blurActive(); this.startCombat(); });
      document.getElementById('resultTitleBtn').addEventListener('click', () => { blurActive(); this.returnToTitle(); });

      // Offset sliders
      const onSliderInput = (e) => {
        const val = parseInt(e.target.value, 10) || 0;
        this.updateOffset(val);
      };
      this.titleOffsetSlider.addEventListener('input', onSliderInput);
      this.pauseOffsetSlider.addEventListener('input', onSliderInput);

      // +/-5ms & Reset buttons
      document.querySelectorAll('[data-offset-step]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const step = parseInt(btn.getAttribute('data-offset-step'), 10) || 0;
          this.updateOffset(this.audio.offsetMs + step);
        });
      });
      document.querySelectorAll('[data-offset-reset]').forEach((btn) => {
        btn.addEventListener('click', () => this.updateOffset(0));
      });

      // Tap calibration toggle on Title Screen
      this.tapCalibBtn.addEventListener('click', () => {
        if (this.audio.isCalibrating) {
          this.stopTapCalibration();
        } else {
          this.startTapCalibration();
        }
      });
    }

    updateOffset(newMs) {
      const clamped = this.audio.setOffsetMs(newMs);
      this.syncOffsetUI(clamped);
    }

    syncOffsetUI(ms) {
      const label = ms > 0 ? `+${ms} ms` : `${ms} ms`;
      this.titleOffsetSlider.value = String(ms);
      this.pauseOffsetSlider.value = String(ms);
      this.titleOffsetValue.textContent = label;
      this.pauseOffsetValue.textContent = label;
    }

    startTapCalibration() {
      this.calibTaps = [];
      this.audio.startCalibration();
      this.tapCalibBtn.classList.add('active');
      this.tapCalibBtn.textContent = '■ テストビート停止';
      this.calibFeedback.classList.remove('hidden');
      this.calibDeltaText.textContent = '(0 / 4)';
    }

    stopTapCalibration() {
      this.audio.stopCalibration();
      this.tapCalibBtn.classList.remove('active');
      this.tapCalibBtn.textContent = '♪ テストビート再生・測定';
    }

    handleCalibrationTap() {
      const delta = this.audio.measureCalibrationTap();
      if (delta === null) return;

      this.audio.playJustParry(this.calibTaps.length);
      this.calibTaps.push(delta);
      const sign = delta > 0 ? `+${delta}ms` : `${delta}ms`;
      this.calibDeltaText.textContent = `(${this.calibTaps.length}/4 最新: ${sign})`;

      if (this.calibTaps.length >= 4) {
        const avg = Math.round(this.calibTaps.reduce((a, b) => a + b, 0) / this.calibTaps.length);
        const applied = this.audio.setOffsetMs(avg);
        this.syncOffsetUI(applied);
        const appSign = applied > 0 ? `+${applied}ms` : `${applied}ms`;
        this.calibDeltaText.textContent = `測定完了! 平均 ${appSign} を適用しました`;
        this.calibTaps = [];
        setTimeout(() => {
          if (this.mode === 'TITLE') this.stopTapCalibration();
        }, 900);
      }
    }

    // =========================================================================
    // KEYBOARD INPUTS (EVALUATED DIRECTLY AGAINST AudioContext.currentTime)
    // =========================================================================
    bindInputs() {
      window.addEventListener('keydown', (e) => {
        if (e.repeat) return;

        const code = e.code;
        const isParryKey = (code === 'KeyJ' || code === 'Space');
        const isDodgeKey = (code === 'KeyK' || code === 'ShiftLeft' || code === 'ShiftRight');
        const isSlashKey = (code === 'KeyL' || code === 'Enter');
        const isPauseKey = (code === 'Escape' || code === 'KeyP');
        const isRetryKey = (code === 'KeyR');

        if (isParryKey || isDodgeKey || isSlashKey) {
          // Prevent Space/Enter from scrolling or triggering focused buttons unexpectedly
          if (this.mode === 'PLAYING' || this.audio.isCalibrating) {
            e.preventDefault();
          }
        }

        // TITLE MODE
        if (this.mode === 'TITLE') {
          if (this.audio.isCalibrating && isParryKey) {
            this.handleCalibrationTap();
            return;
          }
          if (code === 'Enter') {
            e.preventDefault();
            this.startCombat();
          }
          return;
        }

        // PAUSED MODE
        if (this.mode === 'PAUSED') {
          if (isPauseKey) {
            e.preventDefault();
            this.resumeCombat();
          } else if (isRetryKey) {
            e.preventDefault();
            this.startCombat();
          }
          return;
        }

        // RESULT MODE (One-button Instant Retry!)
        if (this.mode === 'RESULT') {
          if (performance.now() - this.resultOpenedPerf < 380) return;
          if (isRetryKey || code === 'Enter' || code === 'Space') {
            e.preventDefault();
            this.startCombat();
          }
          return;
        }

        // PLAYING MODE
        if (this.mode === 'PLAYING') {
          if (isPauseKey) {
            e.preventDefault();
            this.togglePause();
            return;
          }
          if (this.victorySequenceUntil > 0) return;

          const rawNow = this.audio.getRawTime();

          if (isParryKey) {
            this.queueOrExecuteAction('parry', rawNow);
          } else if (isDodgeKey) {
            this.queueOrExecuteAction('dodge', rawNow);
          } else if (isSlashKey) {
            this.queueOrExecuteAction('slash', rawNow);
          }
        }
      });
    }

    queueOrExecuteAction(action, rawNow) {
      if (action === 'parry') {
        // Check if locked by empty whiff cooldown or active dodge/slash commitment
        if (rawNow < this.whiffCooldownUntil || rawNow < this.actionLockUntil) {
          // Store in 70ms pre-input buffer!
          this.bufferedInput = {
            action: 'parry',
            expiresAt: rawNow + CONFIG.INPUT_BUFFER_SEC
          };
          return;
        }
        this.executeParry(rawNow);
      } else if (action === 'dodge') {
        if (rawNow < this.dodgeCooldownUntil || rawNow < this.actionLockUntil) {
          this.bufferedInput = {
            action: 'dodge',
            expiresAt: rawNow + CONFIG.INPUT_BUFFER_SEC
          };
          return;
        }
        this.executeDodge(rawNow);
      } else if (action === 'slash') {
        if (this.bossBreakActive) {
          this.executeFinishSlash();
          return;
        }
        if (rawNow < this.lightSlashCooldownUntil || rawNow < this.whiffCooldownUntil || rawNow < this.actionLockUntil) {
          this.bufferedInput = {
            action: 'slash',
            expiresAt: rawNow + CONFIG.INPUT_BUFFER_SEC
          };
          return;
        }
        this.executeLightSlash(rawNow);
      }
    }

    // =========================================================================
    // GAME LIFECYCLE: START, PAUSE, RESUME, RESULT
    // =========================================================================
    startCombat() {
      this.stopTapCalibration();
      this.audio.init();

      this.mode = 'PLAYING';
      this.titleOverlay.classList.add('hidden');
      this.pauseOverlay.classList.add('hidden');
      this.resultOverlay.classList.add('hidden');
      this.hudPauseBtn.classList.remove('hidden');

      this.phaseIndex = 0;
      this.playerHp = CONFIG.PLAYER_MAX_HP;
      this.playerHpTrail = CONFIG.PLAYER_MAX_HP;
      this.bossBreak = 0;
      this.bossBreakActive = false;
      this.breakExpiresAtBeat = 0;
      this.victorySequenceUntil = 0;

      this.combo = 0;
      this.maxCombo = 0;
      this.parryStreak = 0;
      this.stats = { justParry: 0, justDodge: 0, guard: 0, miss: 0 };

      this.activeAttacks = [];
      this.nextPatternBeat = 4; // 1 bar (4 beats) intro count-in groove
      this.patternCursor = 0;

      this.whiffCooldownUntil = 0;
      this.actionLockUntil = 0;
      this.dodgeCooldownUntil = 0;
      this.dodgeIframeStart = -1;
      this.dodgeIframeEnd = -1;
      this.lightSlashCooldownUntil = 0;
      this.bufferedInput = null;
      this.hitstopUntilPerf = 0;

      this.playerOffsetX = 0;
      this.bossOffsetX = 0;
      this.playerPose = 'idle';
      this.playerPoseTimer = 0;
      this.bossPose = 'idle';
      this.bossPoseTimer = 0;
      this.vfx.reset();

      const startTime = this.audio.startCombatMusic(1);
      this.combatStartAudioTime = startTime;

      const phaseCfg = CONFIG.PHASES[0];
      this.showBanner(phaseCfg.name, phaseCfg.jpSubtitle, 2.3);
    }

    async togglePause() {
      if (this.mode === 'PLAYING') {
        this.mode = 'PAUSED';
        await this.audio.pause();
        this.pauseOverlay.classList.remove('hidden');
      } else if (this.mode === 'PAUSED') {
        await this.resumeCombat();
      }
    }

    async resumeCombat() {
      if (this.mode !== 'PAUSED') return;
      await this.audio.resume();
      this.pauseOverlay.classList.add('hidden');
      this.lastFramePerf = performance.now();
      this.mode = 'PLAYING';
    }

    async returnToTitle() {
      this.audio.stopCombatMusic();
      await this.audio.resume();
      this.mode = 'TITLE';
      this.vfx.reset();
      this.hudPauseBtn.classList.add('hidden');
      this.pauseOverlay.classList.add('hidden');
      this.resultOverlay.classList.add('hidden');
      this.titleOverlay.classList.remove('hidden');
    }

    showBanner(title, sub, durationSec = 2.2) {
      this.bannerTitle = title;
      this.bannerSub = sub;
      this.bannerTimer = durationSec;
    }

    // =========================================================================
    // LOOKAHEAD PATTERN DIRECTOR (STRICTLY LOCKED TO AudioContext.currentTime)
    // =========================================================================
    onSixteenthScheduled(sixteenthIdx, _stepTime) {
      if (this.mode !== 'PLAYING' || this.bossBreakActive || this.victorySequenceUntil > 0) return;

      const currentGridBeat = sixteenthIdx / 4;
      // Schedule next boss pattern 2.5 beats before its bar begins so all cues at beat 0.0 schedule cleanly
      if (currentGridBeat >= this.nextPatternBeat - 2.5) {
        this.scheduleNextPattern(this.nextPatternBeat);
      }
    }

    scheduleNextPattern(patStartBeat) {
      const phaseCfg = CONFIG.PHASES[this.phaseIndex];
      const patterns = phaseCfg.patterns;
      const pattern = patterns[this.patternCursor % patterns.length];
      this.patternCursor++;

      for (let i = 0; i < pattern.hits.length; i++) {
        const h = pattern.hits[i];
        const cueTime = this.audio.getTimeForBeat(patStartBeat + h.cueBeat);
        const subCueTime = h.subCueBeat !== undefined
          ? this.audio.getTimeForBeat(patStartBeat + h.subCueBeat)
          : null;
        const impactTime = this.audio.getTimeForBeat(patStartBeat + h.impactBeat);

        const atk = {
          id: this.attackIdCounter++,
          type: h.type,
          cueTime,
          subCueTime,
          impactTime,
          heavyDelay: !!h.heavyDelay,
          seqIndex: h.seqIndex || 0,
          seqTotal: h.seqTotal || 0,
          swingTriggered: false,
          resolved: false,
          result: null
        };

        this.activeAttacks.push(atk);

        // Schedule exact Web Audio telegraph cue sounds!
        this.audio.scheduleAudioEvent(cueTime, (fireTime) => {
          if (this.bossBreakActive || atk.resolved || this.mode !== 'PLAYING') return;
          if (atk.type === 'flurry') {
            this.audio.playCueFlurry(fireTime, atk.seqIndex, atk.seqTotal);
          } else if (atk.type === 'unblockable') {
            this.audio.playCueCrimson(fireTime, 1);
          } else {
            this.audio.playCueCyan(fireTime, atk.heavyDelay);
          }
        });

        if (subCueTime !== null) {
          this.audio.scheduleAudioEvent(subCueTime, (fireTime) => {
            if (this.bossBreakActive || atk.resolved || this.mode !== 'PLAYING') return;
            this.audio.playCueCrimson(fireTime, 2);
          });
        }
      }

      // Always keep pattern starts aligned to 4-beat musical bars
      this.nextPatternBeat = patStartBeat + pattern.lengthBeats;
    }

    // =========================================================================
    // PARRY, DODGE, & FINISH SLASH EXECUTION
    // =========================================================================
    executeParry(rawTime) {
      if (this.bossBreakActive) return;

      const judgeTime = rawTime - this.audio.getOffsetSec();
      // First flush any attacks already overdue before evaluating current input
      this.resolveOverdueAttacks(judgeTime);

      // Find earliest unresolved parryable attack within ±110ms GUARD_WINDOW
      let targetAtk = null;
      for (let i = 0; i < this.activeAttacks.length; i++) {
        const atk = this.activeAttacks[i];
        if (atk.resolved || atk.type === 'unblockable') continue;
        const dt = judgeTime - atk.impactTime;
        if (Math.abs(dt) <= CONFIG.GUARD_WINDOW) {
          targetAtk = atk;
          break;
        }
      }

      const m = this.renderer.getArenaMetrics();
      const clashX = m.playerBaseX + this.playerOffsetX + 44;
      const clashY = m.floorY - 64;

      if (!targetAtk) {
        // Check if player tried to parry a Crimson Unblockable attack!
        for (let i = 0; i < this.activeAttacks.length; i++) {
          const a = this.activeAttacks[i];
          if (!a.resolved && a.type === 'unblockable' && Math.abs(judgeTime - a.impactTime) <= 0.14) {
            this.vfx.spawnPopup(clashX, clashY - 46, 'PARRY不可!', '回避 [K / Shift]', CONFIG.COLORS.CRIMSON, 0.96);
            break;
          }
        }
        // WHIFF: Empty parry -> 220ms whiff cooldown prevents button-mashing!
        this.whiffCooldownUntil = rawTime + CONFIG.WHIFF_COOLDOWN_SEC;
        this.parryStreak = 0;
        this.playerPose = 'whiff';
        this.playerPoseTimer = CONFIG.WHIFF_COOLDOWN_SEC;
        this.audio.playWhiff();
        return;
      }

      const dt = judgeTime - targetAtk.impactTime;
      const absDt = Math.abs(dt);
      const msSigned = Math.round(dt * 1000);
      const msLabel = msSigned === 0 ? 'PERFECT 0ms' : (msSigned > 0 ? `+${msSigned}ms` : `${msSigned}ms`);
      const phaseCfg = CONFIG.PHASES[this.phaseIndex];

      targetAtk.resolved = true;
      // Successful parry/guard resets whiff cooldown so multi-hit flurries chain cleanly!
      this.whiffCooldownUntil = 0;
      this.actionLockUntil = rawTime + 0.055;

      if (absDt <= CONFIG.JUST_PARRY_WINDOW) {
        // =====================================================================
        // JUST PARRY (±55ms)
        // =====================================================================
        targetAtk.result = 'JUST_PARRY';
        this.combo++;
        this.maxCombo = Math.max(this.maxCombo, this.combo);
        this.stats.justParry++;
        this.parryStreak++;

        // Alternate katana deflect pose on every parry!
        this.parryAltToggle = !this.parryAltToggle;
        this.playerPose = this.parryAltToggle ? 'parry_1' : 'parry_2';
        this.playerPoseTimer = 0.20;
        this.bossPose = 'strike';
        this.bossPoseTimer = 0.16;

        // Dynamic arena lunge
        if (targetAtk.type !== 'proj') {
          this.bossOffsetX = -(m.arenaSpan * 0.62);
        }
        this.playerOffsetX = 12;

        // ~50ms Visual Hitstop! (AudioContext & BGM NEVER pause!)
        this.hitstopUntilPerf = performance.now() + CONFIG.HITSTOP_MS;
        this.lastClashPoint = { x: clashX, y: clashY };
        const sparkColor = targetAtk.type === 'flurry' ? CONFIG.COLORS.ORANGE : CONFIG.COLORS.CYAN;
        this.lastClashColor = sparkColor;

        // Hard metallic clash SE + white flash + camera shake + sparks + shockwave + slash arc!
        this.audio.playJustParry(this.parryStreak - 1);
        this.vfx.triggerFlash(0.32, '#ffffff');
        this.vfx.triggerShake(13, 0.14);
        this.vfx.spawnSparks(clashX, clashY, 32, sparkColor, {
          minSpeed: 280,
          maxSpeed: 960,
          spread: Math.PI * 1.8
        });
        this.vfx.spawnRing(clashX, clashY, 138, sparkColor, 0.26, 5);
        this.vfx.spawnSlash(
          clashX - 10,
          clashY + 6,
          76,
          this.parryAltToggle ? -Math.PI * 0.55 : -Math.PI * 0.15,
          this.parryAltToggle ? Math.PI * 0.15 : Math.PI * 0.55,
          sparkColor,
          0.19,
          18
        );
        this.vfx.spawnPopup(clashX, clashY - 48, 'JUST PARRY', msLabel, CONFIG.COLORS.CYAN, 1.12);

        // Increase Boss Posture BREAK Gauge
        const comboBoost = 1 + Math.min(this.combo, 25) * 0.008;
        this.addBossBreak(phaseCfg.justBreakGain * comboBoost, true);
      } else {
        // =====================================================================
        // GUARD (±110ms)
        // =====================================================================
        targetAtk.result = 'GUARD';
        this.stats.guard++;
        this.parryStreak = 0;

        // Small chip damage (clamped at 1 HP)
        this.playerHp = Math.max(1, this.playerHp - CONFIG.CHIP_DAMAGE);
        this.playerPose = 'guard';
        this.playerPoseTimer = 0.20;
        this.playerOffsetX = -22;
        if (targetAtk.type !== 'proj') {
          this.bossOffsetX = -(m.arenaSpan * 0.62);
        }

        this.audio.playGuard();
        this.vfx.triggerShake(6, 0.10);
        this.vfx.spawnSparks(clashX - 8, clashY, 12, '#7eb8ff', {
          minSpeed: 160,
          maxSpeed: 520
        });
        this.vfx.spawnRing(clashX - 8, clashY, 72, '#7eb8ff', 0.20, 3);
        this.vfx.spawnPopup(clashX, clashY - 42, 'GUARD', msLabel, '#9ac7f5', 0.92);

        this.addBossBreak(phaseCfg.guardBreakGain, true);
      }
    }

    executeDodge(rawTime) {
      if (this.bossBreakActive) return;

      const judgeTime = rawTime - this.audio.getOffsetSec();
      this.resolveOverdueAttacks(judgeTime);

      this.dodgeCooldownUntil = rawTime + CONFIG.DODGE_COOLDOWN_SEC;
      this.actionLockUntil = rawTime + 0.115;
      this.dodgeIframeStart = judgeTime - 0.035;
      this.dodgeIframeEnd = judgeTime + CONFIG.DODGE_IFRAME_WINDOW;

      const m = this.renderer.getArenaMetrics();
      const px = m.playerBaseX + this.playerOffsetX;

      // Spawn sleek cyan silhouette afterimages
      this.vfx.spawnAfterimage(px, m.floorY, this.playerPose, 1, 'rgba(0, 240, 255, 0.52)');
      this.playerOffsetX = -68;
      this.playerPose = 'dodge';
      this.playerPoseTimer = 0.22;

      // Check if an Unblockable (or incoming attack) is right on the beat for JUST DODGE!
      let justUnblockable = null;
      for (let i = 0; i < this.activeAttacks.length; i++) {
        const atk = this.activeAttacks[i];
        if (atk.resolved) continue;
        const dt = judgeTime - atk.impactTime;
        if (atk.type === 'unblockable' && Math.abs(dt) <= CONFIG.JUST_DODGE_WINDOW) {
          justUnblockable = atk;
          break;
        }
      }

      if (justUnblockable) {
        justUnblockable.resolved = true;
        justUnblockable.result = 'JUST_DODGE';

        this.combo++;
        this.maxCombo = Math.max(this.maxCombo, this.combo);
        this.stats.justDodge++;

        const dtMs = Math.round((judgeTime - justUnblockable.impactTime) * 1000);
        const msLabel = dtMs === 0 ? 'PERFECT 0ms' : (dtMs > 0 ? `+${dtMs}ms` : `${dtMs}ms`);

        this.bossPose = 'strike';
        this.bossPoseTimer = 0.22;
        this.bossOffsetX = -(m.arenaSpan * 0.72);

        this.audio.playDodge(true);
        this.vfx.triggerFlash(0.22, CONFIG.COLORS.GOLD);
        this.vfx.triggerShake(9, 0.12);
        this.vfx.spawnAfterimage(px - 32, m.floorY, 'dodge', 1, 'rgba(255, 209, 92, 0.58)');
        this.vfx.spawnRing(px, m.floorY - 58, 128, CONFIG.COLORS.GOLD, 0.28, 4, 'diamond');
        this.vfx.spawnSparks(px + 20, m.floorY - 40, 22, CONFIG.COLORS.GOLD, {
          minSpeed: 220,
          maxSpeed: 760
        });
        this.vfx.spawnPopup(px, m.floorY - 115, 'JUST DODGE', `BREAK +BONUS (${msLabel})`, CONFIG.COLORS.GOLD, 1.1);

        const phaseCfg = CONFIG.PHASES[this.phaseIndex];
        this.addBossBreak(phaseCfg.justDodgeBreakGain, true);
      } else {
        this.audio.playDodge(false);
      }
    }

    executeLightSlash(rawTime) {
      this.lightSlashCooldownUntil = rawTime + CONFIG.LIGHT_SLASH_COOLDOWN;
      this.actionLockUntil = rawTime + 0.095;
      this.playerPose = 'light_slash';
      this.playerPoseTimer = 0.16;
      this.playerOffsetX = 28;

      const m = this.renderer.getArenaMetrics();
      const sx = m.playerBaseX + this.playerOffsetX + 46;
      const sy = m.floorY - 62;

      this.audio.playLightSlash();
      this.vfx.spawnSlash(sx, sy, 62, -Math.PI * 0.35, Math.PI * 0.28, CONFIG.COLORS.CYAN, 0.14, 11);
      this.vfx.spawnSparks(sx + 34, sy, 7, CONFIG.COLORS.CYAN, {
        minSpeed: 140,
        maxSpeed: 420
      });

      // Light check slash builds slight posture pressure up to 99% (final Break requires Parry / Just Dodge)
      const phaseCfg = CONFIG.PHASES[this.phaseIndex];
      if (this.bossBreak < 99) {
        this.bossBreak = Math.min(99, this.bossBreak + phaseCfg.lightSlashBreakGain);
      }
    }

    addBossBreak(amount, allowBreakTrigger) {
      if (this.bossBreakActive) return;
      this.bossBreak += amount;
      if (allowBreakTrigger && this.bossBreak >= 100) {
        this.triggerBossBreak();
      } else {
        this.bossBreak = Math.min(99.9, this.bossBreak);
      }
    }

    triggerBossBreak() {
      this.bossBreak = 100;
      this.bossBreakActive = true;
      this.breakExpiresAtBeat = this.audio.getCurrentBeat() + CONFIG.BREAK_DURATION_BEATS;

      // Cancel all remaining queued attacks in the current pattern!
      for (let i = 0; i < this.activeAttacks.length; i++) {
        this.activeAttacks[i].resolved = true;
      }
      this.activeAttacks = [];
      this.audio.clearPendingCues();

      this.audio.setBreakMode(true);
      this.audio.playBossBreak();

      const m = this.renderer.getArenaMetrics();
      const bx = m.bossBaseX;
      const by = m.floorY - 78;
      this.bossOffsetX = 24;

      this.vfx.triggerFlash(0.42, CONFIG.COLORS.GOLD);
      this.vfx.triggerShake(18, 0.26);
      this.vfx.spawnRing(bx, by, 220, CONFIG.COLORS.GOLD, 0.42, 6, 'diamond');
      this.vfx.spawnRing(bx, by, 160, CONFIG.COLORS.CYAN, 0.35, 4);
      this.vfx.spawnSparks(bx, by, 52, CONFIG.COLORS.GOLD, {
        minSpeed: 250,
        maxSpeed: 1050
      });
      this.vfx.spawnPopup(bx, by - 75, 'POSTURE BREAK!!', 'PRESS [L / ENTER]', CONFIG.COLORS.GOLD, 1.3);
    }

    executeFinishSlash() {
      if (!this.bossBreakActive) return;
      this.bossBreakActive = false;

      const isFinalPhase = (this.phaseIndex >= CONFIG.PHASES.length - 1);
      const m = this.renderer.getArenaMetrics();

      // Spawn afterimages as Player dashes straight through the Boss!
      const startX = m.playerBaseX;
      const endOffset = (m.bossBaseX + 95) - m.playerBaseX;
      for (let s = 0; s < 5; s++) {
        const ix = startX + (endOffset * s) / 5;
        this.vfx.spawnAfterimage(ix, m.floorY, 'finish', 1, 'rgba(255, 209, 92, 0.55)');
      }

      this.playerOffsetX = endOffset;
      this.playerPose = 'finish';
      this.playerPoseTimer = 0.65;

      // Dramatic hitstop + dimensional cleave beam across entire screen!
      this.hitstopUntilPerf = performance.now() + CONFIG.FINISH_HITSTOP_MS;
      this.lastClashPoint = { x: m.bossBaseX, y: m.floorY - 78 };
      this.lastClashColor = CONFIG.COLORS.GOLD;

      this.audio.playFinishSlash(isFinalPhase);
      this.vfx.triggerFlash(isFinalPhase ? 0.68 : 0.52, '#ffffff');
      this.vfx.triggerShake(24, 0.36);
      this.vfx.spawnExecutionBeam(0, m.floorY - 38, m.w, m.floorY - 128, CONFIG.COLORS.GOLD, 0.62);
      this.vfx.spawnExecutionBeam(0, m.floorY - 118, m.w, m.floorY - 48, CONFIG.COLORS.CYAN, 0.48);
      this.vfx.spawnRing(m.bossBaseX, m.floorY - 78, 320, CONFIG.COLORS.GOLD, 0.5, 7);
      this.vfx.spawnSparks(m.bossBaseX, m.floorY - 78, 78, CONFIG.COLORS.GOLD, {
        minSpeed: 300,
        maxSpeed: 1280
      });

      if (isFinalPhase) {
        // ALL 3 PHASES SHATTERED -> VICTORY!
        this.vfx.spawnPopup(m.centerX, m.floorY - 140, 'RESONANCE SEVERED!!', 'FINAL EXECUTION', CONFIG.COLORS.GOLD, 1.45);
        this.combatElapsedSec = Math.max(0, this.audio.getRawTime() - this.combatStartAudioTime);
        this.victorySequenceUntil = performance.now() + 1250;
      } else {
        // Advance to next Phase cleanly synced to the master BGM clock!
        this.phaseIndex++;
        this.bossBreak = 0;
        this.patternCursor = 0;
        this.playerHp = Math.min(CONFIG.PLAYER_MAX_HP, this.playerHp + CONFIG.PHASE_CLEAR_HEAL);

        this.audio.setBreakMode(false);
        this.audio.setPhase(this.phaseIndex + 1);

        // Schedule next phase's first pattern on the next clean 4-beat bar boundary (~4+ beats out)
        const curBeat = this.audio.getCurrentBeat();
        this.nextPatternBeat = Math.ceil((curBeat + 4.0) / 4) * 4;

        const nextCfg = CONFIG.PHASES[this.phaseIndex];
        this.showBanner(nextCfg.name, nextCfg.jpSubtitle, 2.5);
        this.vfx.spawnPopup(m.bossBaseX, m.floorY - 135, 'PHASE SHATTERED!', `+${CONFIG.PHASE_CLEAR_HEAL} VITALITY`, CONFIG.COLORS.CYAN, 1.2);
      }
    }

    // =========================================================================
    // OVERDUE ATTACK CHECK (EVADE vs MISS)
    // =========================================================================
    resolveOverdueAttacks(judgeNow) {
      const m = this.renderer.getArenaMetrics();

      for (let i = 0; i < this.activeAttacks.length; i++) {
        const atk = this.activeAttacks[i];
        if (atk.resolved) continue;

        // Visual boss lunge right as impactTime arrives
        if (!atk.swingTriggered && judgeNow >= atk.impactTime) {
          atk.swingTriggered = true;
          this.bossPose = 'strike';
          this.bossPoseTimer = 0.18;
          if (atk.type !== 'proj') {
            this.bossOffsetX = -(m.arenaSpan * 0.65);
            const sx = m.playerBaseX + 32;
            const sy = m.floorY - 66;
            const col = atk.type === 'unblockable'
              ? CONFIG.COLORS.CRIMSON
              : (atk.type === 'flurry' ? CONFIG.COLORS.ORANGE : CONFIG.COLORS.CYAN);
            this.vfx.spawnSlash(sx + 24, sy, 86, Math.PI * 0.65, Math.PI * 1.35, col, 0.16, 15);
          }
        }

        const lateThreshold = atk.type === 'unblockable'
          ? CONFIG.JUST_DODGE_WINDOW
          : CONFIG.GUARD_WINDOW;

        if (judgeNow > atk.impactTime + lateThreshold) {
          atk.resolved = true;

          // Check if Player's Step Dodge i-frames covered this attack's impactTime!
          if (atk.impactTime >= this.dodgeIframeStart && atk.impactTime <= this.dodgeIframeEnd) {
            atk.result = 'EVADE';
            this.stats.guard++;
            const px = m.playerBaseX + this.playerOffsetX;
            this.vfx.spawnPopup(px, m.floorY - 102, 'EVADE', '', '#9beeff', 0.95);
            continue;
          }

          // Otherwise: MISS (Player takes full damage & combo resets!)
          atk.result = 'MISS';
          this.onPlayerDamaged(atk);
          if (this.mode !== 'PLAYING') return;
        }
      }

      // Prune old resolved attacks more than 2 seconds behind
      this.activeAttacks = this.activeAttacks.filter((a) => !a.resolved || (judgeNow - a.impactTime) < 1.5);
    }

    onPlayerDamaged(atk) {
      this.combo = 0;
      this.parryStreak = 0;
      this.stats.miss++;

      let dmg = CONFIG.NORMAL_DAMAGE;
      if (atk.type === 'flurry') dmg = CONFIG.FLURRY_DAMAGE;
      else if (atk.type === 'unblockable') dmg = CONFIG.UNBLOCKABLE_DAMAGE;

      this.playerHp = Math.max(0, this.playerHp - dmg);
      this.playerPose = 'hurt';
      this.playerPoseTimer = 0.28;
      this.playerOffsetX = -46;

      const m = this.renderer.getArenaMetrics();
      const px = m.playerBaseX;
      const py = m.floorY - 60;

      this.audio.playPlayerHit(atk.type === 'unblockable');
      this.vfx.triggerFlash(0.28, CONFIG.COLORS.CRIMSON);
      this.vfx.triggerShake(16, 0.22);
      this.vfx.spawnSparks(px, py, 24, CONFIG.COLORS.CRIMSON, {
        minSpeed: 200,
        maxSpeed: 760
      });
      this.vfx.spawnPopup(px, py - 46, 'MISS', `-${dmg} HP`, CONFIG.COLORS.CRIMSON, 1.15);

      if (this.playerHp <= 0) {
        this.combatElapsedSec = Math.max(0, this.audio.getRawTime() - this.combatStartAudioTime);
        this.openResultScreen(false);
      }
    }

    // =========================================================================
    // RESULT EVALUATION (JUST RATE, MAX COMBO, S/A/B/C RANK, 1-KEY RETRY)
    // =========================================================================
    openResultScreen(isVictory) {
      this.mode = 'RESULT';
      this.resultOpenedPerf = performance.now();
      this.audio.stopCombatMusic();
      this.hudPauseBtn.classList.add('hidden');
      this.resultOverlay.classList.remove('hidden');

      const total = this.stats.justParry + this.stats.justDodge + this.stats.guard + this.stats.miss;
      const justTotal = this.stats.justParry + this.stats.justDodge;
      const justRate = total > 0 ? (justTotal / total) * 100 : 0;

      let rank = 'C';
      if (isVictory) {
        if (justRate >= 82 && this.stats.miss <= 2) rank = 'S';
        else if (justRate >= 88) rank = 'S';
        else if (justRate >= 65) rank = 'A';
        else if (justRate >= 45) rank = 'B';
        else rank = 'C';
      } else {
        if (this.phaseIndex >= 2 && justRate >= 70) rank = 'B';
        else rank = 'C';
      }

      const bannerTag = document.getElementById('resultBannerTag');
      const resultTitle = document.getElementById('resultTitle');
      const resultRank = document.getElementById('resultRank');

      bannerTag.textContent = isVictory ? 'RESONANCE COMPLETE // ALL PHASES CLEARED' : 'SIGNAL LOST // DEFEATED';
      resultTitle.textContent = isVictory ? 'TARGET SHATTERED' : 'BLADE BROKEN';
      resultTitle.className = `result-title ${isVictory ? 'victory' : 'defeat'}`;

      resultRank.textContent = rank;
      resultRank.className = `rank-letter rank-${rank.toLowerCase()}`;

      document.getElementById('statJustRate').textContent = `${justRate.toFixed(1)}%`;
      document.getElementById('statMaxCombo').textContent = String(this.maxCombo);
      document.getElementById('statJustParry').textContent = String(this.stats.justParry);
      document.getElementById('statJustDodge').textContent = String(this.stats.justDodge);
      document.getElementById('statGuard').textContent = String(this.stats.guard);
      document.getElementById('statMiss').textContent = String(this.stats.miss);

      const mins = Math.floor(this.combatElapsedSec / 60);
      const secs = Math.floor(this.combatElapsedSec % 60);
      const timeStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
      document.getElementById('statPhaseTime').textContent = `PHASE ${this.phaseIndex + 1} // ${timeStr}`;
    }

    // =========================================================================
    // MAIN RENDER & UPDATE LOOP
    // =========================================================================
    loop(perfNow) {
      const realDt = Math.min(0.05, Math.max(0, (perfNow - this.lastFramePerf) / 1000));
      this.lastFramePerf = perfNow;

      const isHitstopped = perfNow < this.hitstopUntilPerf;

      // Screen shake & flash update continuously so hitstop vibrates with energy
      this.vfx.updateScreenFX(realDt);

      if (this.mode === 'PLAYING') {
        const rawNow = this.audio.getRawTime();
        const judgeNow = this.audio.getJudgmentTime();

        // Check Victory linger completion
        if (this.victorySequenceUntil > 0 && perfNow >= this.victorySequenceUntil) {
          this.victorySequenceUntil = 0;
          this.openResultScreen(true);
        }

        if (this.mode === 'PLAYING' && this.victorySequenceUntil === 0) {
          // 1. Process 70ms pre-input buffer as soon as action cooldowns expire!
          if (this.bufferedInput) {
            if (rawNow > this.bufferedInput.expiresAt) {
              this.bufferedInput = null;
            } else if (rawNow >= this.actionLockUntil) {
              const act = this.bufferedInput.action;
              if (act === 'parry' && rawNow >= this.whiffCooldownUntil) {
                this.bufferedInput = null;
                this.executeParry(rawNow);
              } else if (act === 'dodge' && rawNow >= this.dodgeCooldownUntil) {
                this.bufferedInput = null;
                this.executeDodge(rawNow);
              } else if (act === 'slash' && (this.bossBreakActive || (rawNow >= this.lightSlashCooldownUntil && rawNow >= this.whiffCooldownUntil))) {
                this.bufferedInput = null;
                if (this.bossBreakActive) this.executeFinishSlash();
                else this.executeLightSlash(rawNow);
              }
            }
          }

          // 2. Check Boss Break window timeout (recovers to 65% if player ignores Finish Slash for 8 beats)
          if (this.bossBreakActive && this.audio.getCurrentBeat() >= this.breakExpiresAtBeat) {
            this.bossBreakActive = false;
            this.bossBreak = 65;
            this.audio.setBreakMode(false);
            const curBeat = this.audio.getCurrentBeat();
            this.nextPatternBeat = Math.ceil((curBeat + 2.5) / 4) * 4;
          }

          // 3. Evaluate overdue enemy attacks against AudioContext judgment clock
          if (!this.bossBreakActive) {
            this.resolveOverdueAttacks(judgeNow);
          }
        }
      }

      // Freeze character poses & particle positions during ~50ms hitstop!
      const m = this.renderer.getArenaMetrics();
      if (!isHitstopped && this.mode !== 'PAUSED') {
        this.visualTime += realDt;
        this.vfx.updateWorldFX(realDt, m.floorY);

        // Smooth HP damage trail
        if (this.playerHpTrail > this.playerHp) {
          this.playerHpTrail = Math.max(this.playerHp, this.playerHpTrail - realDt * 36);
        } else {
          this.playerHpTrail = this.playerHp;
        }

        // Spring positions back to neutral arena stance
        this.playerOffsetX += (0 - this.playerOffsetX) * Math.min(1, realDt * 11);
        this.bossOffsetX += (0 - this.bossOffsetX) * Math.min(1, realDt * 9.5);

        if (this.playerPoseTimer > 0) {
          this.playerPoseTimer -= realDt;
          if (this.playerPoseTimer <= 0) this.playerPose = 'idle';
        }
        if (this.bossPoseTimer > 0) {
          this.bossPoseTimer -= realDt;
          if (this.bossPoseTimer <= 0) this.bossPose = 'idle';
        }
        if (this.bannerTimer > 0) {
          this.bannerTimer = Math.max(0, this.bannerTimer - realDt);
        }
      }

      const rawTime = this.audio.getRawTime();
      const judgeTime = this.audio.getJudgmentTime();
      const curBeat = this.audio.getCurrentBeat();
      const breakRemRatio = this.bossBreakActive
        ? Math.max(0, (this.breakExpiresAtBeat - curBeat) / CONFIG.BREAK_DURATION_BEATS)
        : 0;

      // Render current frame
      this.renderer.render({
        mode: this.mode,
        phaseIndex: this.phaseIndex,
        playerHp: this.playerHp,
        playerHpTrail: this.playerHpTrail,
        bossBreak: this.bossBreak,
        bossBreakActive: this.bossBreakActive,
        breakRemainingRatio: breakRemRatio,
        combo: this.combo,
        offsetMs: this.audio.offsetMs,
        perceivedTime: this.mode === 'TITLE' ? this.visualTime : rawTime,
        perceivedBeat: this.mode === 'TITLE' ? (this.visualTime / CONFIG.BEAT_SEC) : curBeat,
        visualTime: this.visualTime,
        activeAttacks: this.activeAttacks,
        playerX: m.playerBaseX + this.playerOffsetX,
        bossX: m.bossBaseX + this.bossOffsetX,
        playerPose: this.playerPose,
        playerPoseTimer: this.playerPoseTimer,
        bossPose: this.bossPose,
        playerWhiffActive: rawTime < this.whiffCooldownUntil,
        dodgeIframesActive: judgeTime >= this.dodgeIframeStart && judgeTime <= this.dodgeIframeEnd,
        isHitstopped,
        lastClashPoint: this.lastClashPoint,
        lastClashColor: this.lastClashColor,
        bannerTitle: this.bannerTitle,
        bannerSub: this.bannerSub,
        bannerTimer: this.bannerTimer,
        vfx: this.vfx
      });

      requestAnimationFrame((t) => this.loop(t));
    }
  }

  window.addEventListener('DOMContentLoaded', () => {
    window.RB.game = new Game();
  });
})();

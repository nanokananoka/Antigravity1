(function () {
  'use strict';

  window.RB = window.RB || {};

  const BPM = 128;
  const BEAT_SEC = 60 / BPM; // 0.46875s (468.75ms)

  const CONFIG = {
    BPM,
    BEAT_SEC,
    SIXTEENTH_SEC: BEAT_SEC / 4,

    // Strict timing windows (seconds)
    JUST_PARRY_WINDOW: 0.055,     // ±55ms
    GUARD_WINDOW: 0.110,          // ±110ms
    JUST_DODGE_WINDOW: 0.068,     // ±68ms on beat for Just Dodge
    DODGE_IFRAME_WINDOW: 0.145,   // ±145ms invulnerability window

    // Input feel parameters (seconds)
    INPUT_BUFFER_SEC: 0.070,      // 70ms pre-input buffer
    WHIFF_COOLDOWN_SEC: 0.220,    // 220ms cooldown on empty parry whiff
    DODGE_COOLDOWN_SEC: 0.270,    // Step dodge cooldown
    LIGHT_SLASH_COOLDOWN: 0.240,  // Light check slash interval
    HITSTOP_MS: 50,               // ~50ms visual hitstop (AudioContext never stops)
    FINISH_HITSTOP_MS: 110,       // Extra dramatic freeze on Finish Slash

    // Offset bounds
    OFFSET_MIN_MS: -100,
    OFFSET_MAX_MS: 100,
    STORAGE_KEY_OFFSET: 'resonance_blade_offset_ms',

    // Player & Boss combat tuning
    PLAYER_MAX_HP: 100,
    CHIP_DAMAGE: 4,               // Guard chip damage (non-lethal, stops at 1 HP)
    NORMAL_DAMAGE: 18,
    FLURRY_DAMAGE: 14,
    UNBLOCKABLE_DAMAGE: 28,
    PHASE_CLEAR_HEAL: 28,
    BREAK_DURATION_BEATS: 8,      // Boss stays staggered for 8 beats waiting for Finish Slash

    // Colors
    COLORS: {
      BG_TOP: '#040711',
      BG_BOTTOM: '#0b152c',
      CYAN: '#00f0ff',
      CYAN_GLOW: 'rgba(0, 240, 255, 0.75)',
      ORANGE: '#ff9900',
      ORANGE_GLOW: 'rgba(255, 153, 0, 0.8)',
      CRIMSON: '#ff1e4d',
      CRIMSON_GLOW: 'rgba(255, 30, 77, 0.85)',
      GOLD: '#ffd15c',
      WHITE: '#ffffff',
      PLAYER_CORE: '#e8f7ff',
      BOSS_CORE: '#121a2e'
    },

    PHASES: [
      {
        id: 1,
        name: 'PHASE I // AWAKENING',
        jpSubtitle: '第一幕：共鳴覚醒',
        bossTitle: 'VALKYRIE-01 : ECHO WARDEN',
        justBreakGain: 14.5,
        guardBreakGain: 3.5,
        justDodgeBreakGain: 17.0,
        lightSlashBreakGain: 2.0,
        accentColor: '#00f0ff',
        // Phase 1: Quarter-note (表拍) normal slashes, projectiles, and single unblockables.
        // Every hit has a clear 1 to 2 beat visual & audio telegraph.
        patterns: [
          {
            name: 'Dual Measure Slash',
            lengthBeats: 4,
            hits: [
              { cueBeat: 0.0, impactBeat: 1.0, type: 'slash', label: 'SLASH' },
              { cueBeat: 2.0, impactBeat: 3.0, type: 'slash', label: 'SLASH' }
            ]
          },
          {
            name: 'Resonance Wave & Cleave',
            lengthBeats: 4,
            hits: [
              { cueBeat: 0.0, impactBeat: 2.0, type: 'proj', label: 'WAVE' },
              { cueBeat: 2.0, impactBeat: 3.0, type: 'slash', label: 'SLASH' }
            ]
          },
          {
            name: 'Crimson Warning',
            lengthBeats: 4,
            hits: [
              { cueBeat: 0.0, impactBeat: 1.0, type: 'slash', label: 'SLASH' },
              { cueBeat: 1.0, subCueBeat: 2.0, impactBeat: 3.0, type: 'unblockable', label: 'DANGER' }
            ]
          },
          {
            name: 'Steady Threefold',
            lengthBeats: 8,
            hits: [
              { cueBeat: 0.0, impactBeat: 1.0, type: 'slash', label: 'SLASH' },
              { cueBeat: 1.0, impactBeat: 2.0, type: 'slash', label: 'SLASH' },
              { cueBeat: 3.0, impactBeat: 5.0, type: 'proj', label: 'WAVE' },
              { cueBeat: 5.0, subCueBeat: 6.0, impactBeat: 7.0, type: 'unblockable', label: 'DANGER' }
            ]
          }
        ]
      },
      {
        id: 2,
        name: 'PHASE II // ACCELERATION',
        jpSubtitle: '第二幕：疾駆連閃',
        bossTitle: 'VALKYRIE-01 : OVERCLOCKED',
        justBreakGain: 10.8,
        guardBreakGain: 2.8,
        justDodgeBreakGain: 14.5,
        lightSlashBreakGain: 1.6,
        accentColor: '#ff9900',
        // Phase 2: 8th-note 2-hit & 3-hit Orange rushes ("タン・タン・タン"), syncopated offbeats, layered BGM.
        patterns: [
          {
            name: 'Triple Rush (8th)',
            lengthBeats: 4,
            hits: [
              // Call-and-response: cues at 0.0, 0.5, 1.0 -> impacts at 2.0, 2.5, 3.0
              { cueBeat: 0.0, impactBeat: 2.0, type: 'flurry', seqIndex: 1, seqTotal: 3 },
              { cueBeat: 0.5, impactBeat: 2.5, type: 'flurry', seqIndex: 2, seqTotal: 3 },
              { cueBeat: 1.0, impactBeat: 3.0, type: 'flurry', seqIndex: 3, seqTotal: 3 }
            ]
          },
          {
            name: 'Double Rush & Offbeat Wave',
            lengthBeats: 4,
            hits: [
              { cueBeat: 0.0, impactBeat: 1.0, type: 'flurry', seqIndex: 1, seqTotal: 2 },
              { cueBeat: 0.5, impactBeat: 1.5, type: 'flurry', seqIndex: 2, seqTotal: 2 },
              { cueBeat: 1.5, impactBeat: 3.5, type: 'proj', label: 'OFFBEAT' }
            ]
          },
          {
            name: 'Syncopated Hunt',
            lengthBeats: 8,
            hits: [
              { cueBeat: 0.0, impactBeat: 2.0, type: 'proj', label: 'WAVE' },
              { cueBeat: 1.5, impactBeat: 2.5, type: 'slash', label: 'SYNC' },
              { cueBeat: 3.0, impactBeat: 4.5, type: 'flurry', seqIndex: 1, seqTotal: 2 },
              { cueBeat: 3.5, impactBeat: 5.0, type: 'flurry', seqIndex: 2, seqTotal: 2 },
              { cueBeat: 5.0, subCueBeat: 6.0, impactBeat: 7.0, type: 'unblockable', label: 'DANGER' }
            ]
          },
          {
            name: 'Triplet Waltz',
            lengthBeats: 8,
            hits: [
              // Quarter-note triplets across 2 beats: spacing 2/3 beat
              { cueBeat: 0.0, impactBeat: 2.0, type: 'flurry', seqIndex: 1, seqTotal: 3 },
              { cueBeat: 0.667, impactBeat: 2.667, type: 'flurry', seqIndex: 2, seqTotal: 3 },
              { cueBeat: 1.333, impactBeat: 3.333, type: 'flurry', seqIndex: 3, seqTotal: 3 },
              { cueBeat: 4.0, impactBeat: 5.0, type: 'slash', label: 'SLASH' },
              { cueBeat: 5.0, subCueBeat: 6.0, impactBeat: 7.0, type: 'unblockable', label: 'DANGER' }
            ]
          }
        ]
      },
      {
        id: 3,
        name: 'PHASE III // SINGULARITY',
        jpSubtitle: '最終幕：共鳴臨界',
        bossTitle: 'VALKYRIE-ZERO : SERAPH OF RESONANCE',
        justBreakGain: 8.6,
        guardBreakGain: 2.2,
        justDodgeBreakGain: 13.5,
        lightSlashBreakGain: 1.4,
        accentColor: '#ff1e4d',
        // Phase 3: Flurry immediately into Unblockable, 3-连符 bursts, and delayed heavy strikes.
        patterns: [
          {
            name: 'Rush Into Crimson',
            lengthBeats: 8,
            hits: [
              // 3-hit 8th rush (2.0, 2.5, 3.0) immediately followed by Crimson Unblockable on 4.0!
              { cueBeat: 0.0, impactBeat: 2.0, type: 'flurry', seqIndex: 1, seqTotal: 3 },
              { cueBeat: 0.5, impactBeat: 2.5, type: 'flurry', seqIndex: 2, seqTotal: 3 },
              { cueBeat: 1.0, impactBeat: 3.0, type: 'flurry', seqIndex: 3, seqTotal: 3 },
              { cueBeat: 2.0, subCueBeat: 3.0, impactBeat: 4.0, type: 'unblockable', label: 'DANGER' },
              { cueBeat: 4.5, impactBeat: 6.5, type: 'proj', label: 'WAVE' },
              { cueBeat: 6.0, impactBeat: 7.0, type: 'slash', label: 'SLASH' }
            ]
          },
          {
            name: 'Delayed Feint & Sever',
            lengthBeats: 8,
            hits: [
              { cueBeat: 0.0, impactBeat: 1.0, type: 'slash', label: 'SLASH' },
              // Intentional 1.5-beat heavy delay landing on offbeat 3.5!
              { cueBeat: 1.5, impactBeat: 3.5, type: 'slash', heavyDelay: true, label: 'DELAY' },
              { cueBeat: 4.0, impactBeat: 5.5, type: 'flurry', seqIndex: 1, seqTotal: 3 },
              { cueBeat: 4.5, impactBeat: 6.0, type: 'flurry', seqIndex: 2, seqTotal: 3 },
              { cueBeat: 5.0, impactBeat: 6.5, type: 'flurry', seqIndex: 3, seqTotal: 3 }
            ]
          },
          {
            name: 'Lightning Triplet & Crimson',
            lengthBeats: 8,
            hits: [
              // Fast 1-beat 8th-note triplet burst (spacing 1/3 beat: 2.0, 2.333, 2.667) + pause + Unblockable on 4.0
              { cueBeat: 0.0, impactBeat: 2.0, type: 'flurry', seqIndex: 1, seqTotal: 3 },
              { cueBeat: 0.333, impactBeat: 2.333, type: 'flurry', seqIndex: 2, seqTotal: 3 },
              { cueBeat: 0.667, impactBeat: 2.667, type: 'flurry', seqIndex: 3, seqTotal: 3 },
              { cueBeat: 2.0, subCueBeat: 3.0, impactBeat: 4.0, type: 'unblockable', label: 'DANGER' },
              { cueBeat: 4.5, impactBeat: 5.5, type: 'proj', label: 'WAVE' },
              { cueBeat: 5.0, impactBeat: 6.5, type: 'slash', heavyDelay: true, label: 'DELAY' }
            ]
          },
          {
            name: 'Singularity Finale',
            lengthBeats: 8,
            hits: [
              { cueBeat: 0.0, impactBeat: 1.5, type: 'proj', label: 'WAVE' },
              { cueBeat: 0.5, impactBeat: 2.0, type: 'flurry', seqIndex: 1, seqTotal: 4 },
              { cueBeat: 1.0, impactBeat: 2.5, type: 'flurry', seqIndex: 2, seqTotal: 4 },
              { cueBeat: 1.5, impactBeat: 3.0, type: 'flurry', seqIndex: 3, seqTotal: 4 },
              { cueBeat: 2.0, impactBeat: 3.5, type: 'flurry', seqIndex: 4, seqTotal: 4 },
              { cueBeat: 3.0, subCueBeat: 4.0, impactBeat: 5.0, type: 'unblockable', label: 'DANGER' },
              { cueBeat: 5.0, impactBeat: 7.0, type: 'slash', heavyDelay: true, label: 'DELAY' }
            ]
          }
        ]
      }
    ]
  };

  window.RB.CONFIG = CONFIG;
})();

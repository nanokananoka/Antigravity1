(function () {
  'use strict';

  window.RB = window.RB || {};
  const CONFIG = window.RB.CONFIG;

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.width = 1280;
      this.height = 720;
      this.dpr = 1;

      // Scarf spring nodes for Player
      this.scarfNodes = [];
      for (let i = 0; i < 6; i++) {
        this.scarfNodes.push({ x: 0, y: 0 });
      }

      this.resize();
      window.addEventListener('resize', () => this.resize());
    }

    resize() {
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.width = window.innerWidth;
      this.height = window.innerHeight;
      this.canvas.width = Math.floor(this.width * this.dpr);
      this.canvas.height = Math.floor(this.height * this.dpr);
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }

    getArenaMetrics() {
      const w = this.width;
      const h = this.height;
      const floorY = h * 0.73;
      const centerX = w * 0.5;
      const arenaSpan = Math.min(w * 0.34, 340);
      const playerBaseX = centerX - arenaSpan * 0.52;
      const bossBaseX = centerX + arenaSpan * 0.52;
      const clashX = centerX - arenaSpan * 0.08;
      const clashY = floorY - 76;
      return { w, h, floorY, centerX, arenaSpan, playerBaseX, bossBaseX, clashX, clashY };
    }

    render(state) {
      const ctx = this.ctx;
      const m = this.getArenaMetrics();
      const vfx = state.vfx;

      ctx.save();

      // 1. Background sky & beat-reactive cyber-shrine arena
      this.drawBackground(ctx, m, state);

      // Apply camera shake for world space
      ctx.save();
      ctx.translate(vfx.shakeX, vfx.shakeY);

      // 2. Perspective floor & arena stage
      this.drawFloor(ctx, m, state);

      // 3. Incoming attack ground / laser telegraphs behind characters
      this.drawPreCharacterTelegraphs(ctx, m, state);

      // 4. Player afterimages
      for (let i = 0; i < vfx.afterimages.length; i++) {
        const a = vfx.afterimages[i];
        const alpha = (a.life / a.maxLife) * 0.48;
        this.drawPlayerSilhouette(ctx, a.x, a.y, a.pose, 0, alpha, a.color, state, true);
      }

      // 5. Boss Silhouette & Articulated Weapon
      this.drawBoss(ctx, m, state);

      // 6. Player Silhouette & Scarf & Katana
      this.drawPlayer(ctx, m, state);

      // 7. Foreground Projectiles & Converging Telegraph Reticles
      this.drawForegroundTelegraphs(ctx, m, state);

      // 8. Additive Slash Arcs, Shockwaves, Sparks, Dimensional Beams
      this.drawVFX(ctx, m, state);

      // 9. Hitstop High-Contrast Clash Starburst!
      if (state.isHitstopped && state.lastClashPoint) {
        this.drawHitstopFlare(ctx, state.lastClashPoint.x, state.lastClashPoint.y, state.lastClashColor);
      }

      // 10. Floating Judgment Popups
      this.drawPopups(ctx, vfx.popups);

      ctx.restore(); // End camera shake

      // 11. Screen Impact Flash (brief crisp white/color flash)
      if (vfx.flashAlpha > 0.005) {
        ctx.save();
        ctx.globalAlpha = vfx.flashAlpha;
        ctx.fillStyle = vfx.flashColor;
        ctx.fillRect(0, 0, m.w, m.h);
        ctx.restore();
      }

      // 12. Phase Transition Banner / Break Execution Prompt / Combat HUD / Beat Indicator
      if (state.mode === 'PLAYING' || state.mode === 'PAUSED' || state.mode === 'RESULT') {
        this.drawHUD(ctx, m, state);
        this.drawBottomBeatIndicator(ctx, m, state);
      }

      ctx.restore();
    }

    drawBackground(ctx, m, state) {
      const { w, h, floorY, centerX } = m;
      const phase = state.phaseIndex + 1;
      const beatFrac = ((state.perceivedBeat % 1) + 1) % 1;
      const beatPulse = Math.pow(1 - beatFrac, 3);

      // Deep midnight navy gradient
      const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
      if (phase === 1) {
        bgGrad.addColorStop(0, '#03060f');
        bgGrad.addColorStop(0.65, '#071226');
        bgGrad.addColorStop(1, '#040914');
      } else if (phase === 2) {
        bgGrad.addColorStop(0, '#050712');
        bgGrad.addColorStop(0.65, '#0c1630');
        bgGrad.addColorStop(1, '#060a16');
      } else {
        bgGrad.addColorStop(0, '#090512');
        bgGrad.addColorStop(0.65, '#170d29');
        bgGrad.addColorStop(1, '#070612');
      }
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, w, h);

      // Central Resonance Halo in background
      const haloY = floorY - 155;
      const haloRadius = Math.min(w, h) * 0.27 + beatPulse * 10;
      const accent = phase === 1 ? '0, 240, 255' : (phase === 2 ? '255, 165, 30' : '255, 35, 85');

      const radGrad = ctx.createRadialGradient(centerX, haloY, haloRadius * 0.1, centerX, haloY, haloRadius * 1.6);
      radGrad.addColorStop(0, `rgba(${accent}, ${0.09 + beatPulse * 0.06})`);
      radGrad.addColorStop(0.55, 'rgba(0, 160, 255, 0.04)');
      radGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = radGrad;
      ctx.fillRect(0, 0, w, floorY + 40);

      // Sacred geometric ring behind combatants
      ctx.save();
      ctx.translate(centerX, haloY);
      ctx.strokeStyle = `rgba(${accent}, ${0.14 + beatPulse * 0.12})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, haloRadius, 0, Math.PI * 2);
      ctx.stroke();

      ctx.rotate(state.visualTime * 0.12);
      ctx.strokeStyle = 'rgba(0, 240, 255, 0.10)';
      ctx.strokeRect(-haloRadius * 0.68, -haloRadius * 0.68, haloRadius * 1.36, haloRadius * 1.36);
      ctx.rotate(Math.PI * 0.25);
      ctx.strokeRect(-haloRadius * 0.68, -haloRadius * 0.68, haloRadius * 1.36, haloRadius * 1.36);
      ctx.restore();

      // Distant monolith silhouettes
      ctx.fillStyle = 'rgba(6, 12, 24, 0.85)';
      const pillars = [-0.42, -0.28, 0.28, 0.42];
      pillars.forEach((px, idx) => {
        const x = centerX + w * px;
        const pw = 26 + (idx % 2) * 16;
        const ph = 180 + (idx % 2) * 90;
        ctx.fillRect(x - pw * 0.5, floorY - ph, pw, ph);
        ctx.fillStyle = `rgba(${accent}, ${0.12 + beatPulse * 0.15})`;
        ctx.fillRect(x - 1, floorY - ph + 18, 2, ph - 36);
        ctx.fillStyle = 'rgba(6, 12, 24, 0.85)';
      });

      // Ambient floating embers
      const embers = state.vfx.embers;
      for (let i = 0; i < embers.length; i++) {
        const e = embers[i];
        ctx.fillStyle = `rgba(${accent}, ${e.alpha})`;
        ctx.fillRect(e.x * w, e.y * floorY, e.size, e.size);
      }
    }

    drawFloor(ctx, m, state) {
      const { w, h, floorY, centerX } = m;
      const beatFrac = ((state.perceivedBeat % 1) + 1) % 1;
      const beatPulse = Math.pow(1 - beatFrac, 3);

      // Dark reflective floor base
      const floorGrad = ctx.createLinearGradient(0, floorY, 0, h);
      floorGrad.addColorStop(0, '#091731');
      floorGrad.addColorStop(0.25, '#050c1b');
      floorGrad.addColorStop(1, '#02050c');
      ctx.fillStyle = floorGrad;
      ctx.fillRect(0, floorY, w, h - floorY);

      // Perspective grid lines
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, floorY, w, h - floorY);
      ctx.clip();

      ctx.strokeStyle = `rgba(0, 240, 255, ${0.11 + beatPulse * 0.08})`;
      ctx.lineWidth = 1;

      for (let i = -10; i <= 10; i++) {
        const topX = centerX + i * 58;
        const botX = centerX + i * 230;
        ctx.beginPath();
        ctx.moveTo(topX, floorY);
        ctx.lineTo(botX, h);
        ctx.stroke();
      }

      // Horizontal perspective lines
      const rows = [8, 22, 44, 76, 120, 180];
      for (let r = 0; r < rows.length; r++) {
        const y = floorY + rows[r];
        if (y < h) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
          ctx.stroke();
        }
      }
      ctx.restore();

      // Glowing horizon line
      ctx.save();
      ctx.shadowBlur = 16;
      ctx.shadowColor = CONFIG.COLORS.CYAN;
      ctx.strokeStyle = `rgba(0, 240, 255, ${0.55 + beatPulse * 0.35})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, floorY);
      ctx.lineTo(w, floorY);
      ctx.stroke();
      ctx.restore();
    }

    drawPreCharacterTelegraphs(ctx, m, state) {
      const now = state.perceivedTime;
      const attacks = state.activeAttacks;

      for (let i = 0; i < attacks.length; i++) {
        const atk = attacks[i];
        if (atk.resolved || now < atk.cueTime) continue;

        if (atk.type === 'unblockable') {
          const span = Math.max(0.05, atk.impactTime - atk.cueTime);
          const prog = Math.max(0, Math.min(1, (now - atk.cueTime) / span));

          // Crimson ground danger zone along the arena floor
          ctx.save();
          const grad = ctx.createLinearGradient(state.bossX, m.floorY, state.playerX - 90, m.floorY);
          grad.addColorStop(0, `rgba(255, 30, 77, ${0.15 + prog * 0.45})`);
          grad.addColorStop(1, 'rgba(255, 30, 77, 0)');
          ctx.fillStyle = grad;
          ctx.fillRect(state.playerX - 90, m.floorY - 8 - prog * 10, (state.bossX - state.playerX) + 120, 16 + prog * 14);

          // Laser lock-on line
          ctx.strokeStyle = `rgba(255, 45, 90, ${0.4 + prog * 0.6})`;
          ctx.lineWidth = 2 + prog * 3;
          ctx.setLineDash([12, 8]);
          ctx.beginPath();
          ctx.moveTo(state.bossX - 20, m.floorY - 85);
          ctx.lineTo(state.playerX - 40, m.floorY - 62);
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // =========================================================================
    // PLAYER SILHOUETTE & SCARF & KATANA
    // =========================================================================
    drawPlayer(ctx, m, state) {
      const px = state.playerX;
      const py = m.floorY;

      // Update flowing scarf spring chain
      const anchorX = px - 8;
      const anchorY = py - 74;
      this.scarfNodes[0].x = anchorX;
      this.scarfNodes[0].y = anchorY;
      for (let i = 1; i < this.scarfNodes.length; i++) {
        const prev = this.scarfNodes[i - 1];
        const cur = this.scarfNodes[i];
        const targetX = prev.x - 13 - Math.sin(state.visualTime * 7 + i * 0.9) * 2.5;
        const targetY = prev.y - 2 + Math.cos(state.visualTime * 6 + i * 0.8) * 3.5;
        cur.x += (targetX - cur.x) * 0.38;
        cur.y += (targetY - cur.y) * 0.38;
      }

      // Ground shadow
      ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.beginPath();
      ctx.ellipse(px, py + 3, 34, 7, 0, 0, Math.PI * 2);
      ctx.fill();

      // Draw flowing cyan scarf
      ctx.save();
      ctx.strokeStyle = state.playerWhiffActive ? 'rgba(110, 140, 175, 0.65)' : 'rgba(0, 240, 255, 0.85)';
      ctx.shadowBlur = 12;
      ctx.shadowColor = CONFIG.COLORS.CYAN;
      ctx.lineCap = 'round';
      for (let i = 0; i < this.scarfNodes.length - 1; i++) {
        ctx.lineWidth = 8 - i * 1.1;
        ctx.beginPath();
        ctx.moveTo(this.scarfNodes[i].x, this.scarfNodes[i].y);
        ctx.lineTo(this.scarfNodes[i + 1].x, this.scarfNodes[i + 1].y);
        ctx.stroke();
      }
      ctx.restore();

      const rimColor = state.playerPose === 'hurt'
        ? CONFIG.COLORS.CRIMSON
        : (state.playerWhiffActive ? '#6d8299' : CONFIG.COLORS.CYAN);

      this.drawPlayerSilhouette(ctx, px, py, state.playerPose, state.playerPoseTimer, 1.0, rimColor, state, false);

      // Step dodge i-frame hexagonal barrier
      if (state.dodgeIframesActive) {
        ctx.save();
        ctx.translate(px, py - 56);
        ctx.strokeStyle = 'rgba(0, 240, 255, 0.75)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = (Math.PI / 3) * i + state.visualTime * 4;
          const rx = Math.cos(a) * 48;
          const ry = Math.sin(a) * 62;
          if (i === 0) ctx.moveTo(rx, ry);
          else ctx.lineTo(rx, ry);
        }
        ctx.closePath();
        ctx.stroke();
        ctx.restore();
      }
    }

    drawPlayerSilhouette(ctx, x, y, pose, poseTimer, alpha, rimColor, state, isGhost) {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(x, y);

      const beatBob = Math.sin(state.perceivedBeat * Math.PI * 2) * 2.0;

      let lean = 0.08;
      let crouch = 0;
      let swordStart = { x: 10, y: -56 };
      let swordEnd = { x: 76, y: -82 };
      let bladeGlow = CONFIG.COLORS.CYAN;

      if (pose === 'parry_1') {
        lean = 0.22;
        crouch = 4;
        swordStart = { x: 16, y: -44 };
        swordEnd = { x: 64, y: -118 };
        bladeGlow = '#ffffff';
      } else if (pose === 'parry_2') {
        lean = 0.18;
        crouch = 6;
        swordStart = { x: 22, y: -88 };
        swordEnd = { x: 68, y: -26 };
        bladeGlow = '#ffffff';
      } else if (pose === 'guard') {
        lean = -0.10;
        crouch = 7;
        swordStart = { x: 24, y: -32 };
        swordEnd = { x: 28, y: -106 };
        bladeGlow = '#7ec8ff';
      } else if (pose === 'whiff') {
        lean = 0.30;
        crouch = 8;
        swordStart = { x: 12, y: -48 };
        swordEnd = { x: 66, y: -18 };
        bladeGlow = '#5a6e85';
      } else if (pose === 'dodge') {
        lean = -0.32;
        crouch = 14;
        swordStart = { x: -12, y: -44 };
        swordEnd = { x: -74, y: -34 };
      } else if (pose === 'light_slash') {
        lean = 0.34;
        crouch = 6;
        swordStart = { x: 18, y: -58 };
        swordEnd = { x: 98, y: -68 };
        bladeGlow = '#aefaff';
      } else if (pose === 'finish') {
        lean = 0.44;
        crouch = 12;
        swordStart = { x: 12, y: -52 };
        swordEnd = { x: 112, y: -46 };
        bladeGlow = CONFIG.COLORS.GOLD;
      } else if (pose === 'hurt') {
        lean = -0.35;
        crouch = 6;
        swordStart = { x: -6, y: -42 };
        swordEnd = { x: 38, y: -18 };
        bladeGlow = CONFIG.COLORS.CRIMSON;
      } else {
        // Ready idle stance
        swordStart = { x: 12, y: -52 + beatBob };
        swordEnd = { x: 78, y: -74 + beatBob * 0.6 };
      }

      const bodyFill = isGhost ? rimColor : '#091122';
      ctx.fillStyle = bodyFill;
      ctx.strokeStyle = rimColor;
      ctx.lineWidth = 2.2;
      if (!isGhost) {
        ctx.shadowBlur = 12;
        ctx.shadowColor = rimColor;
      }

      // Legs
      ctx.beginPath();
      ctx.moveTo(-18, 0);
      ctx.lineTo(-6 + lean * 18, -38 + crouch);
      ctx.lineTo(10 + lean * 18, -38 + crouch);
      ctx.lineTo(22, 0);
      ctx.lineTo(13, 0);
      ctx.lineTo(3 + lean * 14, -28 + crouch);
      ctx.lineTo(-9, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Torso & Hakama/Coat silhouette
      ctx.beginPath();
      ctx.moveTo(-14 + lean * 12, -34 + crouch);
      ctx.lineTo(-8 + lean * 28, -78 + crouch + beatBob);
      ctx.lineTo(14 + lean * 28, -76 + crouch + beatBob);
      ctx.lineTo(16 + lean * 14, -34 + crouch);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Head & Ronin Visor
      const headX = 4 + lean * 34;
      const headY = -91 + crouch + beatBob;
      ctx.beginPath();
      ctx.arc(headX, headY, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (!isGhost) {
        // Glowing Cyan Visor Slit
        ctx.fillStyle = '#ffffff';
        ctx.shadowBlur = 10;
        ctx.shadowColor = CONFIG.COLORS.CYAN;
        ctx.fillRect(headX + 2, headY - 3, 10, 3.2);
      }

      // Resonance Katana
      if (!isGhost) {
        ctx.save();
        ctx.shadowBlur = 18;
        ctx.shadowColor = bladeGlow;
        ctx.strokeStyle = bladeGlow;
        ctx.lineWidth = 5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(swordStart.x, swordStart.y);
        ctx.lineTo(swordEnd.x, swordEnd.y);
        ctx.stroke();

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(swordStart.x, swordStart.y);
        ctx.lineTo(swordEnd.x, swordEnd.y);
        ctx.stroke();
        ctx.restore();
      }

      ctx.restore();
    }

    // =========================================================================
    // BOSS SILHOUETTE ("VALKYRIE OF RESONANCE")
    // =========================================================================
    drawBoss(ctx, m, state) {
      const bx = state.bossX;
      const by = m.floorY;
      const phase = state.phaseIndex + 1;
      const isBroken = state.bossBreakActive;
      const now = state.perceivedTime;

      // Determine active melee telegraph to drive boss weapon pose & glow!
      let activeAtk = null;
      let windupProg = 0;
      for (let i = 0; i < state.activeAttacks.length; i++) {
        const a = state.activeAttacks[i];
        if (!a.resolved && now >= a.cueTime && now <= a.impactTime + 0.08) {
          activeAtk = a;
          const span = Math.max(0.05, a.impactTime - a.cueTime);
          windupProg = Math.max(0, Math.min(1, (now - a.cueTime) / span));
          break;
        }
      }

      let auraColor = phase === 1 ? CONFIG.COLORS.CYAN : (phase === 2 ? CONFIG.COLORS.ORANGE : CONFIG.COLORS.CRIMSON);
      if (activeAtk) {
        if (activeAtk.type === 'unblockable') auraColor = CONFIG.COLORS.CRIMSON;
        else if (activeAtk.type === 'flurry') auraColor = CONFIG.COLORS.ORANGE;
        else auraColor = CONFIG.COLORS.CYAN;
      }
      if (isBroken) {
        auraColor = CONFIG.COLORS.GOLD;
      }

      ctx.save();
      ctx.translate(bx, by);

      // Ground shadow
      ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
      ctx.beginPath();
      ctx.ellipse(0, 4, 54, 10, 0, 0, Math.PI * 2);
      ctx.fill();

      const hoverY = isBroken ? 18 : Math.sin(state.perceivedBeat * Math.PI) * -5;
      const staggerShakeX = isBroken ? Math.sin(state.visualTime * 48) * 2.5 : 0;
      ctx.translate(staggerShakeX, hoverY);

      // Floating Geometric Seraph Wings (2 in P1, 4 in P2, 6 in P3)
      const wingPairs = phase;
      ctx.save();
      ctx.translate(14, -108);
      for (let w = 0; w < wingPairs; w++) {
        const baseAng = -0.45 + w * 0.36 + Math.sin(state.visualTime * 2.5 + w) * 0.06;
        const dropRot = isBroken ? 0.45 : -windupProg * 0.22;
        ctx.save();
        ctx.rotate(baseAng + dropRot);
        ctx.fillStyle = '#0c1528';
        ctx.strokeStyle = auraColor;
        ctx.lineWidth = 2;
        ctx.shadowBlur = 14;
        ctx.shadowColor = auraColor;
        ctx.beginPath();
        ctx.moveTo(12, -6);
        ctx.lineTo(86 + w * 12, -22);
        ctx.lineTo(68 + w * 10, 4);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();

      // Armored Valkyrie Body Silhouette
      ctx.fillStyle = '#080e1d';
      ctx.strokeStyle = auraColor;
      ctx.lineWidth = 2.6;
      ctx.shadowBlur = 18;
      ctx.shadowColor = auraColor;

      const bodyLean = isBroken ? 0.35 : (state.bossPose === 'strike' ? -0.32 : windupProg * 0.22);

      // Greaves / Armored Coat
      ctx.beginPath();
      ctx.moveTo(-26, 0);
      ctx.lineTo(-14 + bodyLean * 22, -68);
      ctx.lineTo(20 + bodyLean * 22, -68);
      ctx.lineTo(34, 0);
      ctx.lineTo(16, 0);
      ctx.lineTo(4 + bodyLean * 14, -46);
      ctx.lineTo(-10, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Upper Cuirass & Pauldrons
      ctx.beginPath();
      ctx.moveTo(-18 + bodyLean * 20, -66);
      ctx.lineTo(-30 + bodyLean * 36, -126);
      ctx.lineTo(28 + bodyLean * 36, -128);
      ctx.lineTo(22 + bodyLean * 20, -66);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Crowned Valkyrie Helm
      const hx = -2 + bodyLean * 42;
      const hy = -146;
      ctx.beginPath();
      ctx.moveTo(hx - 14, hy + 12);
      ctx.lineTo(hx - 18, hy - 14);
      ctx.lineTo(hx - 4, hy - 6);
      ctx.lineTo(hx + 2, hy - 24);
      ctx.lineTo(hx + 16, hy + 10);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Glowing Boss Eye
      ctx.fillStyle = '#ffffff';
      ctx.shadowBlur = 14;
      ctx.shadowColor = auraColor;
      ctx.fillRect(hx - 14, hy - 2, 11, 4);

      // Boss Great-Odachi / Halberd Weapon
      let wpStart = { x: -10, y: -96 };
      let wpEnd = { x: -108, y: -72 };

      if (isBroken) {
        // Weapon planted/dropped during Break
        wpStart = { x: -24, y: -70 };
        wpEnd = { x: -42, y: -2 };
      } else if (state.bossPose === 'strike') {
        wpStart = { x: -26, y: -84 };
        wpEnd = { x: -158, y: -42 };
      } else if (activeAtk && activeAtk.type !== 'proj') {
        // Smoothly pull blade high behind shoulder as windupProg approaches 1.0!
        const lift = Math.pow(windupProg, 1.4);
        wpStart = { x: -8 + lift * 26, y: -96 - lift * 24 };
        wpEnd = {
          x: -95 + lift * 155,
          y: -78 - lift * 82
        };

        // Bright glint star at weapon tip during windup!
        ctx.save();
        const glintSize = 12 + Math.sin(windupProg * Math.PI) * 20;
        ctx.translate(wpEnd.x, wpEnd.y);
        ctx.strokeStyle = '#ffffff';
        ctx.shadowColor = auraColor;
        ctx.shadowBlur = 22;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(-glintSize, 0);
        ctx.lineTo(glintSize, 0);
        ctx.moveTo(0, -glintSize);
        ctx.lineTo(0, glintSize);
        ctx.stroke();
        ctx.restore();
      }

      // Render Boss Great-Blade
      ctx.save();
      ctx.strokeStyle = auraColor;
      ctx.shadowColor = auraColor;
      ctx.shadowBlur = 22;
      ctx.lineWidth = 8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(wpStart.x, wpStart.y);
      ctx.lineTo(wpEnd.x, wpEnd.y);
      ctx.stroke();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(wpStart.x, wpStart.y);
      ctx.lineTo(wpEnd.x, wpEnd.y);
      ctx.stroke();
      ctx.restore();

      // If BOSS IS IN BREAK STATE: Draw rotating gold execution reticle & prompt!
      if (isBroken) {
        ctx.save();
        ctx.translate(0, -88);
        const pulse = 1 + Math.sin(state.visualTime * 14) * 0.08;
        ctx.scale(pulse, pulse);

        ctx.strokeStyle = CONFIG.COLORS.GOLD;
        ctx.shadowColor = CONFIG.COLORS.GOLD;
        ctx.shadowBlur = 20;
        ctx.lineWidth = 3;

        ctx.save();
        ctx.rotate(state.visualTime * 2.2);
        ctx.strokeRect(-44, -44, 88, 88);
        ctx.restore();

        // Remaining break timer arc
        const remRatio = Math.max(0, Math.min(1, state.breakRemainingRatio || 0));
        ctx.beginPath();
        ctx.arc(0, 0, 62, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * remRatio);
        ctx.stroke();

        // Floating execution prompt above boss
        ctx.fillStyle = '#071022';
        ctx.fillRect(-108, -104, 216, 32);
        ctx.strokeRect(-108, -104, 216, 32);
        ctx.fillStyle = CONFIG.COLORS.GOLD;
        ctx.font = '900 14px "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('[L / ENTER] フィニッシュ斬撃!!', 0, -88);
        ctx.restore();
      }

      ctx.restore();
    }

    // =========================================================================
    // FOREGROUND TELEGRAPHS: CONVERGING RINGS, PROJECTILES, & "危" DANGER GLYPH
    // =========================================================================
    drawForegroundTelegraphs(ctx, m, state) {
      const now = state.perceivedTime;
      const attacks = state.activeAttacks;
      const targetX = state.playerX + 42;
      const targetY = m.floorY - 62;

      // Draw core clash target ring when any attack is incoming
      let hasActiveIncoming = false;
      for (let i = 0; i < attacks.length; i++) {
        const atk = attacks[i];
        if (!atk.resolved && now >= atk.cueTime - 0.05 && now <= atk.impactTime + 0.08) {
          hasActiveIncoming = true;
          break;
        }
      }

      if (hasActiveIncoming && !state.bossBreakActive) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(targetX, targetY, 24, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      for (let i = 0; i < attacks.length; i++) {
        const atk = attacks[i];
        if (atk.resolved || now < atk.cueTime) continue;

        const span = Math.max(0.05, atk.impactTime - atk.cueTime);
        const prog = (now - atk.cueTime) / span; // 0.0 at cue -> 1.0 at exact impact!
        if (prog > 1.25) continue;

        const clampedProg = Math.max(0, Math.min(1, prog));
        let color = CONFIG.COLORS.CYAN;
        if (atk.type === 'flurry') color = CONFIG.COLORS.ORANGE;
        else if (atk.type === 'unblockable') color = CONFIG.COLORS.CRIMSON;

        // 1. Flying Cyan Crescent Projectile (interpolated strictly by AudioContext time!)
        if (atk.type === 'proj') {
          const startX = state.bossX - 48;
          const curX = startX + (targetX - startX) * prog;
          const curY = targetY;

          ctx.save();
          ctx.translate(curX, curY);
          ctx.shadowBlur = 22;
          ctx.shadowColor = CONFIG.COLORS.CYAN;
          ctx.strokeStyle = CONFIG.COLORS.CYAN;
          ctx.lineWidth = 7;
          ctx.beginPath();
          ctx.arc(14, 0, 38, Math.PI * 0.68, Math.PI * 1.32);
          ctx.stroke();

          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(14, 0, 38, Math.PI * 0.72, Math.PI * 1.28);
          ctx.stroke();
          ctx.restore();
        }

        // 2. Converging Rhythm Ring around Clash Point (shrinks to radius 24 at prog === 1.0)
        const outerR = atk.heavyDelay ? 128 : 96;
        const ringR = 24 + (outerR - 24) * (1 - clampedProg);

        ctx.save();
        ctx.translate(targetX, targetY);
        ctx.shadowBlur = 16;
        ctx.shadowColor = color;
        ctx.strokeStyle = color;
        ctx.globalAlpha = Math.min(1, 0.28 + clampedProg * 0.72);
        ctx.lineWidth = clampedProg > 0.86 ? 4.5 : 2.8;

        if (atk.type === 'unblockable') {
          // Diamond danger reticle for Unblockable (Signals DODGE, NOT PARRY!)
          ctx.beginPath();
          ctx.moveTo(0, -ringR);
          ctx.lineTo(ringR, 0);
          ctx.lineTo(0, ringR);
          ctx.lineTo(-ringR, 0);
          ctx.closePath();
          ctx.stroke();

          // Bold Crimson "危" (PERILOUS / UNBLOCKABLE) badge above clash zone
          const dangerY = -98;
          const pulse = 1 + Math.sin(clampedProg * Math.PI * 6) * 0.1;
          ctx.save();
          ctx.translate(0, dangerY);
          ctx.scale(pulse, pulse);
          ctx.fillStyle = 'rgba(35, 4, 12, 0.88)';
          ctx.beginPath();
          ctx.moveTo(0, -28);
          ctx.lineTo(28, 0);
          ctx.lineTo(0, 28);
          ctx.lineTo(-28, 0);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = CONFIG.COLORS.CRIMSON;
          ctx.lineWidth = 3;
          ctx.stroke();

          ctx.fillStyle = '#ffffff';
          ctx.font = '900 24px "Yu Gothic UI", "Meiryo", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('危', 0, 1);

          ctx.font = '800 10px "Segoe UI", sans-serif';
          ctx.fillStyle = '#ff85a0';
          ctx.fillText('DODGE [K]', 0, 38);
          ctx.restore();
        } else {
          // Circular parry ring for Cyan & Orange parryable attacks
          ctx.beginPath();
          ctx.arc(0, 0, Math.max(4, ringR), 0, Math.PI * 2);
          ctx.stroke();

          // Sequence pip badge for Orange Flurry ("1/3", "2/3", "3/3")
          if (atk.type === 'flurry' && atk.seqIndex) {
            ctx.fillStyle = CONFIG.COLORS.ORANGE;
            ctx.font = '900 12px Consolas, monospace';
            ctx.textAlign = 'center';
            ctx.fillText(`${atk.seqIndex}/${atk.seqTotal}`, 0, -ringR - 8);
          } else if (atk.heavyDelay) {
            ctx.fillStyle = CONFIG.COLORS.CYAN;
            ctx.font = '800 11px Consolas, monospace';
            ctx.textAlign = 'center';
            ctx.fillText('DELAY', 0, -ringR - 8);
          }
        }

        ctx.restore();
      }
    }

    // =========================================================================
    // ADDITIVE VFX: SLASH TRAILS, RINGS, SPARKS, DIMENSIONAL BEAMS
    // =========================================================================
    drawVFX(ctx, m, state) {
      const vfx = state.vfx;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      // 1. Curved Katana / Boss Slash Arcs
      for (let i = 0; i < vfx.slashes.length; i++) {
        const sl = vfx.slashes[i];
        const t = sl.life / sl.maxLife;
        ctx.save();
        ctx.translate(sl.x, sl.y);
        ctx.globalAlpha = t;
        ctx.shadowBlur = 22;
        ctx.shadowColor = sl.color;
        ctx.strokeStyle = sl.color;
        ctx.lineWidth = sl.thickness * t;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(0, 0, sl.radius, sl.startAngle, sl.endAngle);
        ctx.stroke();

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(1.5, sl.thickness * 0.42 * t);
        ctx.beginPath();
        ctx.arc(0, 0, sl.radius, sl.startAngle, sl.endAngle);
        ctx.stroke();
        ctx.restore();
      }

      // 2. Shockwave Rings
      for (let i = 0; i < vfx.rings.length; i++) {
        const r = vfx.rings[i];
        const t = r.life / r.maxLife;
        ctx.save();
        ctx.translate(r.x, r.y);
        ctx.globalAlpha = t;
        ctx.strokeStyle = r.color;
        ctx.shadowBlur = 16;
        ctx.shadowColor = r.color;
        ctx.lineWidth = Math.max(1, r.lineWidth * t);
        ctx.beginPath();
        if (r.shape === 'diamond') {
          ctx.moveTo(0, -r.radius);
          ctx.lineTo(r.radius, 0);
          ctx.lineTo(0, r.radius);
          ctx.lineTo(-r.radius, 0);
          ctx.closePath();
        } else {
          ctx.arc(0, 0, r.radius, 0, Math.PI * 2);
        }
        ctx.stroke();
        ctx.restore();
      }

      // 3. Dimensional Execution Beams
      for (let i = 0; i < vfx.beams.length; i++) {
        const b = vfx.beams[i];
        const t = b.life / b.maxLife;
        ctx.save();
        ctx.globalAlpha = t;
        ctx.shadowBlur = 32;
        ctx.shadowColor = b.color;
        ctx.strokeStyle = b.color;
        ctx.lineWidth = 34 * Math.pow(t, 1.5);
        ctx.beginPath();
        ctx.moveTo(b.x1, b.y1);
        ctx.lineTo(b.x2, b.y2);
        ctx.stroke();

        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 12 * Math.pow(t, 1.5);
        ctx.beginPath();
        ctx.moveTo(b.x1, b.y1);
        ctx.lineTo(b.x2, b.y2);
        ctx.stroke();
        ctx.restore();
      }

      // 4. High-Velocity Katana Sparks
      for (let i = 0; i < vfx.sparks.length; i++) {
        const s = vfx.sparks[i];
        const t = s.life / s.maxLife;
        ctx.globalAlpha = t;
        ctx.strokeStyle = s.color;
        ctx.lineWidth = s.width * t;
        ctx.lineCap = 'round';
        ctx.beginPath();
        const dx = s.x - s.prevX;
        const dy = s.y - s.prevY;
        ctx.moveTo(s.x - dx * 2.2, s.y - dy * 2.2);
        ctx.lineTo(s.x, s.y);
        ctx.stroke();
      }

      ctx.restore();
    }

    drawHitstopFlare(ctx, x, y, color) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.translate(x, y);
      ctx.strokeStyle = '#ffffff';
      ctx.shadowBlur = 28;
      ctx.shadowColor = color || CONFIG.COLORS.CYAN;
      ctx.lineWidth = 4;

      // Crisp anime/Sekiro cross-flare on the frozen clash frame!
      const lenLong = 92;
      const lenDiag = 48;
      ctx.beginPath();
      ctx.moveTo(-lenLong, 0);
      ctx.lineTo(lenLong, 0);
      ctx.moveTo(0, -lenLong);
      ctx.lineTo(0, lenLong);
      ctx.moveTo(-lenDiag, -lenDiag);
      ctx.lineTo(lenDiag, lenDiag);
      ctx.moveTo(-lenDiag, lenDiag);
      ctx.lineTo(lenDiag, -lenDiag);
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(0, 0, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    drawPopups(ctx, popups) {
      for (let i = 0; i < popups.length; i++) {
        const p = popups[i];
        const t = p.life / p.maxLife;
        const alpha = Math.min(1, t * 2.2);
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.globalAlpha = alpha;
        ctx.scale(p.scale, p.scale);

        ctx.font = '900 italic 22px "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.shadowBlur = 14;
        ctx.shadowColor = p.color;
        ctx.fillStyle = p.color;
        ctx.fillText(p.text, 0, 0);

        if (p.subText) {
          ctx.shadowBlur = 0;
          ctx.font = '700 11px Consolas, monospace';
          ctx.fillStyle = '#d9eeff';
          ctx.fillText(p.subText, 0, 16);
        }
        ctx.restore();
      }
    }

    // =========================================================================
    // COMBAT HUD & BOTTOM BEAT CONVERGENCE INDICATOR
    // =========================================================================
    drawHUD(ctx, m, state) {
      const { w, centerX } = m;
      const phaseCfg = CONFIG.PHASES[state.phaseIndex];

      // 1. TOP CENTER: BOSS TITLE, PHASE PIPS & POSTURE BREAK GAUGE (0% - 100%)
      const barW = Math.min(520, w * 0.48);
      const barH = 16;
      const barX = centerX - barW * 0.5;
      const barY = 44;

      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = '800 12px "Segoe UI", sans-serif';
      ctx.fillStyle = phaseCfg.accentColor;
      ctx.fillText(`${phaseCfg.name}  —  ${phaseCfg.bossTitle}`, centerX, 24);

      // Phase Pips (Remaining Boss Phases)
      for (let p = 0; p < 3; p++) {
        const pipX = centerX - 26 + p * 26;
        const pipY = 34;
        ctx.fillStyle = p >= state.phaseIndex ? phaseCfg.accentColor : 'rgba(120,150,190,0.22)';
        ctx.fillRect(pipX - 8, pipY - 3, 16, 4);
      }

      // Break Gauge Frame (Expands from Center like Sekiro Posture OR clean 0->100% bar!)
      ctx.fillStyle = 'rgba(5, 11, 24, 0.85)';
      ctx.strokeStyle = 'rgba(0, 240, 255, 0.36)';
      ctx.lineWidth = 1.5;
      ctx.fillRect(barX, barY, barW, barH);
      ctx.strokeRect(barX, barY, barW, barH);

      const breakRatio = Math.max(0, Math.min(1, state.bossBreak / 100));
      if (breakRatio > 0) {
        const grad = ctx.createLinearGradient(barX, 0, barX + barW, 0);
        if (state.bossBreakActive) {
          grad.addColorStop(0, '#ffd15c');
          grad.addColorStop(1, '#ffffff');
        } else {
          grad.addColorStop(0, '#00c8ff');
          grad.addColorStop(0.7, '#00f0ff');
          grad.addColorStop(1, '#ffd15c');
        }
        ctx.save();
        ctx.shadowBlur = state.bossBreakActive ? 20 : 10;
        ctx.shadowColor = state.bossBreakActive ? CONFIG.COLORS.GOLD : CONFIG.COLORS.CYAN;
        ctx.fillStyle = grad;
        ctx.fillRect(barX + 2, barY + 2, (barW - 4) * breakRatio, barH - 4);
        ctx.restore();
      }

      ctx.font = '800 11px Consolas, monospace';
      ctx.fillStyle = state.bossBreakActive ? CONFIG.COLORS.GOLD : '#d8eeff';
      const breakText = state.bossBreakActive
        ? 'BREAK 100% — PRESS [L / ENTER] TO FINISH!!'
        : `BREAK GAUGE : ${Math.floor(state.bossBreak)}%`;
      ctx.fillText(breakText, centerX, barY + barH + 15);
      ctx.restore();

      // 2. TOP LEFT: PLAYER HP BAR & OFFSET BADGE
      const hpX = 28;
      const hpY = 26;
      const hpW = Math.min(250, w * 0.25);
      const hpH = 13;

      ctx.save();
      ctx.font = '800 11px Consolas, monospace';
      ctx.fillStyle = '#a9c5e8';
      ctx.textAlign = 'left';
      ctx.fillText(`PLAYER VITALITY   ${Math.ceil(state.playerHp)} / ${CONFIG.PLAYER_MAX_HP}`, hpX, hpY - 6);

      ctx.fillStyle = 'rgba(5, 11, 24, 0.85)';
      ctx.strokeStyle = 'rgba(130, 190, 255, 0.35)';
      ctx.fillRect(hpX, hpY, hpW, hpH);
      ctx.strokeRect(hpX, hpY, hpW, hpH);

      // Trailing damage bar
      const trailRatio = Math.max(0, Math.min(1, state.playerHpTrail / CONFIG.PLAYER_MAX_HP));
      ctx.fillStyle = 'rgba(255, 40, 90, 0.65)';
      ctx.fillRect(hpX + 2, hpY + 2, (hpW - 4) * trailRatio, hpH - 4);

      // Current HP bar
      const hpRatio = Math.max(0, Math.min(1, state.playerHp / CONFIG.PLAYER_MAX_HP));
      ctx.fillStyle = hpRatio > 0.3 ? '#00f0ff' : '#ff2957';
      ctx.fillRect(hpX + 2, hpY + 2, (hpW - 4) * hpRatio, hpH - 4);

      // Subtle Offset readout & controls mini-legend
      ctx.font = '600 11px Consolas, monospace';
      ctx.fillStyle = 'rgba(155, 185, 220, 0.72)';
      const offSign = state.offsetMs > 0 ? `+${state.offsetMs}` : `${state.offsetMs}`;
      ctx.fillText(`[J/Space] PARRY   [K/Shift] DODGE   [L/Enter] SLASH   (OFFSET ${offSign}ms)`, hpX, hpY + 30);
      ctx.restore();

      // 3. COMBO COUNTER (Left-Center floating kinetic counter)
      if (state.combo >= 2) {
        const beatFrac = ((state.perceivedBeat % 1) + 1) % 1;
        const pulse = 1 + Math.pow(1 - beatFrac, 4) * 0.08;
        ctx.save();
        ctx.translate(48, 128);
        ctx.scale(pulse, pulse);
        ctx.textAlign = 'left';
        ctx.font = '900 italic 40px Consolas, "Segoe UI", sans-serif';
        const comboColor = state.combo >= 20 ? CONFIG.COLORS.GOLD : CONFIG.COLORS.CYAN;
        ctx.fillStyle = comboColor;
        ctx.shadowBlur = 16;
        ctx.shadowColor = comboColor;
        ctx.fillText(`${state.combo}`, 0, 0);

        ctx.shadowBlur = 0;
        ctx.font = '800 11px "Segoe UI", sans-serif';
        ctx.fillStyle = '#cce4ff';
        ctx.fillText('RESONANCE COMBO', 2, 16);
        ctx.restore();
      }

      // 4. PHASE BANNER CALLOUT (Briefly fades in/out on phase start)
      if (state.bannerTimer > 0) {
        const alpha = Math.min(1, state.bannerTimer * 1.4);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = 'rgba(4, 9, 20, 0.78)';
        ctx.fillRect(0, m.h * 0.24 - 34, w, 72);
        ctx.strokeStyle = phaseCfg.accentColor;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, m.h * 0.24 - 34);
        ctx.lineTo(w, m.h * 0.24 - 34);
        ctx.moveTo(0, m.h * 0.24 + 38);
        ctx.lineTo(w, m.h * 0.24 + 38);
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.font = '900 26px "Segoe UI", sans-serif';
        ctx.fillStyle = '#ffffff';
        ctx.shadowBlur = 18;
        ctx.shadowColor = phaseCfg.accentColor;
        ctx.fillText(state.bannerTitle, centerX, m.h * 0.24 - 2);

        ctx.shadowBlur = 0;
        ctx.font = '700 13px "Yu Gothic UI", "Meiryo", sans-serif';
        ctx.fillStyle = phaseCfg.accentColor;
        ctx.fillText(state.bannerSub, centerX, m.h * 0.24 + 22);
        ctx.restore();
      }
    }

    // Subtle Bottom Beat Convergence Indicator (Requirement 5)
    drawBottomBeatIndicator(ctx, m, state) {
      const { w, h, centerX } = m;
      const trackY = h - 34;
      const halfSpan = Math.min(260, w * 0.30);

      const beat = state.perceivedBeat;
      const beatFrac = ((beat % 1) + 1) % 1;
      const centerPulse = Math.pow(1 - beatFrac, 3.2);

      ctx.save();
      ctx.globalAlpha = 0.68;

      // Subtle horizontal guide line
      const lineGrad = ctx.createLinearGradient(centerX - halfSpan, 0, centerX + halfSpan, 0);
      lineGrad.addColorStop(0, 'rgba(0, 240, 255, 0.02)');
      lineGrad.addColorStop(0.5, 'rgba(0, 240, 255, 0.42)');
      lineGrad.addColorStop(1, 'rgba(0, 240, 255, 0.02)');
      ctx.strokeStyle = lineGrad;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(centerX - halfSpan, trackY);
      ctx.lineTo(centerX + halfSpan, trackY);
      ctx.stroke();

      // Symmetric quarter-note pulses converging from left & right (2 beats ahead -> center)
      for (let k = 0; k < 2; k++) {
        const distBeats = (1 - beatFrac) + k; // 2.0 -> 0.0
        const norm = distBeats / 2;           // 1.0 -> 0.0
        const offset = norm * halfSpan;
        const tickAlpha = (1 - norm * 0.78) * 0.75;
        const tickH = 6 + (1 - norm) * 6;

        ctx.strokeStyle = `rgba(0, 240, 255, ${tickAlpha})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(centerX - offset, trackY - tickH);
        ctx.lineTo(centerX - offset, trackY + tickH);
        ctx.moveTo(centerX + offset, trackY - tickH);
        ctx.lineTo(centerX + offset, trackY + tickH);
        ctx.stroke();
      }

      // Upcoming attack markers gliding inward along the beat bar (subtle color cue)
      const now = state.perceivedTime;
      const twoBeatsSec = CONFIG.BEAT_SEC * 2;
      for (let i = 0; i < state.activeAttacks.length; i++) {
        const atk = state.activeAttacks[i];
        if (atk.resolved) continue;
        const remSec = atk.impactTime - now;
        if (remSec < -0.04 || remSec > twoBeatsSec) continue;

        const norm = Math.max(0, remSec / twoBeatsSec);
        const offset = norm * halfSpan;
        let col = CONFIG.COLORS.CYAN;
        if (atk.type === 'flurry') col = CONFIG.COLORS.ORANGE;
        else if (atk.type === 'unblockable') col = CONFIG.COLORS.CRIMSON;

        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(centerX - offset, trackY, 3.8, 0, Math.PI * 2);
        ctx.arc(centerX + offset, trackY, 3.8, 0, Math.PI * 2);
        ctx.fill();
      }

      // Center Convergence Diamond Core
      const dSize = 7 + centerPulse * 5;
      ctx.translate(centerX, trackY);
      ctx.fillStyle = centerPulse > 0.45 ? '#ffffff' : 'rgba(0, 240, 255, 0.85)';
      ctx.shadowBlur = 10 + centerPulse * 12;
      ctx.shadowColor = CONFIG.COLORS.CYAN;
      ctx.beginPath();
      ctx.moveTo(0, -dSize);
      ctx.lineTo(dSize, 0);
      ctx.lineTo(0, dSize);
      ctx.lineTo(-dSize, 0);
      ctx.closePath();
      ctx.fill();

      ctx.restore();
    }
  }

  window.RB.Renderer = Renderer;
})();

(function () {
  'use strict';

  window.RB = window.RB || {};

  class VFXManager {
    constructor() {
      this.sparks = [];
      this.rings = [];
      this.slashes = [];
      this.beams = [];
      this.popups = [];
      this.afterimages = [];
      this.embers = [];

      // Screen feedback (updated even during hitstop so clash vibrates!)
      this.shakeTime = 0;
      this.shakeDuration = 0;
      this.shakeMagnitude = 0;
      this.shakeX = 0;
      this.shakeY = 0;

      this.flashAlpha = 0;
      this.flashColor = '#ffffff';

      // Initialize ambient arena embers
      for (let i = 0; i < 38; i++) {
        this.embers.push({
          x: Math.random(),
          y: Math.random(),
          vx: (Math.random() - 0.5) * 0.03,
          vy: -0.02 - Math.random() * 0.05,
          size: 1 + Math.random() * 2.2,
          alpha: 0.15 + Math.random() * 0.45
        });
      }
    }

    reset() {
      this.sparks = [];
      this.rings = [];
      this.slashes = [];
      this.beams = [];
      this.popups = [];
      this.afterimages = [];
      this.shakeTime = 0;
      this.flashAlpha = 0;
    }

    triggerShake(magnitude, durationSec = 0.14) {
      if (magnitude >= this.shakeMagnitude || this.shakeTime <= 0) {
        this.shakeMagnitude = magnitude;
        this.shakeDuration = durationSec;
        this.shakeTime = durationSec;
      }
    }

    triggerFlash(alpha = 0.34, color = '#ffffff') {
      this.flashAlpha = Math.max(this.flashAlpha, alpha);
      this.flashColor = color;
    }

    spawnSparks(x, y, count, color, opts = {}) {
      const minSpeed = opts.minSpeed || 220;
      const maxSpeed = opts.maxSpeed || 860;
      const baseAngle = opts.angle !== undefined ? opts.angle : -Math.PI * 0.5;
      const spread = opts.spread !== undefined ? opts.spread : Math.PI * 1.65;
      const gravity = opts.gravity !== undefined ? opts.gravity : 1450;

      for (let i = 0; i < count; i++) {
        const ang = baseAngle + (Math.random() - 0.5) * spread;
        const spd = minSpeed + Math.random() * (maxSpeed - minSpeed);
        const life = 0.18 + Math.random() * 0.32;
        this.sparks.push({
          x,
          y,
          prevX: x,
          prevY: y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          gravity,
          color: Math.random() < 0.32 ? '#ffffff' : color,
          width: 1.4 + Math.random() * 2.4,
          life,
          maxLife: life
        });
      }
    }

    spawnRing(x, y, maxRadius, color, duration = 0.28, lineWidth = 4, shape = 'circle') {
      this.rings.push({
        x,
        y,
        radius: 10,
        maxRadius,
        color,
        lineWidth,
        shape,
        life: duration,
        maxLife: duration
      });
    }

    spawnSlash(x, y, radius, startAngle, endAngle, color, duration = 0.17, thickness = 16) {
      this.slashes.push({
        x,
        y,
        radius,
        startAngle,
        endAngle,
        color,
        thickness,
        life: duration,
        maxLife: duration
      });
    }

    spawnExecutionBeam(x1, y1, x2, y2, color = '#00f0ff', duration = 0.55) {
      this.beams.push({
        x1,
        y1,
        x2,
        y2,
        color,
        life: duration,
        maxLife: duration
      });
    }

    spawnPopup(x, y, text, subText, color, scale = 1.0) {
      this.popups.push({
        x,
        y,
        vy: -55,
        text,
        subText: subText || '',
        color,
        scale,
        life: 0.72,
        maxLife: 0.72
      });
    }

    spawnAfterimage(x, y, pose, facing, color = 'rgba(0, 240, 255, 0.45)') {
      this.afterimages.push({
        x,
        y,
        pose,
        facing,
        color,
        life: 0.24,
        maxLife: 0.24
      });
    }

    // Screen shake & flash update continuously (even during hitstop)
    updateScreenFX(realDt) {
      if (this.shakeTime > 0) {
        this.shakeTime = Math.max(0, this.shakeTime - realDt);
        const progress = this.shakeDuration > 0 ? this.shakeTime / this.shakeDuration : 0;
        const damp = progress * progress;
        const mag = this.shakeMagnitude * damp;
        this.shakeX = (Math.random() * 2 - 1) * mag;
        this.shakeY = (Math.random() * 2 - 1) * mag;
      } else {
        this.shakeX = 0;
        this.shakeY = 0;
      }

      if (this.flashAlpha > 0) {
        this.flashAlpha = Math.max(0, this.flashAlpha - realDt * 4.8);
      }
    }

    // World particles & slash trails freeze during ~50ms hitstop!
    updateWorldFX(dt, floorY) {
      // Sparks with floor bounce
      for (let i = this.sparks.length - 1; i >= 0; i--) {
        const s = this.sparks[i];
        s.prevX = s.x;
        s.prevY = s.y;
        s.vy += s.gravity * dt;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.vx *= 0.985;

        if (floorY && s.y >= floorY && s.vy > 0) {
          s.y = floorY;
          s.vy = -s.vy * 0.46;
          s.vx *= 0.82;
        }

        s.life -= dt;
        if (s.life <= 0) {
          this.sparks.splice(i, 1);
        }
      }

      // Shockwave rings
      for (let i = this.rings.length - 1; i >= 0; i--) {
        const r = this.rings[i];
        r.life -= dt;
        if (r.life <= 0) {
          this.rings.splice(i, 1);
        } else {
          const t = 1 - r.life / r.maxLife;
          const ease = 1 - Math.pow(1 - t, 3);
          r.radius = 12 + (r.maxRadius - 12) * ease;
        }
      }

      // Slash arcs
      for (let i = this.slashes.length - 1; i >= 0; i--) {
        const sl = this.slashes[i];
        sl.life -= dt;
        if (sl.life <= 0) {
          this.slashes.splice(i, 1);
        }
      }

      // Dimensional beams
      for (let i = this.beams.length - 1; i >= 0; i--) {
        const b = this.beams[i];
        b.life -= dt;
        if (b.life <= 0) {
          this.beams.splice(i, 1);
        }
      }

      // Afterimages
      for (let i = this.afterimages.length - 1; i >= 0; i--) {
        const a = this.afterimages[i];
        a.life -= dt;
        if (a.life <= 0) {
          this.afterimages.splice(i, 1);
        }
      }

      // Popups
      for (let i = this.popups.length - 1; i >= 0; i--) {
        const p = this.popups[i];
        p.y += p.vy * dt;
        p.vy *= 0.90;
        p.life -= dt;
        if (p.life <= 0) {
          this.popups.splice(i, 1);
        }
      }

      // Ambient embers
      for (let i = 0; i < this.embers.length; i++) {
        const e = this.embers[i];
        e.x += e.vx * dt;
        e.y += e.vy * dt;
        if (e.y < -0.05) {
          e.y = 1.05;
          e.x = Math.random();
        }
        if (e.x < -0.05) e.x = 1.05;
        if (e.x > 1.05) e.x = -0.05;
      }
    }
  }

  window.RB.VFXManager = VFXManager;
})();

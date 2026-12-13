// Hand-rolled juice for NEON CIRCUIT: a particle pool, floating score
// text, trauma-based screen shake and a short hitstop. Dash trails,
// shard sparkle trails and exit confetti are presets over the same
// pool. Juice only reads events; it never changes gameplay state.

import { clamp } from './random.js';

const MAX_PARTICLES = 420;

export class Juice {
  constructor(reducedMotion) {
    this.reduced = !!reducedMotion;
    this.particles = [];
    this.floaters = [];
    this.trauma = 0;
    this.hitstop = 0;
    this.time = 0;
  }

  burst(x, y, opts) {
    if (this.reduced) return;
    const o = opts || {};
    const count = o.count || 14;
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
      const angle = Math.random() * Math.PI * 2;
      const speed = (o.speed || 90) * (0.3 + Math.random() * 0.9);
      this.particles.push({
        x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - (o.rise || 20),
        life: 0,
        ttl: (o.ttl || 0.6) * (0.6 + Math.random() * 0.8),
        size: (o.size || 3) * (0.6 + Math.random() * 0.9),
        color: o.color || '#ffd28a',
        gravity: o.gravity ?? 60,
      });
    }
  }

  ring(x, y, color) {
    if (this.reduced) return;
    for (let i = 0; i < 26; i++) {
      const angle = (i / 26) * Math.PI * 2;
      this.particles.push({
        x, y,
        vx: Math.cos(angle) * 150,
        vy: Math.sin(angle) * 150,
        life: 0, ttl: 0.5, size: 2.6, color, gravity: 0,
      });
    }
  }

  setReduced(reduced) {
    this.reduced = !!reduced;
    if (this.reduced) {
      this.particles = [];
      this.trauma = 0;
      this.hitstop = 0;
    }
  }

  // Sprint dash trail: bright streaks shed behind the runner-bot,
  // stretched along its travel direction and fading fast.
  dashTrail(x, y, dirX, dirY, color) {
    if (this.reduced) return;
    for (let i = 0; i < 3; i++) {
      if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
      this.particles.push({
        x: x - dirX * i * 7 + (Math.random() - 0.5) * 5,
        y: y - dirY * i * 7 + (Math.random() - 0.5) * 5,
        vx: -dirX * (40 + Math.random() * 40),
        vy: -dirY * (40 + Math.random() * 40),
        life: 0, ttl: 0.34 + Math.random() * 0.14, size: 2.8,
        color: color || '#67e8f9', gravity: 0,
      });
    }
  }

  // A soft puff of circuit dust under the runner's treads.
  dust(x, y, color) {
    if (this.reduced) return;
    for (let i = 0; i < 4; i++) {
      if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
      this.particles.push({
        x: x + (Math.random() - 0.5) * 10,
        y: y + (Math.random() - 0.5) * 4,
        vx: (Math.random() - 0.5) * 26,
        vy: -8 - Math.random() * 16,
        life: 0, ttl: 0.45 + Math.random() * 0.3, size: 2.4,
        color: color || '#d8c9a0', gravity: -14,
      });
    }
  }

  // Sparkles strung along the cells the keeper just walked — the gem's
  // light trailing home. Points are pixel positions, oldest first.
  sparkleTrail(points, color) {
    if (this.reduced) return;
    points.forEach((p, i) => {
      if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
      this.particles.push({
        x: p.x, y: p.y,
        vx: (Math.random() - 0.5) * 18,
        vy: -22 - Math.random() * 20,
        life: -i * 0.03, ttl: 0.55, size: 2.2,
        color, gravity: 26,
      });
    });
  }

  // Exit confetti: bright paper thrown up and left to fall.
  confetti(x, y) {
    if (this.reduced) return;
    const colors = ['#52ffa8', '#ffd94d', '#4dd8ff', '#ff7ad9', '#ffb347'];
    for (let i = 0; i < 72; i++) {
      if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.7;
      const speed = 130 + Math.random() * 190;
      this.particles.push({
        x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 0, ttl: 0.9 + Math.random() * 0.7, size: 3.5,
        color: colors[i % colors.length], gravity: 260,
      });
    }
  }

  floatText(x, y, text, color) {
    this.floaters.push({ x, y, text, color: color || '#eef2ff', life: 0, ttl: 1.1 });
  }

  shake(amount) {
    if (this.reduced) return;
    this.trauma = clamp(this.trauma + amount, 0, 1);
  }

  freeze(seconds) {
    if (this.reduced) return;
    this.hitstop = Math.max(this.hitstop, seconds);
  }

  // Returns true while a hitstop is freezing the world.
  update(dt) {
    this.time += dt;
    if (this.hitstop > 0) {
      this.hitstop -= dt;
      return true;
    }
    this.trauma = Math.max(0, this.trauma - dt * 1.8);
    for (const p of this.particles) {
      p.life += dt;
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 1 - dt * 2.2;
    }
    this.particles = this.particles.filter((p) => p.life < p.ttl);
    for (const f of this.floaters) {
      f.life += dt;
      f.y -= dt * 34;
    }
    this.floaters = this.floaters.filter((f) => f.life < f.ttl);
    return false;
  }

  shakeOffset() {
    const s = this.trauma * this.trauma;
    if (s <= 0) return { x: 0, y: 0 };
    const t = this.time * 46;
    return {
      x: Math.sin(t * 1.13) * 9 * s,
      y: Math.cos(t * 0.97) * 7 * s,
    };
  }

  draw(ctx) {
    for (const p of this.particles) {
      const a = clamp(1 - p.life / p.ttl, 0, 1);
      ctx.globalAlpha = a;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.5 + a * 0.5), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'center';
    ctx.font = '700 17px system-ui, sans-serif';
    for (const f of this.floaters) {
      const a = 1 - f.life / f.ttl;
      ctx.globalAlpha = a;
      ctx.fillStyle = '#0b0e17';
      ctx.fillText(f.text, f.x + 1, f.y + 1);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.globalAlpha = 1;
  }
}

export interface Fish {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** 0.2 (distant background) to 1.0 (near foreground) */
  depth: number;
  size: number;
  phase: number;
  /** Sprite atlas species slot (0 = Caesio teres, 1 = Chromis viridis, 2 = Pseudanthias squamipinnis) */
  variant: number;
  /** Smooth 3D-like horizontal facing in [-1, 1] (+1 right, -1 left) */
  yaw: number;
  /** Whether this fish prefers gentle in-basin turns near horizontal edges */
  basinRoamer: boolean;
  /** Personal vertical band offset so the school spreads organically in 3D depth */
  yOffset: number;
}

export interface Bubble {
  x: number;
  y: number;
  speed: number;
  radius: number;
  wobble: number;
}

export interface SnowSpeck {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  alpha: number;
}

export const WRAP_MARGIN = 0.12;
export const WRAP_SPAN = 1 + WRAP_MARGIN * 2;

function wrapX(x: number): number {
  let shifted = (x + WRAP_MARGIN) % WRAP_SPAN;
  if (shifted < 0) shifted += WRAP_SPAN;
  return shifted - WRAP_MARGIN;
}

function seeded(i: number): number {
  const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * 2.5D Boids fish school + rising bubbles + marine snow simulation.
 * Coordinates are normalized 0..1 with y=0 at bottom and y=1 at water surface.
 */
export class ReefSimulation {
  readonly fish: Fish[] = [];
  readonly bubbles: Bubble[] = [];
  readonly snow: SnowSpeck[] = [];

  constructor(fishCount = 54, bubbleCount = 72, snowCount = 80) {
    for (let i = 0; i < fishCount; i += 1) {
      const depth = 0.2 + seeded(i * 3 + 1) * 0.8;
      const dir = i % 4 === 0 ? -1 : 1;
      const speed = (0.04 + seeded(i * 3 + 2) * 0.03) * (0.55 + depth * 0.6);
      const rVar = seeded(i * 5 + 9);
      const variant = rVar < 0.44 ? 0 : rVar < 0.74 ? 1 : 2;
      this.fish.push({
        x: -WRAP_MARGIN + seeded(i * 5 + 1) * WRAP_SPAN,
        y: 0.30 + seeded(i * 5 + 2) * 0.44,
        vx: dir * speed,
        vy: (seeded(i * 5 + 3) - 0.5) * 0.015,
        depth,
        size: (0.022 + seeded(i * 5 + 4) * 0.014) * (0.44 + depth * 0.78),
        phase: seeded(i * 7) * Math.PI * 2,
        variant,
        yaw: dir,
        basinRoamer: i % 3 === 0,
        yOffset: (seeded(i * 5 + 11) - 0.5) * 0.24,
      });
    }

    for (let i = 0; i < bubbleCount; i += 1) {
      this.bubbles.push({
        x: seeded(i * 11 + 1),
        y: seeded(i * 11 + 2),
        speed: 0.04 + seeded(i * 11 + 3) * 0.09,
        radius: 0.002 + seeded(i * 11 + 4) * 0.0045,
        wobble: seeded(i * 11 + 5) * Math.PI * 2,
      });
    }

    for (let i = 0; i < snowCount; i += 1) {
      this.snow.push({
        x: seeded(i * 17 + 1),
        y: seeded(i * 17 + 2),
        vx: (seeded(i * 17 + 3) - 0.5) * 0.01,
        vy: -0.004 - seeded(i * 17 + 4) * 0.008,
        radius: 0.0012 + seeded(i * 17 + 5) * 0.002,
        alpha: 0.14 + seeded(i * 17 + 6) * 0.25,
      });
    }
  }

  step(dt: number, activity: number, buoyancy: number, bubblesAmt: number, feedPulse: number): void {
    if (dt <= 0) return;

    const speedScale = 0.45 + activity * 1.65;
    // Target vertical band: low buoyancy -> deep near reef (0.28), high -> bright upper water (0.76)
    const targetY = 0.28 + buoyancy * 0.48;
    const neighborRadius = 0.13;
    const sepRadius = 0.042;
    const n = this.fish.length;

    for (let i = 0; i < n; i += 1) {
      const f = this.fish[i];
      if (!f) continue;

      let sepX = 0;
      let sepY = 0;
      let aliX = 0;
      let aliY = 0;
      let cohX = 0;
      let cohY = 0;
      let count = 0;

      for (let j = 0; j < n; j += 1) {
        if (i === j) continue;
        const o = this.fish[j];
        if (!o || Math.abs(f.depth - o.depth) > 0.28) continue;

        let dx = o.x - f.x;
        if (dx > WRAP_SPAN * 0.5) dx -= WRAP_SPAN;
        if (dx < -WRAP_SPAN * 0.5) dx += WRAP_SPAN;
        const dy = o.y - f.y;
        const distSq = dx * dx + dy * dy;
        if (distSq < neighborRadius * neighborRadius && distSq > 1e-6) {
          const dist = Math.sqrt(distSq);
          aliX += o.vx;
          aliY += o.vy;
          cohX += dx;
          cohY += dy;
          count += 1;
          if (dist < sepRadius) {
            const push = (sepRadius - dist) / sepRadius;
            sepX -= (dx / dist) * push;
            sepY -= (dy / dist) * push;
          }
        }
      }

      let ax = sepX * 0.28;
      let ay = sepY * 0.28;
      if (count > 0) {
        ax += (aliX / count - f.vx) * 0.8 + (cohX / count) * 0.32;
        ay += (aliY / count - f.vy) * 0.8 + (cohY / count) * 0.32;
      }

      // Gentle vertical buoyancy pull + personal depth layer + feeding attraction near surface
      const desiredY =
        feedPulse > 0.05
          ? Math.min(0.86, targetY + f.yOffset * 0.6 + feedPulse * 0.24)
          : Math.max(0.24, Math.min(0.82, targetY + f.yOffset));
      ay += (desiredY - f.y) * 0.58;

      // Soft vertical bounds (keep above seabed and below surface)
      if (f.y < 0.22) ay += (0.22 - f.y) * 2.2;
      if (f.y > 0.88) ay -= (f.y - 0.88) * 2.2;

      // Basin roamers gently bank and turn around inside the reef view instead of only wrapping
      if (f.basinRoamer) {
        if (f.x < 0.14) ax += (0.14 - f.x) * 3.4;
        if (f.x > 0.86) ax -= (f.x - 0.86) * 3.4;
      }

      f.vx += ax * dt;
      // Dampen vertical velocity so fish glide mostly horizontally
      f.vy = f.vy * Math.max(0, 1 - dt * 0.85) + ay * dt;

      // Maintain natural horizontal cruising speed & limit pitch angle
      const minSpeed = 0.065 * speedScale * (0.55 + f.depth * 0.55);
      const maxSpeed = 0.165 * speedScale * (0.55 + f.depth * 0.55);
      const minHorizontal = minSpeed * (f.basinRoamer ? 0.35 : 0.85);
      if (!f.basinRoamer && Math.abs(f.vx) < minHorizontal) {
        f.vx = (f.vx < 0 ? -1 : 1) * minHorizontal;
      }
      const maxVy = Math.max(Math.abs(f.vx), minHorizontal) * 0.48;
      if (f.vy > maxVy) f.vy = maxVy;
      if (f.vy < -maxVy) f.vy = -maxVy;

      const sp = Math.hypot(f.vx, f.vy);
      if (sp > maxSpeed) {
        f.vx = (f.vx / sp) * maxSpeed;
        f.vy = (f.vy / sp) * maxSpeed;
      }

      // Smooth 3D-like yaw interpolation toward horizontal swimming direction
      const targetYaw = f.vx >= 0 ? 1 : -1;
      const yawStep = Math.min(1, dt * (2.6 + activity * 2.4));
      f.yaw += (targetYaw - f.yaw) * yawStep;

      f.x = wrapX(f.x + f.vx * dt);
      f.y = Math.max(0.16, Math.min(0.92, f.y + f.vy * dt));
      f.phase += dt * (4.8 + activity * 9.5);
    }

    // Bubbles rise faster with higher `bubblesAmt`
    const bubbleSpeedScale = 0.55 + bubblesAmt * 1.45;
    for (const b of this.bubbles) {
      b.y += b.speed * bubbleSpeedScale * dt;
      b.wobble += dt * 2.8;
      if (b.y > 1.05) {
        b.y = -0.05;
        b.x = (b.x + 0.37) % 1;
      }
    }

    // Suspended marine snow drifts slowly
    for (const s of this.snow) {
      s.x = (s.x + s.vx * dt + 1) % 1;
      s.y = (s.y + s.vy * dt + 1) % 1;
    }
  }
}

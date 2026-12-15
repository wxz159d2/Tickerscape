import type { SessionState } from "@tickerscape/contracts";

export interface AquariumParams {
  activity: number;
  buoyancy: number;
  bubbles: number;
  clarity: number;
}

export const DEFAULT_AQUARIUM_PARAMS: AquariumParams = {
  activity: 0.45,
  buoyancy: 0.5,
  bubbles: 0.35,
  clarity: 0.7,
};

export interface AquariumRenderOptions {
  params: AquariumParams;
  timeSec: number;
  session: SessionState;
  frozen: boolean;
  /** 0..1 remaining intensity of `feeding_frenzy` event. */
  feedPulse?: number;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.5));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function resolveAquariumParams(raw: AquariumParams, frozen: boolean): AquariumParams {
  if (frozen) {
    return { activity: 0.1, buoyancy: 0.5, bubbles: 0.15, clarity: 0.65 };
  }
  return {
    activity: clamp01(raw.activity),
    buoyancy: clamp01(raw.buoyancy),
    bubbles: clamp01(raw.bubbles),
    clarity: clamp01(raw.clarity),
  };
}

function drawFish(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  dir: number,
  tailWave: number,
  color: string,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(dir, 1);

  // Body
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.ellipse(0, 0, size, size * 0.46, 0, 0, Math.PI * 2);
  ctx.fill();

  // Tail fin
  ctx.beginPath();
  ctx.moveTo(-size * 0.85, 0);
  ctx.lineTo(-size * 1.55, -size * 0.45 + tailWave);
  ctx.lineTo(-size * 1.55, size * 0.45 + tailWave);
  ctx.closePath();
  ctx.fill();

  // Eye
  ctx.fillStyle = "rgba(10, 22, 30, 0.85)";
  ctx.beginPath();
  ctx.arc(size * 0.48, -size * 0.1, Math.max(1.2, size * 0.1), 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

export function renderAquarium(
  ctx: CanvasRenderingContext2D,
  options: AquariumRenderOptions,
): void {
  const { width, height } = ctx.canvas;
  const p = resolveAquariumParams(options.params, options.frozen);
  const t = options.frozen ? 0 : options.timeSec;
  const feed = options.frozen ? 0 : clamp01(options.feedPulse ?? 0);

  ctx.save();
  ctx.clearRect(0, 0, width, height);

  // 1. Water depth gradient
  const waterGrad = ctx.createLinearGradient(0, 0, 0, height);
  waterGrad.addColorStop(
    0,
    `rgb(${Math.round(lerp(12, 26, p.clarity))}, ${Math.round(lerp(56, 134, p.clarity))}, ${Math.round(lerp(76, 156, p.clarity))})`,
  );
  waterGrad.addColorStop(
    0.65,
    `rgb(${Math.round(lerp(8, 14, p.clarity))}, ${Math.round(lerp(34, 72, p.clarity))}, ${Math.round(lerp(54, 96, p.clarity))})`,
  );
  waterGrad.addColorStop(1, "#051420");
  ctx.fillStyle = waterGrad;
  ctx.fillRect(0, 0, width, height);

  // 2. Sunlit caustic shafts from surface
  for (let i = 0; i < 5; i += 1) {
    const rayX = width * (0.14 + i * 0.19) + Math.sin(t * 0.4 + i) * 24;
    const rayGrad = ctx.createLinearGradient(rayX, 0, rayX + 40, height * 0.78);
    rayGrad.addColorStop(0, `rgba(175, 245, 255, ${(0.18 * p.clarity).toFixed(3)})`);
    rayGrad.addColorStop(1, "rgba(175, 245, 255, 0)");
    ctx.fillStyle = rayGrad;
    ctx.beginPath();
    ctx.moveTo(rayX - 24, 0);
    ctx.lineTo(rayX + 38, 0);
    ctx.lineTo(rayX + 95, height * 0.78);
    ctx.lineTo(rayX - 5, height * 0.78);
    ctx.closePath();
    ctx.fill();
  }

  // 3. Sandy seabed & gentle swaying kelp
  const sandGrad = ctx.createLinearGradient(0, height * 0.85, 0, height);
  sandGrad.addColorStop(0, "#1d3d42");
  sandGrad.addColorStop(1, "#0e2228");
  ctx.fillStyle = sandGrad;
  ctx.beginPath();
  ctx.moveTo(0, height);
  ctx.lineTo(0, height * 0.88);
  ctx.quadraticCurveTo(width * 0.32, height * 0.82, width * 0.65, height * 0.89);
  ctx.quadraticCurveTo(width * 0.85, height * 0.92, width, height * 0.86);
  ctx.lineTo(width, height);
  ctx.closePath();
  ctx.fill();

  for (let i = 0; i < 14; i += 1) {
    const kx = width * (0.04 + (i / 13) * 0.92);
    const kh = height * (0.16 + ((i * 29) % 10) * 0.018);
    const sway = Math.sin(t * (1.1 + p.activity) + i * 0.8) * (10 + p.activity * 14);
    ctx.strokeStyle = i % 2 === 0 ? "rgba(32, 118, 98, 0.72)" : "rgba(24, 92, 82, 0.65)";
    ctx.lineWidth = 4.5;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(kx, height * 0.92);
    ctx.quadraticCurveTo(kx + sway * 0.6, height * 0.92 - kh * 0.55, kx + sway, height * 0.92 - kh);
    ctx.stroke();
  }

  // 4. Fish school
  const fishPalette = ["#f4a261", "#e9c46a", "#72efdd", "#ff8fab", "#90e0ef"];
  const centerY = height * lerp(0.72, 0.24, p.buoyancy);
  const swimSpeed = 32 + p.activity * 130;

  for (let i = 0; i < 14; i += 1) {
    const dir = i % 3 === 0 ? -1 : 1;
    const laneOffset = ((i % 7) - 3) * (height * 0.055);
    const bob = Math.sin(t * (1.8 + p.activity * 2) + i * 1.1) * 10;
    const rawX = (i * 113 + t * swimSpeed * dir * (0.75 + (i % 4) * 0.14)) % (width + 120);
    const fx = rawX < -60 ? rawX + width + 120 : rawX;
    const fy = Math.max(height * 0.12, Math.min(height * 0.8, centerY + laneOffset + bob));
    const size = 10 + (i % 4) * 3.5;
    const tail = Math.sin(t * (6 + p.activity * 10) + i) * 3.5;
    drawFish(ctx, fx, fy, size, dir, tail, fishPalette[i % fishPalette.length] ?? "#72efdd");
  }

  // 5. Rising bubbles
  const bubbleCount = Math.round(10 + p.bubbles * 44);
  for (let i = 0; i < bubbleCount; i += 1) {
    const bx = ((i * 83.7) % width) + Math.sin(t * 2 + i) * 6;
    const riseSpeed = 30 + p.bubbles * 95 + (i % 5) * 8;
    const by = height - ((i * 59 + t * riseSpeed) % (height + 20));
    const r = 2 + (i % 4) * 1.4;
    ctx.strokeStyle = "rgba(210, 248, 255, 0.55)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(bx, by, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 6. Feeding frenzy shimmer flakes
  if (feed > 0.02) {
    for (let i = 0; i < 24; i += 1) {
      const fx = width * (0.2 + ((i * 37) % 60) / 100);
      const fy = (1 - feed) * height * 0.55 + ((i * 19) % 40);
      ctx.fillStyle = `rgba(255, 224, 130, ${(feed * 0.85).toFixed(3)})`;
      ctx.fillRect(fx, fy, 4, 2.5);
    }
  }

  ctx.restore();
}

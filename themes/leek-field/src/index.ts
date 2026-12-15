import type { SessionState } from "@tickerscape/contracts";

export interface LeekFieldParams {
  growth: number;
  wind: number;
  sunlight: number;
  rain: number;
}

export const DEFAULT_LEEK_PARAMS: LeekFieldParams = {
  growth: 0.5,
  wind: 0.3,
  sunlight: 0.65,
  rain: 0.15,
};

export interface LeekFieldRenderOptions {
  params: LeekFieldParams;
  timeSec: number;
  session: SessionState;
  frozen: boolean;
  /** 0..1 remaining intensity of the `sickle_cut` harvest sweep event. */
  cutPulse?: number;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.5));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function rgb(r: number, g: number, b: number, a = 1): string {
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${a.toFixed(3)})`;
}

/**
 * Resolves effective parameters, locking to a neutral sunlit meadow when frozen.
 */
export function resolveLeekParams(raw: LeekFieldParams, frozen: boolean): LeekFieldParams {
  if (frozen) {
    return { growth: 0.5, wind: 0.08, sunlight: 0.65, rain: 0 };
  }
  return {
    growth: clamp01(raw.growth),
    wind: clamp01(raw.wind),
    sunlight: clamp01(raw.sunlight),
    rain: clamp01(raw.rain),
  };
}

/**
 * Renders the procedural "Leek Field / Meadow Harvest" scene onto a 2D canvas.
 */
export function renderLeekField(
  ctx: CanvasRenderingContext2D,
  options: LeekFieldRenderOptions,
): void {
  const { width, height } = ctx.canvas;
  const p = resolveLeekParams(options.params, options.frozen);
  const t = options.frozen ? 0 : options.timeSec;
  const cut = options.frozen ? 0 : clamp01(options.cutPulse ?? 0);
  const nightDim = options.session === "closed" && !options.frozen ? 0.68 : 1;

  ctx.save();
  ctx.clearRect(0, 0, width, height);

  // 1. Sky gradient (cool stormy blue-slate -> warm golden meadow sky)
  const skyGrad = ctx.createLinearGradient(0, 0, 0, height * 0.72);
  const topR = lerp(38, 66, p.sunlight) * nightDim;
  const topG = lerp(52, 138, p.sunlight) * nightDim;
  const topB = lerp(70, 178, p.sunlight) * nightDim;
  const botR = lerp(96, 245, p.sunlight) * nightDim;
  const botG = lerp(114, 224, p.sunlight) * nightDim;
  const botB = lerp(128, 175, p.sunlight) * nightDim;
  skyGrad.addColorStop(0, rgb(topR, topG, topB));
  skyGrad.addColorStop(1, rgb(botR, botG, botB));
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, width, height);

  // 2. Sun glow
  if (p.sunlight > 0.25) {
    const sunX = width * 0.76;
    const sunY = height * 0.22;
    const sunRadius = width * (0.14 + p.sunlight * 0.14);
    const sunGrad = ctx.createRadialGradient(sunX, sunY, 4, sunX, sunY, sunRadius);
    sunGrad.addColorStop(0, rgb(255, 247, 206, 0.85 * p.sunlight * nightDim));
    sunGrad.addColorStop(1, "rgba(255,247,206,0)");
    ctx.fillStyle = sunGrad;
    ctx.fillRect(0, 0, width, height);
  }

  // 3. Distant rolling hills
  const drawHill = (yFrac: number, amp: number, freq: number, phase: number, color: string) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, height);
    for (let x = 0; x <= width; x += 24) {
      const y = height * yFrac + Math.sin(x * freq + phase) * height * amp;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(width, height);
    ctx.closePath();
    ctx.fill();
  };

  drawHill(0.62, 0.045, 0.004, 0.8, rgb(42 * nightDim, 86 * nightDim, 66 * nightDim));
  drawHill(0.7, 0.035, 0.0055, 2.4, rgb(32 * nightDim, 70 * nightDim, 52 * nightDim));

  // 4. Soil bed
  const soilGrad = ctx.createLinearGradient(0, height * 0.74, 0, height);
  soilGrad.addColorStop(0, rgb(36 * nightDim, 58 * nightDim, 38 * nightDim));
  soilGrad.addColorStop(1, rgb(20 * nightDim, 32 * nightDim, 22 * nightDim));
  ctx.fillStyle = soilGrad;
  ctx.fillRect(0, height * 0.74, width, height * 0.26);

  // 5. Rows of leek / meadow stalks (back to front)
  const rows = 4;
  const windFreq = 1.4 + p.wind * 2.6;
  const windAmp = (0.04 + p.wind * 0.22) * width;
  const cutTrim = 1 - cut * 0.42;

  for (let row = 0; row < rows; row += 1) {
    const depth = (row + 1) / rows;
    const count = 26 + row * 10;
    const baseY = height * (0.76 + row * 0.065);
    const stalkW = lerp(3, 8.5, depth) * (width / 960);

    for (let i = 0; i < count; i += 1) {
      const seed = (row * 131 + i * 37) % 97;
      const jitterX = ((seed % 11) - 5) * 3.2;
      const x = ((i + 0.5) / count) * width + jitterX;
      const heightVar = 0.75 + (seed / 97) * 0.5;
      const h = height * lerp(0.08, 0.34, p.growth) * lerp(0.6, 1.15, depth) * heightVar * cutTrim;

      const sway =
        Math.sin(t * windFreq + x * 0.009 + row * 0.9) *
        windAmp *
        lerp(0.35, 1.0, depth) *
        (0.4 + p.growth * 0.6);

      // Stalk green shifts from pale dry olive (low growth) to vibrant jade (high growth)
      const gR = lerp(52, 64, p.growth) * lerp(0.65, 1.0, depth) * nightDim;
      const gG = lerp(96, 188, p.growth) * lerp(0.65, 1.0, depth) * nightDim;
      const gB = lerp(54, 92, p.growth) * lerp(0.65, 1.0, depth) * nightDim;

      ctx.strokeStyle = rgb(gR, gG, gB);
      ctx.lineWidth = stalkW;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(x, baseY);
      ctx.quadraticCurveTo(x + sway * 0.45, baseY - h * 0.55, x + sway, baseY - h);
      ctx.stroke();

      // Secondary blade
      ctx.lineWidth = stalkW * 0.6;
      ctx.beginPath();
      ctx.moveTo(x, baseY - h * 0.2);
      ctx.quadraticCurveTo(
        x + sway * 0.8 + stalkW * 2.2,
        baseY - h * 0.52,
        x + sway * 1.15 + stalkW * 3.1,
        baseY - h * 0.74,
      );
      ctx.stroke();
    }
  }

  // 6. Harvest sweep shimmer during `sickle_cut` event
  if (cut > 0.02) {
    const sweepX = (1 - cut) * width * 1.2 - width * 0.1;
    const sweepGrad = ctx.createLinearGradient(sweepX - 80, 0, sweepX + 80, 0);
    sweepGrad.addColorStop(0, "rgba(255,255,255,0)");
    sweepGrad.addColorStop(0.5, rgb(240, 255, 240, cut * 0.55));
    sweepGrad.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = sweepGrad;
    ctx.fillRect(0, height * 0.45, width, height * 0.45);
  }

  // 7. Rain streaks
  if (p.rain > 0.05) {
    const dropCount = Math.round(p.rain * 140);
    ctx.strokeStyle = rgb(210, 232, 248, 0.25 + p.rain * 0.35);
    ctx.lineWidth = 1.2;
    const slant = (0.1 + p.wind * 0.35) * 28;
    for (let i = 0; i < dropCount; i += 1) {
      const rx = ((i * 73.1 + t * (120 + p.wind * 260)) % (width + 60)) - 30;
      const ry = ((i * 119.7 + t * (520 + p.rain * 380)) % (height + 40)) - 20;
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx - slant, ry + 18 + p.rain * 14);
      ctx.stroke();
    }
  }

  ctx.restore();
}

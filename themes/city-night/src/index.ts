import type { SessionState } from "@tickerscape/contracts";

export interface CityNightParams {
  lights: number;
  traffic: number;
  skyGlow: number;
  fog: number;
}

export const DEFAULT_CITY_PARAMS: CityNightParams = {
  lights: 0.55,
  traffic: 0.4,
  skyGlow: 0.5,
  fog: 0.2,
};

export interface CityNightRenderOptions {
  params: CityNightParams;
  timeSec: number;
  session: SessionState;
  frozen: boolean;
  /** 0..1 remaining intensity of the `fireworks` event. */
  fireworksPulse?: number;
}

interface Building {
  xFrac: number;
  wFrac: number;
  hFrac: number;
  cols: number;
  rows: number;
  seed: number;
}

const BUILDINGS: readonly Building[] = [
  { xFrac: 0.0, wFrac: 0.08, hFrac: 0.36, cols: 4, rows: 10, seed: 11 },
  { xFrac: 0.07, wFrac: 0.07, hFrac: 0.48, cols: 4, rows: 14, seed: 23 },
  { xFrac: 0.13, wFrac: 0.09, hFrac: 0.3, cols: 5, rows: 8, seed: 37 },
  { xFrac: 0.21, wFrac: 0.08, hFrac: 0.56, cols: 4, rows: 16, seed: 41 },
  { xFrac: 0.28, wFrac: 0.06, hFrac: 0.4, cols: 3, rows: 12, seed: 53 },
  { xFrac: 0.33, wFrac: 0.1, hFrac: 0.64, cols: 5, rows: 18, seed: 67 },
  { xFrac: 0.42, wFrac: 0.07, hFrac: 0.44, cols: 4, rows: 12, seed: 73 },
  { xFrac: 0.48, wFrac: 0.09, hFrac: 0.72, cols: 5, rows: 20, seed: 89 },
  { xFrac: 0.56, wFrac: 0.08, hFrac: 0.52, cols: 4, rows: 15, seed: 97 },
  { xFrac: 0.63, wFrac: 0.07, hFrac: 0.38, cols: 4, rows: 11, seed: 103 },
  { xFrac: 0.69, wFrac: 0.1, hFrac: 0.6, cols: 5, rows: 17, seed: 109 },
  { xFrac: 0.78, wFrac: 0.08, hFrac: 0.46, cols: 4, rows: 13, seed: 127 },
  { xFrac: 0.85, wFrac: 0.08, hFrac: 0.54, cols: 4, rows: 15, seed: 139 },
  { xFrac: 0.92, wFrac: 0.09, hFrac: 0.34, cols: 5, rows: 9, seed: 151 },
];

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0.5));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function resolveCityParams(raw: CityNightParams, frozen: boolean): CityNightParams {
  if (frozen) {
    return { lights: 0.5, traffic: 0, skyGlow: 0.45, fog: 0.12 };
  }
  return {
    lights: clamp01(raw.lights),
    traffic: clamp01(raw.traffic),
    skyGlow: clamp01(raw.skyGlow),
    fog: clamp01(raw.fog),
  };
}

export function renderCityNight(
  ctx: CanvasRenderingContext2D,
  options: CityNightRenderOptions,
): void {
  const { width, height } = ctx.canvas;
  const p = resolveCityParams(options.params, options.frozen);
  const t = options.frozen ? 0 : options.timeSec;
  const fw = options.frozen ? 0 : clamp01(options.fireworksPulse ?? 0);
  const horizonY = height * 0.78;

  ctx.save();
  ctx.clearRect(0, 0, width, height);

  // 1. Night sky gradient
  const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY);
  skyGrad.addColorStop(0, "#070b16");
  skyGrad.addColorStop(
    0.62,
    `rgb(${Math.round(lerp(14, 46, p.skyGlow))}, ${Math.round(lerp(22, 34, p.skyGlow))}, ${Math.round(lerp(42, 68, p.skyGlow))})`,
  );
  skyGrad.addColorStop(
    1,
    `rgb(${Math.round(lerp(22, 92, p.skyGlow))}, ${Math.round(lerp(36, 56, p.skyGlow))}, ${Math.round(lerp(62, 74, p.skyGlow))})`,
  );
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, width, horizonY);

  // 2. Subtle stars
  for (let i = 0; i < 48; i += 1) {
    const sx = (((i * 173) % 997) / 997) * width;
    const sy = (((i * 89) % 499) / 499) * (horizonY * 0.65);
    const twinkle = 0.35 + 0.55 * Math.sin(t * 1.8 + i * 2.1);
    ctx.fillStyle = `rgba(225, 238, 255, ${(twinkle * (1 - p.fog * 0.6)).toFixed(3)})`;
    ctx.fillRect(sx, sy, 1.6, 1.6);
  }

  // 3. Fireworks burst event
  if (fw > 0.02) {
    const bursts = [
      { cx: width * 0.28, cy: height * 0.24, hue: "255, 208, 128" },
      { cx: width * 0.66, cy: height * 0.2, hue: "140, 232, 255" },
    ];
    for (const burst of bursts) {
      const progress = 1 - fw;
      const radius = progress * Math.min(width, height) * 0.16;
      const sparks = 18;
      for (let i = 0; i < sparks; i += 1) {
        const angle = (i / sparks) * Math.PI * 2;
        const x = burst.cx + Math.cos(angle) * radius;
        const y = burst.cy + Math.sin(angle) * radius + progress * 14;
        ctx.fillStyle = `rgba(${burst.hue}, ${(fw * 0.9).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x, y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // 4. Skyline silhouettes & illuminated windows
  for (const b of BUILDINGS) {
    const bx = b.xFrac * width;
    const bw = b.wFrac * width;
    const bh = b.hFrac * horizonY;
    const by = horizonY - bh;

    ctx.fillStyle = "#0e1524";
    ctx.fillRect(bx, by, bw, bh);

    const padX = bw * 0.14;
    const padY = bh * 0.08;
    const cellW = (bw - padX * 2) / b.cols;
    const cellH = (bh - padY * 2) / b.rows;

    for (let r = 0; r < b.rows; r += 1) {
      for (let c = 0; c < b.cols; c += 1) {
        const hash = ((b.seed * 31 + r * 17 + c * 13) % 100) / 100;
        if (hash > p.lights) continue;
        const flicker = 0.78 + 0.22 * Math.sin(t * 0.9 + hash * 25);
        const warm = hash < p.skyGlow;
        ctx.fillStyle = warm
          ? `rgba(255, 214, 138, ${(0.82 * flicker).toFixed(3)})`
          : `rgba(148, 216, 255, ${(0.72 * flicker).toFixed(3)})`;
        ctx.fillRect(
          bx + padX + c * cellW + cellW * 0.18,
          by + padY + r * cellH + cellH * 0.22,
          Math.max(1.5, cellW * 0.62),
          Math.max(1.5, cellH * 0.54),
        );
      }
    }
  }

  // 5. Waterfront reflection
  const waterGrad = ctx.createLinearGradient(0, horizonY, 0, height);
  waterGrad.addColorStop(0, "#0b1322");
  waterGrad.addColorStop(1, "#060911");
  ctx.fillStyle = waterGrad;
  ctx.fillRect(0, horizonY, width, height - horizonY);

  // Shimmering reflected streaks
  for (let i = 0; i < 28; i += 1) {
    const rx = ((i + 0.5) / 28) * width;
    const ry = horizonY + 8 + ((i * 23) % Math.max(12, Math.floor((height - horizonY) * 0.75)));
    const len = 18 + Math.sin(t * 2 + i) * 8;
    ctx.fillStyle =
      i % 2 === 0
        ? `rgba(255, 208, 128, ${(0.18 * p.lights).toFixed(3)})`
        : `rgba(130, 210, 255, ${(0.16 * p.lights).toFixed(3)})`;
    ctx.fillRect(rx - len / 2, ry, len, 2);
  }

  // 6. Boulevard traffic light trails along the horizon bridge
  if (p.traffic > 0.02) {
    const carCount = Math.round(6 + p.traffic * 18);
    const speed = 70 + p.traffic * 280;
    for (let i = 0; i < carCount; i += 1) {
      const dir = i % 2 === 0 ? 1 : -1;
      const laneY = horizonY - (dir > 0 ? 3 : 7);
      const rawX = (i * 97 + t * speed * dir) % (width + 120);
      const cx = rawX < -60 ? rawX + width + 120 : rawX;
      const trailLen = 14 + p.traffic * 26;
      ctx.fillStyle = dir > 0 ? "rgba(255, 240, 200, 0.85)" : "rgba(255, 110, 110, 0.78)";
      ctx.fillRect(cx, laneY, trailLen, 2.2);
    }
  }

  // 7. Drifting waterfront fog
  if (p.fog > 0.03) {
    const fogGrad = ctx.createLinearGradient(
      0,
      horizonY - height * 0.22,
      0,
      horizonY + height * 0.1,
    );
    fogGrad.addColorStop(0, "rgba(180, 202, 224, 0)");
    fogGrad.addColorStop(0.55, `rgba(180, 202, 224, ${(p.fog * 0.36).toFixed(3)})`);
    fogGrad.addColorStop(1, "rgba(180, 202, 224, 0)");
    ctx.fillStyle = fogGrad;
    ctx.fillRect(0, horizonY - height * 0.22, width, height * 0.32);
  }

  ctx.restore();
}

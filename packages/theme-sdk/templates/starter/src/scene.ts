import type { SessionState } from "@tickerscape/contracts";

export interface StarterFrame {
  warmth: number;
  activity: number;
  brightness: number;
  mist: number;
  timeSec: number;
  session: SessionState;
  pulse: number;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Minimal, readable Canvas 2D aurora-horizon scene used as the starter textbook theme.
 * Draws a night sky gradient, three gently flowing light ribbons, horizon mist, and an
 * optional radial `pulse` event ripple.
 */
export function drawStarterScene(ctx: CanvasRenderingContext2D, frame: StarterFrame): void {
  const { width, height } = ctx.canvas;
  const sessionDim = frame.session === "closed" ? 0.72 : frame.session === "pre" ? 0.86 : 1;

  ctx.save();
  ctx.clearRect(0, 0, width, height);

  // 1. Sky backdrop shifting between cool deep indigo (warmth=0) and dusk amber (warmth=1)
  const sky = ctx.createLinearGradient(0, 0, 0, height);
  const topR = Math.round(lerp(8, 28, frame.warmth) * sessionDim);
  const topG = Math.round(lerp(14, 22, frame.warmth) * sessionDim);
  const topB = Math.round(lerp(34, 44, frame.warmth) * sessionDim);
  const midR = Math.round(lerp(16, 86, frame.warmth) * sessionDim);
  const midG = Math.round(lerp(36, 52, frame.warmth) * sessionDim);
  const midB = Math.round(lerp(66, 54, frame.warmth) * sessionDim);
  sky.addColorStop(0, `rgb(${topR}, ${topG}, ${topB})`);
  sky.addColorStop(0.68, `rgb(${midR}, ${midG}, ${midB})`);
  sky.addColorStop(1, "#070b12");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);

  // 2. Three smooth glowing aurora ribbons
  const speed = 0.4 + frame.activity * 1.6;
  const amp = height * (0.03 + frame.activity * 0.08);
  const glowAlpha = (0.14 + frame.brightness * 0.28) * sessionDim;

  for (let band = 0; band < 3; band += 1) {
    const baseY = height * (0.44 + band * 0.11);
    const r = Math.round(lerp(64, 244, frame.warmth));
    const g = Math.round(lerp(185, 178, frame.warmth));
    const b = Math.round(lerp(220, 112, frame.warmth));

    ctx.beginPath();
    ctx.moveTo(0, height);
    for (let x = 0; x <= width; x += 24) {
      const nx = x / Math.max(1, width);
      const wave =
        Math.sin(nx * Math.PI * (2.4 + band * 0.6) + frame.timeSec * speed + band * 1.7) * amp +
        Math.cos(nx * Math.PI * 5.2 - frame.timeSec * speed * 0.6 + band) * (amp * 0.35);
      ctx.lineTo(x, baseY + wave);
    }
    ctx.lineTo(width, height);
    ctx.closePath();

    const grad = ctx.createLinearGradient(0, baseY - amp, 0, height);
    grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${glowAlpha.toFixed(3)})`);
    grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
    ctx.fillStyle = grad;
    ctx.fill();
  }

  // 3. Radial event ripple (`pulse`)
  if (frame.pulse > 0.01) {
    const progress = 1 - frame.pulse;
    const radius = progress * Math.hypot(width, height) * 0.45;
    ctx.strokeStyle = `rgba(255, 244, 214, ${(frame.pulse * 0.55).toFixed(3)})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(width * 0.5, height * 0.55, radius, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 4. Soft horizon mist
  if (frame.mist > 0.02) {
    const mistGrad = ctx.createLinearGradient(0, height * 0.52, 0, height);
    mistGrad.addColorStop(0, "rgba(185, 205, 224, 0)");
    mistGrad.addColorStop(0.55, `rgba(185, 205, 224, ${(frame.mist * 0.32).toFixed(3)})`);
    mistGrad.addColorStop(1, "rgba(185, 205, 224, 0)");
    ctx.fillStyle = mistGrad;
    ctx.fillRect(0, height * 0.52, width, height * 0.48);
  }

  ctx.restore();
}

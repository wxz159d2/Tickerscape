import type { LayerPack } from "@tickerscape/contracts";
import type { LayerAssets, RenderableLayerPack } from "./renderer.ts";

function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function drawSky(
  width: number,
  height: number,
  top: string,
  mid: string,
  bottom: string,
  sunColor: string,
): HTMLCanvasElement {
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, top);
  grad.addColorStop(0.55, mid);
  grad.addColorStop(1, bottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  const sunGrad = ctx.createRadialGradient(
    width * 0.72,
    height * 0.28,
    width * 0.01,
    width * 0.72,
    height * 0.28,
    width * 0.26,
  );
  sunGrad.addColorStop(0, sunColor);
  sunGrad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = sunGrad;
  ctx.fillRect(0, 0, width, height);
  return canvas;
}

function drawMountains(width: number, height: number, color: string): HTMLCanvasElement {
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, height);
  ctx.lineTo(0, height * 0.68);
  ctx.lineTo(width * 0.18, height * 0.48);
  ctx.lineTo(width * 0.36, height * 0.62);
  ctx.lineTo(width * 0.56, height * 0.42);
  ctx.lineTo(width * 0.76, height * 0.58);
  ctx.lineTo(width * 0.92, height * 0.46);
  ctx.lineTo(width, height * 0.6);
  ctx.lineTo(width, height);
  ctx.closePath();
  ctx.fill();
  return canvas;
}

function drawMidHills(width: number, height: number): HTMLCanvasElement {
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  ctx.fillStyle = "#1d3d35";
  ctx.beginPath();
  ctx.moveTo(0, height);
  ctx.quadraticCurveTo(width * 0.25, height * 0.6, width * 0.52, height * 0.72);
  ctx.quadraticCurveTo(width * 0.78, height * 0.82, width, height * 0.66);
  ctx.lineTo(width, height);
  ctx.closePath();
  ctx.fill();
  return canvas;
}

function drawSubjectTree(width: number, height: number): HTMLCanvasElement {
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  const cx = width * 0.48;
  const baseY = height * 0.88;

  // Trunk
  ctx.fillStyle = "#3a2a22";
  ctx.beginPath();
  ctx.moveTo(cx - width * 0.018, baseY);
  ctx.lineTo(cx - width * 0.008, height * 0.46);
  ctx.lineTo(cx + width * 0.008, height * 0.46);
  ctx.lineTo(cx + width * 0.02, baseY);
  ctx.closePath();
  ctx.fill();

  // Canopy puffs
  const puffs = [
    { x: cx, y: height * 0.42, r: width * 0.085, color: "#2b6f59" },
    { x: cx - width * 0.065, y: height * 0.48, r: width * 0.065, color: "#235c4a" },
    { x: cx + width * 0.065, y: height * 0.49, r: width * 0.065, color: "#327d64" },
    { x: cx, y: height * 0.35, r: width * 0.055, color: "#3f9678" },
  ];
  for (const puff of puffs) {
    ctx.fillStyle = puff.color;
    ctx.beginPath();
    ctx.arc(puff.x, puff.y, puff.r, 0, Math.PI * 2);
    ctx.fill();
  }
  return canvas;
}

function drawNearGrass(width: number, height: number): HTMLCanvasElement {
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  ctx.strokeStyle = "#102821";
  ctx.lineWidth = Math.max(2, width * 0.004);
  ctx.lineCap = "round";

  for (let i = 0; i < 42; i += 1) {
    const x = (i / 41) * width;
    const h = height * (0.09 + ((i * 37) % 10) * 0.012);
    const lean = (((i * 19) % 11) - 5) * 4;
    ctx.beginPath();
    ctx.moveTo(x, height);
    ctx.quadraticCurveTo(x + lean * 0.5, height - h * 0.6, x + lean, height - h);
    ctx.stroke();
  }
  return canvas;
}

function drawFxMist(width: number, height: number): HTMLCanvasElement {
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  for (let i = 0; i < 6; i += 1) {
    const cx = ((i + 0.5) / 6) * width;
    const cy = height * (0.24 + (i % 3) * 0.22);
    const r = width * 0.14;
    const grad = ctx.createRadialGradient(cx, cy, r * 0.05, cx, cy, r);
    grad.addColorStop(0, "rgba(255, 248, 220, 0.38)");
    grad.addColorStop(1, "rgba(255, 248, 220, 0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  return canvas;
}

/**
 * Generates a complete in-memory demo LayerPack demonstrating all 6 motion types,
 * parallax depths, and mood `.up`/`.down` crossfade variants.
 */
export function createDemoLayerPack(width = 960, height = 540): RenderableLayerPack {
  const pack: LayerPack = {
    version: 0,
    canvas: { width: 3840, height: 2160 },
    source: { tool: "tickerscape-procedural-demo" },
    layers: [
      {
        id: "00-background",
        file: "00-background.png",
        role: "background",
        depth: 0,
        pivot: [0.5, 0.5],
        variants: { up: "00-background.up.png", down: "00-background.down.png" },
        motions: [],
      },
      {
        id: "10-far",
        file: "10-far.png",
        role: "far",
        depth: 0.2,
        pivot: [0.5, 0.5],
        motions: [{ type: "float", amplitude: 0.15, period_s: 14, drive: "calm" }],
      },
      {
        id: "20-mid",
        file: "20-mid.png",
        role: "mid",
        depth: 0.45,
        pivot: [0.5, 1],
        motions: [{ type: "sway", amplitude: 0.12, period_s: 9, drive: "wind" }],
      },
      {
        id: "30-subject",
        file: "30-subject.png",
        role: "subject",
        depth: 0.65,
        pivot: [0.5, 0.9],
        motions: [
          { type: "breathe", amplitude: 0.28, period_s: 5.5, drive: "energy" },
          { type: "mesh-wave", amplitude: 0.35, period_s: 4.5, drive: "wind" },
        ],
      },
      {
        id: "40-near",
        file: "40-near.png",
        role: "near",
        depth: 0.9,
        pivot: [0.5, 1],
        motions: [{ type: "sway", amplitude: 0.42, period_s: 5, drive: "wind" }],
      },
      {
        id: "50-fx",
        file: "50-fx.png",
        role: "fx",
        depth: 1,
        pivot: [0.5, 0.5],
        blend: "screen",
        motions: [
          { type: "drift", amplitude: 0.45, period_s: 28, drive: "weather" },
          { type: "flicker", amplitude: 0.35, period_s: 3.2, drive: "light" },
        ],
      },
    ],
  };

  const assets: Record<string, LayerAssets> = {
    "00-background": {
      base: drawSky(width, height, "#204051", "#3b6978", "#84a9ac", "rgba(255,244,214,0.45)"),
      up: drawSky(width, height, "#2e7d6f", "#f2b880", "#fde2b8", "rgba(255,235,150,0.85)"),
      down: drawSky(width, height, "#101826", "#223047", "#3d4d63", "rgba(180,205,235,0.22)"),
    },
    "10-far": { base: drawMountains(width, height, "#264653") },
    "20-mid": { base: drawMidHills(width, height) },
    "30-subject": { base: drawSubjectTree(width, height) },
    "40-near": { base: drawNearGrass(width, height) },
    "50-fx": { base: drawFxMist(width, height) },
  };

  return { pack, assets };
}

import {
  createImageTexture,
  createProgram,
  fill,
  QuadBatch,
  use,
  type Program,
  type Scene,
  type Texture,
} from "@tickerscape/theme-sdk/webgl";
import { generateFieldClumps, type LeekClump } from "./blades.ts";
import { coverFit, type LeekPlate } from "./plate.ts";
import {
  BACKDROP_FS,
  CLUMP_FS,
  CLUMP_VS,
  WEATHER_FS,
  WEATHER_VS,
} from "./shaders.ts";

export interface LeekFrame {
  growth: number;
  wind: number;
  sunlight: number;
  rain: number;
  dt: number;
  dim: number;
  cut: number;
}

const CLUMP_VERTICES = 16; // 7-segment vertical bending strip (2 * 8 vertices)
const MAX_WEATHER = 220;
const SLOT_SIZE = 512;

interface RainDrop {
  x: number;
  y: number;
  speed: number;
  length: number;
}

interface PollenMote {
  x: number;
  y: number;
  speedX: number;
  speedY: number;
  phase: number;
  size: number;
}

function seeded(i: number): number {
  const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Packs the 3 realistic leek clump sprites side-by-side into a single mipmapped
 * WebGL2 texture atlas so all terraced rows render in one instanced draw call.
 */
function buildLeekAtlas(
  gl: WebGL2RenderingContext,
  leeks: readonly [HTMLImageElement, HTMLImageElement, HTMLImageElement],
): Texture {
  const canvas = document.createElement("canvas");
  canvas.width = SLOT_SIZE * 3;
  canvas.height = SLOT_SIZE;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < 3; i += 1) {
      const img = leeks[i]!;
      const scale = Math.min((SLOT_SIZE - 8) / img.naturalWidth, (SLOT_SIZE - 8) / img.naturalHeight);
      const dw = img.naturalWidth * scale;
      const dh = img.naturalHeight * scale;
      const dx = i * SLOT_SIZE + (SLOT_SIZE - dw) * 0.5;
      const dy = SLOT_SIZE - dh; // bottom-align clump base to v=1
      ctx.drawImage(img, dx, dy, dw, dh);
    }
  }

  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return { tex };
}

class ClumpFieldMesh {
  private readonly gl: WebGL2RenderingContext;
  private readonly vao: WebGLVertexArrayObject;
  private readonly buffer: WebGLBuffer;
  readonly total: number;

  constructor(gl: WebGL2RenderingContext, clumps: readonly LeekClump[]) {
    this.gl = gl;
    this.total = clumps.length;
    const stride = 8;
    const data = new Float32Array(clumps.length * stride);
    for (let i = 0; i < clumps.length; i += 1) {
      const c = clumps[i]!;
      const o = i * stride;
      data[o] = c.x;
      data[o + 1] = c.y;
      data[o + 2] = c.depth;
      data[o + 3] = c.height;
      data[o + 4] = c.variant;
      data[o + 5] = c.flip;
      data[o + 6] = c.phase;
      data[o + 7] = c.seed;
    }

    this.buffer = gl.createBuffer();
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);

    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, stride * 4, 0);
    gl.vertexAttribDivisor(0, 1);

    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, stride * 4, 16);
    gl.vertexAttribDivisor(1, 1);

    gl.bindVertexArray(null);
  }

  draw(): void {
    const { gl } = this;
    gl.bindVertexArray(this.vao);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, CLUMP_VERTICES, this.total);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }
}

export class LeekFieldScene implements Scene<LeekFrame> {
  private readonly gl: WebGL2RenderingContext;
  private readonly backdrop: Program;
  private readonly clumpProg: Program;
  private readonly weatherProg: Program;
  private readonly fieldTex: Texture;
  private readonly atlasTex: Texture;
  private readonly fieldAspect: number;
  private readonly clumps: ClumpFieldMesh;
  private readonly weatherBatch: QuadBatch;
  private readonly rainDrops: RainDrop[] = [];
  private readonly motes: PollenMote[] = [];

  private timeSec = 0;

  constructor(gl: WebGL2RenderingContext, plate: LeekPlate) {
    this.gl = gl;
    this.backdrop = createProgram(gl, BACKDROP_FS);
    this.clumpProg = createProgram(gl, CLUMP_FS, CLUMP_VS);
    this.weatherProg = createProgram(gl, WEATHER_FS, WEATHER_VS);
    this.fieldTex = createImageTexture(gl, plate.field, true);
    this.atlasTex = buildLeekAtlas(gl, plate.leeks);
    this.fieldAspect = plate.field.naturalWidth / Math.max(1, plate.field.naturalHeight);
    this.clumps = new ClumpFieldMesh(gl, generateFieldClumps());
    this.weatherBatch = new QuadBatch(gl, MAX_WEATHER, [4, 4]);

    for (let i = 0; i < 160; i += 1) {
      this.rainDrops.push({
        x: seeded(i * 5 + 1),
        y: seeded(i * 5 + 2),
        speed: 0.72 + seeded(i * 5 + 3) * 0.55,
        length: 0.022 + seeded(i * 5 + 4) * 0.028,
      });
    }

    for (let i = 0; i < 42; i += 1) {
      this.motes.push({
        x: seeded(i * 9 + 1),
        y: 0.12 + seeded(i * 9 + 2) * 0.58,
        speedX: 0.012 + seeded(i * 9 + 3) * 0.02,
        speedY: (seeded(i * 9 + 4) - 0.5) * 0.008,
        phase: seeded(i * 9 + 5) * Math.PI * 2,
        size: 0.0022 + seeded(i * 9 + 6) * 0.0028,
      });
    }
  }

  resize(): void {
    // Full-screen passes read drawingBufferWidth/Height directly.
  }

  render(frame: LeekFrame): void {
    const { gl } = this;
    this.timeSec += frame.dt;

    const w = gl.drawingBufferWidth;
    const h = Math.max(1, gl.drawingBufferHeight);
    const aspect = w / h;
    const fit = coverFit(this.fieldAspect, aspect);

    // 1. Terraced meadow backdrop + sunset bloom + storm mist
    use(gl, this.backdrop, null, {
      uField: this.fieldTex,
      uFit: fit,
      uSunlight: frame.sunlight,
      uRain: frame.rain,
      uDim: frame.dim,
      uCut: frame.cut,
    });
    fill(gl);

    // 2. Instanced realistic leek clumps planted along background terraced furrows
    use(gl, this.clumpProg, null, {
      uAtlas: this.atlasTex,
      uFit: fit,
      uAspect: aspect,
      uTime: this.timeSec,
      uGrowth: frame.growth,
      uWind: frame.wind,
      uSunlight: frame.sunlight,
      uRain: frame.rain,
      uDim: frame.dim,
      uCut: frame.cut,
    });
    this.clumps.draw();

    // 3. Rain streaks & warm golden pollen motes
    this.weatherBatch.reset();
    if (frame.rain > 0.04) {
      const count = Math.round(frame.rain * this.rainDrops.length);
      const slant = 0.08 + frame.wind * 0.32;
      const windPush = 0.14 + frame.wind * 0.48;
      for (let i = 0; i < count; i += 1) {
        const d = this.rainDrops[i];
        if (!d) continue;
        if (frame.dt > 0) {
          d.y -= d.speed * (0.85 + frame.rain * 0.65) * frame.dt;
          d.x -= windPush * frame.dt;
          if (d.y < -0.08) {
            d.y += 1.16;
            d.x = (d.x + 0.37 + 1) % 1;
          }
          if (d.x < -0.05) d.x += 1.1;
        }
        this.weatherBatch.push(
          d.x,
          d.y,
          0.0014,
          d.length * (0.75 + frame.rain * 0.5),
          slant,
          (0.18 + frame.rain * 0.36) * frame.dim,
          0,
          0,
        );
      }
    }

    const warmCalm = frame.sunlight * (1 - frame.rain * 1.4);
    if (warmCalm > 0.3) {
      const moteAlpha = Math.min(1, (warmCalm - 0.3) / 0.5) * 0.45 * frame.dim;
      for (const m of this.motes) {
        if (frame.dt > 0) {
          m.x = (m.x + (m.speedX + frame.wind * 0.04) * frame.dt + 1) % 1;
          m.y += (m.speedY + Math.sin(this.timeSec * 1.2 + m.phase) * 0.006) * frame.dt;
          if (m.y < 0.08) m.y = 0.68;
          if (m.y > 0.72) m.y = 0.12;
        }
        const pulse = 0.55 + 0.45 * Math.sin(this.timeSec * 1.8 + m.phase);
        this.weatherBatch.push(m.x, m.y, m.size, m.size, 0, moteAlpha * pulse, 1, 0);
      }
    }

    this.weatherBatch.upload();
    use(gl, this.weatherProg, null, { uAspect: aspect });
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    this.weatherBatch.draw();
  }
}

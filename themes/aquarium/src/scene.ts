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
import { ReefSimulation } from "./boids.ts";
import { coverFit, type AquariumPlate } from "./plate.ts";
import { BACKDROP_FS, FISH_FS, FISH_VS, PARTICLE_FS, PARTICLE_VS } from "./shaders.ts";

export interface AquariumFrame {
  activity: number;
  buoyancy: number;
  clarity: number;
  bubbles: number;
  dt: number;
  feed: number;
}

const MAX_FISH = 64;
const MAX_PARTICLES = 220;
const FISH_STRIP_VERTS = 18; // 8 horizontal spine segments * 2 + 2
const SLOT_W = 512;
const SLOT_H = 256;

/** Packs transparent reef fish sprites vertically into one mipmapped WebGL2 atlas. */
function buildFishAtlas(gl: WebGL2RenderingContext, sprites: HTMLImageElement[]): Texture {
  const count = Math.max(1, sprites.length);
  const canvas = document.createElement("canvas");
  canvas.width = SLOT_W;
  canvas.height = SLOT_H * count;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const pad = 8;
    const innerW = SLOT_W - pad * 2;
    const innerH = SLOT_H - pad * 2;
    for (let i = 0; i < sprites.length; i += 1) {
      const img = sprites[i];
      if (!img) continue;
      const scale = Math.min(innerW / Math.max(1, img.naturalWidth), innerH / Math.max(1, img.naturalHeight));
      const dw = img.naturalWidth * scale;
      const dh = img.naturalHeight * scale;
      const dx = (SLOT_W - dw) * 0.5;
      const dy = i * SLOT_H + (SLOT_H - dh) * 0.5;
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
  return { tex };
}

export class AquariumScene implements Scene<AquariumFrame> {
  private readonly gl: WebGL2RenderingContext;
  private readonly backdrop: Program;
  private readonly fishProg: Program;
  private readonly particleProg: Program;
  private readonly reefTex: Texture;
  private readonly fishAtlas: Texture;
  private readonly fishSlotCount: number;
  private readonly reefAspect: number;
  private readonly fishVao: WebGLVertexArrayObject;
  private readonly fishBuf: WebGLBuffer;
  private readonly fishData: Float32Array;
  private readonly particleBatch: QuadBatch;
  private readonly sim = new ReefSimulation(54, 72, 80);

  private timeSec = 0;

  constructor(gl: WebGL2RenderingContext, plate: AquariumPlate) {
    this.gl = gl;
    this.backdrop = createProgram(gl, BACKDROP_FS);
    this.fishProg = createProgram(gl, FISH_FS, FISH_VS);
    this.particleProg = createProgram(gl, PARTICLE_FS, PARTICLE_VS);
    this.reefTex = createImageTexture(gl, plate.reef, true);
    this.fishSlotCount = Math.max(1, plate.fishSprites.length);
    this.fishAtlas = buildFishAtlas(gl, plate.fishSprites);
    this.reefAspect = plate.reef.naturalWidth / Math.max(1, plate.reef.naturalHeight);
    this.fishData = new Float32Array(MAX_FISH * 8);
    this.fishVao = gl.createVertexArray();
    this.fishBuf = gl.createBuffer();
    gl.bindVertexArray(this.fishVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.fishBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.fishData.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0);
    gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);
    gl.vertexAttribDivisor(1, 1);
    gl.bindVertexArray(null);
    this.particleBatch = new QuadBatch(gl, MAX_PARTICLES, [4, 4]);
  }

  resize(): void {
    // Full-screen passes read drawingBufferWidth/Height directly.
  }

  render(frame: AquariumFrame): void {
    const { gl } = this;
    this.timeSec += frame.dt;
    this.sim.step(frame.dt, frame.activity, frame.buoyancy, frame.bubbles, frame.feed);

    const w = gl.drawingBufferWidth;
    const h = Math.max(1, gl.drawingBufferHeight);
    const aspect = w / h;
    const fit = coverFit(this.reefAspect, aspect);

    // 1. Deep reef backdrop + god rays + caustics
    use(gl, this.backdrop, null, {
      uReef: this.reefTex,
      uFit: fit,
      uTime: this.timeSec,
      uBuoyancy: frame.buoyancy,
      uClarity: frame.clarity,
      uFeed: frame.feed,
    });
    fill(gl);

    // 2. Boids fish school (sorted back-to-front by depth, 1 instanced draw call)
    const sortedFish = [...this.sim.fish].sort((a, b) => a.depth - b.depth);
    const count = Math.min(MAX_FISH, sortedFish.length);
    for (let i = 0; i < count; i += 1) {
      const f = sortedFish[i];
      if (!f) continue;
      const facing = f.yaw < 0 ? -1 : 1;
      const pitch = Math.atan2(f.vy, Math.max(0.015, Math.abs(f.vx))) * facing * Math.abs(f.yaw);
      const off = i * 8;
      this.fishData[off] = f.x;
      this.fishData[off + 1] = f.y;
      this.fishData[off + 2] = f.size;
      this.fishData[off + 3] = f.depth;
      this.fishData[off + 4] = pitch;
      this.fishData[off + 5] = f.phase;
      this.fishData[off + 6] = f.yaw;
      this.fishData[off + 7] = f.variant % this.fishSlotCount;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.fishBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.fishData.subarray(0, count * 8));

    use(gl, this.fishProg, null, {
      uFishAtlas: this.fishAtlas,
      uAspect: aspect,
      uActivity: frame.activity,
      uSlotCount: this.fishSlotCount,
      uBuoyancy: frame.buoyancy,
      uClarity: frame.clarity,
    });
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.fishVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, FISH_STRIP_VERTS, count);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);

    // 3. Rising bubbles + marine snow + feeding flakes
    this.particleBatch.reset();
    const activeBubbles = Math.round(12 + frame.bubbles * (this.sim.bubbles.length - 12));
    for (let i = 0; i < activeBubbles; i += 1) {
      const b = this.sim.bubbles[i];
      if (!b) continue;
      const bx = (b.x + Math.sin(b.wobble) * 0.008 + 1) % 1;
      this.particleBatch.push(bx, b.y, b.radius, 0, 0.72, 0, 0, 0);
    }
    for (const s of this.sim.snow) {
      this.particleBatch.push(s.x, s.y, s.radius, 1, s.alpha * (0.6 + frame.clarity * 0.4), 0, 0, 0);
    }
    if (frame.feed > 0.02) {
      for (let i = 0; i < 28; i += 1) {
        const fx = 0.18 + (((i * 37) % 64) / 100) + Math.sin(this.timeSec * 2 + i) * 0.01;
        const fy = 0.94 - (1 - frame.feed) * (0.35 + (i % 5) * 0.07);
        this.particleBatch.push(fx, fy, 0.0045, 2, frame.feed * 0.85, 0, 0, 0);
      }
    }
    this.particleBatch.upload();

    use(gl, this.particleProg, null, { uAspect: aspect });
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    this.particleBatch.draw();
  }
}

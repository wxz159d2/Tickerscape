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

export class AquariumScene implements Scene<AquariumFrame> {
  private readonly gl: WebGL2RenderingContext;
  private readonly backdrop: Program;
  private readonly fishProg: Program;
  private readonly particleProg: Program;
  private readonly reefTex: Texture;
  private readonly reefAspect: number;
  private readonly fishBatch: QuadBatch;
  private readonly particleBatch: QuadBatch;
  private readonly sim = new ReefSimulation(54, 72, 80);

  private timeSec = 0;

  constructor(gl: WebGL2RenderingContext, plate: AquariumPlate) {
    this.gl = gl;
    this.backdrop = createProgram(gl, BACKDROP_FS);
    this.fishProg = createProgram(gl, FISH_FS, FISH_VS);
    this.particleProg = createProgram(gl, PARTICLE_FS, PARTICLE_VS);
    this.reefTex = createImageTexture(gl, plate.reef, true);
    this.reefAspect = plate.reef.naturalWidth / Math.max(1, plate.reef.naturalHeight);
    this.fishBatch = new QuadBatch(gl, MAX_FISH, [4, 4]);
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

    // 2. Boids fish school (sorted back-to-front by depth)
    this.fishBatch.reset();
    const sortedFish = [...this.sim.fish].sort((a, b) => a.depth - b.depth);
    for (const f of sortedFish) {
      const facing = f.vx < 0 ? -1 : 1;
      const pitch = Math.atan2(f.vy, Math.max(0.001, Math.abs(f.vx))) * facing;
      this.fishBatch.push(f.x, f.y, f.size, f.depth, pitch, f.phase, facing, 0);
    }
    this.fishBatch.upload();

    use(gl, this.fishProg, null, {
      uAspect: aspect,
      uBuoyancy: frame.buoyancy,
      uClarity: frame.clarity,
    });
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    this.fishBatch.draw();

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

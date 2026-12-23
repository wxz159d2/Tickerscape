// Integrated 3D Aquarium WebGL2 scene (W08h Step 0c).
// Uses refined depth map for coral-branch occlusion, species-specific 3D fish
// meshes with translucent fins, reef obstacle avoidance, and shared DoF/bloom.

import * as G from "@tickerscape/theme-sdk/webgl";
import { PostPipeline, QualityTierSelector, WindField } from "@tickerscape/theme-sdk/webgl";
import { ReefSimulation, TOTAL_DUST } from "./boids.ts";
import type { AquariumPlate } from "./plate.ts";
import {
  DUST_FS,
  DUST_VS,
  FINAL_FS,
  FISH_FS,
  FISH_VS,
  LENS_FS,
  LENS_OPTIONS,
  REEF_FS,
} from "./shaders.ts";

export interface AquariumFrame {
  activity: number;
  buoyancy: number;
  bubbles: number;
  clarity: number;
  /** 0..1: number and speed of the small fish. */
  school: number;
  /** Seconds since they began to whirl, or -1. */
  surge: number;
  dt: number;
  feed: number;
  calm: number;
  frozen: boolean;
}

const FISH_NU = 22;
const FISH_NV = 12;

export class AquariumScene implements G.Scene<AquariumFrame> {
  private readonly gl: WebGL2RenderingContext;
  private readonly plateTex: G.Texture;
  private readonly depthTex: G.Texture;
  private readonly fishATex: G.Texture;
  private readonly fishBTex: G.Texture;
  private readonly fishCTex: G.Texture;
  private readonly plateAspect: number;
  private readonly fishRatios: [number, number, number];

  private readonly reefProg: G.Program;
  private readonly fishProg: G.Program;
  private readonly lensProg: G.Program;
  private readonly dustProg: G.Program;
  private readonly finalProg: G.Program;

  private readonly sim = new ReefSimulation();
  private readonly fishData: Float32Array;
  private readonly fishBuf: WebGLBuffer;
  private readonly fishVao: WebGLVertexArrayObject;
  private readonly fishIndexCount: number;

  private readonly dustData = new Float32Array(TOTAL_DUST * 6);
  private readonly dustBuf: WebGLBuffer;
  private readonly dustVao: WebGLVertexArrayObject;
  private readonly emptyVao: WebGLVertexArrayObject;

  private readonly post: PostPipeline;
  private readonly tier = new QualityTierSelector("high");
  private readonly swell = new WindField();

  private time = 0;
  private feedHold = 0;
  private frozenRenderedKey = "";

  constructor(gl: WebGL2RenderingContext, plate: AquariumPlate) {
    if (!gl.getExtension("EXT_color_buffer_float")) {
      throw new Error("EXT_color_buffer_float unsupported");
    }
    this.gl = gl;
    this.plateTex = G.createImageTexture(gl, plate.reef, true);
    this.depthTex = G.createImageTexture(gl, plate.depth, false);
    this.fishATex = G.createImageTexture(gl, plate.fishA, true);
    this.fishBTex = G.createImageTexture(gl, plate.fishB, true);
    this.fishCTex = G.createImageTexture(gl, plate.fishC, true);

    this.plateAspect = plate.reef.naturalWidth / Math.max(1, plate.reef.naturalHeight);
    this.fishRatios = [
      plate.fishA.naturalHeight / Math.max(1, plate.fishA.naturalWidth),
      plate.fishB.naturalHeight / Math.max(1, plate.fishB.naturalWidth),
      plate.fishC.naturalHeight / Math.max(1, plate.fishC.naturalWidth),
    ];

    this.reefProg = G.createProgram(gl, REEF_FS);
    this.fishProg = G.createProgram(gl, FISH_FS, FISH_VS);
    this.lensProg = G.createProgram(gl, LENS_FS);
    this.dustProg = G.createProgram(gl, DUST_FS, DUST_VS);
    this.finalProg = G.createProgram(gl, FINAL_FS);

    // Double-sided 3D fish mesh grid (tail..nose x ventral..dorsal x left/right side)
    const grid: number[] = [];
    const index: number[] = [];
    for (const s of [-1, 1]) {
      const base = grid.length / 3;
      for (let j = 0; j <= FISH_NV; j += 1) {
        for (let i = 0; i <= FISH_NU; i += 1) {
          grid.push(i / FISH_NU, (j / FISH_NV) * 2 - 1, s);
        }
      }
      for (let j = 0; j < FISH_NV; j += 1) {
        for (let i = 0; i < FISH_NU; i += 1) {
          const a = base + j * (FISH_NU + 1) + i;
          const b = a + FISH_NU + 1;
          index.push(a, a + 1, b, b, a + 1, b + 1);
        }
      }
    }
    this.fishIndexCount = index.length;

    this.fishVao = gl.createVertexArray();
    gl.bindVertexArray(this.fishVao);
    const meshBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, meshBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(grid), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

    const idxBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(index), gl.STATIC_DRAW);

    this.fishData = new Float32Array(this.sim.fish.length * 12);
    this.fishBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.fishBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.fishData.byteLength, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 3; i += 1) {
      gl.enableVertexAttribArray(i + 1);
      gl.vertexAttribPointer(i + 1, 4, gl.FLOAT, false, 48, i * 16);
      gl.vertexAttribDivisor(i + 1, 1);
    }

    this.dustBuf = gl.createBuffer();
    this.dustVao = gl.createVertexArray();
    gl.bindVertexArray(this.dustVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.dustBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.dustData.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 24, 0);
    gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 16);
    gl.vertexAttribDivisor(1, 1);

    this.emptyVao = gl.createVertexArray();
    gl.bindVertexArray(null);

    this.post = new PostPipeline(gl, gl.drawingBufferWidth, gl.drawingBufferHeight, 2);
  }

  resize(width: number, height: number): void {
    this.post.resize(width, height);
    this.frozenRenderedKey = "";
  }

  render(f: AquariumFrame): void {
    const t0 = performance.now();
    const dt = f.frozen ? 0 : f.dt;
    if (f.frozen) {
      const key = `${f.activity.toFixed(3)}:${f.buoyancy.toFixed(3)}:${f.bubbles.toFixed(3)}:${f.clarity.toFixed(3)}:${f.school.toFixed(3)}:${this.gl.drawingBufferWidth}x${this.gl.drawingBufferHeight}`;
      if (key === this.frozenRenderedKey) return;
      this.frozenRenderedKey = key;
    } else {
      this.frozenRenderedKey = "";
    }

    this.time += dt;
    // Sustain feeding_frenzy visibly for ~5s so schools gather near the surface then disperse smoothly.
    if (f.feed > this.feedHold) {
      this.feedHold = f.feed;
    } else {
      this.feedHold = Math.max(0, this.feedHold - dt * 0.2);
    }
    const feedActive = f.frozen ? 0 : Math.max(f.feed, this.feedHold);

    const swellSample = this.swell.step(
      dt,
      { volatility: f.activity, calm: f.calm, eventGust: feedActive * 0.3 },
      f.frozen,
    );
    this.sim.step(dt, f.activity, f.buoyancy, feedActive, f.school, f.surge);

    const { gl } = this;
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    const aspect = w / Math.max(1, h);
    const fit: [number, number] =
      aspect > this.plateAspect ? [1, this.plateAspect / aspect] : [aspect / this.plateAspect, 1];

    // Map buoyancy + clarity into underwater sunlight brightness so rally is luminous and crash moody.
    const light = Math.max(0.08, Math.min(1, f.buoyancy * 0.65 + f.clarity * 0.45));
    const currentTier = this.tier.current;

    const shared = {
      uPlate: this.plateTex,
      uDepth: this.depthTex,
      uA: this.fishATex,
      uB: this.fishBTex,
      uC: this.fishCTex,
      uFit: fit,
      uAspect: aspect,
      uRes: [w, h],
      uTime: this.time,
      uSwellPhase: swellSample.phase,
      uActivity: f.activity,
      uLight: light,
      uClarity: f.clarity,
      uFeed: feedActive,
    };

    // 1. Reef backdrop + refined depth buffer write
    G.use(gl, this.reefProg, this.post.ms, shared);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.ALWAYS);
    gl.bindVertexArray(this.emptyVao);
    G.fill(gl);

    // 2. 3D species-specific fish schools (depth-tested against fine coral branches!)
    gl.depthFunc(gl.LESS);
    const fishCount = this.sim.packFish(this.fishData, this.fishRatios, currentTier);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.fishBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.fishData, 0, fishCount * 12);
    G.use(gl, this.fishProg, this.post.ms, shared);
    gl.bindVertexArray(this.fishVao);
    gl.drawElementsInstanced(gl.TRIANGLES, this.fishIndexCount, gl.UNSIGNED_SHORT, 0, fishCount);
    gl.disable(gl.DEPTH_TEST);

    // Resolve MSAA -> post.scene
    G.resolveMultisampled(gl, this.post.ms, this.post.scene);

    // 3. Shared lens DoF + volumetric sunlit water shafts -> post.dof
    gl.bindVertexArray(this.emptyVao);
    // Only the distance is blurred, and by little, so the medium number of samples is plenty.
    const blur = this.post.lensBlur(currentTier === "high" ? "medium" : currentTier, LENS_OPTIONS);
    G.use(gl, this.lensProg, this.post.dof, {
      ...shared,
      uTex: this.post.scene,
      uBlur: blur,
    });
    gl.bindVertexArray(this.emptyVao);
    G.fill(gl);

    // 4. Depth-occluded marine snow specks, rising crevice bubbles & golden feeding flakes
    this.sim.packDust(this.dustData, f.bubbles);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.dustBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.dustData);
    G.use(gl, this.dustProg, this.post.dof, { ...shared, uScene: this.post.scene });
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(this.dustVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.sim.dustCounts[currentTier]);
    gl.disable(gl.BLEND);

    // 5. Quarter-res bloom via PostPipeline from `post.dof` (includes volumetric shafts & flakes)
    gl.bindVertexArray(this.emptyVao);
    const { bloom } = this.post.run(currentTier, {
      sourceOverride: this.post.dof,
      bloomThreshold: 0.45,
    });

    // 6. Final tonemap + sRGB + dither
    G.use(gl, this.finalProg, null, {
      uTex: this.post.dof,
      uBloom: bloom,
      uTime: this.time,
    });
    G.fill(gl);

    if (!f.frozen) {
      this.tier.record(performance.now() - t0, 1);
    }
  }
}

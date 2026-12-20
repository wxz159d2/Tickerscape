// Integrated 3D Leek Field WebGL2 scene (W08h Step 0b).
// Sky & distant hills come from `field.webp`; soil, garlic chives, pollen,
// haze, sunlight, and lens DoF share one physical 3D camera.

import * as G from "@tickerscape/theme-sdk/webgl";
import { PostPipeline, QualityTierSelector, WindField } from "@tickerscape/theme-sdk/webgl";
import {
  BLADE_FLOATS,
  buildLeekBlades,
  buildMeadowParticles,
  ROW_DIR,
  ROW_SPACING,
  type LeafRing,
  type MeadowParticleData,
} from "./blades.ts";
import type { LeekPlate } from "./plate.ts";
import {
  AIR_FS,
  BLADE_FS,
  BLADE_VS,
  FINAL_FS,
  PARTICLE_FS,
  PARTICLE_VS,
  SKY_FS,
  SOIL_FS,
  SOIL_TILE_FS,
  SOIL_VS,
} from "./shaders.ts";

export interface LeekFrame {
  growth: number;
  wind: number;
  sunlight: number;
  rain: number;
  dt: number;
  dim: number;
  cut: number;
  calm: number;
  frozen: boolean;
}

const SOIL_GRID: [number, number] = [96, 110];
/** Size of the map that holds gusts, mist and cloud shadows. */
const AIR_MAP = 256;
const SOIL_PIXELS = 1024;
const CUT_SWEEP_SEC = 1.1;
const CUT_REGROW_SEC = 4.5;

export class LeekFieldScene implements G.Scene<LeekFrame> {
  private readonly gl: WebGL2RenderingContext;
  private readonly plateTex: G.Texture;
  private readonly plateAspect: number;

  private readonly skyProg: G.Program;
  private readonly soilProg: G.Program;
  private readonly bladeProg: G.Program;
  private readonly particleProg: G.Program;
  private readonly finalProg: G.Program;

  private readonly airProg: G.Program;
  private readonly airMap: G.Target;
  private readonly soilTile: G.Target;

  private readonly bladeBuf: WebGLBuffer;
  private rings: { ring: LeafRing; vao: WebGLVertexArrayObject }[] = [];
  private bladeAspect = 0;
  private readonly particleData: MeadowParticleData;
  private readonly particleVao: WebGLVertexArrayObject;
  private readonly emptyVao: WebGLVertexArrayObject;

  private readonly post: PostPipeline;
  private readonly tier = new QualityTierSelector("high");
  private readonly wind = new WindField();

  private time = 0;
  private cutElapsed = -1;
  private lastCutPulse = 0;
  private frozenRenderedKey = "";

  constructor(gl: WebGL2RenderingContext, plate: LeekPlate) {
    if (!gl.getExtension("EXT_color_buffer_float")) {
      throw new Error("EXT_color_buffer_float unsupported");
    }
    this.gl = gl;
    this.plateTex = G.createImageTexture(gl, plate.field, true);
    this.plateAspect = plate.field.naturalWidth / Math.max(1, plate.field.naturalHeight);

    this.skyProg = G.createProgram(gl, SKY_FS);
    this.soilProg = G.createProgram(gl, SOIL_FS, SOIL_VS);
    this.bladeProg = G.createProgram(gl, BLADE_FS, BLADE_VS);
    this.particleProg = G.createProgram(gl, PARTICLE_FS, PARTICLE_VS);
    this.finalProg = G.createProgram(gl, FINAL_FS);

    this.airProg = G.createProgram(gl, AIR_FS);
    this.airMap = G.createTarget(gl, AIR_MAP, AIR_MAP);
    this.soilTile = this.drawSoilTile();
    this.bladeBuf = gl.createBuffer();

    this.particleData = buildMeadowParticles();
    this.particleVao = gl.createVertexArray();
    gl.bindVertexArray(this.particleVao);
    const partBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, partBuf);
    gl.bufferData(gl.ARRAY_BUFFER, this.particleData.data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
    gl.vertexAttribDivisor(0, 1);

    this.emptyVao = gl.createVertexArray();
    gl.bindVertexArray(null);

    this.post = new PostPipeline(gl, gl.drawingBufferWidth, gl.drawingBufferHeight);
  }

  private drawSoilTile(): G.Target {
    const { gl } = this;
    const tile = G.createTarget(gl, SOIL_PIXELS, SOIL_PIXELS, true);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    // The soil is seen at a low angle; without this its grain smears sideways.
    const sharp = gl.getExtension("EXT_texture_filter_anisotropic");
    if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    const program = G.createProgram(gl, SOIL_TILE_FS);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    G.use(gl, program, tile, {});
    G.fill(gl);
    G.buildMipmaps(gl, tile);
    gl.bindVertexArray(null);
    gl.deleteVertexArray(vao);
    gl.deleteProgram(program.handle);
    return tile;
  }

  /** Plants only what this shape of screen can show. */
  private plant(aspect: number): void {
    if (Math.abs(aspect - this.bladeAspect) < 0.01) return;
    this.bladeAspect = aspect;
    const { gl } = this;
    const field = buildLeekBlades(aspect);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bladeBuf);
    gl.bufferData(gl.ARRAY_BUFFER, field.data, gl.STATIC_DRAW);
    for (const { vao } of this.rings) gl.deleteVertexArray(vao);
    this.rings = field.rings.map((ring) => {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      const stride = BLADE_FLOATS * 4;
      for (const loc of [0, 1]) {
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, stride, ring.first * stride + loc * 16);
        gl.vertexAttribDivisor(loc, 1);
      }
      return { ring, vao };
    });
    gl.bindVertexArray(null);
  }

  resize(width: number, height: number): void {
    this.post.resize(width, height);
    this.frozenRenderedKey = "";
  }

  render(f: LeekFrame): void {
    const t0 = performance.now();
    const dt = f.frozen ? 0 : f.dt;
    if (f.frozen) {
      const key = `${f.growth.toFixed(3)}:${f.wind.toFixed(3)}:${f.sunlight.toFixed(3)}:${f.rain.toFixed(3)}:${this.gl.drawingBufferWidth}x${this.gl.drawingBufferHeight}`;
      if (key === this.frozenRenderedKey) return;
      this.frozenRenderedKey = key;
    } else {
      this.frozenRenderedKey = "";
    }
    this.time += dt;

    // Trigger directional sickle_cut sweep on rising edge of `f.cut`
    if (!f.frozen && f.cut > 0.7 && this.lastCutPulse <= 0.7) {
      this.cutElapsed = 0;
    }
    this.lastCutPulse = f.cut;

    let cutFront = 2.0;
    let cutStrength = 0;
    if (this.cutElapsed >= 0) {
      this.cutElapsed += dt;
      if (this.cutElapsed <= CUT_SWEEP_SEC) {
        const p = this.cutElapsed / CUT_SWEEP_SEC;
        cutFront = 1.4 - p * 2.8;
        cutStrength = 1;
      } else if (this.cutElapsed <= CUT_SWEEP_SEC + CUT_REGROW_SEC) {
        cutFront = -1.6;
        const r = (this.cutElapsed - CUT_SWEEP_SEC) / CUT_REGROW_SEC;
        cutStrength = 1 - r * r * (3 - 2 * r);
      } else {
        this.cutElapsed = -1;
      }
    }

    const windSample = this.wind.step(
      dt,
      { volatility: f.wind, calm: f.calm, eventGust: cutStrength * 0.3 },
      f.frozen,
    );

    const { gl } = this;
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    const aspect = w / Math.max(1, h);
    const fit: [number, number] =
      aspect > this.plateAspect ? [1, this.plateAspect / aspect] : [aspect / this.plateAspect, 1];

    const shared = {
      uPlate: this.plateTex,
      uFit: fit,
      uAspect: aspect,
      uTime: this.time,
      uWindPhase: windSample.phase,
      uRes: [w, h],
      uGrowth: f.growth,
      uWind: f.wind,
      uSun: f.sunlight,
      uRain: f.rain,
      uCutFront: cutFront,
      uCutStrength: cutStrength,
      uDim: f.dim,
      uGrid: SOIL_GRID,
      uRow: [ROW_SPACING, ROW_DIR],
    };

    const currentTier = this.tier.current;
    this.plant(aspect);

    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.emptyVao);
    G.use(gl, this.airProg, this.airMap, shared);
    G.fill(gl);
    const lit = { ...shared, uAir: this.airMap };

    // 1. Sky & distant hills from plate
    G.use(gl, this.skyProg, this.post.ms, shared);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.emptyVao);
    G.fill(gl);

    // 2. Instanced 3D garlic-chive blades, nearest ring first
    gl.enable(gl.DEPTH_TEST);
    G.use(gl, this.bladeProg, this.post.ms, lit);
    for (const { ring, vao } of this.rings) {
      gl.uniform1f(this.bladeProg.uniforms.get("uSegments") ?? null, ring.segments);
      gl.bindVertexArray(vao);
      gl.drawArraysInstanced(
        gl.TRIANGLE_STRIP,
        0,
        (ring.segments + 1) * 2,
        ring.counts[currentTier],
      );
    }

    // 3. 3D furrowed soil + distant crop transition, only where no blade covers it
    G.use(gl, this.soilProg, this.post.ms, { ...lit, uSoil: this.soilTile });
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, SOIL_GRID[0] * SOIL_GRID[1] * 6);

    // 4. Airborne golden pollen & sunlit meadow insects (depth-tested, alpha-blended)
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    G.use(gl, this.particleProg, this.post.ms, shared);
    gl.bindVertexArray(this.particleVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.particleData.counts[currentTier]);
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.disable(gl.DEPTH_TEST);

    // 5. Shared DoF + Bloom post-processing
    gl.bindVertexArray(this.emptyVao);
    const { color, bloom } = this.post.run(currentTier, {
      focus: 2.7,
      nearScale: 17.0,
      farScale: 9.5,
      bloomThreshold: 0.45,
      enableDof: true,
    });

    // 6. Final rain streaks, vignette, tonemap, sRGB, and dither
    G.use(gl, this.finalProg, null, {
      uTex: color,
      uBloom: bloom,
      uTime: this.time,
      uSun: f.sunlight,
      uRain: f.rain,
      uRes: [w, h],
    });
    G.fill(gl);

    if (!f.frozen) {
      this.tier.record(performance.now() - t0, 1);
    }
  }
}

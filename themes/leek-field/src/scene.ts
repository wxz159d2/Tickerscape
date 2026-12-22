// Integrated 3D Leek Field WebGL2 scene (W08h Step 0b).
// Sky & distant hills come from `field.webp`; soil, garlic chives, pollen,
// haze, sunlight, and lens DoF share one physical 3D camera.

import * as G from "@tickerscape/theme-sdk/webgl";
import { PostPipeline, QualityTierSelector, WindField } from "@tickerscape/theme-sdk/webgl";
import {
  BLADE_FLOATS,
  buildLeekBlades,
  buildMeadowParticles,
  LENS,
  ROW_DIR,
  ROW_SPACING,
  type LeafRing,
  type MeadowParticleData,
} from "./blades.ts";
import type { LeekPlate } from "./plate.ts";
import {
  AIR_FS,
  BLADE_FS,
  BLADE_SOLID_FS,
  BLADE_VS,
  CLOUD_FS,
  CURTAIN_FS,
  CURTAIN_VS,
  FINAL_FS,
  HAZE_FS,
  INSECT_FS,
  INSECT_VS,
  MACRO_CELLS,
  MACRO_FS,
  PARTICLE_FS,
  PARTICLE_VS,
  RAIN_FS,
  RAIN_VS,
  SKY_FS,
  SOIL_FS,
  SOIL_SLOPE_FS,
  SOIL_TILE_FS,
  SOIL_VS,
  SPARROW_FS,
  SPARROW_VS,
  SPLASH_FS,
  SPLASH_VS,
} from "./shaders.ts";

export interface LeekFrame {
  growth: number;
  wind: number;
  sunlight: number;
  rain: number;
  /** 0..1: number and speed of the insects. */
  insects: number;
  /** Seconds since a flock of sparrows set off, or -1. */
  surge: number;
  dt: number;
  dim: number;
  cut: number;
  calm: number;
  frozen: boolean;
}

/** Drops in the air, and spots where drops land (the first ones are the drops above). */
const RAINDROPS = 3600;
const SPLASHES = 5200;
const INSECTS = 260;
const SPARROWS = 34;
/** Rain amount at which drops begin to fall; below it the air is only damp. */
const RAIN_STARTS = 0.5;
const SOIL_GRID: [number, number] = [64, 80];
/** Size of the map that holds gusts, mist and cloud shadows. */
const AIR_MAP = 192;
const HAZE_MAP = 128;
const SOIL_PIXELS = 1024;
/** Size of the map that holds the high clouds. */
const CLOUD_MAP: [number, number] = [256, 144];
/** The half-size picture hides the gaps between the lens samples. */
const LENS_OPTIONS = { focus: 2.7, nearScale: 17, farScale: 9.5, dofSamples: 12 };
const CUT_SWEEP_SEC = 1.1;
const CUT_REGROW_SEC = 4.5;

type Rgb = [number, number, number];
const blend = (a: Rgb, b: Rgb, t: number, gain: number): Rgb => [
  (a[0] + (b[0] - a[0]) * t) * gain,
  (a[1] + (b[1] - a[1]) * t) * gain,
  (a[2] + (b[2] - a[2]) * t) * gain,
];

/** Sun and sky light are the same for the whole field, so they are worked out once per frame. */
function fieldLight(f: LeekFrame, aspect: number): Record<string, Rgb> {
  const warm = f.sunlight * (1 - f.rain * 0.78);
  const sun: Rgb = [(-0.27 * aspect) / LENS, 0.075, 1];
  const length = Math.hypot(...sun);
  return {
    uSunDir: [sun[0] / length, sun[1] / length, sun[2] / length],
    uSunLight: blend([0.11, 0.16, 0.26], [6.2, 3.0, 1.05], warm, (1 - f.rain * 0.64) * f.dim),
    uSkyLight: blend([0.14, 0.19, 0.28], [0.34, 0.28, 0.3], warm, f.dim),
  };
}

export class LeekFieldScene implements G.Scene<LeekFrame> {
  private readonly gl: WebGL2RenderingContext;
  private readonly plateTex: G.Texture;
  private readonly plateAspect: number;

  private readonly skyProg: G.Program;
  private readonly soilProg: G.Program;
  private readonly bladeProg: G.Program;
  private readonly solidBladeProg: G.Program;
  private readonly particleProg: G.Program;
  private readonly insectProg: G.Program;
  private readonly sparrowProg: G.Program;
  private readonly curtainProg: G.Program;
  private readonly rainProg: G.Program;
  private readonly splashProg: G.Program;
  private readonly finalProg: G.Program;

  private readonly airProg: G.Program;
  private readonly airMap: G.Target;
  private readonly hazeProg: G.Program;
  private readonly hazeMap: G.Target;
  private readonly cloudProg: G.Program;
  private readonly cloudMap: G.Target;
  private readonly soilTile: G.Target;
  private readonly slopeTile: G.Target;
  private readonly macroTile: G.Target;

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
  /** Accumulated, so insects never jump when their speed changes. */
  private flit = 0;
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
    this.solidBladeProg = G.createProgram(gl, BLADE_SOLID_FS, BLADE_VS);
    this.particleProg = G.createProgram(gl, PARTICLE_FS, PARTICLE_VS);
    this.insectProg = G.createProgram(gl, INSECT_FS, INSECT_VS);
    this.sparrowProg = G.createProgram(gl, SPARROW_FS, SPARROW_VS);
    this.curtainProg = G.createProgram(gl, CURTAIN_FS, CURTAIN_VS);
    this.rainProg = G.createProgram(gl, RAIN_FS, RAIN_VS);
    this.splashProg = G.createProgram(gl, SPLASH_FS, SPLASH_VS);
    this.finalProg = G.createProgram(gl, FINAL_FS);

    this.airProg = G.createProgram(gl, AIR_FS);
    this.airMap = G.createTarget(gl, AIR_MAP, AIR_MAP);
    this.hazeProg = G.createProgram(gl, HAZE_FS);
    this.hazeMap = G.createTarget(gl, HAZE_MAP, HAZE_MAP);
    this.cloudProg = G.createProgram(gl, CLOUD_FS);
    this.cloudMap = G.createTarget(gl, CLOUD_MAP[0], CLOUD_MAP[1]);
    this.soilTile = this.drawTile(SOIL_TILE_FS, SOIL_PIXELS);
    this.slopeTile = this.drawTile(SOIL_SLOPE_FS, SOIL_PIXELS, { uSoil: this.soilTile });
    this.macroTile = this.drawTile(MACRO_FS, MACRO_CELLS * 8);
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

  /** Draws a repeating texture once, with mipmaps. */
  private drawTile(source: string, pixels: number, inputs: { uSoil?: G.Target } = {}): G.Target {
    const { gl } = this;
    const tile = G.createTarget(gl, pixels, pixels, true);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    // The soil is seen at a low angle; without this its grain smears sideways.
    const sharp = gl.getExtension("EXT_texture_filter_anisotropic");
    if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 2);
    const program = G.createProgram(gl, source);
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    G.use(gl, program, tile, inputs);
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
    this.flit += dt * (0.55 + f.insects * 1.7);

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

    // Small values only dampen the air; drops fall once the rain is meant as rain.
    const wet = Math.min(1, Math.max(0, (f.rain - RAIN_STARTS) / (0.85 - RAIN_STARTS)));
    const shower = wet * wet * (3 - 2 * wet);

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
      uShower: shower,
      uCutFront: cutFront,
      uCutStrength: cutStrength,
      uDim: f.dim,
      ...fieldLight(f, aspect),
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
    G.use(gl, this.cloudProg, this.cloudMap, shared);
    G.fill(gl);
    G.use(gl, this.hazeProg, this.hazeMap, { ...shared, uAir: this.airMap });
    G.fill(gl);
    const lit = { ...shared, uAir: this.airMap, uHaze: this.hazeMap };

    // 1. Instanced 3D garlic-chive blades, nearest ring first
    gl.enable(gl.DEPTH_TEST);
    // Tall leaves hide the inner ones: those shrink away while the rest fill out,
    // and once they are gone they are not drawn at all.
    const x = Math.min(1, Math.max(0, (f.growth - 0.53) / 0.2));
    const crowd = x * x * (3 - 2 * x);
    let first = true;
    for (const { ring, vao } of this.rings) {
      const program = ring.solid ? this.solidBladeProg : this.bladeProg;
      G.use(gl, program, this.post.ms, lit);
      if (first) gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      first = false;
      gl.uniform1f(program.uniforms.get("uSegments") ?? null, ring.segments);
      gl.uniform1f(program.uniforms.get("uCrowd") ?? null, crowd);
      // Wider leaves cover for the missing ones; near ones are seen too well for much of it.
      gl.uniform1f(program.uniforms.get("uFill") ?? null, ring.solid ? 0.2 : 0.5);
      gl.uniform1i(program.uniforms.get("uCore") ?? null, ring.core);
      gl.bindVertexArray(vao);
      gl.drawArraysInstanced(
        gl.TRIANGLE_STRIP,
        0,
        (ring.segments + 1) * 2,
        crowd === 1 ? Math.min(ring.core, ring.counts[currentTier]) : ring.counts[currentTier],
      );
    }

    // 2. 3D furrowed soil + distant crop transition, only where no blade covers it
    G.use(gl, this.soilProg, this.post.ms, {
      ...lit,
      uSoil: this.soilTile,
      uSlope: this.slopeTile,
      uMacro: this.macroTile,
    });
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, SOIL_GRID[0] * SOIL_GRID[1] * 6);

    // 3. Sky & distant hills from plate, at the far plane: only where the field leaves room
    gl.depthFunc(gl.LEQUAL);
    gl.depthRange(1, 1);
    G.use(gl, this.skyProg, this.post.ms, { ...shared, uClouds: this.cloudMap });
    G.fill(gl);
    gl.depthRange(0, 1);
    gl.depthFunc(gl.LESS);

    // 4. Sparrows, then airborne pollen and insects (depth-tested, alpha-blended)
    if (f.surge >= 0) {
      gl.bindVertexArray(this.emptyVao);
      G.use(gl, this.sparrowProg, this.post.ms, { ...shared, uSurge: f.surge });
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, SPARROWS);
    }
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    G.use(gl, this.particleProg, this.post.ms, shared);
    gl.bindVertexArray(this.particleVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.particleData.counts[currentTier]);
    const shown = 5 + Math.pow(f.insects, 1.6) * (INSECTS - 5);
    gl.bindVertexArray(this.emptyVao);
    G.use(gl, this.insectProg, this.post.ms, { ...shared, uFlit: this.flit, uShown: shown });
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, Math.ceil(shown));

    // 5. Rain falling into the field: hidden by leaves in front, splashing where it lands
    if (shower > 0) {
      // Alpha holds the distance for the lens, so the rain leaves it alone.
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      gl.bindVertexArray(this.emptyVao);
      G.use(gl, this.curtainProg, this.post.ms, shared);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      G.use(gl, this.splashProg, this.post.ms, shared);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 12, SPLASHES);
      G.use(gl, this.rainProg, this.post.ms, shared);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, RAINDROPS);
    }
    gl.disable(gl.BLEND);
    gl.depthMask(true);
    gl.disable(gl.DEPTH_TEST);

    // 6. Half-size lens blur; bloom is soft, so it starts from that
    gl.bindVertexArray(this.emptyVao);
    G.resolveMultisampled(gl, this.post.ms, this.post.scene);
    const blur = this.post.lensBlur(currentTier, LENS_OPTIONS);
    const { bloom } = this.post.run(currentTier, { sourceOverride: blur, bloomThreshold: 0.45 });

    // 7. Focus, vignette, tonemap, sRGB, and dither
    G.use(gl, this.finalProg, null, {
      uTex: this.post.scene,
      uBlur: blur,
      uFocus: LENS_OPTIONS.focus,
      uNearScale: LENS_OPTIONS.nearScale,
      uFarScale: LENS_OPTIONS.farScale,
      uBloom: bloom,
      uTime: this.time,
      uSun: f.sunlight,
      uRes: [w, h],
    });
    G.fill(gl);

    if (!f.frozen) {
      this.tier.record(performance.now() - t0, 1);
    }
  }
}

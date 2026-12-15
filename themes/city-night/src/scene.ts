// A night street seen through a wet window. The city is drawn twice, sharp and
// out of focus; drops on the glass refract the sharp one.
import { City, LIGHT_LAYOUT, SKYLINE_SIZE, VANISHING_POINT } from "./city.ts";
import * as G from "./gl.ts";
import { mix, ramp, type Vec3 } from "./math.ts";
import * as S from "./shaders.ts";
import { DROP_COUNT, Water } from "./water.ts";

export interface SceneFrame {
  dt: number;
  /** 0..1: lit windows. */
  lights: number;
  /** 0..1: number and speed of cars. */
  traffic: number;
  /** 0..1: cold night to warm dusk. */
  warmth: number;
  /** 0..1: running drops and mist. */
  rain: number;
  /** 1 at launch, 0 when gone. */
  fireworks: number;
}

type MoodColors = readonly [Vec3, Vec3, Vec3];

// Linear light: cold night, neutral night, warm dusk.
const SKY_TOP: MoodColors = [
  [0.004, 0.008, 0.022],
  [0.008, 0.012, 0.034],
  [0.03, 0.014, 0.045],
];
const SKY_GLOW: MoodColors = [
  [0.018, 0.05, 0.1],
  [0.06, 0.06, 0.13],
  [0.42, 0.15, 0.12],
];
const HAZE: MoodColors = [
  [0.02, 0.045, 0.075],
  [0.035, 0.04, 0.075],
  [0.1, 0.045, 0.06],
];
const LAMP_TINT: MoodColors = [
  [0.42, 0.78, 1.25],
  [0.95, 0.92, 1],
  [1.25, 0.86, 0.58],
];

export class RainWindowScene {
  private readonly gl: WebGL2RenderingContext;
  private readonly aspect: number;
  private readonly city = new City();
  private readonly water: Water;
  private readonly programs: Record<
    "skyline" | "copy" | "light" | "drop" | "fade" | "glass",
    G.Program
  >;
  private readonly skyline: G.Texture;
  private readonly lights: G.QuadBatch;
  private readonly drops: G.QuadBatch;
  private readonly base: G.Target;
  private readonly sharp: G.Target;
  private readonly blurred: G.Target;
  private readonly glass: G.Target;
  private wiped: G.Target;
  private wipedNext: G.Target;
  private time = 40;

  constructor(gl: WebGL2RenderingContext) {
    if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("float targets unsupported");
    this.gl = gl;
    const { drawingBufferWidth: w, drawingBufferHeight: h } = gl;
    this.aspect = w / h;
    this.water = new Water(this.aspect);
    this.programs = {
      skyline: G.createProgram(gl, S.SKYLINE_FS),
      copy: G.createProgram(gl, S.COPY_FS),
      light: G.createProgram(gl, S.LIGHT_FS, S.LIGHT_VS),
      drop: G.createProgram(gl, S.DROP_FS, S.DROP_VS),
      fade: G.createProgram(gl, S.FADE_FS),
      glass: G.createProgram(gl, S.GLASS_FS),
    };
    this.skyline = this.createSkylineTexture();
    this.lights = new G.QuadBatch(gl, this.city.capacity, LIGHT_LAYOUT);
    this.drops = new G.QuadBatch(gl, DROP_COUNT, [4, 1]);

    const target = (scale: number, mipmaps: boolean) =>
      G.createTarget(
        gl,
        Math.max(1, Math.round(w * scale)),
        Math.max(1, Math.round(h * scale)),
        mipmaps,
      );
    this.base = target(0.75, true);
    this.sharp = target(0.75, true);
    this.blurred = target(0.75, true);
    this.glass = target(1, false);
    this.wiped = target(0.5, false);
    this.wipedNext = target(0.5, false);
  }

  private createSkylineTexture(): G.Texture {
    const { gl } = this;
    const [w, h] = SKYLINE_SIZE;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, w, h);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.FLOAT, this.city.skyline);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    return { tex };
  }

  render(f: SceneFrame): void {
    this.time += f.dt;
    this.city.advance(f.dt, f.traffic);
    this.water.advance(f.dt, f.rain);
    const haze = ramp(HAZE, f.warmth);
    this.drawCity(f, haze);
    this.drawWater(f.dt);
    G.use(this.gl, this.programs.glass, null, {
      sharp: this.sharp,
      blurred: this.blurred,
      water: this.glass,
      wipe: this.wiped,
      aspect: this.aspect,
      time: this.time,
      mist: mix(0.18, 0.62, f.rain),
      hazeCol: haze,
    });
    G.fill(this.gl);
  }

  private drawCity(f: SceneFrame, haze: Vec3): void {
    const { gl, programs, aspect, time } = this;
    G.use(gl, programs.skyline, this.base, {
      heights: this.skyline,
      top: ramp(SKY_TOP, f.warmth),
      glow: ramp(SKY_GLOW, f.warmth),
      haze,
      vp: VANISHING_POINT,
      time,
      aspect,
    });
    G.fill(gl);
    G.buildMipmaps(gl, this.base);

    this.city.fill(this.lights, f.traffic, f.fireworks);
    this.lights.upload();
    const tint = ramp(LAMP_TINT, f.warmth);
    const lit = mix(0.2, 1.05, f.lights);
    for (const [out, lod, focus] of [
      [this.sharp, 0, 0],
      [this.blurred, 2, 1],
    ] as const) {
      G.use(gl, programs.copy, out, { src: this.base, lod });
      G.fill(gl);
      G.use(gl, programs.light, out, { aspect, focus, lit, time, tint });
      gl.blendFunc(gl.ONE, gl.ONE);
      this.lights.draw();
      G.buildMipmaps(gl, out);
    }
  }

  private drawWater(dt: number): void {
    const { gl, programs } = this;
    // Running drops wipe the mist off; it slowly comes back.
    G.use(gl, programs.fade, this.wipedNext, { src: this.wiped, keep: Math.exp(-dt / 11) });
    G.fill(gl);
    this.drawDrops(this.wipedNext, true, 1, 0.95);
    [this.wiped, this.wipedNext] = [this.wipedNext, this.wiped];
    G.clear(gl, this.glass);
    this.drawDrops(this.glass, false, 0, 1);
  }

  private drawDrops(out: G.Target, onlyRunning: boolean, mode: number, grow: number): void {
    const { gl, drops } = this;
    drops.reset();
    for (const d of this.water.drops) {
      if (onlyRunning && d.speed <= 0) continue;
      drops.push(d.x, d.y, d.r * d.age, d.stretch, d.seed);
    }
    G.use(gl, this.programs.drop, out, { aspect: this.aspect, mode, grow });
    drops.upload();
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    drops.draw();
  }
}

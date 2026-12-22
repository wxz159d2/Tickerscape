// A night street seen through a wet window. The street is kept twice, sharp and
// out of focus; drops on the glass refract the sharp one.
import * as G from "@tickerscape/theme-sdk/webgl";
import { mix, ramp, type Vec3 } from "@tickerscape/theme-sdk/webgl";
import { LIGHT_CAPACITY, LIGHT_LAYOUT, MovingLights } from "./lights.ts";
import { coverFit, toCanvas, VANISHING_POINT, type Plate } from "./plate.ts";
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
  /** 0..1: mist on the glass. */
  mist: number;
  /** 0..1: number and speed of the drops. */
  rain: number;
  /** Seconds since a sudden shower began, or -1. */
  surge: number;
  /** 1 at launch, 0 when gone. */
  fireworks: number;
}

type MoodColors = readonly [Vec3, Vec3, Vec3];

// Linear light: cold night, neutral night, warm dusk.
const SKY_TOP: MoodColors = [
  [0.002, 0.006, 0.02],
  [0.008, 0.012, 0.034],
  [0.044, 0.018, 0.052],
];
const SKY_GLOW: MoodColors = [
  [0.01, 0.035, 0.09],
  [0.06, 0.06, 0.13],
  [0.58, 0.22, 0.14],
];
const HAZE: MoodColors = [
  [0.014, 0.038, 0.072],
  [0.035, 0.04, 0.075],
  [0.14, 0.06, 0.065],
];
const LAMP_TINT: MoodColors = [
  [0.32, 0.7, 1.35],
  [0.95, 0.92, 1],
  [1.38, 0.92, 0.56],
];

export class RainWindowScene implements G.Scene<SceneFrame> {
  private readonly gl: WebGL2RenderingContext;
  private readonly aspect: number;
  private readonly fit: [number, number];
  private readonly moving: MovingLights;
  private readonly water: Water;
  private readonly programs: Record<
    "plate" | "bokeh" | "copy" | "light" | "drop" | "fade" | "glass",
    G.Program
  >;
  private readonly city: G.Texture;
  private readonly skyMask: G.Texture;
  private readonly lights: G.QuadBatch;
  private readonly drops: G.QuadBatch;
  /** The street without moving lights, sharp and blurred. Redrawn when the mood moves. */
  private readonly still: G.Target;
  private readonly stillBlurred: G.Target;
  private stillKey = "";
  private readonly sharp: G.Target;
  private readonly blurred: G.Target;
  private readonly glass: G.Target;
  private wiped: G.Target;
  private wipedNext: G.Target;
  private time = 40;

  constructor(gl: WebGL2RenderingContext, plate: Plate) {
    if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("float targets unsupported");
    this.gl = gl;
    const { drawingBufferWidth: w, drawingBufferHeight: h } = gl;
    this.aspect = w / h;
    this.fit = coverFit(plate.city.naturalWidth / plate.city.naturalHeight, this.aspect);
    this.moving = new MovingLights(...toCanvas(VANISHING_POINT, this.fit));
    this.water = new Water(this.aspect);
    this.programs = {
      plate: G.createProgram(gl, S.PLATE_FS),
      bokeh: G.createProgram(gl, S.BOKEH_FS),
      copy: G.createProgram(gl, S.COPY_FS),
      light: G.createProgram(gl, S.LIGHT_FS, S.LIGHT_VS),
      drop: G.createProgram(gl, S.DROP_FS, S.DROP_VS),
      fade: G.createProgram(gl, S.FADE_FS),
      glass: G.createProgram(gl, S.GLASS_FS),
    };
    this.city = G.createImageTexture(gl, plate.city, true);
    this.skyMask = G.createImageTexture(gl, plate.skyMask, false);
    this.lights = new G.QuadBatch(gl, LIGHT_CAPACITY, LIGHT_LAYOUT);
    this.drops = new G.QuadBatch(gl, DROP_COUNT, [4, 1]);

    const target = (scale: number, mipmaps: boolean) =>
      G.createTarget(
        gl,
        Math.max(1, Math.round(w * scale)),
        Math.max(1, Math.round(h * scale)),
        mipmaps,
      );
    this.still = target(0.75, true);
    this.stillBlurred = target(0.5, false);
    this.sharp = target(0.75, true);
    this.blurred = target(0.5, true);
    this.glass = target(1, false);
    this.wiped = target(0.5, false);
    this.wipedNext = target(0.5, false);
  }

  render(f: SceneFrame): void {
    this.time += f.dt;
    this.moving.advance(f.dt, f.traffic);
    this.water.advance(f.dt, f.rain, f.surge);
    this.drawCity(f);
    this.drawWater(f.dt);
    G.use(this.gl, this.programs.glass, null, {
      sharp: this.sharp,
      blurred: this.blurred,
      water: this.glass,
      wipe: this.wiped,
      aspect: this.aspect,
      time: this.time,
      mist: mix(0.14, 0.76, f.mist),
      hazeCol: ramp(HAZE, f.warmth),
    });
    G.fill(this.gl);
  }

  private drawStill(f: SceneFrame): void {
    const key = `${f.lights.toFixed(3)} ${f.warmth.toFixed(3)}`;
    if (key === this.stillKey) return;
    this.stillKey = key;
    const { gl, programs } = this;
    G.use(gl, programs.plate, this.still, {
      plate: this.city,
      skyMask: this.skyMask,
      fit: this.fit,
      vp: VANISHING_POINT,
      top: ramp(SKY_TOP, f.warmth),
      glow: ramp(SKY_GLOW, f.warmth),
      tint: ramp(LAMP_TINT, f.warmth),
      warmth: f.warmth,
      lit: mix(0.2, 1.05, f.lights),
    });
    G.fill(gl);
    G.buildMipmaps(gl, this.still);
    G.use(gl, programs.bokeh, this.stillBlurred, {
      src: this.still,
      aspect: this.aspect,
      radius: 0.015,
    });
    G.fill(gl);
  }

  private drawCity(f: SceneFrame): void {
    const { gl, programs, aspect } = this;
    this.drawStill(f);
    this.moving.fill(this.lights, f.traffic, f.fireworks);
    this.lights.upload();
    const tint = ramp(LAMP_TINT, f.warmth);
    for (const [src, out, focus] of [
      [this.still, this.sharp, 0],
      [this.stillBlurred, this.blurred, 1],
    ] as const) {
      G.use(gl, programs.copy, out, { src });
      G.fill(gl);
      G.use(gl, programs.light, out, { aspect, focus, tint });
      gl.blendFunc(gl.ONE, gl.ONE);
      this.lights.draw();
      G.buildMipmaps(gl, out);
    }
  }

  private drawWater(dt: number): void {
    const { gl, programs } = this;
    if (dt > 0) {
      // Running drops wipe the mist off; it slowly comes back.
      G.use(gl, programs.fade, this.wipedNext, { src: this.wiped, keep: Math.exp(-dt / 11) });
      G.fill(gl);
      this.drawDrops(this.wipedNext, true, 1, 0.95);
      [this.wiped, this.wipedNext] = [this.wipedNext, this.wiped];
    }
    G.clear(gl, this.glass);
    this.drawDrops(this.glass, false, 0, 1);
  }

  private drawDrops(out: G.Target, onlyRunning: boolean, mode: number, grow: number): void {
    const { gl, drops } = this;
    drops.reset();
    for (const d of this.water.drops) {
      if (d.age <= 0 || (onlyRunning && d.speed <= 0)) continue;
      drops.push(d.x, d.y, d.r * d.age, d.stretch, d.seed);
    }
    G.use(gl, this.programs.drop, out, { aspect: this.aspect, mode, grow });
    drops.upload();
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    drops.draw();
  }
}

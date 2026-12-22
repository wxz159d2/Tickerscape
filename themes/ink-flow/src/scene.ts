import {
  buildMipmaps,
  createProgram,
  createTarget,
  deleteTarget,
  fill,
  mix,
  QuadBatch,
  ramp,
  use,
  type Program,
  type Scene,
  type Target,
  type UniformValue,
  type Vec3,
} from "@tickerscape/theme-sdk/webgl";
import { Currents, type Dab, type Flow } from "./currents.ts";
import * as S from "./shaders.ts";

export interface FlowFrame extends Flow {
  /** Seconds to advance; 0 keeps the picture still. */
  dt: number;
  /** 0..1: brightness of the ink. */
  glow: number;
}

type MoodColors = readonly [Vec3, Vec3, Vec3];

// Linear light: falling (cool indigo/slate), flat (violet-blue), rising (warm golden-amber).
const DEEP: MoodColors = [
  [0.001, 0.004, 0.014],
  [0.003, 0.004, 0.011],
  [0.014, 0.006, 0.004],
];
const MAIN: MoodColors = [
  [0.02, 0.18, 0.88],
  [0.15, 0.22, 0.82],
  [1.05, 0.46, 0.06],
];
const SIDE: MoodColors = [
  [0.02, 0.48, 0.62],
  [0.6, 0.11, 0.6],
  [0.95, 0.22, 0.14],
];
const SPARK: MoodColors = [
  [0.24, 0.52, 0.78],
  [0.66, 0.6, 0.82],
  [1.15, 0.82, 0.34],
];

const FLUID_HEIGHT = 200;
const MAX_INK_HEIGHT = 900;
const PRESSURE_STEPS = 22;
/** Larger steps make the solver rough, so very low frame rates run in slow motion. */
const MAX_STEP = 0.05;
const WARM_UP_STEPS = 110;

/** Two textures: one to read while the other is written. */
interface Pair {
  read: Target;
  write: Target;
}

const PASSES = {
  advect: S.ADVECT_FS,
  copy: S.COPY_FS,
  curl: S.CURL_FS,
  force: S.FORCE_FS,
  divergence: S.DIVERGENCE_FS,
  pressure: S.PRESSURE_FS,
  project: S.PROJECT_FS,
  look: S.LOOK_FS,
} as const;
type Pass = keyof typeof PASSES;

export class InkScene implements Scene<FlowFrame> {
  private readonly gl: WebGL2RenderingContext;
  private readonly programs: Record<Pass, Program>;
  private readonly dabProgram: Program;
  private readonly dabs: QuadBatch;
  private readonly currents = new Currents();
  private readonly velocity: Pair;
  private readonly pressure: Pair;
  private readonly curl: Target;
  private readonly divergence: Target;
  private ink: Pair;
  /** The ink with mipmaps, for the halo. */
  private view: Target;
  private aspect: number;
  private time = 0;

  constructor(gl: WebGL2RenderingContext, first: FlowFrame) {
    if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("float targets unsupported");
    this.gl = gl;
    const { drawingBufferWidth: w, drawingBufferHeight: h } = gl;
    this.aspect = w / h;
    this.programs = Object.fromEntries(
      Object.entries(PASSES).map(([name, source]) => [name, createProgram(gl, source)]),
    ) as Record<Pass, Program>;
    this.dabProgram = createProgram(gl, S.DAB_FS, S.DAB_VS);
    this.dabs = new QuadBatch(gl, 64, [3, 3]);

    const fw = Math.max(1, Math.round(FLUID_HEIGHT * this.aspect));
    const pair = () => ({
      read: createTarget(gl, fw, FLUID_HEIGHT),
      write: createTarget(gl, fw, FLUID_HEIGHT),
    });
    this.velocity = pair();
    this.pressure = pair();
    this.curl = createTarget(gl, fw, FLUID_HEIGHT);
    this.divergence = createTarget(gl, fw, FLUID_HEIGHT);
    const size = inkSize(w, h);
    this.ink = { read: createTarget(gl, ...size), write: createTarget(gl, ...size) };
    this.view = createTarget(gl, ...size, true);
    for (let i = 0; i < WARM_UP_STEPS; i += 1)
      this.step({ ...first, bloom: 0, surge: -1, dt: 1 / 30 });
  }

  /** The ink moves to textures of the new size, so the picture does not restart. */
  resize(width: number, height: number): void {
    const { gl } = this;
    this.aspect = width / height;
    const [w, h] = inkSize(width, height);
    if (w === this.view.w && h === this.view.h) return;
    const old = this.ink;
    this.ink = { read: createTarget(gl, w, h), write: createTarget(gl, w, h) };
    this.run("copy", this.ink.read, { src: old.read });
    for (const target of [old.read, old.write, this.view]) deleteTarget(gl, target);
    this.view = createTarget(gl, w, h, true);
  }

  render(f: FlowFrame): void {
    if (f.dt > 0) this.step({ ...f, dt: Math.min(MAX_STEP, f.dt) });
    this.run("copy", this.view, { src: this.ink.read });
    buildMipmaps(this.gl, this.view);
    this.run("look", null, {
      ink: this.view,
      deep: ramp(DEEP, f.warmth),
      mainCol: ramp(MAIN, f.warmth),
      sideCol: ramp(SIDE, f.warmth),
      sparkCol: ramp(SPARK, f.warmth),
      aspect: this.aspect,
      time: this.time,
      glow: mix(0.9, 1.35, f.glow),
    });
  }

  private step(f: FlowFrame): void {
    const { dt } = f;
    const { velocity, pressure, curl, divergence, ink, aspect } = this;
    this.time += dt;
    this.run("curl", curl, { src: velocity.read });
    this.into("force", velocity, {
      velocity: velocity.read,
      curl,
      ink: ink.read,
      dt,
      swirl: mix(0.8, 4.5, f.flow),
      lift: mix(-0.3, 0.3, f.warmth),
    });
    const dabs = this.currents.advance(dt, f);
    this.drawDabs(velocity.read, dabs.force);
    this.drawDabs(ink.read, dabs.ink);

    this.run("divergence", divergence, { src: velocity.read });
    for (let i = 0; i < PRESSURE_STEPS; i += 1) {
      this.into("pressure", pressure, { src: pressure.read, divergence });
    }
    this.into("project", velocity, { src: pressure.read, velocity: velocity.read });
    const along = { velocity: velocity.read, dt, aspect };
    this.into("advect", ink, { ...along, src: ink.read, keep: Math.exp(-dt * 0.3) });
    this.into("advect", velocity, { ...along, src: velocity.read, keep: 1 });
  }

  private drawDabs(out: Target, dabs: readonly Dab[]): void {
    const { gl } = this;
    this.dabs.reset();
    for (const d of dabs) this.dabs.push(d.x, d.y, d.radius, ...d.amount);
    this.dabs.upload();
    use(gl, this.dabProgram, out, { aspect: this.aspect });
    gl.blendFunc(gl.ONE, gl.ONE);
    this.dabs.draw();
  }

  private run(pass: Pass, out: Target | null, values: Record<string, UniformValue>): void {
    use(this.gl, this.programs[pass], out, values);
    fill(this.gl);
  }

  private into(pass: Pass, pair: Pair, values: Record<string, UniformValue>): void {
    this.run(pass, pair.write, values);
    [pair.read, pair.write] = [pair.write, pair.read];
  }
}

function inkSize(width: number, height: number): [number, number] {
  const h = Math.max(1, Math.min(height, MAX_INK_HEIGHT));
  return [Math.max(1, Math.round((h * width) / height)), h];
}

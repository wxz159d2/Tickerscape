import * as G from "@tickerscape/theme-sdk/webgl";
import type { DeepReefParams } from "./index.ts";
import {
  ARMS,
  CHAINS,
  FOCAL,
  Jellies,
  MAX_JELLIES,
  NODES,
  toPicture,
  type Jelly,
} from "./jelly.ts";
import {
  BELL_FS,
  BELL_VS,
  REEF_FS,
  RIBBON_FS,
  RIBBON_VS,
  SOFT_FS,
  SPRITE_FS,
  SPRITE_VS,
} from "./shaders.ts";

const RINGS = 22;
const SEGMENTS = 56;
const SNOW = 130;
const BUBBLES = 24;
const PLANKTON = 460;
const RIBBON_FLOATS = 8;
/** Two edges per node and two extra corners to jump to the next chain. */
const RIBBON_VERTICES = CHAINS * (NODES * 2 + 2);

interface Drop {
  x: number;
  y: number;
  z: number;
  seed: number;
}

const wrap = (value: number, size: number) => ((value % size) + size) % size;

export class DeepReefScene implements G.Scene<G.LivingFrame<DeepReefParams>> {
  private readonly gl: WebGL2RenderingContext;
  private readonly plate: G.Texture;
  private readonly depth: G.Texture;
  private readonly softProg: G.Program;
  private softMap: G.Target;
  private readonly reef: G.Program;
  private readonly bell: G.Program;
  private readonly ribbon: G.Program;
  private readonly sprite: G.Program;
  private readonly sprites: G.QuadBatch;
  private readonly specks: G.QuadBatch;
  private readonly empty: WebGLVertexArrayObject;
  private readonly bellMesh: WebGLVertexArrayObject;
  private readonly ribbonMesh: WebGLVertexArrayObject;
  private readonly ribbonBuffer: WebGLBuffer;
  private readonly ribbons = new Float32Array(RIBBON_VERTICES * RIBBON_FLOATS);
  private readonly jellies = new Jellies();
  private readonly snow: Drop[];
  private readonly plankton: Drop[];
  /** Accumulated, so a change of speed never makes plankton jump. */
  private drift = 0;
  /** The same for their flicker. */
  private twinkle = 0;
  private readonly rng = G.createRng(8);
  private time = 0;
  private swell = 0;
  private burst = -1;
  private burstAt = 5;
  private vent = { x: 0.2, z: 7 };
  private manta = -1;
  private mantaAt = 18;

  constructor(gl: WebGL2RenderingContext, reef: HTMLImageElement, depth: HTMLImageElement) {
    if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("float targets unsupported");
    this.gl = gl;
    this.plate = G.createImageTexture(gl, reef, true);
    this.depth = G.createImageTexture(gl, depth, false);
    this.softProg = G.createProgram(gl, SOFT_FS);
    this.softMap = this.createSoftMap();
    this.reef = G.createProgram(gl, REEF_FS);
    this.bell = G.createProgram(gl, BELL_FS, BELL_VS);
    this.ribbon = G.createProgram(gl, RIBBON_FS, RIBBON_VS);
    this.sprite = G.createProgram(gl, SPRITE_FS, SPRITE_VS);
    this.sprites = new G.QuadBatch(gl, SNOW + BUBBLES + MAX_JELLIES + 1, [4, 4]);
    this.specks = new G.QuadBatch(gl, PLANKTON, [4, 4]);
    this.empty = gl.createVertexArray();

    this.bellMesh = gl.createVertexArray();
    gl.bindVertexArray(this.bellMesh);
    const points: number[] = [];
    for (let r = 0; r < RINGS; r += 1) {
      const from = r / RINGS;
      const to = (r + 1) / RINGS;
      points.push(0, from);
      for (let s = 0; s <= SEGMENTS; s += 1) points.push(s / SEGMENTS, from, s / SEGMENTS, to);
      points.push(1, to);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.ribbonMesh = gl.createVertexArray();
    gl.bindVertexArray(this.ribbonMesh);
    this.ribbonBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.ribbons.byteLength, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 2; i += 1) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, RIBBON_FLOATS * 4, i * 16);
    }
    gl.bindVertexArray(null);

    const { rng } = this;
    this.snow = Array.from({ length: SNOW }, () => ({
      x: rng() * 1600,
      y: rng() * 900,
      z: 2.2 + rng() ** 1.4 * 14,
      seed: rng() * 100,
    }));
    this.plankton = Array.from({ length: PLANKTON }, () => ({
      x: rng() * 1600,
      y: rng() * 900,
      z: 2.4 + rng() ** 1.3 * 11,
      seed: rng() * 100,
    }));
  }

  private createSoftMap(): G.Target {
    const { drawingBufferWidth: w, drawingBufferHeight: h } = this.gl;
    return G.createTarget(this.gl, Math.max(1, w >> 2), Math.max(1, h >> 2));
  }

  resize(): void {
    G.deleteTarget(this.gl, this.softMap);
    this.softMap = this.createSoftMap();
  }

  private step(dt: number): void {
    if (dt <= 0) return;
    this.time += dt;
    if (this.burst >= 0) {
      this.burst += dt;
      if (this.burst > 16) this.burst = -1;
    } else if ((this.burstAt -= dt) < 0) {
      this.burst = 0;
      this.burstAt = 7 + this.rng() * 18;
      this.vent = { x: -2.5 + this.rng() * 4, z: 6 + this.rng() * 3 };
    }
    if (this.manta >= 0) {
      this.manta += dt / 48;
      if (this.manta > 1) this.manta = -1;
    } else if ((this.mantaAt -= dt) < 0) {
      this.manta = 0;
      this.mantaAt = 60 + this.rng() * 90;
    }
  }

  private drawTail(j: Jelly, shared: Record<string, G.UniformValue>): void {
    const { gl, ribbons } = this;
    let at = 0;
    for (let c = 0; c < CHAINS; c += 1) {
      const arm = c < ARMS;
      const points = Array.from({ length: NODES }, (_, n) => {
        const i = (c * NODES + n) * 3;
        const z = Math.max(1, j.nodes[i + 2]!);
        return { ...toPicture(j.nodes[i]!, j.nodes[i + 1]!, z), z };
      });
      points.forEach((p, n) => {
        const a = points[Math.max(0, n - 1)]!;
        const b = points[Math.min(NODES - 1, n + 1)]!;
        const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const along = n / (NODES - 1);
        const ruffle = 1 + 0.3 * Math.sin(n * 1.9 + this.time * 0.9 + c);
        const width = arm
          ? j.radius * p.scale * 0.17 * (1 - along * 0.75) * ruffle
          : Math.max(0.9, j.radius * p.scale * 0.013);
        const nx = (-(b.y - a.y) / l) * width;
        const ny = ((b.x - a.x) / l) * width;
        const put = (edge: number) => {
          ribbons.set([p.x + nx * edge, p.y + ny * edge, along, edge, p.z, arm ? 1 : 0, c, 0], at);
          at += RIBBON_FLOATS;
        };
        if (n === 0) put(1);
        put(1);
        put(-1);
        if (n === NODES - 1) put(-1);
      });
    }
    G.use(gl, this.ribbon, null, {
      ...shared,
      uHue: j.hue,
      uGlow: j.glow,
      uPresence: j.presence,
    });
    gl.bindVertexArray(this.ribbonMesh);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, ribbons);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, RIBBON_VERTICES);
  }

  /** Glowing plankton: more of it, quicker and flickering as volume grows. */
  private fillPlankton(amount: number, surge: number): void {
    const { specks, twinkle, swell, drift } = this;
    specks.reset();
    const count = 8 + Math.pow(amount, 1.7) * (PLANKTON - 8);
    // A surge is a wave of light that crosses from left to right.
    const front = surge < 0 ? -9999 : -350 + surge * 245;
    this.plankton.forEach((d, i) => {
      const k = 6 / d.z;
      const x =
        wrap(
          d.x + Math.sin(swell * 0.6 + d.seed) * 34 * k + drift * (0.6 + (d.seed % 0.8)) * k,
          1640,
        ) - 20;
      const y =
        wrap(d.y - drift * 0.22 * k + Math.sin(drift * 0.05 + d.seed * 3) * 24 * k, 940) - 20;
      const far = (x - front) / (x > front ? 130 : 330);
      const wave = Math.exp(-far * far);
      const here = Math.max(Math.min(1, Math.max(0, count - i)), wave);
      if (here < 0.02) return;
      const flash = Math.max(0, Math.sin(twinkle * (0.6 + (d.seed % 0.9)) + d.seed * 7));
      const glow = here * (0.24 + 0.76 * flash * flash) * (0.6 + wave * 1.1);
      specks.push(x, y, (3.2 + 4.2 * k) * (1 + wave * 0.4), 4, d.seed, 0, glow, d.z);
    });
  }

  private fillSprites(shown: Jelly[]): void {
    const { sprites, time: t, swell } = this;
    sprites.reset();
    if (this.manta >= 0) {
      const x = 1900 - this.manta * 2200;
      const y = 215 + Math.sin(this.manta * 5) * 45;
      sprites.push(x, y, 135, 3, Math.sin(t * 1.15), t * 1.15, 1, 19);
    }
    for (const j of shown) {
      const s = toPicture(...j.p);
      const size = j.radius * s.scale;
      sprites.push(s.x, s.y + size * 0.2, size * 3.4, 2, j.hue, 0, j.glow * j.presence, j.p[2]);
    }
    for (const d of this.snow) {
      const k = 6 / d.z;
      const x = d.x + Math.sin(swell * 0.5 + d.seed) * 26 * k + t * 2.5 * k;
      const y = d.y + t * (3 + (d.seed % 3)) * k + Math.sin(t * 0.4 + d.seed) * 7;
      // Out of focus close to the eye.
      const blur = Math.abs(1 / d.z - 1 / 8) * 34;
      const strength = 1 / (1 + blur * 0.35);
      sprites.push(
        wrap(x, 1640) - 20,
        wrap(y, 940) - 20,
        1.1 + 1.3 * k + blur,
        0,
        d.seed,
        0,
        strength,
        d.z,
      );
    }
    if (this.burst < 0) return;
    for (let i = 0; i < BUBBLES; i += 1) {
      const seed = (i * 0.618) % 1;
      const age = this.burst - i * 0.16 - seed * 0.5;
      if (age < 0) continue;
      const rise = age * (0.32 + seed * 0.16);
      const x = this.vent.x + Math.sin(age * 4.1 + seed * 20) * 0.035 * (1 + rise);
      const s = toPicture(x + Math.sin(swell) * 0.05, rise - 1.5, this.vent.z);
      const size = (0.012 + seed * seed * 0.03) * s.scale;
      sprites.push(s.x, s.y, size, 1, seed, age, Math.min(1, age * 2), this.vent.z);
    }
  }

  render(f: G.LivingFrame<DeepReefParams>): void {
    const { gl } = this;
    const { light, jellies, murk } = f.params;
    const swell = f.params.swell * (1 - 0.35 * f.calm);
    this.step(f.dt);
    this.drift += f.dt * (5 + f.params.plankton * 30);
    this.twinkle += f.dt * (0.7 + f.params.plankton * 1.9);
    this.swell += f.dt * (0.6 + swell * 0.9);
    this.jellies.step(f.dt, jellies, swell, f.event, 1 - light);

    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    const frame = G.frameAround(16 / 9, w / h, [0.5, 0.74]);
    const shown = this.jellies.all.filter((j) => j.presence > 0.01);
    const lights: number[] = [];
    for (const j of shown) lights.push(...j.p, j.glow * j.presence * (j.hue > 0.75 ? -1 : 1));
    while (lights.length < MAX_JELLIES * 4) lights.push(0, 0, -99, 0);

    const shared: Record<string, G.UniformValue> = {
      uPlate: this.plate,
      uDepth: this.depth,
      uScale: frame.scale,
      uOffset: frame.offset,
      uTime: this.time,
      uSwellPhase: this.swell,
      uSwell: swell,
      uLight: light,
      uMurk: murk,
    };
    gl.bindVertexArray(this.empty);
    G.use(gl, this.softProg, this.softMap, shared);
    G.fill(gl);
    G.use(gl, this.reef, null, { ...shared, uSoft: this.softMap, "uJellies[0]": lights });
    G.fill(gl);

    this.fillSprites(shown);
    this.sprites.upload();
    G.use(gl, this.sprite, null, shared);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.sprites.draw();

    gl.enable(gl.BLEND);
    for (const j of shown) {
      this.drawTail(j, shared);
      G.use(gl, this.bell, null, {
        ...shared,
        uPlace: [...j.p, j.radius],
        uUp: j.up,
        uSide: j.side,
        uFront: j.front,
        uLook: [j.squeeze, j.hue, j.glow, j.presence],
        uSeed: j.seed,
        uFocal: FOCAL,
      });
      gl.bindVertexArray(this.bellMesh);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, RINGS * ((SEGMENTS + 1) * 2 + 2));
    }
    gl.disable(gl.BLEND);

    // Last: this many quads right after the full-screen reef make that pass
    // 2 ms slower on integrated chips, whatever their size.
    this.fillPlankton(f.params.plankton, f.surge);
    this.specks.upload();
    G.use(gl, this.sprite, null, shared);
    this.specks.draw();
  }
}

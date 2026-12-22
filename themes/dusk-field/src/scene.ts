import * as G from "@tickerscape/theme-sdk/webgl";
import type { DuskFieldParams } from "./index.ts";
import { Flock, MAX_BIRDS, toPicture } from "./flock.ts";
import { DRIFTING, Seeds, SWEPT } from "./seeds.ts";
import {
  AIR_FS,
  CLOUD_FS,
  PICTURE_FS,
  PLANT_FS,
  PLANT_VS,
  SPRITE_FS,
  SPRITE_VS,
} from "./shaders.ts";

const MOTES = 90;
/** Where the two plant pictures stand in the 1600x900 view, and how far their tips swing. */
const LEFT = { rect: [-70, 528, 416.27, 372], reach: 26 } as const;
const RIGHT = { rect: [844, 654.68, 760, 245.32], reach: 15 } as const;

interface Mote {
  x: number;
  y: number;
  z: number;
  seed: number;
}

export class DuskFieldScene implements G.Scene<G.LivingFrame<DuskFieldParams>> {
  private readonly gl: WebGL2RenderingContext;
  private readonly plate: G.Texture;
  private readonly masks: G.Texture;
  private readonly left: G.Texture;
  private readonly right: G.Texture;
  private readonly plant: G.Program;
  private readonly mesh: G.MeshGrid;
  private readonly clouds: G.Program;
  private readonly picture: G.Program;
  private readonly sprite: G.Program;
  private readonly sprites: G.QuadBatch;
  private readonly empty: WebGLVertexArrayObject;
  private readonly wind = new G.WindField();
  private readonly flock = new Flock();
  private readonly seeds = new Seeds();
  private readonly motes: Mote[];
  private readonly air: G.Program;
  private cloudMap: G.Target;
  private airMap: G.Target;
  private time = 0;

  constructor(
    gl: WebGL2RenderingContext,
    field: HTMLImageElement,
    masks: HTMLImageElement,
    left: HTMLImageElement,
    right: HTMLImageElement,
  ) {
    if (!gl.getExtension("EXT_color_buffer_float")) {
      throw new Error("EXT_color_buffer_float unsupported");
    }
    this.gl = gl;
    this.plate = G.createImageTexture(gl, field, true);
    this.masks = G.createImageTexture(gl, masks, false);
    this.left = G.createImageTexture(gl, left, true);
    this.right = G.createImageTexture(gl, right, true);
    this.plant = G.createProgram(gl, PLANT_FS, PLANT_VS);
    this.mesh = new G.MeshGrid(gl, 40, 16);
    this.clouds = G.createProgram(gl, CLOUD_FS);
    this.air = G.createProgram(gl, AIR_FS);
    this.picture = G.createProgram(gl, PICTURE_FS);
    this.sprite = G.createProgram(gl, SPRITE_FS, SPRITE_VS);
    this.sprites = new G.QuadBatch(gl, MAX_BIRDS + MOTES + DRIFTING + SWEPT, [4, 4]);
    this.empty = gl.createVertexArray();
    this.cloudMap = this.createMap(2);
    this.airMap = this.createMap(4);
    const rng = G.createRng(3);
    this.motes = Array.from({ length: MOTES }, () => ({
      x: rng() * 1700 - 50,
      y: 400 + rng() * 480,
      z: rng(),
      seed: rng() * 100,
    }));
  }

  /** Clouds are soft, so half resolution is enough; beams, shadows and mist need a quarter. */
  private createMap(divide: number): G.Target {
    const { drawingBufferWidth: w, drawingBufferHeight: h } = this.gl;
    return G.createTarget(
      this.gl,
      Math.max(1, Math.round(w / divide)),
      Math.max(1, Math.round(h / divide)),
    );
  }

  resize(): void {
    G.deleteTarget(this.gl, this.cloudMap);
    G.deleteTarget(this.gl, this.airMap);
    this.cloudMap = this.createMap(2);
    this.airMap = this.createMap(4);
  }

  render(f: G.LivingFrame<DuskFieldParams>): void {
    const { gl, flock, sprites } = this;
    const { warmth, wind, birds, haze } = f.params;
    this.seeds.step(f.dt, f.params.seeds, wind, f.surge);
    this.time += f.dt;
    const t = this.time;
    const air = this.wind.step(f.dt, { volatility: wind, calm: f.calm }, f.frozen);
    flock.step(f.dt, birds, wind, f.event);

    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    const frame = G.frameAround(16 / 9, w / h, [0.4, 0.5]);
    const shared = {
      uPlate: this.plate,
      uMasks: this.masks,
      uScale: frame.scale,
      uOffset: frame.offset,
      uTime: t,
      uPhase: air.phase,
      uWind: air.strength * (0.6 + air.gust * 0.8),
      uWarmth: warmth,
      uHaze: haze,
    };
    gl.bindVertexArray(this.empty);
    G.use(gl, this.clouds, this.cloudMap, shared);
    G.fill(gl);
    G.use(gl, this.air, this.airMap, { ...shared, uClouds: this.cloudMap });
    G.fill(gl);
    G.use(gl, this.picture, null, { ...shared, uClouds: this.cloudMap, uAir: this.airMap });
    G.fill(gl);

    sprites.reset();
    for (const b of flock.birds) {
      if (b.presence < 0.01) continue;
      const s = toPicture(b.p);
      const size = Math.max(2.4, s.scale * 0.62);
      const flap = Math.sin(b.beat) * (b.v[1] < -1 ? 0.35 : 1);
      const bank = Math.max(-0.6, Math.min(0.6, b.v[2] * 0.06));
      // Seen from the side the wings look shorter than from the front.
      const side = 0.55 + 0.45 * (Math.abs(b.v[2]) / 12);
      sprites.push(s.x, s.y, size, 0, flap, bank, b.presence, side);
    }
    const drift = 10 + wind * 60;
    for (const m of this.motes) {
      const near = 0.4 + m.z * 1.6;
      const span = 1700;
      const x = ((m.x + air.phase * drift * near + Math.sin(t * 0.6 + m.seed) * 14) % span) - 50;
      const y = m.y + Math.sin(t * (0.35 + (m.seed % 0.4)) + m.seed) * 22 * near;
      const flicker = 0.55 + 0.45 * Math.sin(t * (1.5 + (m.seed % 2)) + m.seed * 3);
      sprites.push(x, y, 1.6 + m.z * m.z * 7, 1, 0, 0, flicker * (0.3 + birds * 0.7), m.z);
    }
    for (const s of this.seeds.all) {
      if (s.presence < 0.01) continue;
      sprites.push(s.x, s.y, 2.8 + s.z * 11, 2, 0, s.tilt, s.presence, s.z);
    }
    sprites.upload();
    G.use(gl, this.sprite, null, shared);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    sprites.draw();

    // Nearest to the lens: the plants cover the field, the mist and the birds.
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    for (const [texture, place] of [
      [this.left, LEFT],
      [this.right, RIGHT],
    ] as const) {
      G.use(gl, this.plant, null, {
        ...shared,
        uAir: this.airMap,
        uPlant: texture,
        uRect: [...place.rect],
        uReach: place.reach,
      });
      this.mesh.draw();
    }
    gl.disable(gl.BLEND);
  }
}

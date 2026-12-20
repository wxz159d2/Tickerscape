import * as G from "@tickerscape/theme-sdk/webgl";
import type { TravellerParams } from "./index.ts";
import { gustFront } from "./gust.ts";
import { FLECKS, PETALS, Petals } from "./petals.ts";
import {
  BANKS_FS,
  FOREGROUND_FS,
  FOREGROUND_VS,
  HILL_FS,
  PICTURE_FS,
  SOFT_FS,
  SPRITE_FS,
  SPRITE_VS,
  TRAVELLER_FS,
  TRAVELLER_VS,
} from "./shaders.ts";

const BIRDS = 5;
/** Exact 1600x900 picture-space rectangles of `traveller.webp` and `foreground.webp`. */
const TRAVELLER_RECT: [number, number, number, number] = [792.5, 276.25, 668.75, 548.125];
const FOREGROUND_RECT: [number, number, number, number] = [1174.375, 676.25, 241.25, 138.125];

export class TravellerScene implements G.Scene<G.LivingFrame<TravellerParams>> {
  private readonly gl: WebGL2RenderingContext;
  private readonly plate: G.Texture;
  private readonly hill: G.Texture;
  private readonly figure: G.Texture;
  private readonly foreground: G.Texture;
  private readonly masks: G.Texture;
  private readonly softProg: G.Program;
  private readonly banksProg: G.Program;
  private readonly picture: G.Program;
  /** Small maps: slow light, the two far banks of cloud, the two near ones. */
  private maps: [G.Target, G.Target, G.Target];
  private readonly hillProg: G.Program;
  private readonly travellerProg: G.Program;
  private readonly foregroundProg: G.Program;
  private readonly sprite: G.Program;
  private readonly figureMesh: G.MeshGrid;
  private readonly foregroundMesh: G.MeshGrid;
  private readonly sprites: G.QuadBatch;
  private readonly empty: WebGLVertexArrayObject;
  private readonly wind = new G.WindField();
  private readonly petals = new Petals();
  private time = 0;

  constructor(
    gl: WebGL2RenderingContext,
    bg: HTMLImageElement,
    hill: HTMLImageElement,
    figure: HTMLImageElement,
    foreground: HTMLImageElement,
    masks: HTMLImageElement,
  ) {
    if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("float targets unsupported");
    this.gl = gl;
    this.plate = G.createImageTexture(gl, bg, true);
    this.hill = G.createImageTexture(gl, hill, true);
    this.figure = G.createImageTexture(gl, figure, true);
    this.foreground = G.createImageTexture(gl, foreground, true);
    this.masks = G.createImageTexture(gl, masks, false);
    this.softProg = G.createProgram(gl, SOFT_FS);
    this.banksProg = G.createProgram(gl, BANKS_FS);
    this.maps = this.createMaps();
    this.picture = G.createProgram(gl, PICTURE_FS);
    this.hillProg = G.createProgram(gl, HILL_FS);
    this.travellerProg = G.createProgram(gl, TRAVELLER_FS, TRAVELLER_VS);
    this.foregroundProg = G.createProgram(gl, FOREGROUND_FS, FOREGROUND_VS);
    this.sprite = G.createProgram(gl, SPRITE_FS, SPRITE_VS);
    this.figureMesh = new G.MeshGrid(gl, 32, 32);
    this.foregroundMesh = new G.MeshGrid(gl, 16, 12);
    this.sprites = new G.QuadBatch(gl, PETALS + FLECKS + BIRDS, [4, 4]);
    this.empty = gl.createVertexArray();
  }

  /** Clouds have no hard edges, so a third of the size is enough. */
  private createMaps(): [G.Target, G.Target, G.Target] {
    const { drawingBufferWidth: w, drawingBufferHeight: h } = this.gl;
    const map = (divide: number) =>
      G.createTarget(
        this.gl,
        Math.max(1, Math.round(w / divide)),
        Math.max(1, Math.round(h / divide)),
      );
    return [map(6), map(3), map(3)];
  }

  resize(): void {
    for (const map of this.maps) G.deleteTarget(this.gl, map);
    this.maps = this.createMaps();
  }

  render(f: G.LivingFrame<TravellerParams>): void {
    const { gl, petals, sprites } = this;
    const { warmth, wind, sparkle, clouds } = f.params;
    this.time += f.dt;
    const t = this.time;
    const front = gustFront(f.event);
    const air = this.wind.step(f.dt, { volatility: wind, calm: f.calm }, f.frozen);
    petals.step(f.dt, wind * (1 - 0.4 * f.calm), sparkle, front);

    // A flame: slow breathing, quick flutter, and a short dip when the gust arrives.
    const gust = Math.exp(-(((1080 - front) / 260) ** 2));
    const flame =
      0.9 +
      0.07 * Math.sin(t * 2.3) +
      0.05 * Math.sin(t * 7.9 + Math.sin(t * 3.1)) +
      0.04 * Math.sin(t * 13.7 + 2) -
      gust * 0.35 * (0.6 + 0.4 * Math.sin(t * 21));

    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    const frame = G.frameAround(16 / 9, w / h, [0.69, 0.435]);
    const [soft, far, near] = this.maps;
    const small = {
      uScale: frame.scale,
      uOffset: frame.offset,
      uTime: t,
      uPhase: air.phase,
      uWind: air.strength * (0.6 + air.gust * 0.8),
      uWarmth: warmth,
      uClouds: clouds,
      uFront: front,
      uFlame: flame,
    };
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.empty);
    G.use(gl, this.softProg, soft, small);
    G.fill(gl);
    G.use(gl, this.banksProg, far, { ...small, uFirst: 0 });
    G.fill(gl);
    G.use(gl, this.banksProg, near, { ...small, uFirst: 2 });
    G.fill(gl);
    const shared = {
      ...small,
      uPlate: this.plate,
      uHill: this.hill,
      uMasks: this.masks,
      uSoft: soft,
    };

    // Pass 1: Distant sky, ridges, valley floor, sunset rays, and 4-layer sea of clouds
    G.use(gl, this.picture, null, { ...shared, uBanksFar: far, uBanksNear: near });
    gl.bindVertexArray(this.empty);
    G.fill(gl);

    // Pass 2: Independent color-decontaminated foreground hillside drawn OVER the sea of clouds
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    G.use(gl, this.hillProg, null, shared);
    gl.bindVertexArray(this.empty);
    G.fill(gl);

    // Pass 3: Live2D-style deformable triangle mesh for the grass-free transparent traveller cutout
    G.use(gl, this.travellerProg, null, {
      ...shared,
      uFigure: this.figure,
      uRect: TRAVELLER_RECT,
    });
    this.figureMesh.draw();

    // Pass 4: Independent foreground wildflowers & grass tufts drawn OVER the cloak hem
    G.use(gl, this.foregroundProg, null, {
      ...shared,
      uForeground: this.foreground,
      uRect: FOREGROUND_RECT,
    });
    this.foregroundMesh.draw();

    // Pass 5: Distant gliding birds, golden embers, and fluttering petals
    sprites.reset();
    if (petals.birds >= 0) {
      for (let i = 0; i < BIRDS; i += 1) {
        const side = i === 0 ? 0 : i % 2 ? 1 : -1;
        const back = Math.ceil(i / 2);
        const x = 1750 - petals.birds * 1950 + back * 34 + Math.sin(t * 0.7 + i) * 5;
        const y =
          petals.birdY + side * back * 13 + Math.sin(t * 0.5 + i * 2) * 5 - petals.birds * 60;
        sprites.push(x, y, 9, 2, Math.sin(t * (5.2 + i * 0.23) + i * 1.3), 0, 0.75, 0);
      }
    }
    for (const fleck of petals.flecks) {
      const glint = Math.max(0, Math.sin(t * (0.8 + (fleck.seed % 1.4)) + fleck.seed * 5));
      sprites.push(
        fleck.x,
        fleck.y,
        fleck.size * 2.6,
        1,
        0,
        0,
        fleck.presence * (0.25 + 0.9 * glint ** 3),
        0.4,
      );
    }
    for (const p of petals.petals) {
      sprites.push(p.x, p.y, 15 * p.size, 0, p.turn, p.flip, p.presence, p.size > 0.62 ? 1 : 0.5);
    }
    sprites.upload();
    G.use(gl, this.sprite, null, shared);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    sprites.draw();
  }
}

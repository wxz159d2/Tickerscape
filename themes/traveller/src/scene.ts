import * as G from "@tickerscape/theme-sdk/webgl";
import type { TravellerParams } from "./index.ts";
import { gustFront } from "./gust.ts";
import { FLECKS, PETALS, Petals } from "./petals.ts";
import {
  GRASS_FS,
  GRASS_VS,
  PICTURE_FS,
  SPRITE_FS,
  SPRITE_VS,
  TRAVELLER_FS,
  TRAVELLER_VS,
} from "./shaders.ts";

const BIRDS = 5;
const GRASS_COUNT = 160;
/** Exact 1600x900 picture-space rectangle of `traveller.webp`. */
const TRAVELLER_RECT: [number, number, number, number] = [755.625, 272.5, 731.875, 561.875];

function buildGrassInstances(): Float32Array {
  const rng = G.createRng(91);
  const data = new Float32Array(GRASS_COUNT * 8);
  let idx = 0;
  for (let i = 0; i < GRASS_COUNT; i += 1) {
    // Distribute along the hilltop ridge slope (avoiding covering the lantern face directly)
    let x = 180 + rng() * 1410;
    if (x > 1030 && x < 1130) x += rng() < 0.5 ? -95 : 95;
    const ridgeY = 925 - x * 0.255;
    const y = Math.min(895, ridgeY + (rng() - 0.15) * 95);
    const height = 24 + rng() * 44 * (0.75 + (x / 1600) * 0.35);
    const lean = (rng() - 0.35) * 0.32;
    const width = 2.6 + rng() * 2.8;
    const seed = rng();
    const hue = rng();
    const depth = y / 900;
    data[idx++] = x;
    data[idx++] = y;
    data[idx++] = height;
    data[idx++] = lean;
    data[idx++] = width;
    data[idx++] = seed;
    data[idx++] = hue;
    data[idx++] = depth;
  }
  return data;
}

export class TravellerScene implements G.Scene<G.LivingFrame<TravellerParams>> {
  private readonly gl: WebGL2RenderingContext;
  private readonly plate: G.Texture;
  private readonly figure: G.Texture;
  private readonly masks: G.Texture;
  private readonly picture: G.Program;
  private readonly travellerProg: G.Program;
  private readonly grassProg: G.Program;
  private readonly sprite: G.Program;
  private readonly figureMesh: G.MeshGrid;
  private readonly grassVao: WebGLVertexArrayObject;
  private readonly sprites: G.QuadBatch;
  private readonly empty: WebGLVertexArrayObject;
  private readonly wind = new G.WindField();
  private readonly petals = new Petals();
  private time = 0;

  constructor(
    gl: WebGL2RenderingContext,
    bg: HTMLImageElement,
    figure: HTMLImageElement,
    masks: HTMLImageElement,
  ) {
    this.gl = gl;
    this.plate = G.createImageTexture(gl, bg, true);
    this.figure = G.createImageTexture(gl, figure, true);
    this.masks = G.createImageTexture(gl, masks, false);
    this.picture = G.createProgram(gl, PICTURE_FS);
    this.travellerProg = G.createProgram(gl, TRAVELLER_FS, TRAVELLER_VS);
    this.grassProg = G.createProgram(gl, GRASS_FS, GRASS_VS);
    this.sprite = G.createProgram(gl, SPRITE_FS, SPRITE_VS);
    this.figureMesh = new G.MeshGrid(gl, 32, 32);
    this.sprites = new G.QuadBatch(gl, PETALS + FLECKS + BIRDS, [4, 4]);
    this.empty = gl.createVertexArray();

    // Instanced procedural watercolor grass blades along the hillside crest
    const vao = gl.createVertexArray();
    const buf = gl.createBuffer();
    if (!vao || !buf) throw new Error("Failed to create grass VAO");
    this.grassVao = vao;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, buildGrassInstances(), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0);
    gl.vertexAttribDivisor(0, 1);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);
    gl.vertexAttribDivisor(1, 1);
    gl.bindVertexArray(null);
  }

  resize(): void {
    // Everything is drawn straight to the canvas.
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
    const frame = G.frameAround(16 / 9, w / h, [0.69, 0.4]);
    const shared = {
      uPlate: this.plate,
      uMasks: this.masks,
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

    // Pass 1: Clean inpainted landscape background (sky, sunbeams, sea of clouds, zero UV warping)
    G.use(gl, this.picture, null, shared);
    gl.bindVertexArray(this.empty);
    G.fill(gl);

    // Pass 2: Live2D-style deformable triangle mesh for the transparent RGBA traveller cutout
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    G.use(gl, this.travellerProg, null, {
      ...shared,
      uFigure: this.figure,
      uRect: TRAVELLER_RECT,
    });
    this.figureMesh.draw();

    // Pass 3: Procedural watercolor hillside grass blades swaying cleanly in the wind
    G.use(gl, this.grassProg, null, shared);
    gl.bindVertexArray(this.grassVao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 10, GRASS_COUNT);
    gl.bindVertexArray(null);

    // Pass 4: Distant gliding birds, golden embers, and fluttering petals
    sprites.reset();
    if (petals.birds >= 0) {
      for (let i = 0; i < BIRDS; i += 1) {
        const side = i === 0 ? 0 : i % 2 ? 1 : -1;
        const back = Math.ceil(i / 2);
        const x = 1750 - petals.birds * 1950 + back * 34 + Math.sin(t * 0.7 + i) * 5;
        const y = petals.birdY + side * back * 13 + Math.sin(t * 0.5 + i * 2) * 5 - petals.birds * 60;
        sprites.push(x, y, 9, 2, Math.sin(t * (5.2 + i * 0.23) + i * 1.3), 0, 0.75, 0);
      }
    }
    for (const fleck of petals.flecks) {
      const glint = Math.max(0, Math.sin(t * (0.8 + (fleck.seed % 1.4)) + fleck.seed * 5));
      sprites.push(fleck.x, fleck.y, fleck.size * 2.6, 1, 0, 0, fleck.presence * (0.25 + 0.9 * glint ** 3), 0.4);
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

import * as G from "@tickerscape/theme-sdk/webgl";
import type { GlowPondParams } from "./index.ts";
import { Fox } from "./fox.ts";
import { FOX_FS, FOX_VS, PICTURE_FS, SPRITE_FS, SPRITE_VS, TRUNK_FS, TRUNK_VS } from "./shaders.ts";
import { MAX_FIREFLIES, Swarm, toPicture } from "./swarm.ts";

const LIGHTS = 14;
const RINGS = 5;
const MOTES = 60;

/** Tight-cropped bounding rects in 1600x900 picture space (matching 2560x1440 / 1.6). */
const FOX_LOG_RECT: [number, number, number, number] = [0.0, 403.75, 958.75, 496.25];
const TRUNK_LEFT_RECT: [number, number, number, number] = [0.0, 0.0, 686.25, 645.0];
const TRUNK_RIGHT_RECT: [number, number, number, number] = [995.0, 0.0, 605.0, 652.5];

/** Water lilies in the painting, near to far: x, y, radius. */
export const LILIES = [
  [1283, 741, 27],
  [1405, 749, 21],
  [1200, 798, 14],
  [1222, 613, 13],
  [1137, 594, 14],
  [1091, 596, 12],
  [1168, 591, 10],
  [1208, 594, 10],
] as const;

interface Ring {
  x: number;
  y: number;
  age: number;
  strength: number;
}

const rise = (t: number, from: number, to: number) => {
  const x = Math.max(0, Math.min(1, (t - from) / (to - from)));
  return x * x * (3 - 2 * x);
};

/** Opening of lily `i`, `event` seconds after the start. */
export function bloomOf(i: number, event: number): number {
  if (event < 0) return 0;
  const t = event - i * 0.5;
  return rise(t, 0, 1.4) * (1 - rise(t, 4.2, 7));
}

export class GlowPondScene implements G.Scene<G.LivingFrame<GlowPondParams>> {
  private readonly gl: WebGL2RenderingContext;
  private readonly plate: G.Texture;
  private readonly masks: G.Texture;
  private readonly foxLogTex: G.Texture;
  private readonly trunkLeftTex: G.Texture;
  private readonly trunkRightTex: G.Texture;
  private readonly picture: G.Program;
  private readonly trunkProg: G.Program;
  private readonly foxProg: G.Program;
  private readonly sprite: G.Program;
  private readonly trunkMesh: G.MeshGrid;
  private readonly foxMesh: G.MeshGrid;
  private readonly backSprites: G.QuadBatch;
  private readonly frontSprites: G.QuadBatch;
  private readonly empty: WebGLVertexArrayObject;
  private readonly wind = new G.WindField();
  private readonly swarm = new Swarm();
  private readonly fox = new Fox();
  private readonly rng = G.createRng(77);
  private readonly rings: Ring[] = [];
  private time = 0;
  private nextRing = 3;
  private nextLeaf = 8;
  private leaf = { x: 0, y: 0, floor: 0, age: -1, afloat: 0, seed: 0 };

  constructor(
    gl: WebGL2RenderingContext,
    pond: HTMLImageElement,
    masks: HTMLImageElement,
    foxLog: HTMLImageElement,
    trunkLeft: HTMLImageElement,
    trunkRight: HTMLImageElement,
  ) {
    this.gl = gl;
    this.plate = G.createImageTexture(gl, pond, true);
    this.masks = G.createImageTexture(gl, masks, false);
    this.foxLogTex = G.createImageTexture(gl, foxLog, true);
    this.trunkLeftTex = G.createImageTexture(gl, trunkLeft, true);
    this.trunkRightTex = G.createImageTexture(gl, trunkRight, true);
    this.picture = G.createProgram(gl, PICTURE_FS);
    this.trunkProg = G.createProgram(gl, TRUNK_FS, TRUNK_VS);
    this.foxProg = G.createProgram(gl, FOX_FS, FOX_VS);
    this.sprite = G.createProgram(gl, SPRITE_FS, SPRITE_VS);
    this.trunkMesh = new G.MeshGrid(gl, 16, 16);
    this.foxMesh = new G.MeshGrid(gl, 32, 24);
    this.backSprites = new G.QuadBatch(gl, MAX_FIREFLIES * 2 + 2, [4, 4, 4]);
    this.frontSprites = new G.QuadBatch(gl, MAX_FIREFLIES + MOTES + 2, [4, 4, 4]);
    this.empty = gl.createVertexArray();
  }

  resize(): void {
    // Everything is drawn straight to the canvas.
  }

  private drop(x: number, y: number, strength: number): void {
    this.rings.unshift({ x, y, age: 0, strength });
    this.rings.length = Math.min(this.rings.length, RINGS);
  }

  private step(dt: number, breeze: number): void {
    if (dt <= 0) return;
    this.time += dt;
    for (const ring of this.rings) ring.age += dt;
    this.nextRing -= dt;
    if (this.nextRing <= 0) {
      this.drop(830 + this.rng() * 260, 600 + this.rng() * 220, 0.5 + this.rng() * 0.5);
      this.nextRing = 3 + this.rng() * 7;
    }
    const leaf = this.leaf;
    if (leaf.age < 0) {
      this.nextLeaf -= dt;
      if (this.nextLeaf <= 0) {
        const floor = 620 + this.rng() * 190;
        this.leaf = { x: 960 + this.rng() * 180, y: 120, floor, age: 0, afloat: 0, seed: this.rng() * 9 };
        this.nextLeaf = 14 + this.rng() * 26;
      }
      return;
    }
    leaf.age += dt;
    if (leaf.y < leaf.floor) {
      leaf.y += dt * (46 + 22 * Math.sin(leaf.age * 2.3 + leaf.seed));
      leaf.x += dt * (Math.cos(leaf.age * 1.7 + leaf.seed) * 55 - breeze * 30);
      if (leaf.y >= leaf.floor) this.drop(leaf.x, leaf.floor, 1);
    } else {
      leaf.afloat += dt;
      leaf.x -= dt * (3 + breeze * 8);
      if (leaf.afloat > 11) leaf.age = -1;
    }
  }

  render(f: G.LivingFrame<GlowPondParams>): void {
    const { gl, swarm, fox } = this;
    const { warmth, breeze, fireflies, mist } = f.params;
    const gust = f.event >= 0 ? 0.15 : 0;
    const wind = this.wind.step(f.dt, { volatility: breeze, calm: f.calm, eventGust: gust }, f.frozen);
    swarm.step(f.dt, fireflies, breeze);
    this.step(f.dt, breeze);
    const friend = toPicture(...swarm.friend.p);
    fox.step(f.dt, friend.x, friend.y);

    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    const frame = G.frameAround(16 / 9, w / h, [0.4, 0.45]);

    // The brightest, nearest fireflies light up what is around them.
    const lit = swarm.flies
      .map((fly) => ({ fly, spot: toPicture(...fly.p) }))
      .sort((a, b) => b.fly.light * b.spot.scale - a.fly.light * a.spot.scale)
      .slice(0, LIGHTS);
    const lights: number[] = [];
    for (const { fly, spot } of lit) {
      const water = 505 + 1.6 * spot.scale;
      lights.push(spot.x, spot.y, fly.light * (fly.amber ? 1 : -1), water);
    }
    while (lights.length < LIGHTS * 4) lights.push(0, -9999, 0, 0);
    const rings = [...this.rings, ...Array<Ring>(RINGS).fill({ x: 0, y: 0, age: 99, strength: 0 })]
      .slice(0, RINGS)
      .flatMap((r) => [r.x, r.y, r.age, r.strength]);
    const lilies = LILIES.flatMap(([x, y, r], i) => [x, y, r, bloomOf(i, f.event)]);

    const shared = {
      uScale: frame.scale,
      uOffset: frame.offset,
      uTime: this.time,
      uPhase: wind.phase,
      uWind: wind.strength * (0.6 + wind.gust * 0.8),
      uWarmth: warmth,
      uMist: mist,
    };

    // Pass 1: Clean background plate + water ripples + lily pad drift + drifting pond mist
    gl.disable(gl.BLEND);
    G.use(gl, this.picture, null, {
      ...shared,
      uPlate: this.plate,
      uMasks: this.masks,
      "uLights[0]": lights,
      "uRings[0]": rings,
      "uLilies[0]": lilies,
    });
    gl.bindVertexArray(this.empty);
    G.fill(gl);

    // Partition sprites into back (reflections + far/mid fireflies behind trunks & fox)
    // and front (near fireflies, falling leaf, and lily bloom motes in front of foreground layers).
    const { backSprites, frontSprites } = this;
    backSprites.reset();
    frontSprites.reset();
    const { leaf } = this;
    if (leaf.age >= 0) {
      const fade = Math.min(1, leaf.age, (11 - leaf.afloat) / 2);
      const spin = leaf.afloat > 0 ? leaf.seed : leaf.seed + Math.sin(leaf.age * 1.9) * 1.3;
      frontSprites.push(
        leaf.x,
        leaf.y,
        13,
        2,
        spin,
        leaf.afloat > 0 ? 0.35 : Math.cos(leaf.age * 2.6),
        fade,
        0,
        0,
        0,
        0,
        0,
      );
    }
    for (const fly of swarm.flies) {
      if (fly.light < 0.01) continue;
      const s = toPicture(...fly.p);
      const under = 505 + (1.6 + fly.p[1]) * s.scale;
      const near = s.scale / 175;
      const size = Math.max(5, 34 * near);
      const tint = fly.amber ? 1 : 0;
      const depth = near > 0.62 ? 1 : near > 0.42 ? 0.8 : 0.5;
      // Water reflections always sit on the pond behind the near trunks & fox+log.
      backSprites.push(s.x, under, size, 1, fly.seed, 0, fly.light * 0.42, tint, depth, 0, 0, 0);
      const target = depth >= 0.8 ? frontSprites : backSprites;
      target.push(s.x, s.y, size, 0, fly.seed, 0, fly.light, tint, depth, fly.v[0], 0, 0);
    }
    if (f.event >= 0) {
      for (let i = 0; i < MOTES; i += 1) {
        const [x, y, r] = LILIES[i % LILIES.length]!;
        const seed = (i * 0.618) % 1;
        const t = f.event - (i % LILIES.length) * 0.5 - 1 - seed * 2.2;
        if (t < 0 || t > 5) continue;
        const up = t * (20 + seed * 26) * (r / 20);
        const sway = Math.sin(t * 1.7 + seed * 20) * r * 0.9;
        const fade = Math.min(1, t * 2) * (1 - t / 5);
        frontSprites.push(x + sway + (seed - 0.5) * r, y - up, r * 0.45, 0, seed * 9, 0, fade * 0.8, 0.5, 1, 0, 0, 0);
      }
    }

    // Pass 1b: Back sprites (water reflections + far fireflies, occluded by foreground cutouts)
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    backSprites.upload();
    G.use(gl, this.sprite, null, { ...shared, uMasks: this.masks });
    backSprites.draw();

    // Pass 2: Near framing tree trunks (drawn OVER pond mist & far fireflies)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    G.use(gl, this.trunkProg, null, {
      ...shared,
      uLayer: this.trunkLeftTex,
      uRect: TRUNK_LEFT_RECT,
      uSide: -1.0,
      "uLights[0]": lights,
    });
    this.trunkMesh.draw();

    G.use(gl, this.trunkProg, null, {
      ...shared,
      uLayer: this.trunkRightTex,
      uRect: TRUNK_RIGHT_RECT,
      uSide: 1.0,
      "uLights[0]": lights,
    });
    this.trunkMesh.draw();

    // Pass 3: Foreground fox & mossy fallen log (drawn OVER pond mist & left trunk roots)
    G.use(gl, this.foxProg, null, {
      ...shared,
      uLayer: this.foxLogTex,
      uRect: FOX_LOG_RECT,
      uFox: [fox.breath, fox.head, fox.blink, fox.tail],
      uEars: [fox.earLeft, fox.earRight],
      "uLights[0]": lights,
    });
    this.foxMesh.draw();

    // Pass 4: Front sprites (near fireflies, falling leaf, lily bloom motes)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    frontSprites.upload();
    G.use(gl, this.sprite, null, { ...shared, uMasks: this.masks });
    frontSprites.draw();
  }
}

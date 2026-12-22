import * as G from "@tickerscape/theme-sdk/webgl";
import type { GlowPondParams } from "./index.ts";
import { Fox } from "./fox.ts";
import {
  FIELDS_FS,
  FOX_FS,
  FOX_VS,
  LIGHT_FS,
  PICTURE_FS,
  SPRITE_FS,
  SPRITE_VS,
} from "./shaders.ts";
import { STREAM_FLIES, streamAt, streamHeart } from "./stream.ts";
import { DIPPERS, dipAt, MAX_LEAVES, RINGS, Surface, type Ring } from "./surface.ts";
import { MAX_FIREFLIES, Swarm, toPicture } from "./swarm.ts";

const LIGHTS = 14;
const MOTES = 60;

/** Where the fox layer lies: x, y, width, height in the 1600x900 picture. */
const FOX_RECT = [230, 395, 415, 326.25] as const;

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
  private readonly foxTex: G.Texture;
  private readonly fields: G.Program;
  private readonly lightMap: G.Program;
  private readonly picture: G.Program;
  private fieldsTex: G.Target;
  private lightTex: G.Target;
  private readonly foxProg: G.Program;
  private readonly sprite: G.Program;
  private readonly foxMesh: G.MeshGrid;
  private readonly backSprites: G.QuadBatch;
  private readonly frontSprites: G.QuadBatch;
  private readonly empty: WebGLVertexArrayObject;
  private readonly wind = new G.WindField();
  private readonly swarm = new Swarm();
  private readonly fox = new Fox();
  private readonly surface = new Surface();
  private time = 0;
  private waterTime = 0;

  constructor(
    gl: WebGL2RenderingContext,
    pond: HTMLImageElement,
    masks: HTMLImageElement,
    fox: HTMLImageElement,
  ) {
    this.gl = gl;
    if (!gl.getExtension("EXT_color_buffer_float")) throw new Error("float targets unsupported");
    this.plate = G.createImageTexture(gl, pond, true);
    this.masks = G.createImageTexture(gl, masks, false);
    this.foxTex = G.createImageTexture(gl, fox, true);
    this.fields = G.createProgram(gl, FIELDS_FS);
    this.lightMap = G.createProgram(gl, LIGHT_FS);
    this.picture = G.createProgram(gl, PICTURE_FS);
    this.fieldsTex = G.createTarget(gl, 4, 4);
    this.lightTex = G.createTarget(gl, 4, 4);
    this.foxProg = G.createProgram(gl, FOX_FS, FOX_VS);
    this.sprite = G.createProgram(gl, SPRITE_FS, SPRITE_VS);
    this.foxMesh = new G.MeshGrid(gl, 32, 24);
    this.backSprites = new G.QuadBatch(gl, MAX_FIREFLIES * 2 + DIPPERS + STREAM_FLIES, [4, 4, 4]);
    this.frontSprites = new G.QuadBatch(
      gl,
      MAX_FIREFLIES + DIPPERS + MOTES + MAX_LEAVES + STREAM_FLIES,
      [4, 4, 4],
    );
    this.empty = gl.createVertexArray();
  }

  resize(): void {
    // The small maps follow the canvas in `fitMaps`; the rest is drawn straight to it.
  }

  private fitMaps(w: number, h: number): void {
    const { gl } = this;
    const [sw, sh] = [Math.max(4, Math.round(w / 4)), Math.max(4, Math.round(h / 4))];
    if (this.fieldsTex.w === sw && this.fieldsTex.h === sh) return;
    G.deleteTarget(gl, this.fieldsTex);
    G.deleteTarget(gl, this.lightTex);
    this.fieldsTex = G.createTarget(gl, sw, sh);
    this.lightTex = G.createTarget(gl, sw, sh);
  }

  render(f: G.LivingFrame<GlowPondParams>): void {
    const { gl, swarm, fox, surface } = this;
    const { warmth, breeze, fireflies, mist } = f.params;
    const gust = (f.event >= 0 ? 0.15 : 0) + G.surgeLevel(f.surge, 0.6, 7) * 0.2;
    const wind = this.wind.step(
      f.dt,
      { volatility: breeze, calm: f.calm, eventGust: gust },
      f.frozen,
    );
    this.waterTime += f.dt * (0.8 + wind.strength * 1.2);
    swarm.step(f.dt, fireflies, breeze);
    this.time += f.dt;
    surface.step(f.dt, breeze, f.params.ripples);
    const friend = toPicture(...swarm.friend.p);
    // The fox follows its friend, and turns to the stream while that passes.
    const heart = toPicture(...streamHeart(f.surge));
    const drawn = G.surgeLevel(f.surge, 2, 3) * 0.8;
    fox.step(f.dt, G.mix(friend.x, heart.x, drawn), G.mix(friend.y, heart.y, drawn));

    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    this.fitMaps(w, h);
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
    const rings = [
      ...surface.rings,
      ...Array<Ring>(RINGS).fill({ x: 0, y: 0, age: 99, strength: 0 }),
    ]
      .slice(0, RINGS)
      .flatMap((r) => [r.x, r.y, r.age, r.strength]);
    const lilies = LILIES.flatMap(([x, y, r], i) => [x, y, r, bloomOf(i, f.event)]);

    const shared = {
      uScale: frame.scale,
      uOffset: frame.offset,
      uTime: this.time,
      uWater: this.waterTime,
      uPhase: wind.phase,
      uWind: wind.strength * (0.6 + wind.gust * 0.8),
      uWarmth: warmth,
      uMist: mist,
    };

    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.empty);
    G.use(gl, this.fields, this.fieldsTex, shared);
    G.fill(gl);
    G.use(gl, this.lightMap, this.lightTex, { ...shared, "uLights[0]": lights });
    G.fill(gl);
    const soft = { uFields: this.fieldsTex, uLight: this.lightTex };

    G.use(gl, this.picture, null, {
      ...shared,
      ...soft,
      uPlate: this.plate,
      uMasks: this.masks,
      "uLights[0]": lights,
      "uRings[0]": rings,
      "uLilies[0]": lilies,
    });
    G.fill(gl);

    // Reflections and far fireflies go behind the fox; near ones, leaf and petals in front.
    const { backSprites, frontSprites } = this;
    backSprites.reset();
    frontSprites.reset();
    for (const d of surface.dippers) {
      const { x, up, light } = dipAt(d);
      if (light < 0.01) continue;
      const size = 9 + (d.y - 600) * 0.05;
      // It meets its own reflection at the surface.
      backSprites.push(x, d.y + up, size, 1, d.seed, 0, light * 0.4, 0, 0.8, 0, 0, 0);
      frontSprites.push(x, d.y - up, size, 0, d.seed, 0, light * 0.9, 0, 0.8, 0, 0, 0);
    }
    for (const leaf of surface.leaves) {
      const spin = leaf.afloat > 0 ? leaf.seed : leaf.seed + Math.sin(leaf.age * 1.9) * 1.3;
      const tilt = leaf.afloat > 0 ? 0.35 : Math.cos(leaf.age * 2.6);
      const strength = Surface.leafStrength(leaf);
      frontSprites.push(leaf.x, leaf.y, leaf.size, 2, spin, tilt, strength, 0, 0, 0, 0, 0);
    }
    for (const fly of swarm.flies) {
      if (fly.light < 0.01) continue;
      const s = toPicture(...fly.p);
      const under = 505 + (1.6 + fly.p[1]) * s.scale;
      const near = s.scale / 175;
      const size = Math.max(5, 34 * near);
      const tint = fly.amber ? 1 : 0;
      const depth = near > 0.62 ? 1 : near > 0.42 ? 0.8 : 0.5;
      backSprites.push(s.x, under, size, 1, fly.seed, 0, fly.light * 0.42, tint, depth, 0, 0, 0);
      const target = depth >= 0.8 ? frontSprites : backSprites;
      target.push(s.x, s.y, size, 0, fly.seed, 0, fly.light, tint, depth, fly.v[0], 0, 0);
    }
    for (const fly of streamAt(f.surge)) {
      const s = toPicture(...fly.p);
      const under = 505 + (1.6 + fly.p[1]) * s.scale;
      const size = Math.max(5, 34 * (s.scale / 175) * fly.size);
      const tint = fly.amber ? 1 : 0;
      backSprites.push(s.x, under, size, 1, fly.seed, 0, fly.light * 0.4, tint, 1, 0, 0, 0);
      frontSprites.push(s.x, s.y, size, 0, fly.seed, 0, fly.light, tint, 0.8, 0, 0, 0);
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
        frontSprites.push(
          x + sway + (seed - 0.5) * r,
          y - up,
          r * 0.45,
          0,
          seed * 9,
          0,
          fade * 0.8,
          0.5,
          1,
          0,
          0,
          0,
        );
      }
    }

    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    backSprites.upload();
    G.use(gl, this.sprite, null, { ...shared, uMasks: this.masks });
    backSprites.draw();

    gl.enable(gl.BLEND); // drawing the insects switched it off
    G.use(gl, this.foxProg, null, {
      ...shared,
      ...soft,
      uLayer: this.foxTex,
      uRect: FOX_RECT,
      uFox: [fox.breath, fox.head, fox.blink, fox.tail],
      uEars: [fox.earLeft, fox.earRight],
    });
    this.foxMesh.draw();
    gl.disable(gl.BLEND);

    frontSprites.upload();
    G.use(gl, this.sprite, null, { ...shared, uMasks: this.masks });
    frontSprites.draw();
  }
}

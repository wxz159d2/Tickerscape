// Starry Lake WebGL2 scene: multi-layer live mirrored alpine lake with shared WindField,
// foreground swaying pine & reed MeshGrid layers, real-time sky/pine/mountain/lantern
// reflection, meteors, boat buoyancy, and layered mist.
import * as G from "@tickerscape/theme-sdk/webgl";
import { WindField } from "@tickerscape/theme-sdk/webgl";
import {
  coverFit,
  PINES_LEFT_UV_BOX,
  PINES_RIGHT_UV_BOX,
  REEDS_RIGHT_UV_BOX,
  type StarryLakePlate,
} from "./plate.ts";
import { COMPOSITE_FS, PINE_FS, PINE_VS, REED_FS, REED_VS, UPPER_FS } from "./shaders.ts";
import { SkySimulation } from "./sky.ts";

export interface StarryLakeFrame {
  dt: number;
  clarity: number;
  waves: number;
  starlight: number;
  mist: number;
  calm: number;
  frozen: boolean;
  meteorShower: number;
}

export class StarryLakeScene implements G.Scene<StarryLakeFrame> {
  private readonly gl: WebGL2RenderingContext;
  private readonly plateTex: G.Texture;
  private readonly masksTex: G.Texture;
  private readonly boatTex: G.Texture;
  private readonly pinesLeftTex: G.Texture;
  private readonly pinesRightTex: G.Texture;
  private readonly reedsRightTex: G.Texture;
  private readonly upperProg: G.Program;
  private readonly pineProg: G.Program;
  private readonly compositeProg: G.Program;
  private readonly reedProg: G.Program;
  private readonly pineMesh: G.MeshGrid;
  private readonly reedMesh: G.MeshGrid;
  private readonly emptyVao: WebGLVertexArrayObject;
  private readonly plateAspect: number;
  private upperTarget: G.Target;
  private fit: { scale: [number, number]; offset: [number, number] };

  private readonly wind = new WindField();
  private readonly sky = new SkySimulation();
  private time = 0;

  constructor(gl: WebGL2RenderingContext, plate: StarryLakePlate) {
    if (!gl.getExtension("EXT_color_buffer_float")) {
      throw new Error("EXT_color_buffer_float unsupported");
    }
    this.gl = gl;
    this.plateAspect = plate.plate.naturalWidth / Math.max(1, plate.plate.naturalHeight);
    this.plateTex = G.createImageTexture(gl, plate.plate, true);
    this.masksTex = G.createImageTexture(gl, plate.masks, false);
    this.boatTex = G.createImageTexture(gl, plate.boat, true);
    this.pinesLeftTex = G.createImageTexture(gl, plate.pinesLeft, true);
    this.pinesRightTex = G.createImageTexture(gl, plate.pinesRight, true);
    this.reedsRightTex = G.createImageTexture(gl, plate.reedsRight, true);

    this.upperProg = G.createProgram(gl, UPPER_FS);
    this.pineProg = G.createProgram(gl, PINE_FS, PINE_VS);
    this.compositeProg = G.createProgram(gl, COMPOSITE_FS);
    this.reedProg = G.createProgram(gl, REED_FS, REED_VS);
    this.pineMesh = new G.MeshGrid(gl, 16, 20);
    this.reedMesh = new G.MeshGrid(gl, 16, 12);
    this.emptyVao = gl.createVertexArray();

    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    this.fit = coverFit(this.plateAspect, w / Math.max(1, h));
    this.upperTarget = this.createUpperTarget(w, h);
  }

  private createUpperTarget(w: number, h: number): G.Target {
    const uw = Math.min(1600, Math.max(640, Math.round(Math.max(w, h * this.plateAspect))));
    const uh = Math.max(360, Math.round(uw / this.plateAspect));
    return G.createTarget(this.gl, uw, uh, false);
  }

  resize(width: number, height: number): void {
    this.fit = coverFit(this.plateAspect, width / Math.max(1, height));
    G.deleteTarget(this.gl, this.upperTarget);
    this.upperTarget = this.createUpperTarget(width, height);
  }

  render(f: StarryLakeFrame): void {
    const dt = f.frozen ? 0 : f.dt;
    this.time += dt;

    const windSample = this.wind.step(
      dt,
      { volatility: f.waves, calm: f.calm, eventGust: f.meteorShower * 0.25 },
      f.frozen,
    );
    this.sky.step(dt, f.starlight, f.meteorShower);

    const { gl } = this;
    const { segments, alphas } = this.sky.packMeteors();

    // Pass 1a: Living sky, storm deck, mountains, meteors, lantern & valley mist -> upperTarget
    gl.disable(gl.BLEND);
    G.use(gl, this.upperProg, this.upperTarget, {
      uPlate: this.plateTex,
      uMasks: this.masksTex,
      uTime: this.time,
      uWind: [windSample.vx, windSample.vy],
      uWindPhase: windSample.phase,
      uClarity: f.clarity,
      uStarlight: f.starlight,
      uMist: f.mist,
      uLanternGlow: this.sky.currentLanternGlow,
    });
    const meteorLoc = this.upperProg.uniforms.get("uMeteors[0]");
    if (meteorLoc) gl.uniform4fv(meteorLoc, segments);
    const alphaLoc = this.upperProg.uniforms.get("uMeteorAlpha[0]");
    if (alphaLoc) gl.uniform1fv(alphaLoc, alphas);
    gl.bindVertexArray(this.emptyVao);
    G.fill(gl);

    // Pass 1b: Foreground swaying pines -> upperTarget (OVER storm deck & valley mist,
    // and automatically reflected live in the alpine lake in Pass 2a!)
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    G.use(gl, this.pineProg, this.upperTarget, {
      uLayer: this.pinesLeftTex,
      uUvBox: PINES_LEFT_UV_BOX,
      uWind: [windSample.vx, windSample.vy],
      uWindPhase: windSample.phase,
      uTime: this.time,
      uClarity: f.clarity,
    });
    this.pineMesh.draw();

    G.use(gl, this.pineProg, this.upperTarget, {
      uLayer: this.pinesRightTex,
      uUvBox: PINES_RIGHT_UV_BOX,
      uWind: [windSample.vx, windSample.vy],
      uWindPhase: windSample.phase,
      uTime: this.time,
      uClarity: f.clarity,
    });
    this.pineMesh.draw();

    // Boat buoyancy heave + gentle roll driven by the exact same lake swell / wind
    const swell = windSample.phase * 1.55 + this.time * 0.95;
    const waveScale = 0.45 + f.waves * 0.75;
    const boatHeave =
      (Math.sin(swell) * 0.0052 + Math.sin(swell * 1.85 + 0.9) * 0.0022) * waveScale;
    const boatRoll =
      (Math.cos(swell * 0.85 + 0.4) * 0.022 + Math.sin(swell * 1.6) * 0.009) * waveScale;

    const fr = this.sky.fishRipple;
    const fishVec: [number, number, number, number] = fr.active
      ? [
          fr.x,
          fr.y,
          0.01 + (fr.age / fr.duration) * 0.13,
          Math.sin((fr.age / fr.duration) * Math.PI) * (1 - fr.age / fr.duration),
        ]
      : [0, 0, 0, 0];

    // Pass 2a: Composite live mirrored lake reflection, glints, wake ripples, lake mist & boat
    gl.disable(gl.BLEND);
    G.use(gl, this.compositeProg, null, {
      uUpper: this.upperTarget,
      uMasks: this.masksTex,
      uBoat: this.boatTex,
      uFitScale: this.fit.scale,
      uFitOffset: this.fit.offset,
      uTime: this.time,
      uWind: [windSample.vx, windSample.vy],
      uWindPhase: windSample.phase,
      uClarity: f.clarity,
      uWaves: f.waves,
      uMist: f.mist,
      uLanternGlow: this.sky.currentLanternGlow,
      uBoatHeave: boatHeave,
      uBoatRoll: boatRoll,
    });
    const fishLoc = this.compositeProg.uniforms.get("uFishRipple");
    if (fishLoc) gl.uniform4fv(fishLoc, fishVec);
    gl.bindVertexArray(this.emptyVao);
    G.fill(gl);

    // Pass 2b: Foreground right reeds swaying over the rippling lake & low lake mist
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    G.use(gl, this.reedProg, null, {
      uLayer: this.reedsRightTex,
      uUvBox: REEDS_RIGHT_UV_BOX,
      uFitScale: this.fit.scale,
      uFitOffset: this.fit.offset,
      uWind: [windSample.vx, windSample.vy],
      uWindPhase: windSample.phase,
      uTime: this.time,
      uClarity: f.clarity,
    });
    this.reedMesh.draw();
  }
}

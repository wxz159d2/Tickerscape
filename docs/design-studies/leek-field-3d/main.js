// Study: only the sky and hills come from the plate. Soil, chives, haze, light and
// lens blur are computed with one camera, so they cannot look pasted on.
import { BLADE_VS, BLADE_FS, SOIL_VS, SOIL_FS, SKY_FS, DOF_FS, BRIGHT_FS, BLUR_FS, FINAL_FS, FULL_VS } from "./shaders.js";
import * as kit from "../study-gl.js";

const PLATE = "../../../themes/leek-field/assets/field.webp";
const query = new URLSearchParams(location.search);
const num = (k, d) => Number(query.get(k) ?? d);
const params = { growth: num("growth", 0.55), wind: num("wind", 0.3), sun: num("sun", 0.65), rain: num("rain", 0.1), cut: num("cut", 0) };
const PRESETS = {
  down: { growth: 0.12, wind: 0.6, sun: 0.12, rain: 0.8 },
  flat: { growth: 0.55, wind: 0.3, sun: 0.65, rain: 0.1 },
  up: { growth: 1, wind: 0.35, sun: 1, rain: 0 },
};
Object.assign(params, PRESETS[query.get("preset")] ?? {});

const canvas = document.querySelector("canvas");
const gl = kit.context(canvas);
const program = (vs, fs) => kit.program(gl, vs, fs);
const target = (w, h) => kit.target(gl, w, h);
const multisampled = (w, h) => kit.multisampled(gl, w, h);
const use = (p, dst, values) => kit.use(gl, T, p, dst, values);

let rngState = 7;
const rnd = () => {
  rngState = (rngState * 1664525 + 1013904223) >>> 0;
  return rngState / 4294967296;
};

// Rows run towards the sun, so they share its vanishing point.
const ROW = 0.44;
const ROW_DIR = -0.27 * (16 / 9) / 1.9;
// Nearer rings have more, thinner leaves; farther rings fewer, wider ones.
const RINGS = [
  { z0: 0.75, z1: 5.5, step: 0.15, leaves: 34, width: 1 },
  { z0: 5.5, z1: 15, step: 0.19, leaves: 14, width: 1.5 },
  { z0: 15, z1: 40, step: 0.3, leaves: 5, width: 2.8 },
];

function buildLeaves() {
  const out = [];
  for (const r of RINGS) {
    for (let z = r.z0; z < r.z1; z += r.step) {
      const reach = z * 1.5 + 0.6; // wide enough for 21:9
      const u0 = Math.ceil((-reach - ROW_DIR * z) / ROW);
      const u1 = Math.floor((reach - ROW_DIR * z) / ROW);
      for (let u = u0; u <= u1; u += 1) {
        const cz = z + (rnd() - 0.5) * r.step * 0.8;
        const cx = u * ROW + ROW_DIR * cz + (rnd() - 0.5) * 0.07;
        const vigour = 0.72 + rnd() * 0.4;
        for (let i = 0; i < r.leaves; i += 1) {
          const a = rnd() * Math.PI * 2;
          const d = Math.sqrt(rnd()) * 0.036;
          out.push(
            cx + Math.cos(a) * d, cz + Math.sin(a) * d, a + (rnd() - 0.5) * 1.2, vigour * (0.55 + rnd() * 0.5),
            0.12 + rnd() * rnd() * 0.95, (0.0022 + rnd() * 0.0016) * r.width, rnd(), rnd(),
          );
        }
      }
    }
  }
  return new Float32Array(out);
}

const SEG = 7;
const leaves = buildLeaves();
const leafCount = leaves.length / 8;
const leafVao = gl.createVertexArray();
gl.bindVertexArray(leafVao);
gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
gl.bufferData(gl.ARRAY_BUFFER, leaves, gl.STATIC_DRAW);
for (const i of [0, 1]) {
  gl.enableVertexAttribArray(i);
  gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16);
  gl.vertexAttribDivisor(i, 1);
}
const emptyVao = gl.createVertexArray();

const P = {
  leaf: program(BLADE_VS, BLADE_FS), soil: program(SOIL_VS, SOIL_FS), sky: program(FULL_VS, SKY_FS),
  dof: program(FULL_VS, DOF_FS), bright: program(FULL_VS, BRIGHT_FS), blur: program(FULL_VS, BLUR_FS), final: program(FULL_VS, FINAL_FS),
};

let T = null;
function setup() {
  const w = num("w", Math.round(innerWidth * devicePixelRatio));
  const h = num("h", Math.round(innerHeight * devicePixelRatio));
  if (T && T.w === w && T.h === h) return;
  canvas.width = w;
  canvas.height = h;
  const q = [w >> 2, h >> 2];
  T = { w, h, ms: multisampled(w, h), scene: target(w, h), dof: target(w, h), b1: target(...q), b2: target(...q) };
}

const full = () => {
  gl.bindVertexArray(emptyVao);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
};

const { tex: plate, aspect: pa } = await kit.texture(gl, PLATE);

const GRID = [160, 140];
function draw(time) {
  setup();
  const aspect = T.w / T.h;
  const u = {
    uPlate: plate, uFit: aspect > pa ? [1, pa / aspect] : [aspect / pa, 1], uAspect: aspect, uTime: time, uRes: [T.w, T.h],
    uGrowth: params.growth, uWind: params.wind, uSun: params.sun, uRain: params.rain, uCut: params.cut, uGrid: GRID, uRow: [ROW, ROW_DIR],
  };
  use(P.sky, T.ms, u);
  gl.clear(gl.DEPTH_BUFFER_BIT);
  gl.disable(gl.DEPTH_TEST);
  full();
  gl.enable(gl.DEPTH_TEST);
  use(P.soil, T.ms, u);
  gl.drawArrays(gl.TRIANGLES, 0, GRID[0] * GRID[1] * 6);
  use(P.leaf, T.ms, u);
  gl.bindVertexArray(leafVao);
  gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (SEG + 1) * 2, leafCount);
  gl.disable(gl.DEPTH_TEST);

  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, T.ms.fb);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, T.scene.fb);
  gl.blitFramebuffer(0, 0, T.w, T.h, 0, 0, T.w, T.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  use(P.dof, T.dof, { uTex: T.scene.tex, uRes: [T.w, T.h] });
  full();
  use(P.bright, T.b1, { uTex: T.dof.tex });
  full();
  for (const s of [1, 2.5, 5]) {
    use(P.blur, T.b2, { uTex: T.b1.tex, uStep: [s / T.b1.w, 0] });
    full();
    use(P.blur, T.b1, { uTex: T.b2.tex, uStep: [0, s / T.b1.h] });
    full();
  }
  use(P.final, null, { uTex: T.dof.tex, uBloom: T.b1.tex, uTime: time, uSun: params.sun, uRain: params.rain, uRes: [T.w, T.h] });
  full();
}

const form = document.querySelector("form");
form.hidden = query.has("clean");
for (const k of Object.keys(params)) {
  const input = Object.assign(document.createElement("input"), { type: "range", min: 0, max: 1, step: 0.01, value: params[k] });
  input.oninput = () => (params[k] = Number(input.value));
  form.append(k, input);
}
addEventListener("keydown", (e) => {
  if (e.key === "h") form.hidden = !form.hidden;
});

window.study = {
  params, PRESETS, leafCount, draw,
  // GPU time of one frame, forced by reading back a pixel.
  bench(n = 60) {
    const px = new Uint8Array(4);
    const t0 = performance.now();
    for (let i = 0; i < n; i += 1) draw(i / 30);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return (performance.now() - t0) / n;
  },
};
if (query.has("t")) draw(num("t", 0));
else {
  const loop = (ms) => {
    draw(ms / 1000);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
document.title = "ready";

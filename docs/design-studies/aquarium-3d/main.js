// Study: the reef picture gets a distance for every pixel. Fish are solid bodies
// measured in metres, lit from above and dyed by the water between them and the lens.
import * as S from "./shaders.js";
import * as kit from "../study-gl.js";

const query = new URLSearchParams(location.search);
const num = (k, d) => Number(query.get(k) ?? d);
const params = { activity: 0.45, light: 0.55, clarity: 0.7, bubbles: 0.35, feed: 0 };
const PRESETS = {
  down: { activity: 0.75, light: 0.08, clarity: 0.25, bubbles: 0.1, feed: 0 },
  flat: { activity: 0.45, light: 0.55, clarity: 0.7, bubbles: 0.35, feed: 0 },
  up: { activity: 0.5, light: 1, clarity: 1, bubbles: 0.8, feed: 0 },
};
Object.assign(params, PRESETS[query.get("preset")] ?? {});

const canvas = document.querySelector("canvas");
const gl = kit.context(canvas);
const full = [S.REEF_FS, S.LENS_FS, S.BRIGHT_FS, S.BLUR_FS, S.FINAL_FS].map((fs) => kit.program(gl, S.FULL_VS, fs));
const [reefP, lensP, brightP, blurP, finalP] = full;
const fishP = kit.program(gl, S.FISH_VS, S.FISH_FS);
const dustP = kit.program(gl, S.DUST_VS, S.DUST_FS);

const ART = "../wallpaper-art/final/g3/", THEME = "../../../themes/aquarium/assets/";
const [plate, far, mid, near, fa, fb, fc] = await Promise.all(
  [`${THEME}reef.webp`, `${ART}10-far.webp`, `${ART}20-mid.webp`, `${ART}40-near.webp`, `${THEME}fish-a.webp`, `${THEME}fish-b.webp`, `${THEME}fish-c.webp`].map((u) => kit.texture(gl, u)),
);

let state = 11;
const rnd = () => (state = (state * 1664525 + 1013904223) >>> 0) / 4294967296;
const spread = (r) => (rnd() + rnd() - 1) * r;

// Real sizes. Fusiliers travel as one school; the two small species live above a coral head.
const GROUPS = [
  { n: 70, kind: 0, size: 0.27, ratio: 1 / fa.aspect, speed: 0.85, home: [0, 0.75, 7], box: [2.3, 0.42, 1.6], roam: true },
  { n: 85, kind: 1, size: 0.1, ratio: 1 / fb.aspect, speed: 0.22, home: [1.75, 0.25, 4.7], box: [0.95, 0.42, 0.9] },
  { n: 60, kind: 2, size: 0.115, ratio: 1 / fc.aspect, speed: 0.26, home: [-1.75, 0.02, 4.9], box: [1.0, 0.4, 0.9] },
];
const fish = GROUPS.flatMap((g) =>
  Array.from({ length: g.n }, () => ({
    g, p: g.home.map((h, i) => h + spread(g.box[i])), v: [g.speed * (g.roam ? 1 : rnd() - 0.5), 0, spread(0.3) * g.speed],
    d: [1, 0, 0], off: g.box.map(spread), len: g.size * (0.78 + rnd() * 0.4), phase: rnd() * 6.28, seed: rnd() * 100, tint: 0.85 + rnd() * 0.25,
  })),
);

function centre(g, t) {
  if (!g.roam) return g.home;
  const a = t * 0.085 + 1.2; // a slow loop through the water, towards the lens and away again
  return [Math.sin(a) * 2.7, 0.62 + Math.sin(a * 1.7) * 0.25, 6.1 + Math.cos(a) * 2.6];
}

function step(dt, t) {
  for (const f of fish) {
    const { g } = f;
    const c = centre(g, t);
    const hurry = 0.6 + params.activity * 1.1;
    const acc = [0, 0, 0];
    for (let i = 0; i < 3; i += 1) {
      const wander = Math.sin(t * (0.35 + (f.seed % 1) * 0.5) + f.seed * (i + 1)) * g.box[i] * 0.45;
      acc[i] += (c[i] + f.off[i] + wander - f.p[i]) * (g.roam ? 0.9 : 1.3);
    }
    let n = 0;
    const mean = [0, 0, 0];
    for (const o of fish) {
      if (o === f || o.g !== g) continue;
      const dx = f.p[0] - o.p[0], dy = f.p[1] - o.p[1], dz = f.p[2] - o.p[2];
      const d2 = dx * dx + dy * dy + dz * dz, r = g.size * 3.2;
      if (d2 > r * r || d2 < 1e-8) continue;
      n += 1;
      for (let i = 0; i < 3; i += 1) mean[i] += o.v[i];
      const gap = g.size * 1.25;
      if (d2 < gap * gap) {
        const k = (gap / Math.sqrt(d2) - 1) * 2.2;
        acc[0] += dx * k; acc[1] += dy * k; acc[2] += dz * k;
      }
    }
    if (n) for (let i = 0; i < 3; i += 1) acc[i] += (mean[i] / n - f.v[i]) * (g.roam ? 2.4 : 0.7);
    acc[1] += params.feed * 0.5;
    for (let i = 0; i < 3; i += 1) f.v[i] += acc[i] * dt;
    f.v[1] *= 1 - 1.4 * dt;
    const s = Math.hypot(...f.v), max = g.speed * hurry * 1.5, min = g.speed * hurry * 0.45;
    const k = s > max ? max / s : s < min ? min / Math.max(s, 1e-4) : 1;
    for (let i = 0; i < 3; i += 1) {
      f.v[i] *= k;
      f.p[i] += f.v[i] * dt;
    }
    f.p[2] = Math.max(1.7, f.p[2]);
    // The body turns towards its path; it never flips.
    const turn = 1 - Math.exp(-dt * 3.5), now = Math.hypot(...f.v) || 1;
    for (let i = 0; i < 3; i += 1) f.d[i] += (f.v[i] / now * (i === 1 ? 0.45 : 1) - f.d[i]) * turn;
    f.phase += dt * (3.5 + (now / f.len) * 2.6);
  }
}

const NU = 22, NV = 12, grid = [], index = [];
for (const s of [-1, 1]) {
  const base = grid.length / 3;
  for (let j = 0; j <= NV; j += 1) for (let i = 0; i <= NU; i += 1) grid.push(i / NU, (j / NV) * 2 - 1, s);
  for (let j = 0; j < NV; j += 1) for (let i = 0; i < NU; i += 1) {
    const a = base + j * (NU + 1) + i, b = a + NU + 1;
    index.push(a, a + 1, b, b, a + 1, b + 1);
  }
}
const fishVao = gl.createVertexArray();
gl.bindVertexArray(fishVao);
gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(grid), gl.STATIC_DRAW);
gl.enableVertexAttribArray(0);
gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(index), gl.STATIC_DRAW);
const fishData = new Float32Array(fish.length * 12), fishBuf = gl.createBuffer();
gl.bindBuffer(gl.ARRAY_BUFFER, fishBuf);
gl.bufferData(gl.ARRAY_BUFFER, fishData.byteLength, gl.DYNAMIC_DRAW);
for (const i of [0, 1, 2]) {
  gl.enableVertexAttribArray(i + 1);
  gl.vertexAttribPointer(i + 1, 4, gl.FLOAT, false, 48, i * 16);
  gl.vertexAttribDivisor(i + 1, 1);
}

// Specks drift everywhere; bubbles leave three cracks in the reef in short bursts.
const SPECKS = 420, BUBBLES = 90, FLAKES = 60, dustCount = SPECKS + BUBBLES + FLAKES;
const VENTS = [[-1.1, -0.75, 4.2], [1.35, -0.8, 3.6], [0.35, -1.1, 6.5]];
const specks = Array.from({ length: dustCount }, () => [rnd(), rnd(), rnd(), rnd()]);
const dust = new Float32Array(dustCount * 6), dustBuf = gl.createBuffer(), dustVao = gl.createVertexArray();
gl.bindVertexArray(dustVao);
gl.bindBuffer(gl.ARRAY_BUFFER, dustBuf);
gl.bufferData(gl.ARRAY_BUFFER, dust.byteLength, gl.DYNAMIC_DRAW);
for (const [i, size, at] of [[0, 4, 0], [1, 2, 16]]) {
  gl.enableVertexAttribArray(i);
  gl.vertexAttribPointer(i, size, gl.FLOAT, false, 24, at);
  gl.vertexAttribDivisor(i, 1);
}
const wrap = (v) => v - Math.floor(v);
function moveDust(t) {
  specks.forEach(([a, b, c, d], i) => {
    let x, y, z, r, kind = 0;
    if (i < SPECKS) {
      z = 0.9 + c * c * 9;
      x = (wrap(a + t * 0.006 + 0.01 * Math.sin(t * 0.3 + d * 9)) * 2 - 1) * z * 1.0;
      y = (wrap(b - t * 0.004 + 0.006 * Math.sin(t * 0.5 + a * 9)) * 1.3 - 0.75) * z * 0.6;
      r = 0.0008 + d * 0.0016;
    } else if (i < SPECKS + BUBBLES) {
      const v = VENTS[i % 3], life = wrap(t * 0.11 + a * 0.22 + (i % 3) * 0.31), h = life * 4.2;
      [x, y, z] = [v[0] + Math.sin(h * 5 + b * 6) * 0.03 * (1 + h) + (c - 0.5) * 0.12 * h, v[1] + h * (0.85 + d * 0.3), v[2]];
      r = (0.003 + d * d * 0.010) * (1 + h * 0.12) * (b < params.bubbles ? 1 : 0);
      kind = 1;
    } else {
      [x, y, z] = [(a * 2 - 1) * 1.8, 1.5 - wrap(b + t * 0.05) * 1.4, 3.5 + c * 2.5];
      r = 0.005;
      kind = 2;
    }
    dust.set([x, y, z, r, kind, d], i * 6);
  });
}

let T = null;
function setup() {
  const w = num("w", Math.round(innerWidth * devicePixelRatio)), h = num("h", Math.round(innerHeight * devicePixelRatio));
  if (T && T.w === w && T.h === h) return;
  canvas.width = w;
  canvas.height = h;
  const q = [w >> 2, h >> 2];
  T = { w, h, ms: kit.multisampled(gl, w, h), scene: kit.target(gl, w, h), lens: kit.target(gl, w, h), b1: kit.target(gl, ...q), b2: kit.target(gl, ...q) };
}
const empty = gl.createVertexArray();
const use = (p, dst, v) => kit.use(gl, T, p, dst, v);
const fill = () => {
  gl.bindVertexArray(empty);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
};

let clock = 0;
function advance(dt) {
  for (let left = dt; left > 1e-6; left -= 1 / 30) step(Math.min(left, 1 / 30), (clock += Math.min(left, 1 / 30)));
}
function draw() {
  setup();
  const aspect = T.w / T.h, pa = plate.aspect;
  const u = {
    uPlate: plate.tex, uFar: far.tex, uMid: mid.tex, uNear: near.tex, uA: fa.tex, uB: fb.tex, uC: fc.tex,
    uFit: aspect > pa ? [1, pa / aspect] : [aspect / pa, 1], uAspect: aspect, uRes: [T.w, T.h], uTime: clock,
    uActivity: params.activity, uLight: params.light, uClarity: params.clarity, uFeed: params.feed,
  };
  use(reefP, T.ms, u);
  gl.clear(gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.ALWAYS);
  fill();
  gl.depthFunc(gl.LESS);
  fish.forEach((f, i) => fishData.set([...f.p, f.len, ...f.d, f.phase, f.g.kind, f.g.ratio, 1, f.tint], i * 12));
  gl.bindBuffer(gl.ARRAY_BUFFER, fishBuf);
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, fishData);
  use(fishP, T.ms, u);
  gl.bindVertexArray(fishVao);
  gl.drawElementsInstanced(gl.TRIANGLES, index.length, gl.UNSIGNED_SHORT, 0, fish.length);
  gl.disable(gl.DEPTH_TEST);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, T.ms.fb);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, T.scene.fb);
  gl.blitFramebuffer(0, 0, T.w, T.h, 0, 0, T.w, T.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);

  use(lensP, T.lens, { ...u, uTex: T.scene.tex });
  fill();
  moveDust(clock);
  gl.bindBuffer(gl.ARRAY_BUFFER, dustBuf);
  gl.bufferSubData(gl.ARRAY_BUFFER, 0, dust);
  use(dustP, T.lens, { ...u, uScene: T.scene.tex });
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.bindVertexArray(dustVao);
  gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, dustCount);
  gl.disable(gl.BLEND);

  use(brightP, T.b1, { uTex: T.lens.tex });
  fill();
  for (const s of [1, 2.5, 5]) {
    use(blurP, T.b2, { uTex: T.b1.tex, uStep: [s / T.b1.w, 0] });
    fill();
    use(blurP, T.b1, { uTex: T.b2.tex, uStep: [0, s / T.b1.h] });
    fill();
  }
  use(finalP, null, { uTex: T.lens.tex, uBloom: T.b1.tex, uTime: clock });
  fill();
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
advance(num("t", 6));
window.study = {
  params, PRESETS, fishCount: fish.length, advance, draw,
  bench(n = 100) {
    const t0 = performance.now();
    for (let i = 0; i < n; i += 1) {
      advance(1 / 30);
      draw();
    }
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    return (performance.now() - t0) / n;
  },
};
let last = 0;
const loop = (ms) => {
  advance(Math.min(0.1, (ms - last) / 1000));
  last = ms;
  draw();
  requestAnimationFrame(loop);
};
if (query.has("t")) draw();
else requestAnimationFrame(loop);
document.title = "ready";

// Study A: a rainy night street seen through a wet window.
// The city is drawn twice, sharp and out of focus; drops refract the sharp one.
const NOISE = `
float hash(float n) { return fract(sin(n * 91.345) * 47453.5453); }
float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash2(i), hash2(i+vec2(1,0)), f.x), mix(hash2(i+vec2(0,1)), hash2(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }`;

const SKYLINE_FS = `#version 300 es
precision highp float; in vec2 uv; out vec4 o;
uniform sampler2D heights; uniform vec3 top, glow, haze; uniform vec2 vp; uniform float time, aspect;
${NOISE}
void main() {
  vec2 p = uv;
  float up = (p.y - vp.y) / (1.0 - vp.y);
  float cloud = fbm(vec2(p.x * aspect * 2.0 + time * 0.01, p.y * 5.0)) - 0.5;
  vec3 c = mix(glow, top, smoothstep(-0.05, 0.75, up + cloud * 0.5));
  c += glow * 0.9 * exp(-length((p - vp) * vec2(aspect * 0.8, 2.2)) * 3.2);
  float n[3] = float[3](34.0, 20.0, 11.0);
  for (int l = 0; l < 3; l++) {
    float i = floor(p.x * n[l]);
    vec2 shape = texelFetch(heights, ivec2(int(i), l), 0).rg;
    float h = shape.r - (abs(fract(p.x * n[l]) - 0.5) > 0.3 ? shape.g : 0.0);  // stepped roof
    float depth = float(l) / 2.0;
    if (p.y < h && p.y > vp.y - 0.06 - depth * 0.1) {
      float fade = 1.0 - smoothstep(vp.y, h + 0.05, p.y);
      vec3 wall = mix(haze * 1.3, vec3(0.005, 0.007, 0.012), 0.1 + depth * 0.8);
      wall *= 0.75 + 0.5 * hash(i + float(l) * 50.0);
      c = wall + glow * fade * mix(0.4, 0.08, depth);
    }
  }
  float ground = vp.y - 0.05;
  {
    float d = max(0.0, ground - p.y) / ground;
    vec3 road = mix(glow * 0.32, vec3(0.008, 0.01, 0.016), smoothstep(0.0, 0.7, d));
    road *= 0.5 + fbm(vec2((p.x - vp.x) / (d + 0.08) * 1.6, 2.0 / (d + 0.1)));
    c = mix(c, road, smoothstep(ground + 0.012, ground - 0.05, p.y));
    // Street haze hides the line where the buildings meet the road.
    float mist = exp(-abs(p.y - ground - 0.02) * 22.0);
    c += (haze * 0.8 + vec3(0.07, 0.036, 0.014) * (0.4 + fbm(vec2(p.x * 14.0, 3.0)))) * mist;
  }
  o = vec4(c, 1.0);
}`;

const LIGHT_VS = `#version 300 es
layout(location=0) in vec3 a; layout(location=1) in vec3 col; layout(location=2) in vec3 b;
uniform float aspect, focus, lit, time; uniform vec3 tint; out vec2 q; out vec3 c; flat out float kind;
void main() {
  q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0; kind = b.z;
  float on = smoothstep(-0.12, 0.06, lit - b.y);
  float size = a.z / 1080.0;
  vec2 s = vec2(size);
  if (kind > 0.5) s = vec2(size * 0.8, size * 3.6);        // wet road streak
  else s = mix(vec2(max(size * 0.16, 0.0022)), s, focus);  // sharp point -> bokeh disc
  float tw = 0.94 + 0.06 * sin(time * (1.0 + b.y * 3.0) + b.y * 90.0);
  float density = kind > 0.5 ? 1.0 : mix(5.0, 1.0, focus);
  c = col * mix(vec3(1.0), tint, 0.55) * b.x * on * tw * density;
  gl_Position = vec4((a.xy + q * s / vec2(aspect, 1.0)) * 2.0 - 1.0, 0.0, 1.0);
}`;
const LIGHT_FS = `#version 300 es
precision highp float; in vec2 q; in vec3 c; flat in float kind; out vec4 o; uniform float focus;
void main() {
  float d = length(q), m;
  if (kind > 0.5) m = exp(-q.x * q.x * 5.0) * pow(max(0.0, 1.0 - abs(q.y)), 1.6) * 0.5;
  else m = smoothstep(1.0, 0.82, d) * mix(1.0, 0.7 + 0.4 * pow(d, 4.0), focus);
  o = vec4(c * m, 0.0);
}`;

const COPY_FS = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D src; uniform float lod;
void main() {
  if (lod <= 0.0) { o = texture(src, uv); return; }
  vec2 px = exp2(lod) / vec2(textureSize(src, 0)); vec3 s = vec3(0.0); float w = 0.0;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    float k = exp(-float(x*x + y*y) * 0.35);
    s += textureLod(src, uv + vec2(x, y) * px * 0.8, lod).rgb * k; w += k;
  }
  o = vec4(s / w, 1.0);
}`;

// A painted or generated plate instead of the procedural city.
const PLATE_FS = `#version 300 es
precision highp float; in vec2 uv; out vec4 o;
uniform sampler2D plate; uniform vec2 fit; uniform vec3 tint; uniform float lit, change;
${NOISE}
float lum(vec3 c) { return dot(c, vec3(0.3, 0.55, 0.15)); }
void main() {
  vec2 p = (uv - 0.5) * fit + 0.5;
  vec3 c = texture(plate, p).rgb;
  float l = lum(c), around = lum(textureLod(plate, p, 5.0).rgb);
  float lamp = smoothstep(0.04, 0.3, l - around);               // small things brighter than their surroundings
  float on = smoothstep(-0.12, 0.06, lit - hash2(floor(p * vec2(96.0, 60.0))));
  c *= mix(1.0, mix(0.12, 1.0 + 9.0 * l * l, on), lamp);        // switch lamps, then restore their range
  c = mix(vec3(lum(c)), c, mix(0.6, 1.12, change));             // falling markets lose colour
  o = vec4(c * mix(vec3(1.0), tint, 0.75) * mix(0.62, 1.12, change), 1.0);
}`;
// Round-aperture blur: every bright point opens into a disc.
const BOKEH_FS = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D src; uniform float aspect, radius;
void main() {
  vec3 s = vec3(0.0); float w = 0.0;
  for (int i = 0; i < 96; i++) {
    float r = sqrt((float(i) + 0.5) / 96.0), a = float(i) * 2.39996;
    vec3 c = textureLod(src, uv + vec2(cos(a) / aspect, sin(a)) * r * radius, 1.8).rgb;
    float k = (1.0 + 2.5 * min(4.0, max(c.r, max(c.g, c.b)))) * (0.75 + 0.35 * r * r);
    s += c * k; w += k;
  }
  o = vec4(s / w, 1.0);
}`;

const DROP_VS = `#version 300 es
layout(location=0) in vec4 a; layout(location=1) in float b; uniform float aspect, grow; out vec2 q; out float seed, big;
void main() {
  q = (vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0) * 1.15; seed = b; big = smoothstep(0.004, 0.013, a.z);
  vec2 s = vec2(a.z, a.z * a.w) * grow;
  gl_Position = vec4(((a.xy + q * s) / vec2(aspect, 1.0)) * 2.0 - 1.0, 0.0, 1.0);
}`;
const DROP_FS = `#version 300 es
precision highp float; in vec2 q; in float seed, big; out vec4 o; uniform float mode;
void main() {
  vec2 p = q;
  p.x *= 1.0 + 0.34 * big * smoothstep(-0.4, 1.0, p.y);  // narrow top, heavy bottom
  float a = atan(p.y, p.x);
  float d = length(p) * (1.0 + 0.07 * sin(a * 2.0 + seed * 40.0) + 0.05 * sin(a * 3.0 + seed * 91.0));
  float m = 1.0 - smoothstep(0.88, 1.0, d);
  if (m <= 0.0) discard;
  if (mode > 0.5) { o = vec4(1.0, 0.0, 0.0, m); return; }
  o = vec4(p * (0.35 + 0.65 * d * d), sqrt(max(0.0, 1.0 - d * d)), m);
}`;
const FADE_FS = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D src; uniform float keep;
void main() { o = vec4(max(0.0, texture(src, uv).r * keep - 0.0004), 0.0, 0.0, 1.0); }`;

const GLASS_FS = `#version 300 es
precision highp float; in vec2 uv; out vec4 o;
uniform sampler2D sharp, blurred, water, wipe; uniform float aspect, time, mist; uniform vec3 hazeCol;
${NOISE}
vec3 film(vec3 x) { x *= 0.92; return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
void main() {
  vec3 soft = textureLod(blurred, uv, 4.5).rgb;
  float clear = smoothstep(0.04, 0.6, texture(wipe, uv).r);
  float veil = mist * (0.55 + 0.6 * fbm(uv * vec2(aspect, 1.0) * 3.0)) * (1.0 - clear);
  veil *= 0.75 + 0.5 * (1.0 - uv.y);
  vec3 c = mix(texture(blurred, uv).rgb, soft * 0.85 + hazeCol * 0.22, clamp(veil, 0.0, 0.85));
  c += textureLod(blurred, uv, 6.0).rgb * 0.16;
  c *= 1.0 - 0.22 * texture(water, uv + vec2(-0.0012 / aspect, 0.0026)).a;  // contact shadow
  vec4 w = texture(water, uv);
  if (w.a > 0.003) {
    vec2 n = w.xy / w.a; float rim = 1.0 - w.z / w.a;
    vec2 look = clamp(uv - n * vec2(0.22 / aspect, 0.34), 0.01, 0.99);  // the lens flips the scene
    vec3 inside = (textureLod(sharp, look, 1.6).rgb + textureLod(sharp, look, 3.6).rgb) * 0.75;
    inside *= mix(1.15, 0.22, smoothstep(0.45, 1.0, rim));
    inside += soft * 0.75 * smoothstep(0.1, -0.85, n.y) * smoothstep(0.2, 0.75, rim);
    inside += (soft * 1.6 + 0.16) * smoothstep(0.20, 0.05, length(n - vec2(-0.2, 0.26)));
    c = mix(c, inside, w.a);
  }
  vec2 v = uv - 0.5;
  c *= 1.0 - dot(v, v) * 0.85;
  c = pow(film(c), vec3(1.0 / 2.2));
  c += (hash2(gl_FragCoord.xy + fract(time) * 61.0) - 0.5) * 0.018;
  o = vec4(c, 1.0);
}`;

function createRainWindow(gl, image) {
  const W = gl.canvas.width, H = gl.canvas.height, A = W / H;
  const VP = [0.56, 0.36]; // vanishing point of the street, origin bottom left
  let GROUND = VP[1] - 0.05;
  let traffic = !image; // a plate gets cars once its vanishing point is known
  const r = rng(7);
  const pick = (a) => a[Math.floor(r() * a.length)];

  const skyline = program(gl, QUAD_VS, SKYLINE_FS);
  const copy = program(gl, QUAD_VS, COPY_FS);
  const lightProg = program(gl, LIGHT_VS, LIGHT_FS);
  const dropProg = program(gl, DROP_VS, DROP_FS);
  const fadeProg = program(gl, QUAD_VS, FADE_FS);
  const glass = program(gl, QUAD_VS, GLASS_FS);

  // --- City: the same heights drive the silhouettes and the window lights ---
  const layers = [
    { n: 34, base: 0.1, rise: 0.22, jitter: 0.16, seed: 3, cols: 5, row: 0.014, odds: 0.4, size: 4.5, power: 0.6 },
    { n: 20, base: 0.12, rise: 0.5, jitter: 0.2, seed: 17, cols: 7, row: 0.02, odds: 0.36, size: 8, power: 0.5 },
    { n: 11, base: -0.06, rise: 1.15, jitter: 0.22, seed: 31, cols: 10, row: 0.03, odds: 0.3, size: 14, power: 0.34 },
  ];
  for (const L of layers) {
    const rr = rng(L.seed);
    L.tops = Array.from({ length: L.n }, (_, i) =>
      VP[1] + L.base + L.rise * Math.pow(Math.abs((i + 0.5) / L.n - VP[0]), 0.85) + (rr() - 0.5) * L.jitter);
  }
  const heights = { tex: gl.createTexture() };
  const heightData = new Float32Array(64 * 3 * 4);
  layers.forEach((L, l) => {
    L.steps = L.tops.map((_, i) => ((i * 7 + l * 3) % 5 < 3 ? 0.02 + 0.015 * ((i * 5) % 4) : 0));
    L.tops.forEach((h, i) => heightData.set([h, L.steps[i]], (l * 64 + i) * 4));
  });
  gl.bindTexture(gl.TEXTURE_2D, heights.tex);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, 64, 3);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 64, 3, gl.RGBA, gl.FLOAT, heightData);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

  // Light: x, y, size, r, g, b, power, order (which ones stay lit), kind (1 = reflection).
  const WARM = [[1, 0.72, 0.38], [1, 0.84, 0.6], [1, 0.6, 0.28], [0.75, 0.88, 1]];
  const NEON = [[1, 0.22, 0.42], [0.15, 0.85, 1], [0.65, 0.35, 1], [0.2, 1, 0.65]];
  const lights = [];
  layers.forEach((L, l) => {
    for (let i = 0; i < L.n; i++) {
      const top = Math.min(L.tops[i], 1.02), bottom = VP[1] - 0.025 + r() * 0.03;
      const rows = Math.max(1, Math.floor((top - bottom) / L.row));
      const tint = pick(WARM);
      for (let a = 0; a < L.cols; a++) for (let b = 0; b < rows; b++) {
        if (r() > L.odds) continue;
        const col = (a + 0.7) / (L.cols + 0.4), x = (i + col) / L.n, y = bottom + (b + 0.5) * ((top - bottom) / rows);
        if (Math.abs(col - 0.5) > 0.28 && y > L.tops[i] - L.steps[i] - 0.008) continue;
        lights.push([x, y, L.size * mix(0.8, 1.15, r()), ...(r() < 0.75 ? tint : pick(WARM)), L.power * mix(0.3, 1.3, r() * r()), r(), 0]);
      }
      if (l > 0 && r() < 0.3) { // vertical neon sign
        const c = pick(NEON), x = (i + 0.15 + r() * 0.7) / L.n, y0 = VP[1] + 0.03 + r() * 0.16, n = 8 + Math.floor(r() * 14), on = r() * 0.6;
        for (let k = 0; k < n; k++) lights.push([x, y0 + k * 0.009, 7 + l * 4, ...c.map((v) => v * 0.8 + 0.06), 0.3, on, 0]);
      }
    }
  });
  for (let k = 0; k < 15; k++) { // street lamps in perspective
    const z = Math.pow((k + r() * 0.35) / 15, 1.9);
    for (const side of [-1, 1]) lights.push([VP[0] + side * mix(0.018, 0.62, z), VP[1] + mix(0.006, 0.3, z), mix(5, 30, z), 1, 0.66, 0.32, mix(1.5, 1.1, z), 0, 0]);
  }
  const CARS = 64;
  const cars = Array.from({ length: CARS }, (_, i) => ({ z: r(), away: i % 2 === 0, lane: mix(0.1, 0.4, r()), speed: mix(0.7, 1.3, r()), order: i / CARS }));
  const lightBuf = instances(gl, (lights.length + CARS * 2) * 2, [3, 3, 3]);

  function fillLights(t, energy) {
    let n = 0;
    const put = (...v) => lightBuf.data.set(v, n++ * lightBuf.stride);
    if (!image) for (const l of lights) {
      put(...l);
      if (l[2] > 11 && l[1] < VP[1] + 0.3) put(l[0], GROUND - (l[1] - GROUND) * 0.75, Math.max(l[2] * 1.4, 16), l[3], l[4], l[5], l[6] * 0.2, l[7], 1);
    }
    if (traffic) for (const c of cars) {
      const z = (c.z + t * 0.022 * c.speed * mix(0.5, 3.2, energy)) % 1;
      const fade = c.order < mix(0.25, 1, energy) ? Math.min(1, Math.min(z, 1 - z) * 9) : 0;
      if (fade <= 0) continue;
      const near = Math.pow(c.away ? 1 - z : z, 2.4);
      const x = VP[0] + (c.away ? 1 : -1) * mix(0.004, c.lane * 1.25, near), y = mix(GROUND + 0.012, -0.02, near);
      const col = c.away ? [1, 0.13, 0.07] : [1, 0.9, 0.72];
      for (const e of [-1, 1]) {
        const s = mix(4, 34, near), px = x + e * mix(0.0015, 0.034, near);
        put(px, y, s, ...col, fade * mix(1.3, 0.55, near), 0, 0);
        put(px, y - mix(0.015, 0.2, near), s * 1.3, ...col, fade * 0.5, 0, 1);
      }
    }
    lightBuf.upload(n);
    return n;
  }

  const cw = Math.round(W * 0.75), ch = Math.round(H * 0.75);
  const [base, sharp, blurred, soft] = [0, 1, 2, 3].map(() => target(gl, cw, ch, { mips: true }));

  let plate, plateKey = "";
  if (image) {
    plate = { tex: gl.createTexture() };
    gl.bindTexture(gl.TEXTURE_2D, plate.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  const plateProg = image && program(gl, QUAD_VS, PLATE_FS);
  const bokeh = image && program(gl, QUAD_VS, BOKEH_FS);

  function drawPlate(change, breadth, tint) {
    const key = [change, breadth].map((v) => v.toFixed(3)).join();
    if (key === plateKey) return; // the plate is static, only redo it when the mood moves
    plateKey = key;
    const ia = image.width / image.height;
    use(gl, plateProg, base, { plate, fit: ia > A ? [A / ia, 1] : [1, ia / A], tint, change, lit: mix(0.2, 1.05, breadth) });
    quad(gl);
    mipmap(gl, base);
    use(gl, bokeh, soft, { src: base, aspect: A, radius: 0.017 });
    quad(gl);
  }

  // --- Water on the glass ----------------------------------------------------
  const water = target(gl, W, H);
  const wipe = pair(gl, W >> 1, H >> 1);
  const BEADS = 4200, BIG = 330, TOTAL = BEADS + BIG;
  const bead = (d = {}) => Object.assign(d, { x: r() * A, y: r(), r: mix(0.0011, 0.005, Math.pow(r(), 2.6)), s: mix(0.95, 1.12, r()), seed: r(), v: 0, big: false, age: r() });
  const large = (d = {}) => Object.assign(d, { x: r() * A, y: r(), r: mix(0.0055, 0.023, Math.pow(r(), 2.1)), s: mix(1.05, 1.3, r()), seed: r(), v: 0, big: true, hold: r() * 14, trail: 0, age: 0 });
  const drops = Array.from({ length: TOTAL }, (_, i) => (i < BEADS ? bead() : large()));
  const dropBuf = instances(gl, TOTAL, [4, 1]);
  let nextBead = 0;

  function slide(d, dt) {
    // Stick and slip: drops speed up, catch on the glass, then run again.
    d.v = Math.min(mix(0.12, 0.5, d.r / 0.018), d.v + dt * 0.5);
    if (r() < dt * 1.1) d.v *= 0.25;
    const step = d.v * dt;
    d.y -= step;
    d.x += Math.sin(d.y * 34 + d.seed * 30) * step * 0.11;
    d.s = mix(1.2, 1.75, Math.min(1, d.v * 2.5));
    d.trail += step;
    if (d.trail > 0.012 + r() * 0.03) { // leave a bead behind
      d.trail = 0;
      const t = bead(drops[nextBead]);
      nextBead = (nextBead + 1) % BEADS;
      Object.assign(t, { x: d.x + (r() - 0.5) * d.r * 0.5, y: d.y + d.r * 1.8, r: d.r * mix(0.14, 0.36, r()), s: mix(1, 1.5, r()), age: 1 });
      d.r *= 0.988;
    }
    for (const o of drops) { // swallow what it touches
      const dy = o.y - d.y;
      if (o === d || o.r > d.r || Math.abs(dy) > d.r * 1.5 || dy > d.r * 0.4) continue;
      const dx = o.x - d.x;
      if (dx * dx + dy * dy > (d.r + o.r) ** 2) continue;
      d.r = Math.min(0.024, Math.cbrt(d.r ** 3 + o.r ** 3 * 0.5));
      if (o.big) large(o);
      else bead(o);
      o.age = 0;
    }
    if (d.r < 0.009) { d.v = 0; d.hold = 6 + r() * 12; }
    if (d.y < -0.05) { large(d); d.y = 0.5 + r() * 0.6; d.r *= 0.6; }
  }

  function moveWater(dt, rain) {
    for (let i = 0; i < BEADS; i++) drops[i].age = Math.min(1, drops[i].age + dt * 0.5);
    for (let i = BEADS; i < TOTAL; i++) {
      const d = drops[i];
      if (d.v > 0) { slide(d, dt); continue; }
      d.hold -= dt * mix(0.4, 2.2, rain) * (d.r / 0.011);
      d.r = Math.min(Math.max(d.r, 0.018), d.r + dt * 0.00007 * mix(0.5, 2, rain));
      if (d.hold <= 0 && d.r > 0.0085) d.v = 0.02;
    }
  }

  function drawDrops(out, onlyMoving, mode, grow) {
    let n = 0;
    for (const d of drops) {
      if (onlyMoving && !(d.big && d.v > 0)) continue;
      dropBuf.data.set([d.x, d.y, d.r * (d.big ? 1 : d.age), d.s, d.seed], n++ * dropBuf.stride);
    }
    use(gl, dropProg, out, { aspect: A, mode, grow });
    dropBuf.upload(n);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    dropBuf.draw(n);
  }

  let t = 40;
  const params = { change: 0.5, energy: 0.4, breadth: 0.55 };
  return {
    /** Tells the traffic where the street disappears (0..1, origin bottom left). */
    setVanishingPoint(x, y) {
      VP[0] = x;
      VP[1] = y;
      GROUND = y - 0.012;
      traffic = true;
    },
    step(dt, want) {
      t += dt;
      for (const k in params) params[k] += (want[k] - params[k]) * (1 - Math.exp(-dt / 1.2));
      const { change, energy, breadth } = params;
      const rain = 1 - change;
      const top = ramp([[0.004, 0.008, 0.022], [0.008, 0.012, 0.034], [0.03, 0.014, 0.045]], change);
      const glow = ramp([[0.018, 0.05, 0.1], [0.06, 0.06, 0.13], [0.42, 0.15, 0.12]], change);
      const haze = ramp([[0.02, 0.045, 0.075], [0.035, 0.04, 0.075], [0.1, 0.045, 0.06]], change);
      const tint = ramp([[0.42, 0.78, 1.25], [0.95, 0.92, 1], [1.25, 0.86, 0.58]], change);

      if (image) drawPlate(change, breadth, tint);
      else {
        use(gl, skyline, base, { heights, top, glow, haze, vp: VP, time: t, aspect: A });
        quad(gl);
        mipmap(gl, base);
      }
      const n = fillLights(t, energy);
      for (const [out, lod, focus] of [[sharp, 0, 0], [blurred, 2.0, 1]]) {
        use(gl, copy, out, image && focus ? { src: soft, lod: 0 } : { src: base, lod });
        quad(gl);
        use(gl, lightProg, out, { aspect: A, focus, lit: mix(0.2, 1.05, breadth), time: t, tint });
        gl.blendFunc(gl.ONE, gl.ONE);
        lightBuf.draw(n);
        mipmap(gl, out);
      }

      moveWater(dt, rain);
      use(gl, fadeProg, wipe.write, { src: wipe.read, keep: Math.exp(-dt / 11) });
      quad(gl);
      drawDrops(wipe.write, true, 1, 0.95);
      wipe.swap();
      gl.bindFramebuffer(gl.FRAMEBUFFER, water.fb);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      drawDrops(water, false, 0, 1);
      use(gl, glass, null, { sharp, blurred, water, wipe: wipe.read, aspect: A, time: t, mist: mix(0.18, 0.62, rain), hazeCol: haze });
      quad(gl);
    },
  };
}

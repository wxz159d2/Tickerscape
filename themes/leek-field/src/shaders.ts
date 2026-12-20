// WebGL2 GLSL ES 3.00 shaders for integrated 3D leek-field (W08h Step 0b).
// Shares one 3D camera, sunlight/sky lighting, horizon-matched mist, and DoF/bloom.

import { CAMERA_GLSL, TONEMAP_GLSL } from "@tickerscape/theme-sdk/webgl";

const HEAD = /* glsl */ `#version 300 es
precision highp float;
uniform float uTime, uWindPhase, uGrowth, uWind, uSun, uRain, uCutFront, uCutStrength, uAspect, uDim;
uniform vec2 uRes, uFit, uRow;
const float EYE = 0.72;
const float LENS = 1.9;
const float HORIZON = -0.06;
const float FAR = 72.0;

${CAMERA_GLSL}

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * noise(p);
    p = p * 2.03 + 17.0;
    a *= 0.5;
  }
  return s;
}

float terrain(vec2 p) {
  float rise = smoothstep(6.0, FAR, p.y);
  return rise * (1.5 + 0.066 * p.x + 0.9 * sin(p.x * 0.045 + 1.0))
       + 0.05 * sin(p.y * 0.4 + p.x * 0.2) * rise;
}
vec4 project(vec3 p) {
  return tsProject(p, EYE, LENS, HORIZON, uAspect);
}
vec2 cover(vec2 uv) {
  return tsCoverUv(uv, uFit);
}
vec3 sunDir() {
  return normalize(vec3(-0.27 * uAspect / LENS, 0.075, 1.0));
}

// One shared causal wind field moves every chive blade, horizon mist, and pollen mote.
float gust(vec2 p) {
  vec2 q = p * 0.22 - vec2(uWindPhase * 1.35 + uTime * 0.22, uTime * 0.1);
  return fbm(q) * 1.3 - 0.35 + 0.28 * sin(p.x * 1.3 - uWindPhase * 2.6 - uTime * 0.9);
}
float warm() {
  return uSun * (1.0 - uRain * 0.78);
}
vec3 sunLight() {
  return mix(vec3(0.11, 0.16, 0.26), vec3(6.2, 3.0, 1.05), warm()) * (1.0 - uRain * 0.64) * uDim;
}
vec3 skyLight() {
  return mix(vec3(0.14, 0.19, 0.28), vec3(0.34, 0.28, 0.30), warm()) * uDim;
}

// The air over the field, kept in a small map laid out like the view: log depth up,
// the visible width across. R gust, G mist, B cloud shadow, A crop patches.
const float NEAREST = 0.8;
float mapHalfWidth(float z) { return z * uAspect / LENS * 1.12 + 0.6; }
vec2 airUv(vec2 p) {
  float z = max(p.y, 0.3);
  return vec2(p.x / mapHalfWidth(z) * 0.5 + 0.5, log(z / NEAREST) / log(FAR / NEAREST));
}
vec2 airWorld(vec2 uv) {
  float z = NEAREST * pow(FAR / NEAREST, uv.y);
  return vec2((uv.x * 2.0 - 1.0) * mapHalfWidth(z), z);
}
vec3 gradePlate(vec3 c) {
  float l = dot(c, vec3(0.3, 0.6, 0.1));
  c = mix(c, l * vec3(0.64, 0.80, 1.08), (1.0 - warm()) * 0.82);
  return c * mix(0.46, 1.18, uSun) * (1.0 - uRain * 0.30) * uDim;
}
`;

/** Draws the air map; everything that samples it shares one wind, mist and cloud cover. */
export const AIR_FS = /* glsl */ `${HEAD}
in vec2 uv;
out vec4 o;
void main() {
  vec2 p = airWorld(uv);
  o = vec4(
    gust(p),
    fbm(p * 0.09 - vec2(uWindPhase * 0.22 + uTime * 0.04, 0.0)),
    0.55 + 0.45 * smoothstep(0.25, 0.62, fbm(p * 0.35 - uWindPhase * 0.12)),
    0.65 + 0.7 * fbm(p * vec2(0.5, 0.22))
  );
}
`;

/** Metres covered by one repeat of the soil texture. */
export const SOIL_TILE = 4;

/**
 * A repeating patch of soil, drawn once: R height, G clods, B pebbles, A straw.
 * Its mipmaps also keep the far field from shimmering.
 */
export const SOIL_TILE_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 uv;
out vec4 o;
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 cells, float seed) {
  vec2 p = uv * cells, i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec2 a = mod(i, cells) + seed, b = mod(i + 1.0, cells) + seed;
  return mix(mix(hash(a), hash(vec2(b.x, a.y)), f.x), mix(hash(vec2(a.x, b.y)), hash(b), f.x), f.y);
}
float fbm(float cells, float seed) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * noise(vec2(cells), seed + float(i) * 17.0);
    cells *= 2.0;
    a *= 0.5;
  }
  return s;
}
void main() {
  // Coarse clods + medium crumbs + fine grit, in metres.
  float height = 0.044 * fbm(26.0, 0.0) + 0.015 * fbm(104.0, 31.0) + 0.005 * noise(vec2(312.0), 53.0);
  o = vec4(height, fbm(88.0, 71.0), noise(vec2(248.0), 97.0), noise(vec2(112.0, 56.0), 113.0));
}
`;

const HAZE = /* glsl */ `
uniform sampler2D uPlate, uAir;
// Distance dissolves seamlessly into the plate's exact horizon colour in the same direction.
vec3 haze(vec3 col, float z, float mist) {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 air = gradePlate(textureLod(uPlate, vec2(cover(uv).x, 0.47), 6.0).rgb);
  float density = 0.011 + uRain * 0.032;
  float a = 1.0 - exp(-density * z * (0.55 + mist * 1.1));
  float toSun = exp(-abs(cover(uv).x - 0.365) * 4.2);
  a = clamp(a * (1.0 + toSun * warm() * 0.8), 0.0, 1.0);
  return mix(col, air * (0.80 + 0.28 * toSun * warm()), a * 0.95);
}
`;

export const SKY_FS = /* glsl */ `${HEAD}
uniform sampler2D uPlate;
in vec2 uv;
out vec4 o;
void main() {
  vec2 cuv = cover(uv);
  vec3 col = gradePlate(texture(uPlate, cuv).rgb);
  // Subtle drifting high clouds in the sky so upper third breathes gently.
  float cloudMask = smoothstep(0.48, 0.88, cuv.y);
  if (cloudMask > 0.0) {
    float cloud = fbm(vec2(cuv.x * 3.8 - uWindPhase * 0.09, cuv.y * 5.2));
    vec3 cloudTint = mix(vec3(0.14, 0.18, 0.25), vec3(0.95, 0.74, 0.56), warm()) * uDim;
    col = mix(col, cloudTint, smoothstep(0.40, 0.82, cloud) * cloudMask * (0.14 + uRain * 0.44));
  }
  o = vec4(col, 120.0);
}
`;

export const SOIL_VS = /* glsl */ `${HEAD}
uniform vec2 uGrid;
out vec3 vPos;
void main() {
  int cell = gl_VertexID / 6, k = gl_VertexID % 6;
  int gx = int(uGrid.x);
  vec2 c = vec2(cell % gx, cell / gx)
         + vec2(k == 1 || k == 2 || k == 4 ? 1 : 0, k == 2 || k == 4 || k == 5 ? 1 : 0);
  c /= uGrid;
  float z = 0.8 * pow(FAR / 0.8, c.y);
  float x = (c.x * 2.0 - 1.0) * (z * uAspect / LENS * 1.08 + 0.35);
  vPos = vec3(x, terrain(vec2(x, z)), z);
  gl_Position = project(vPos);
}
`;

export const SOIL_FS = /* glsl */ `${HEAD}${HAZE}
in vec3 vPos;
out vec4 o;

uniform sampler2D uSoil;
const float TILE = ${SOIL_TILE}.0;

float soilHeight(vec2 p) {
  // Furrowed rows + clods, crumbs and grit from the repeating patch
  return 0.046 * cos((p.x - uRow.y * p.y) / uRow.x * 6.2832) + texture(uSoil, p / TILE).r;
}

void main() {
  vec2 p = vPos.xz;
  float z = vPos.z;
  float r = (p.x - uRow.y * z) / uRow.x;
  float px = fwidth(r);
  float e = 0.010 + z * 0.002;
  float h = soilHeight(p);
  vec3 n = normalize(vec3(h - soilHeight(p + vec2(e, 0.0)), e, h - soilHeight(p + vec2(0.0, e))));

  vec4 air = texture(uAir, airUv(p));
  vec4 soil = texture(uSoil, p / TILE);
  float clods = soil.g;
  // Broad variation that never repeats hides the tiling.
  float macro = 0.62 * noise(p * 3.0) + 0.32 * noise(p * 7.1 + 17.0);
  vec3 earth = mix(vec3(0.026, 0.017, 0.011), vec3(0.088, 0.056, 0.036), clods * 0.68 + macro * 0.42);

  // Fine scattered pebbles and pale mineral flecks (visible near camera, fades with distance)
  float nearMask = 1.0 - smoothstep(4.0, 14.0, z);
  float pebbles = smoothstep(0.76, 0.86, soil.b) * nearMask;
  earth = mix(earth, vec3(0.16, 0.14, 0.12), pebbles * 0.55);

  // Scattered dry fallen straw / chive litter between rows
  float litter = smoothstep(0.72, 0.84, soil.a) * nearMask;
  earth = mix(earth, vec3(0.11, 0.09, 0.045), litter * 0.42);

  vec3 S = sunDir();
  float shade = mix(1.0, 0.42, uGrowth);
  float wet = uRain * 0.82;
  vec3 col = earth * (1.0 - wet * 0.42) * (
    skyLight() * 1.5 * (0.54 + h * 5.0)
    + sunLight() * max(dot(n, S), 0.0) * 0.56 * shade
  );

  // Rough micro-faceted damp sheen when raining (broad roughness, never looks like mirror water)
  float microRough = mix(0.35, 1.0, clods);
  float spec = pow(max(dot(reflect(normalize(vPos - vec3(0.0, EYE, 0.0)), n), S), 0.0), 10.0) * microRough;
  col += (sunLight() * 0.06 + skyLight() * 0.14) * spec * (0.08 + wet * 0.65);

  // Beyond 17m, individual blades dissolve seamlessly into the row canopy colour
  float far = smoothstep(17.0, 36.0, z);
  float across = 0.5 + 0.5 * cos(r * 6.2832);
  float rowMask = mix(
    smoothstep(0.75 - uGrowth * 0.7, 1.0, across + uGrowth * 0.1),
    0.2 + 0.6 * uGrowth,
    clamp(px * 1.6, 0.0, 1.0)
  );
  vec3 crop = mix(vec3(0.055, 0.075, 0.028), vec3(0.038, 0.105, 0.030), uGrowth) * air.a;
  crop *= skyLight() * 1.7 + sunLight() * (0.20 + 0.13 * air.r);
  col = mix(col, crop, far * rowMask * (0.35 + 0.65 * uGrowth));

  o = vec4(haze(col, z, air.g), z);
}
`;

export const BLADE_VS = /* glsl */ `${HEAD}
layout(location = 0) in vec4 a; // x, z, angle, length
layout(location = 1) in vec4 b; // lean, width, seed, seed2
uniform sampler2D uAir;
uniform float uSegments;
centroid out vec3 vPos, vN;
centroid out vec4 vInfo; // along(t), across(side), canopy height, seed
centroid out float vCover;

void main() {
  float t = float(gl_VertexID >> 1) / uSegments;
  float side = (gl_VertexID & 1) == 0 ? -1.0 : 1.0;

  // Continuous growth from freshly harvested stubble to dense lush rows
  float alive = smoothstep(0.0, 0.14, 0.42 + uGrowth * 0.72 - b.z * 0.92);

  // Directional sickle_cut wave sweeping across the field, leaving short stubble that slowly regrows
  float screenX = a.x * LENS / (uAspect * max(a.y, 0.5));
  float cutHere = uCutStrength > 0.005
    ? smoothstep(uCutFront - 0.18, uCutFront + 0.04, screenX) * uCutStrength
    : 0.0;

  float canopy = mix(0.085, 0.44, uGrowth);
  float L = canopy * a.w * alive * (1.0 - 0.78 * cutHere);

  vec2 dir = vec2(cos(a.z), sin(a.z));
  float g = textureLod(uAir, airUv(a.xy), 0.0).r;
  float flutter = sin(uTime * (2.6 + b.w * 2.8) + b.w * 40.0) * 0.055 * (0.35 + uWind);
  vec2 push = dir * b.x * (0.48 + uGrowth * 0.72)
            + vec2(0.95, -0.12) * (g * (0.14 + uWind * 0.78))
            + dir.yx * flutter;

  // True garlic-chive drooping tip + occasional folded/kinked blade (8% of blades).
  // All curvature terms stay inside k so the arc integral L * sin(k*t)/k is
  // strictly constant-length and never stretches a blade into the sky.
  float hasKink = step(0.92, fract(b.z * 37.1));
  float droopCurve = (0.35 + 0.45 * uGrowth) * t;
  float kinkCurve = hasKink * smoothstep(0.45, 0.65, t) * 0.55;

  float bend = length(push);
  vec2 pd = push / max(bend, 1e-4);
  float totalCurve = min(bend * 2.15 + droopCurve + kinkCurve, 2.65);
  float k = max(totalCurve, 1e-3);
  float theta = k * t;
  float out_ = L * (1.0 - cos(theta)) / k;
  float up = L * sin(theta) / k;

  vec3 pos = vec3(a.x + pd.x * out_, terrain(a.xy) + 0.015 + up, a.y + pd.y * out_);
  vec3 tangent = normalize(vec3(pd.x * sin(theta), cos(theta), pd.y * sin(theta)));
  vec3 view = normalize(vec3(0.0, EYE, 0.0) - pos);
  vec3 wide = normalize(vec3(-dir.y, 0.0, dir.x));
  wide = normalize(mix(wide, normalize(cross(tangent, view)), 0.32 + 0.28 * sin(b.w * 30.0 + t * 2.0)));

  // Flat, solid chive strap profile: slightly fuller body, clean tapered tip
  float taper = min(1.0, 0.78 + t * 1.1) * (1.0 - pow(t, 3.4) * 0.94);
  float w = b.y * taper * (0.78 + 0.34 * uGrowth);

  // Never thinner than a pixel: fades cleanly instead of shimmering
  float pixel = pos.z / (LENS * uRes.y * 0.5) * mix(0.28, 0.55, smoothstep(5.0, 12.0, pos.z));
  vCover = clamp(w / pixel, 0.0, 1.0);
  pos += wide * side * max(w, pixel);

  vPos = pos;
  // Subtle central chive keel/ridge normal across blade width
  vN = normalize(cross(tangent, wide) + wide * side * 0.38);
  vInfo = vec4(t, side, clamp(up / max(canopy, 0.05), 0.0, 1.2), b.z);
  gl_Position = project(pos);
  if (L < 0.004) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

export const BLADE_FS = /* glsl */ `${HEAD}${HAZE}
centroid in vec3 vPos, vN;
centroid in vec4 vInfo;
centroid in float vCover;
out vec4 o;

void main() {
  float t = vInfo.x, across = vInfo.y, h = vInfo.z, seed = vInfo.w;
  float keep = mix(1.0, vCover, smoothstep(7.0, 14.0, vPos.z)) * (1.0 - smoothstep(24.0, 39.0, vPos.z));
  if (keep < 0.98 && hash(floor(gl_FragCoord.xy) + seed * 91.0) > keep) discard;

  vec3 N = normalize(vN);
  vec3 V = normalize(vec3(0.0, EYE, 0.0) - vPos);
  vec3 S = sunDir();
  if (dot(N, V) < 0.0) N = -N;

  // Deep solid chive green with natural per-blade variation
  vec3 leaf = mix(vec3(0.018, 0.068, 0.025), vec3(0.036, 0.104, 0.032), fract(seed * 7.3));
  // Subtle yellowing on a minority of mature tips (and drier tone at low growth)
  float yellowTip = smoothstep(0.84, 1.0, t) * 0.52 * step(0.66, fract(seed * 13.7));
  leaf = mix(leaf, vec3(0.125, 0.118, 0.034), (1.0 - uGrowth) * 0.35 + yellowTip);
  // Characteristic short pale-white basal leaf sheath emerging from the soil
  leaf = mix(leaf, vec3(0.24, 0.27, 0.19), smoothstep(0.16, 0.0, t) * 0.85);

  // Fine parallel veins + subtle central keel shading
  float veins = 0.94 + 0.06 * cos(across * 20.0);
  float keel = 1.0 - 0.14 * (1.0 - abs(across));
  leaf *= veins * keel;

  // Low-angle backlight & canopy occlusion
  vec4 air = texture(uAir, airUv(vPos.xz));
  float lit = exp(-max(0.0, 0.96 - h) * (1.6 + uGrowth * 2.8)) * air.b;
  float ao = mix(0.16, 1.0, smoothstep(0.0, 0.85, h));
  float through = max(-dot(N, S), 0.0);
  float facing = pow(max(dot(-V, S), 0.0), 5.0);

  vec3 col = leaf * skyLight() * ao * (1.25 + 0.55 * N.y);
  col += leaf * sunLight() * lit * (max(dot(N, S), 0.0) * 0.55);
  col += leaf * vec3(1.45, 1.22, 0.42) * sunLight() * lit * through * (0.42 + 2.1 * facing);

  // Wet waxy sheen + gliding water droplets sliding down chive blades during rain
  float sheen = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  float dropPhase = fract(t * 2.4 + uTime * (0.55 + uRain * 0.9) + seed * 19.0);
  float droplet = smoothstep(0.08, 0.0, abs(dropPhase - 0.5)) * smoothstep(0.65, 0.1, abs(across)) * uRain;
  col += (sunLight() * 0.012 * facing * lit + skyLight() * 0.055 * ao) * sheen * (1.0 + uRain * 2.4);
  col += (skyLight() * 0.9 + sunLight() * 0.18) * droplet * (0.55 + 0.45 * ao);

  col *= 0.9 + 0.22 * air.r;
  o = vec4(haze(col, vPos.z, air.g), vPos.z);
}
`;

export const PARTICLE_VS = /* glsl */ `${HEAD}
layout(location = 0) in vec4 p; // x, y, z, seed
out vec2 vQuad;
out float vSeed;
out float vDepth;

void main() {
  vec2 corner = vec2((gl_VertexID & 1) == 0 ? -1.0 : 1.0, (gl_VertexID >> 1) == 0 ? -1.0 : 1.0);
  vQuad = corner;
  vSeed = p.w;

  bool isInsect = p.w > 0.78;
  float driftX = uWindPhase * (isInsect ? 0.25 : 0.48) + p.w * 12.0;
  float x = mod(p.x + driftX + 10.0, 20.0) - 10.0;
  float z = p.z;
  float bob = isInsect
    ? sin(uTime * (3.2 + p.w * 2.5) + p.w * 31.0) * 0.12 + cos(uTime * 1.7 + p.x) * 0.06
    : sin(uTime * (0.7 + p.w * 0.6) + p.w * 19.0) * 0.08;
  float y = terrain(vec2(x, z)) + p.y + bob;

  vec3 pos = vec3(x, y, z);
  vec4 clip = project(pos);
  float sizePx = isInsect ? mix(2.2, 4.0, fract(p.w * 17.0)) : mix(1.6, 3.6, fract(p.w * 11.0));
  clip.xy += corner * (sizePx / uRes) * clip.w * 2.0;
  vDepth = z;
  gl_Position = clip;
}
`;

export const PARTICLE_FS = /* glsl */ `${HEAD}
in vec2 vQuad;
in float vSeed;
in float vDepth;
out vec4 o;

void main() {
  float r = length(vQuad);
  if (r > 1.0) discard;
  bool isInsect = vSeed > 0.78;
  float soft = pow(1.0 - r, isInsect ? 1.8 : 2.5);
  float twinkle = 0.55 + 0.45 * sin(uTime * (isInsect ? 9.0 : 2.1) + vSeed * 43.0);
  // Pollen glows warm gold in sunlight; fades softly during heavy rain
  vec3 col = isInsect
    ? mix(vec3(0.4, 0.36, 0.28), vec3(1.4, 1.05, 0.62), warm())
    : mix(vec3(0.45, 0.52, 0.42), vec3(1.75, 1.38, 0.68), warm());
  float vis = (1.0 - uRain * 0.8) * (0.35 + 0.65 * uSun) * uDim;
  float alpha = soft * twinkle * vis * (isInsect ? 0.72 : 0.48) * (1.0 - smoothstep(9.0, 15.0, vDepth));
  o = vec4(col * alpha, alpha);
}
`;

export const FINAL_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uTex, uBloom;
uniform float uTime, uSun, uRain;
uniform vec2 uRes;
in vec2 uv;
out vec4 o;

${TONEMAP_GLSL}

float streak(vec2 p, float scale) {
  p.x += p.y * 0.12;
  p *= vec2(scale * 2.2, scale * 0.09);
  p.y += uTime * 2.6 + tsPostHash(vec2(floor(p.x), scale)) * 9.0;
  vec2 f = fract(p) - 0.5;
  return step(1.0 - uRain * 0.55, tsPostHash(floor(p)))
       * smoothstep(0.09, 0.0, abs(f.x))
       * smoothstep(0.5, 0.1, abs(f.y));
}

void main() {
  vec3 c = texture(uTex, uv).rgb + texture(uBloom, uv).rgb * (0.10 + uSun * 0.16);
  vec2 q = uv * vec2(uRes.x / uRes.y, 1.0);
  c += vec3(0.5, 0.6, 0.72) * 0.055 * uRain * (streak(q, 26.0) + streak(q, 44.0) * 0.6);
  vec2 v = uv - 0.5;
  c *= 1.0 - dot(v, v) * 0.42;
  c = tsSoftShoulder(c, 0.32);
  c = tsLinearToSrgb(c);
  o = vec4(tsDither(c, gl_FragCoord.xy, uTime), 1.0);
}
`;

// WebGL2 GLSL ES 3.00 shaders for integrated 3D leek-field (W08h Step 0b).
// Shares one 3D camera, sunlight/sky lighting, horizon-matched mist, and DoF/bloom.

import { CAMERA_GLSL, DEFOCUS_GLSL, TONEMAP_GLSL } from "@tickerscape/theme-sdk/webgl";

const HEAD = /* glsl */ `#version 300 es
precision highp float;
uniform float uTime, uWindPhase, uGrowth, uWind, uSun, uRain, uShower, uCutFront, uCutStrength, uAspect, uDim;
uniform vec2 uRes, uFit, uRow;
uniform vec3 uSunDir, uSunLight, uSkyLight;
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

// One shared causal wind field moves every chive blade, horizon mist, and pollen mote.
float gust(vec2 p) {
  vec2 q = p * 0.22 - vec2(uWindPhase * 1.35 + uTime * 0.22, uTime * 0.1);
  return fbm(q) * 1.3 - 0.35 + 0.28 * sin(p.x * 1.3 - uWindPhase * 2.6 - uTime * 0.9);
}
float warm() {
  return uSun * (1.0 - uRain * 0.78);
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

/** Cells of soft noise across one repeat of the broad soil variation. */
export const MACRO_CELLS = 64;

/** Broad soil variation, drawn once into a repeating texture. */
export const MACRO_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 uv;
out vec4 o;
float hash(vec2 p) {
  p = fract(mod(p, ${MACRO_CELLS}.0) * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
void main() {
  vec2 p = uv * ${MACRO_CELLS}.0, i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  o = vec4(mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), f.x), f.y));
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

/** Downhill slope of the soil texture, so that lighting it takes one look-up. */
export const SOIL_SLOPE_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uSoil;
in vec2 uv;
out vec4 o;
void main() {
  const float e = 0.012; // metres
  float h = textureLod(uSoil, uv, 0.0).r;
  o = vec4(
    h - textureLod(uSoil, uv + vec2(e / ${SOIL_TILE}.0, 0.0), 0.0).r,
    h - textureLod(uSoil, uv + vec2(0.0, e / ${SOIL_TILE}.0), 0.0).r, 0.0, 0.0) / e;
}
`;

/**
 * Haze colour and amount, laid out like the air map. Distance dissolves
 * seamlessly into the plate's exact horizon colour in the same direction.
 */
export const HAZE_FS = /* glsl */ `${HEAD}
uniform sampler2D uPlate, uAir;
in vec2 uv;
out vec4 o;
void main() {
  vec2 p = airWorld(uv);
  float x = cover(vec2(p.x * LENS / (uAspect * p.y) * 0.5 + 0.5, 0.5)).x;
  vec3 air = gradePlate(textureLod(uPlate, vec2(x, 0.47), 6.0).rgb);
  float density = 0.011 + uRain * 0.032;
  float a = 1.0 - exp(-density * p.y * (0.55 + texture(uAir, uv).g * 1.1));
  float toSun = exp(-abs(x - 0.365) * 4.2);
  a = clamp(a * (1.0 + toSun * warm() * 0.8), 0.0, 1.0);
  o = vec4(air * (0.80 + 0.28 * toSun * warm()), a * 0.95);
}
`;

/** Drifting high clouds, laid out like the plate and drawn small: they have no sharp edges. */
export const CLOUD_FS = /* glsl */ `${HEAD}
in vec2 uv;
out vec4 o;
void main() {
  float cloud = fbm(vec2(uv.x * 3.8 - uWindPhase * 0.09, uv.y * 5.2));
  o = vec4(smoothstep(0.40, 0.82, cloud));
}
`;

export const SKY_FS = /* glsl */ `${HEAD}
uniform sampler2D uPlate, uClouds;
in vec2 uv;
out vec4 o;
void main() {
  vec2 cuv = cover(uv);
  vec3 col = gradePlate(texture(uPlate, cuv).rgb);
  // Subtle drifting high clouds in the sky so upper third breathes gently.
  float cloudMask = smoothstep(0.48, 0.88, cuv.y);
  if (cloudMask > 0.0) {
    vec3 cloudTint = mix(vec3(0.14, 0.18, 0.25), vec3(0.95, 0.74, 0.56), warm()) * uDim;
    col = mix(col, cloudTint, texture(uClouds, cuv).r * cloudMask * (0.14 + uRain * 0.44));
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

export const SOIL_FS = /* glsl */ `${HEAD}
in vec3 vPos;
out vec4 o;

uniform sampler2D uAir, uHaze, uSoil, uSlope, uMacro;
const float TILE = ${SOIL_TILE}.0;
const float CELLS = ${MACRO_CELLS}.0;

void main() {
  vec2 p = vPos.xz;
  float z = vPos.z;
  float r = (p.x - uRow.y * z) / uRow.x;
  float px = fwidth(r);
  vec4 soil = texture(uSoil, p / TILE);
  // Furrowed rows + clods, crumbs and grit from the repeating patch
  float h = 0.046 * cos(r * 6.2832) + soil.r;
  vec2 slope = 0.046 * 6.2832 / uRow.x * sin(r * 6.2832) * vec2(1.0, -uRow.y) + texture(uSlope, p / TILE).rg;
  vec3 n = normalize(vec3(slope.x, 1.0, slope.y));

  vec2 auv = airUv(p);
  vec4 air = texture(uAir, auv);
  vec4 haze = texture(uHaze, auv);
  float clods = soil.g;
  // Broad variation whose two repeats never line up with the soil patch hides the tiling.
  float macro = 0.62 * texture(uMacro, p * 3.0 / CELLS).r + 0.32 * texture(uMacro, (p * 7.1 + 17.0) / CELLS).r;
  vec3 earth = mix(vec3(0.026, 0.017, 0.011), vec3(0.088, 0.056, 0.036), clods * 0.68 + macro * 0.42);

  // Fine scattered pebbles and pale mineral flecks (visible near camera, fades with distance)
  float nearMask = 1.0 - smoothstep(4.0, 14.0, z);
  float pebbles = smoothstep(0.76, 0.86, soil.b) * nearMask;
  earth = mix(earth, vec3(0.16, 0.14, 0.12), pebbles * 0.55);

  // Scattered dry fallen straw / chive litter between rows
  float litter = smoothstep(0.72, 0.84, soil.a) * nearMask;
  earth = mix(earth, vec3(0.11, 0.09, 0.045), litter * 0.42);

  vec3 S = uSunDir;
  float shade = mix(1.0, 0.42, uGrowth);
  float wet = uRain * 0.82;
  vec3 col = earth * (1.0 - wet * 0.42) * (
    uSkyLight * 1.5 * (0.54 + h * 5.0)
    + uSunLight * max(dot(n, S), 0.0) * 0.56 * shade
  );

  // Rough micro-faceted damp sheen when raining (broad roughness, never looks like mirror water)
  float microRough = mix(0.35, 1.0, clods);
  float spec = pow(max(dot(reflect(normalize(vPos - vec3(0.0, EYE, 0.0)), n), S), 0.0), 10.0) * microRough;
  col += (uSunLight * 0.06 + uSkyLight * 0.14) * spec * (0.08 + wet * 0.65);

  // Standing water in the low spots of the furrows mirrors the grey sky at this low angle
  float pool = smoothstep(0.49, 0.74, macro - 0.24 * cos(r * 6.2832) - soil.r * 9.0 + clods * 0.1)
    * uShower * (1.0 - smoothstep(9.0, 20.0, z));
  if (pool > 0.003) {
    // Drops and wind keep the surface broken, so it glints instead of shining evenly.
    float chop = texture(uMacro, (p * vec2(34.0, 15.0) + vec2(uTime * 3.0, uTime * 5.0)) / CELLS).r
      * texture(uMacro, (p * vec2(27.0, 19.0) - vec2(uTime * 4.0, uTime * 2.0)) / CELLS).r;
    float glance = smoothstep(1.5, 9.0, z);
    vec3 mirror = (uSkyLight * 0.2 + haze.rgb * 0.2) * (0.35 + 1.5 * chop) * mix(0.75, 1.25, glance);
    col = mix(col, mirror, pool * 0.62);
  }

  // Beyond 17m, individual blades dissolve seamlessly into the row canopy colour
  float far = smoothstep(17.0, 36.0, z);
  float across = 0.5 + 0.5 * cos(r * 6.2832);
  float rowMask = mix(
    smoothstep(0.75 - uGrowth * 0.7, 1.0, across + uGrowth * 0.1),
    0.2 + 0.6 * uGrowth,
    clamp(px * 1.6, 0.0, 1.0)
  );
  vec3 crop = mix(vec3(0.055, 0.075, 0.028), vec3(0.038, 0.105, 0.030), uGrowth) * air.a;
  crop *= uSkyLight * 1.7 + uSunLight * (0.20 + 0.13 * air.r);
  col = mix(col, crop, far * rowMask * (0.35 + 0.65 * uGrowth));

  o = vec4(mix(col, haze.rgb, haze.a), z);
}
`;

export const BLADE_VS = /* glsl */ `${HEAD}
layout(location = 0) in vec4 a; // x, z, angle, length
layout(location = 1) in vec4 b; // lean, width, seed, seed2
uniform sampler2D uAir;
uniform float uSegments, uCrowd, uFill;
uniform int uCore; // blades from here on make way as the field closes
// Packed tightly: integrated GPUs slow down sharply with more data per vertex.
centroid out vec4 vA; // normal, along(t)
centroid out vec4 vB; // position, canopy height
centroid out vec3 vC; // across(side), seed, cover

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
  if (gl_InstanceID >= uCore) L *= 1.0 - uCrowd;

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
  float w = b.y * taper * (0.78 + 0.34 * uGrowth) * (1.0 + uFill * uCrowd);

  // Never thinner than a pixel: fades cleanly instead of shimmering
  float pixel = pos.z / (LENS * uRes.y * 0.5) * mix(0.28, 0.55, smoothstep(5.0, 12.0, pos.z));
  float covered = clamp(w / pixel, 0.0, 1.0);
  pos += wide * side * max(w, pixel);

  // Subtle central chive keel/ridge normal across blade width
  vA = vec4(normalize(cross(tangent, wide) + wide * side * 0.38), t);
  vB = vec4(pos, clamp(up / max(canopy, 0.05), 0.0, 1.2));
  vC = vec3(side, b.z, covered);
  gl_Position = project(pos);
  if (L < 0.004) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

const bladeFs = (solid: boolean): string => /* glsl */ `${HEAD}
centroid in vec4 vA, vB;
centroid in vec3 vC;
uniform sampler2D uAir, uHaze;
out vec4 o;

void main() {
  vec3 pos = vB.xyz;
  float t = vA.w, across = vC.x, h = vB.w, seed = vC.y;
${
  solid
    ? ""
    : `  float keep = mix(1.0, vC.z, smoothstep(7.0, 14.0, pos.z)) * (1.0 - smoothstep(20.0, 33.0, pos.z));
  if (keep < 0.98 && hash(floor(gl_FragCoord.xy) + seed * 91.0) > keep) discard;`
}

  vec3 N = normalize(vA.xyz);
  vec3 V = normalize(vec3(0.0, EYE, 0.0) - pos);
  vec3 S = uSunDir;
  if (dot(N, V) < 0.0) N = -N;

  // Deep solid chive green with natural per-blade variation
  vec3 leaf = mix(vec3(0.018, 0.068, 0.025), vec3(0.036, 0.104, 0.032), fract(seed * 7.3));
  // Subtle yellowing on a minority of mature tips (and drier tone at low growth)
  float yellowTip = smoothstep(0.84, 1.0, t) * 0.52 * step(0.66, fract(seed * 13.7));
  leaf = mix(leaf, vec3(0.125, 0.118, 0.034), (1.0 - uGrowth) * 0.35 + yellowTip);
  // Characteristic short pale-white basal leaf sheath emerging from the soil
  leaf = mix(leaf, vec3(0.24, 0.27, 0.19), smoothstep(0.16, 0.0, t) * 0.85);

${
  solid
    ? `  // Fine parallel veins + subtle central keel shading
  float veins = 0.94 + 0.06 * cos(across * 20.0);
  float keel = 1.0 - 0.14 * (1.0 - abs(across));
  leaf *= veins * keel;`
    : "  leaf *= 0.88; // the average of those veins and keel, too fine to see here"
}

  // Low-angle backlight & canopy occlusion
  vec2 auv = airUv(pos.xz);
  vec4 air = texture(uAir, auv);
  vec4 haze = texture(uHaze, auv);
  float lit = exp(-max(0.0, 0.96 - h) * (1.6 + uGrowth * 2.8)) * air.b;
  float ao = mix(0.16, 1.0, smoothstep(0.0, 0.85, h));
  float through = max(-dot(N, S), 0.0);
  float facing = pow(max(dot(-V, S), 0.0), 5.0);

  vec3 col = leaf * uSkyLight * ao * (1.25 + 0.55 * N.y);
  col += leaf * uSunLight * lit * (max(dot(N, S), 0.0) * 0.55);
  col += leaf * vec3(1.45, 1.22, 0.42) * uSunLight * lit * through * (0.42 + 2.1 * facing);

  // Wet waxy sheen + gliding water droplets sliding down chive blades during rain
  float sheen = pow(1.0 - max(dot(N, V), 0.0), 3.0);
${
  solid
    ? `  // A few water beads creep down the near leaves in real rain; farther off they would be specks.
  float beadAt = fract(t * 1.6 + uTime * 0.16 + seed * 19.0) - 0.5;
  float droplet = smoothstep(0.035, 0.0, abs(beadAt)) * smoothstep(0.6, 0.1, abs(across - 0.2))
    * step(0.62, fract(seed * 53.0)) * (1.0 - smoothstep(3.0, 5.0, pos.z)) * uShower;`
    : "  float droplet = 0.0;"
}
  col += (uSunLight * 0.012 * facing * lit + uSkyLight * 0.055 * ao) * sheen * (1.0 + uRain * 2.4);
  col += (uSkyLight * 0.45 + uSunLight * 0.1) * droplet * (0.55 + 0.45 * ao);

  col *= 0.9 + 0.22 * air.r;
  o = vec4(mix(col, haze.rgb, haze.a), pos.z);
}
`;

/** Near blades never fade; without `discard` the GPU skips the hidden ones before shading. */
export const BLADE_SOLID_FS = bladeFs(true);
export const BLADE_FS = bladeFs(false);

export const PARTICLE_VS = /* glsl */ `${HEAD}
layout(location = 0) in vec4 p; // x, y, z, seed
out vec2 vQuad;
out float vSeed;
out float vDepth;

void main() {
  vec2 corner = vec2((gl_VertexID & 1) == 0 ? -1.0 : 1.0, (gl_VertexID >> 1) == 0 ? -1.0 : 1.0);
  vQuad = corner;
  vSeed = p.w;

  float x = mod(p.x + uWindPhase * 0.48 + p.w * 12.0 + 10.0, 20.0) - 10.0;
  float y = terrain(vec2(x, p.z)) + p.y + sin(uTime * (0.7 + p.w * 0.6) + p.w * 19.0) * 0.08;
  vec4 clip = project(vec3(x, y, p.z));
  float sizePx = mix(1.6, 3.6, fract(p.w * 11.0));
  clip.xy += corner * (sizePx / uRes) * clip.w * 2.0;
  vDepth = p.z;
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
  float twinkle = 0.55 + 0.45 * sin(uTime * 2.1 + vSeed * 43.0);
  // Pollen glows warm gold in sunlight; fades softly during heavy rain
  vec3 col = mix(vec3(0.45, 0.52, 0.42), vec3(1.75, 1.38, 0.68), warm());
  float vis = (1.0 - uRain * 0.8) * (0.35 + 0.65 * uSun) * uDim;
  float alpha = pow(1.0 - r, 2.5) * twinkle * vis * 0.48 * (1.0 - smoothstep(9.0, 15.0, vDepth));
  o = vec4(col * alpha, alpha);
}
`;

/** Insects dart about in loose clouds that wander over the rows. */
export const INSECT_VS = /* glsl */ `${HEAD}
uniform float uFlit, uShown;
out vec2 vQuad;
out float vLight;

void main() {
  float id = float(gl_InstanceID);
  // The first ones each belong to another cloud, so a few insects are spread out.
  float cloud = mod(id, 13.0);
  vec2 c = vec2(hash(vec2(cloud, 3.7)), hash(vec2(cloud, 9.1)));
  vec3 r = vec3(hash(vec2(id, 1.3)), hash(vec2(id, 5.9)), hash(vec2(id, 7.7)));
  float z = 1.9 * pow(5.5, fract(cloud * 0.618 + 0.1)) + 0.5 * sin(uFlit * 0.05 + c.x * 40.0);
  float side = (c.y * 2.0 - 1.0) * (z * uAspect / LENS * 0.92) + 0.5 * sin(uFlit * 0.07 + c.x * 20.0);
  float speed = 0.7 + r.x * 0.9;
  vec3 dart = vec3(
    sin(uFlit * speed + r.y * 40.0) + 0.45 * sin(uFlit * speed * 2.7 + r.z * 30.0),
    0.6 * sin(uFlit * speed * 1.6 + r.z * 50.0) + 0.3 * sin(uFlit * speed * 3.9 + r.x * 60.0),
    cos(uFlit * speed * 0.8 + r.x * 40.0));
  vec3 pos = vec3(side, 0.62 + c.x * 0.30, z) + dart * vec3(0.42, 0.24, 0.40) * (0.5 + r.y);
  pos.y = max(pos.y, 0.3) + terrain(pos.xz);
  vec4 clip = project(pos);
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  vQuad = corner;
  float sizePx = clamp(0.0135 * (0.7 + 0.6 * r.z) * LENS / pos.z * uRes.y * 0.5, 1.9, 7.5);
  clip.xy += corner * (sizePx / uRes) * clip.w * 2.0;
  // Wings flash as the insect turns.
  vLight = clamp(uShown - id, 0.0, 1.0) * (0.6 + 0.4 * sin(uTime * (17.0 + 9.0 * r.x) + id));
  gl_Position = vLight > 0.0 ? clip : vec4(2.0, 2.0, 2.0, 1.0);
}
`;

export const INSECT_FS = /* glsl */ `${HEAD}
in vec2 vQuad;
in float vLight;
out vec4 o;

void main() {
  float r = length(vQuad);
  if (r > 1.0) discard;
  float a = pow(1.0 - r, 1.3) * vLight * (1.0 - uRain * 0.45) * uDim;
  vec3 col = mix(vec3(0.30, 0.32, 0.30), vec3(1.7, 1.25, 0.66), warm());
  o = vec4(col * a, a * 0.8);
}
`;

/** Sparrows cross low over the field from left to right, flapping in short bursts. */
export const SPARROW_VS = /* glsl */ `${HEAD}
uniform float uSurge;
out vec2 vP;
out float vFlap;
out float vZ;

void main() {
  float id = float(gl_InstanceID);
  vec3 r = vec3(hash(vec2(id, 2.3)), hash(vec2(id, 6.1)), hash(vec2(id, 8.9)));
  float age = uSurge - 0.2 - r.x * 2.6;
  float z = 4.2 + r.y * 6.5;
  float edge = z * uAspect / LENS + 0.6;
  float speed = 3.6 + r.z * 0.9 + 0.12 * edge;
  float beat = age * (17.0 + 4.0 * r.x) + r.y * 6.0;
  // Bounding flight: a burst of wing beats lifts the bird, then it folds and sinks.
  float bout = sin(age * (3.0 + r.y) + r.z * 6.3);
  float x = -edge + age * speed;
  float y = 1.05 + 0.75 * r.z + 0.13 * bout + 0.10 * sin(age * 1.1 + r.x * 9.0) + 0.05 * z;
  vFlap = mix(0.14, sin(beat), smoothstep(-0.45, 0.05, bout));
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  vP = corner;
  vZ = z;
  vec4 clip = project(vec3(x, y + terrain(vec2(x, z)), z));
  float tilt = 0.10 + 0.12 * cos(age * (3.0 + r.y) + r.z * 6.3);
  vec2 d = vec2(corner.x * cos(tilt) - corner.y * sin(tilt), corner.x * sin(tilt) + corner.y * cos(tilt));
  clip.xy += d * 0.15 * LENS * vec2(1.0 / uAspect, 1.0);
  gl_Position = age > 0.0 && x < edge ? clip : vec4(2.0, 2.0, 2.0, 1.0);
}
`;

export const SPARROW_FS = /* glsl */ `${HEAD}
in vec2 vP;
in float vFlap;
in float vZ;
out vec4 o;

void main() {
  vec2 p = vP;
  float body = 1.0 - length(vec2(p.x + 0.02, p.y) / vec2(0.44, 0.17 + 0.05 * p.x));
  float head = 1.0 - length((p - vec2(0.40, 0.07)) / vec2(0.15, 0.135));
  float beak = min(0.60 - p.x, 0.05 - abs(p.y - 0.06) - (p.x - 0.50) * 0.45) * 8.0;
  if (p.x < 0.48) beak = -1.0;
  float tail = (0.055 - 0.03 * (p.x + 0.4) - abs(p.y + 0.02 + 0.10 * (p.x + 0.4))) * 9.0;
  if (p.x > -0.3 || p.x < -0.86) tail = -1.0;
  float t = (p.y - 0.05) / (vFlap * 0.88);
  float wing = (mix(0.24, 0.05, t) - abs(p.x - mix(0.05, -0.30, t))) * 5.0;
  if (t < 0.0 || t > 1.0) wing = -1.0;
  if (max(max(max(body, head), max(beak, tail)), wing) < 0.0) discard;
  vec3 skin = mix(vec3(0.34, 0.27, 0.20), vec3(0.15, 0.085, 0.045), smoothstep(-0.08, 0.05, p.y));
  if (wing > max(body, head)) skin = mix(vec3(0.17, 0.10, 0.055), vec3(0.07, 0.05, 0.04), t);
  // The low sun is behind them: edges and spread wings let some of it through.
  float rim = 1.0 - smoothstep(0.0, 0.35, max(max(body, head), wing * 0.5));
  vec3 col = skin * (uSkyLight * 1.7 + uSunLight * (0.10 + 0.22 * rim));
  o = vec4(col, vZ);
}
`;

/**
 * One raindrop per instance, falling through the field to a spot on the soil.
 * Streaks and splashes share this, so every splash is where a drop has landed.
 */
const RAIN_DROP = /* glsl */ `
const float FALL_SPEED = 7.5;
const float SPLASH_SEC = 0.32;
uvec3 mixBits(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
// xyz: where it lands, w: seconds since landing (negative while falling)
vec4 raindrop(out vec3 rnd) {
  uint id = uint(gl_InstanceID);
  float start = fract(float(id) * 0.6180340);
  // Nearby drops are seen for longer stretches, so depth is spread evenly on screen.
  float z = 1.7 * pow(15.0, fract(float(id) * 0.7548777));
  float fall = (0.9 + 0.62 * z) / FALL_SPEED;
  float cycle = fall + SPLASH_SEC;
  float turn = uTime / cycle + start;
  rnd = vec3(mixBits(uvec3(id, uint(floor(turn)), 7u)) >> 8u) / 16777216.0;
  z *= 0.94 + 0.12 * rnd.y;
  float x = (rnd.x * 2.0 - 1.0) * (z * uAspect / LENS * 1.1 + 0.4);
  return vec4(x, terrain(vec2(x, z)), z, fract(turn) * cycle - fall);
}
`;

export const RAIN_VS = /* glsl */ `${HEAD}${RAIN_DROP}
out vec2 vQuad;
out float vAlpha;
void main() {
  vec3 rnd;
  vec4 d = raindrop(rnd);
  vQuad = vec2((gl_VertexID & 1) == 0 ? -1.0 : 1.0, float(gl_VertexID >> 1));
  // The streak is what a drop covers in a moment, and it stops at the ground.
  float height = max(-d.w * FALL_SPEED + vQuad.y * (0.24 + 0.14 * rnd.z), 0.0);
  vec3 pos = d.xyz + vec3(-(0.05 + 0.2 * uWind) * height, height, 0.0);
  float pixel = d.z / (LENS * uRes.y * 0.5);
  float w = max(0.0012, pixel * 0.85);
  pos.x += vQuad.x * w;
  gl_Position = project(pos);
  vAlpha = uShower * mix(0.12, 0.24, rnd.z) * clamp(0.003 / pixel, 0.4, 1.0);
  if (d.w > 0.0 || rnd.z > 0.25 + uShower) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

export const RAIN_FS = /* glsl */ `${HEAD}
in vec2 vQuad;
in float vAlpha;
out vec4 o;
void main() {
  float a = vAlpha * (1.0 - vQuad.x * vQuad.x) * smoothstep(0.0, 0.12, vQuad.y) * (1.0 - vQuad.y * vQuad.y);
  o = vec4((uSkyLight * 2.6 + uSunLight * 0.2) * a, a);
}
`;

/**
 * Sheets of rain too far off to see as drops, hanging behind the near rows.
 * Two depths share one surface, which costs half as much as drawing two.
 */
export const CURTAIN_VS = /* glsl */ `${HEAD}
out vec2 vAt; // metres per metre of distance
void main() {
  const float z = 15.0;
  vAt = vec2((gl_VertexID & 1) == 0 ? -1.0 : 1.0, float(gl_VertexID >> 1)) * vec2(uAspect / LENS * 1.05, 0.62);
  gl_Position = project(vec3(vAt * z, z));
}
`;

export const CURTAIN_FS = /* glsl */ `${HEAD}
in vec2 vAt;
out vec4 o;
// Long falling strands inside broad, slowly passing gusts
float sheet(float scale, float seed) {
  vec2 p = vec2(vAt.x + (0.05 + 0.2 * uWind) * vAt.y, vAt.y) * scale;
  float strand = noise(vec2(p.x * 38.0, p.y * 1.5 + mod(uTime * 12.0, 512.0)) + seed);
  float gusts = noise(vec2(p.x * 0.35 - uTime * (0.25 + uWind * 0.5), p.y * 0.12 + seed));
  return smoothstep(0.35, 1.0, strand) * smoothstep(0.2, 0.85, gusts);
}
void main() {
  float a = (sheet(11.0, 11.0) + sheet(17.0, 47.0)) * smoothstep(0.0, 0.25, vAt.y) * 0.13 * uShower;
  o = vec4(uSkyLight * 2.1 * a, a);
}
`;

export const SPLASH_VS = /* glsl */ `${HEAD}${RAIN_DROP}
out vec2 vQuad;
flat out vec4 vSplash; // age 0 to 1, seed, strength, 1 for the spray or 0 for the ring
void main() {
  vec3 rnd;
  vec4 d = raindrop(rnd);
  int k = gl_VertexID % 6;
  bool spray = gl_VertexID >= 6;
  vQuad = vec2(k == 1 || k == 2 || k == 4 ? 1.0 : -1.0, k == 2 || k == 4 || k == 5 ? 1.0 : -1.0);
  float size = mix(0.014, 0.03, rnd.z * rnd.z);
  // Rings need standing water, which gathers in the furrows between the rows.
  float furrow = smoothstep(0.1, 0.8, -cos((d.x - uRow.y * d.z) / uRow.x * 6.2832));
  vec3 pos = d.xyz + vec3(0.0, 0.004, 0.0);
  if (spray) pos += vec3(vQuad.x * size, (vQuad.y * 0.5 + 0.5) * size * 1.9, 0.0);
  else pos += vec3(vQuad.x, 0.0, vQuad.y) * size * 1.3;
  gl_Position = project(pos);
  vSplash = vec4(d.w / SPLASH_SEC, rnd.y, uShower * (spray ? 1.0 : furrow) * (1.0 - smoothstep(8.0, 16.0, d.z)), spray ? 1.0 : 0.0);
  if (d.w < 0.0 || rnd.z > 0.25 + uShower) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`;

export const SPLASH_FS = /* glsl */ `${HEAD}
in vec2 vQuad;
flat in vec4 vSplash;
out vec4 o;
void main() {
  float age = vSplash.x, a = 0.0;
  if (vSplash.w > 0.5) {
    // Small beads thrown up and out, falling back under gravity
    vec2 p = vec2(vQuad.x, vQuad.y * 0.5 + 0.5);
    for (int i = 0; i < 5; i++) {
      float s = fract(vSplash.y * 7.0 + float(i) * 0.618);
      float lift = 0.45 + 0.5 * fract(s * 5.3);
      vec2 c = vec2((float(i) - 2.0) * 0.4 * (0.6 + s * 0.5) * age, 4.0 * lift * age * (1.0 - age));
      a += smoothstep(0.1, 0.0, length((p - c) * vec2(1.0, 1.9 * 0.5)));
    }
    a *= 0.25 * (1.0 - age * age);
  } else {
    float ring = length(vQuad) - (0.15 + 0.75 * sqrt(age));
    a = smoothstep(0.14, 0.0, abs(ring)) * 0.15 * (1.0 - age);
  }
  a = min(a, 1.0) * vSplash.z;
  o = vec4((uSkyLight * 2.4 + uSunLight * 0.25) * a, a);
}
`;

export const FINAL_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uTex, uBlur, uBloom;
uniform float uTime, uSun, uFocus, uNearScale, uFarScale;
uniform vec2 uRes;
in vec2 uv;
out vec4 o;

${TONEMAP_GLSL}
${DEFOCUS_GLSL}

void main() {
  vec3 c = tsDefocus(texture(uTex, uv), uBlur, uv, uRes, uFocus, uNearScale, uFarScale)
    + texture(uBloom, uv).rgb * (0.10 + uSun * 0.16);
  vec2 v = uv - 0.5;
  c *= 1.0 - dot(v, v) * 0.42;
  c = tsSoftShoulder(c, 0.32);
  c = tsLinearToSrgb(c);
  o = vec4(tsDither(c, gl_FragCoord.xy, uTime), 1.0);
}
`;

import { DEFORM_GLSL, FOG_GLSL, PICTURE_GLSL, TONEMAP_GLSL } from "@tickerscape/theme-sdk/webgl";

const HEAD = /* glsl */ `#version 300 es
precision highp float;
uniform float uTime, uPhase, uWind, uWarmth, uClouds, uFront, uFlame;
${PICTURE_GLSL}
${FOG_GLSL}
${TONEMAP_GLSL}
const vec2 LANTERN = vec2(1080.0, 742.0);
float gustAt(float x) {
  float d = (x - uFront) / (x > uFront ? 160.0 : 620.0);
  return exp(-d * d);
}
vec3 sky(vec3 c) {
  vec3 cold = vec3(0.42, 0.58, 0.96), warm = vec3(1.28, 1.06, 0.78);
  vec3 tint = uWarmth < 0.5 ? mix(cold, vec3(1.0), uWarmth * 2.0) : mix(vec3(1.0), warm, uWarmth * 2.0 - 1.0);
  return c * tint * mix(0.70, 1.14, uWarmth);
}
// Paper grain belongs to the screen, so nothing looks like a sliding sticker.
float paper(vec2 q) {
  return (tsValueNoise(q * 0.55) + tsValueNoise(q * 1.1 + 7.0) - 1.0) * 0.06;
}
vec3 applyLantern(vec3 c, vec2 q, float nearWeight) {
  vec2 d = q - LANTERN;
  float r = length(d * vec2(1.0, 1.15));
  float reach = exp(-r * r / (175.0 * 175.0)) * nearWeight;
  float dusk = mix(1.65, 0.78, uWarmth);
  c *= 1.0 + reach * vec3(1.0, 0.62, 0.24) * (uFlame - 0.55) * 1.95 * dusk;
  c += vec3(1.0, 0.58, 0.22) * exp(-r / 76.0) * 0.078 * uFlame * dusk * nearWeight;
  return c;
}
`;

const BANK_GLSL = /* glsl */ `
float bankLevel(float k, float x) {
  float rise = (uClouds - 0.35) * 165.0 + (0.5 - uWarmth) * 65.0;
  return 548.0 + k * 58.0 - rise * (0.6 + k * 0.2) + (x - 500.0) * 0.022;
}
/** One bank of the sea of clouds: rgb shade in x, cover in y. */
vec2 bank(vec2 q, float level, float scale, float speed, float seed) {
  vec2 p = vec2(q.x * scale, q.y * scale * 2.3);
  vec2 flow = vec2(uPhase * speed + uTime * speed * 0.25, uTime * 0.016);
  float bend = tsFbm(p * 1.4 + seed - flow * 0.55);
  float n = tsFbm(p + seed - flow + bend * 1.25);
  float top = level - (n - 0.45) * 130.0 * (0.0042 / scale);
  float cover = smoothstep(-8.0, 46.0 * 0.0042 / scale, q.y - top);
  float wisps = smoothstep(0.18, 0.62, n + 0.22 * smoothstep(0.0, 120.0, q.y - top));
  float lit = tsFbm(p + seed - flow + bend * 1.25 + vec2(0.05, 0.16));
  float puffs = tsFbm(p * 2.6 + bend * 1.8 - flow * 1.5 + seed);
  float relief = (n - lit) * 4.2 + (puffs - 0.46) * 1.5;
  return vec2(0.5 + relief, cover * mix(0.45, 1.0, wisps));
}
`;

/** Slow light, drawn small: R cloud shadows on the land, G washes in the sky. */
export const SOFT_FS = /* glsl */ `${HEAD}
in vec2 uv;
out vec4 o;
void main() {
  vec2 q = tsPicture(uv);
  o = vec4(
    tsFbm(vec2(q.x * 0.0026 - uPhase * 0.17, q.y * 0.0060)),
    tsFbm(vec2(q.x * 0.0030 - uPhase * 0.10, q.y * 0.0062 + uTime * 0.010)),
    0.0, 1.0
  );
}
`;

/** Two banks of the sea of clouds (shade and cover of each), drawn at a third of the size. */
export const BANKS_FS = /* glsl */ `${HEAD}
uniform float uFirst;
in vec2 uv;
out vec4 o;
${BANK_GLSL}
vec2 at(vec2 q, float k) {
  float level = bankLevel(k, q.x);
  // Nothing of a bank reaches this far above its level.
  if (q.y < level - 140.0) return vec2(0.5, 0.0);
  return bank(q, level, 0.0036 - k * 0.0005, 0.10 + k * 0.05, k * 17.3);
}
void main() {
  vec2 q = tsPicture(uv);
  o = vec4(at(q, uFirst), at(q, uFirst + 1.0));
}
`;

/**
 * Pass 1: Distant sky, mountain ridges, and valley floor (`bg.webp`) + 4-layer sea of clouds.
 * The foreground hillside is now its own RGBA layer (`hill.webp`) drawn in Pass 2, so the sea
 * of clouds flows naturally behind the distant ridges with zero mask-edge hacks.
 */
export const PICTURE_FS = /* glsl */ `${HEAD}
uniform sampler2D uPlate, uMasks, uSoft, uBanksFar, uBanksNear;
in vec2 uv;
out vec4 o;

vec3 plate(vec2 q, float lod) { return textureLod(uPlate, tsTexel(q), lod).rgb; }

vec3 washAt(vec2 q, vec3 here, float lod) {
  return mix(plate(q, lod), here, smoothstep(0.004, 0.03, textureLod(uMasks, tsTexel(q), 4.0).b));
}

void main() {
  vec2 q = tsPicture(uv);
  vec4 soft = texture(uSoft, uv);
  vec3 c = texture(uPlate, tsTexel(q)).rgb;
  // B channel of 2560x1440 masks.webp = distant mountain/ridge depth (0 sky, ~0.3 distant ridges).
  float near = texture(uMasks, tsTexel(q)).b;

  // Sky: soft watercolor washes drift and swirl while paper grain stays fixed.
  float open = 1.0 - smoothstep(0.02, 0.14, textureLod(uMasks, tsTexel(q), 5.0).b);
  open *= smoothstep(470.0, 330.0, q.y);
  if (open > 0.01) {
    float lod = 3.2;
    vec3 grain = c - plate(q, lod);
    vec2 v = vec2(1.0, 0.0) * 46.0 + (vec2(tsValueNoise(q * 0.006), tsValueNoise(q * 0.006 + 31.0)) - 0.5) * 60.0;
    float cycle = uTime * 0.045 + uPhase * 0.035;
    float a = fract(cycle), b = fract(cycle + 0.5);
    vec3 here = plate(q, lod);
    vec3 wa = washAt(q - v * (a - 0.5) * open, here, lod);
    vec3 wb = washAt(q - v * (b - 0.5) * open + vec2(37.0, 9.0) * open, here, lod);
    vec3 wash = mix(wa, wb, abs(a * 2.0 - 1.0));
    wash *= 0.80 + 0.44 * smoothstep(0.25, 0.75, soft.g);
    c = mix(c, wash + grain, open);
  }

  // Cloud shadows travel over the distant ridges.
  c *= mix(1.0, 0.80 + 0.42 * smoothstep(0.25, 0.75, soft.r), smoothstep(0.1, 0.25, near) * 0.8);

  vec3 day = sky(c);

  // Rising markets: rays fan upward from the sun, which sits just behind the far ridge.
  float sunAmt = smoothstep(0.45, 0.96, uWarmth);
  if (sunAmt > 0.01) {
    vec2 fromSun = q - vec2(800.0, 470.0);
    float rayAngle = atan(fromSun.x, -fromSun.y);
    float rays = tsValueNoise(vec2(rayAngle * 5.0 - uPhase * 0.05, uTime * 0.05)) * 0.6
               + tsValueNoise(vec2(rayAngle * 11.0 + uPhase * 0.04, uTime * 0.04 + 5.1)) * 0.4;
    rays = smoothstep(0.38, 0.80, rays) * smoothstep(1.45, 0.75, abs(rayAngle));
    rays *= exp(-length(fromSun) / 330.0) * smoothstep(20.0, 130.0, length(fromSun));
    day += vec3(1.0, 0.74, 0.40) * rays * sunAmt * 0.34 * (1.0 - smoothstep(0.05, 0.25, near));
  }

  // Sea of clouds: fills the valley cleanly behind hill.webp (no hill mask needed!).
  vec4 far = texture(uBanksFar, uv), close = texture(uBanksNear, uv);
  vec2 banks[4] = vec2[4](far.xy, far.zw, close.xy, close.zw);
  vec3 cream = sky(mix(vec3(0.48, 0.44, 0.48), vec3(0.94, 0.74, 0.46), uWarmth));
  vec3 blue = sky(mix(vec3(0.16, 0.22, 0.34), vec3(0.32, 0.34, 0.40), uWarmth));
  vec3 fogged = day;
  for (int i = 0; i < 4; i++) {
    float k = float(i);
    float depth = 0.36 + k * 0.17;
    float behind = 1.0 - smoothstep(depth - 0.06, depth + 0.04, near);
    vec2 cloud = banks[i];
    vec3 tone = mix(blue, cream, clamp(0.28 + cloud.x * 0.65 + k * 0.03, 0.0, 1.15));
    fogged = mix(fogged, tone, cloud.y * behind * (0.66 + 0.10 * k));
  }
  c = fogged * (1.0 + paper(q));

  o = vec4(tsDither(tsLinearToSrgb(tsSoftShoulder(c, 0.13)), gl_FragCoord.xy, uTime), 1.0);
}
`;

/**
 * Pass 2: Independent color-decontaminated foreground hillside (`hill.webp`, 2560x1440 RGBA).
 * Drawn directly over the sea of clouds so clouds show cleanly between fine grass stems.
 * Carries wind-sheen light waves, grounded contact shadows, and full radial lantern ground light.
 */
export const HILL_FS = /* glsl */ `${HEAD}
uniform sampler2D uHill, uSoft;
in vec2 uv;
out vec4 o;

void main() {
  vec2 q = tsPicture(uv);
  vec4 tex = texture(uHill, tsTexel(q));
  if (tex.a < 0.005) discard;

  vec3 c = tex.rgb;

  // Cloud shadows drifting over the grassy hillside.
  float shade = texture(uSoft, uv).r;
  c *= 0.84 + 0.34 * smoothstep(0.25, 0.75, shade);

  // Wind sheen ripples across the grass without stretching pixels.
  float gust = gustAt(q.x);
  float force = uWind + gust * 1.1;
  float roll = sin(q.x * 0.014 + q.y * 0.010 - uPhase * 3.4) * 0.6 + sin(q.x * 0.037 - uPhase * 5.9 + q.y * 0.02) * 0.4;
  c *= 1.0 + max(roll, 0.0) * 0.22 * force + gust * 0.18;

  // Soft grounded contact shadows beneath the boots, seated hip, cloak hem, and lantern base.
  float sBoots = exp(-dot((q - vec2(888.0, 770.0)) / vec2(82.0, 22.0), (q - vec2(888.0, 770.0)) / vec2(82.0, 22.0)));
  float sBody = exp(-dot((q - vec2(1210.0, 750.0)) / vec2(195.0, 34.0), (q - vec2(1210.0, 750.0)) / vec2(195.0, 34.0)));
  float sLantern = exp(-dot((q - vec2(1078.0, 804.0)) / vec2(44.0, 14.0), (q - vec2(1078.0, 804.0)) / vec2(44.0, 14.0)));
  float contactShadow = clamp(sBoots * 0.36 + sBody * 0.32 + sLantern * 0.42, 0.0, 0.48);
  c *= 1.0 - contactShadow;

  c = sky(c) * (1.0 + paper(q));

  // Full radial lantern ground illumination lives strictly on the hillside layer (zero rect seam!).
  c = applyLantern(c, q, 1.0);
  vec2 gd = q - vec2(1080.0, 790.0);
  float dusk = mix(1.65, 0.78, uWarmth);
  float groundPool = exp(-dot(gd / vec2(130.0, 48.0), gd / vec2(130.0, 48.0)));
  c += vec3(0.42, 0.26, 0.08) * groundPool * uFlame * dusk * 0.36;

  vec3 srgb = tsDither(tsLinearToSrgb(tsSoftShoulder(c, 0.13)), gl_FragCoord.xy, uTime);
  o = vec4(srgb * tex.a, tex.a);
}
`;

/**
 * Pass 3: Live2D-style deformable triangle mesh for the grass-free transparent traveller cutout.
 */
export const TRAVELLER_VS = /* glsl */ `${HEAD}
${DEFORM_GLSL}
layout(location = 0) in vec2 aLocal;
uniform vec4 uRect; // (x, y, w, h) in 1600x900 picture coords
out vec2 vUv;
out vec2 vQ;
out float vFold;

void main() {
  vec2 q0 = tsMeshPoint(aLocal, uRect);
  vec2 q = q0;

  float gust = gustAt(1180.0);
  float force = uWind + gust * 1.15;
  float beat = uPhase * 4.2 + uTime * 1.05;

  // Ground anchor: boots, lantern, and lower seated hip stay firmly planted.
  float grounded = smoothstep(715.0, 625.0, q0.y);

  // 1. Gentle torso breathing around chest/shoulders
  float breathWave = sin(uTime * 1.35) * 0.5 + 0.5;
  q += tsPinBreath(q0, vec2(1155.0, 515.0), vec2(120.0, 105.0), 0.009 * breathWave) * grounded;

  // 2. Flowing green cloak hem: pinned at shoulder/collar, billowing cleanly toward trailing hem.
  float cloakRegion = smoothstep(1090.0, 1190.0, q0.x)
                    * smoothstep(430.0, 495.0, q0.y)
                    * smoothstep(770.0, 705.0, q0.y);
  float hemFree = smoothstep(1165.0, 1300.0, q0.x) * smoothstep(750.0, 635.0, q0.y);
  float cloakWeight = clamp(cloakRegion * (0.28 + 0.72 * hemFree), 0.0, 1.0);
  vec3 cloth = tsPinClothWave(
    q0,
    vec2(1155.0, 455.0),
    normalize(vec2(0.70, 0.71)),
    320.0,
    beat,
    0.026,
    (2.0 + 6.4 * force) * cloakWeight,
    (0.8 + 3.2 * force) * cloakWeight
  );
  q += cloth.xy;

  // 3. Subtle independent windswept hair strands
  float hairRegion = smoothstep(432.0, 382.0, q0.y) * smoothstep(1112.0, 1180.0, q0.x);
  vec3 hair = tsPinClothWave(
    q0,
    vec2(1125.0, 365.0),
    normalize(vec2(0.92, -0.22)),
    120.0,
    beat * 1.5 + 1.2,
    0.055,
    (1.4 + 4.2 * force) * hairRegion,
    (0.5 + 2.0 * force) * hairRegion
  );
  q += hair.xy;

  // 4. Micro head breathing nod anchored at neck
  float headRegion = smoothstep(445.0, 405.0, q0.y);
  q = tsPinPivotRotate(q, vec2(1140.0, 418.0), sin(uTime * 0.62) * 0.007 + gust * 0.010, headRegion);

  vUv = vec2(aLocal.x, 1.0 - aLocal.y);
  vQ = q;
  vFold = cloth.z * cloakWeight + hair.z * hairRegion * 0.45;
  gl_Position = tsClip(q);
}
`;

export const TRAVELLER_FS = /* glsl */ `${HEAD}
uniform sampler2D uFigure, uSoft;
in vec2 vUv;
in vec2 vQ;
in float vFold;
out vec4 o;

void main() {
  vec4 tex = texture(uFigure, vUv);
  if (tex.a < 0.01) discard;

  vec3 c = tex.rgb;
  c *= 1.0 + vFold * 0.12;

  float shade = texture(uSoft, (tsTexel(vQ) - uOffset) / uScale + 0.5).r;
  c *= 0.88 + 0.24 * smoothstep(0.25, 0.75, shade);

  c = sky(c) * (1.0 + paper(vQ));

  // Subtle sunlit rim on rally
  float sunRim = smoothstep(0.45, 0.95, uWarmth) * smoothstep(1260.0, 1020.0, vQ.x) * smoothstep(640.0, 320.0, vQ.y);
  c += vec3(0.18, 0.13, 0.06) * sunRim * 0.22;

  // Warm lantern light on the traveller & flame core inside the lantern glass
  c = applyLantern(c, vQ, 1.0);
  vec2 ld = vQ - LANTERN;
  float dusk = mix(1.65, 0.78, uWarmth);
  c += vec3(1.0, 0.60, 0.20) * exp(-pow(length((ld - vec2(0.0, -6.0)) / vec2(22.0, 30.0)), 2.0)) * (uFlame - 0.52) * 0.80 * dusk;

  vec3 srgb = tsDither(tsLinearToSrgb(tsSoftShoulder(c, 0.13)), gl_FragCoord.xy, uTime);
  o = vec4(srgb * tex.a, tex.a);
}
`;

/**
 * Pass 4: Independent foreground wildflowers & grass tufts drawn OVER the lower cloak hem.
 * Roots stay 100% anchored at the bottom (aLocal.y = 1); flower tips sway gently in the breeze
 * independently of the cloak behind them.
 */
export const FOREGROUND_VS = /* glsl */ `${HEAD}
${DEFORM_GLSL}
layout(location = 0) in vec2 aLocal;
uniform vec4 uRect;
out vec2 vUv;
out vec2 vQ;

void main() {
  vec2 q0 = tsMeshPoint(aLocal, uRect);
  float gust = gustAt(q0.x);
  float force = uWind + gust * 1.1;
  // Root is at bottom (aLocal.y == 1.0); tip is at top (aLocal.y == 0.0).
  float tip = 1.0 - aLocal.y;
  float bendWeight = tip * tip;
  float sway = sin(uPhase * 3.1 - q0.x * 0.025) * 0.65 + sin(uPhase * 5.3 - q0.x * 0.048) * 0.35;
  vec2 q = q0 + vec2((0.6 + sway * 1.4) * (1.2 + 3.0 * force) * bendWeight, abs(sway) * 0.4 * force * bendWeight);

  vUv = vec2(aLocal.x, 1.0 - aLocal.y);
  vQ = q;
  gl_Position = tsClip(q);
}
`;

export const FOREGROUND_FS = /* glsl */ `${HEAD}
uniform sampler2D uForeground, uSoft;
in vec2 vUv;
in vec2 vQ;
out vec4 o;

void main() {
  vec4 tex = texture(uForeground, vUv);
  if (tex.a < 0.01) discard;

  vec3 c = tex.rgb;
  float shade = texture(uSoft, (tsTexel(vQ) - uOffset) / uScale + 0.5).r;
  c *= 0.88 + 0.24 * smoothstep(0.25, 0.75, shade);
  c = sky(c) * (1.0 + paper(vQ));
  c = applyLantern(c, vQ, 1.0);

  vec3 srgb = tsDither(tsLinearToSrgb(tsSoftShoulder(c, 0.13)), gl_FragCoord.xy, uTime);
  o = vec4(srgb * tex.a, tex.a);
}
`;

export const SPRITE_VS = /* glsl */ `${HEAD}
layout(location = 0) in vec4 aPlace; // x, y, size, kind (0 petal, 1 golden fleck, 2 bird)
layout(location = 1) in vec4 aLook;  // turn or wing beat, flip, strength, nearness
out vec2 vP, vQ;
flat out vec4 vPlace, vLook;
void main() {
  vP = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  vec2 d = vP * aPlace.z;
  if (aPlace.w < 0.5) {
    d.y *= 0.25 + 0.75 * abs(cos(aLook.y));
    d = vec2(d.x * cos(aLook.x) - d.y * sin(aLook.x), d.x * sin(aLook.x) + d.y * cos(aLook.x));
  }
  vQ = aPlace.xy + d;
  vPlace = aPlace;
  vLook = aLook;
  gl_Position = tsClip(vQ);
}
`;

export const SPRITE_FS = /* glsl */ `${HEAD}
uniform sampler2D uMasks, uHill;
in vec2 vP, vQ;
flat in vec4 vPlace, vLook;
out vec4 o;
void main() {
  float ridgeNear = texture(uMasks, tsTexel(vQ)).b;
  float hillAlpha = texture(uHill, tsTexel(vQ)).a;
  float near = max(ridgeNear, hillAlpha);
  float open = vLook.w > 0.9 ? 1.0 : 1.0 - smoothstep(0.5, 0.75, near);
  float lamp = exp(-length(vQ - LANTERN) / 130.0) * uFlame;
  if (vPlace.w > 1.5) {
    float x = abs(vP.x);
    float wing = -0.10 - vLook.x * 0.55 * x * (1.3 - x) + 0.25 * x * x;
    float a = smoothstep(0.16, 0.06, abs(vP.y - wing) / (1.1 - 0.7 * x)) * smoothstep(1.0, 0.9, x);
    a = max(a, smoothstep(0.26, 0.14, length(vP * vec2(0.9, 1.6) + vec2(0.0, 0.16))));
    a *= vLook.z * open;
    o = vec4(tsLinearToSrgb(sky(vec3(0.050, 0.060, 0.085))) * a, a);
    return;
  }
  if (vPlace.w > 0.5) {
    float r = length(vP);
    float a = smoothstep(0.5, 0.2, r) + 0.28 * pow(max(0.0, 1.0 - r), 2.0);
    vec3 gold = mix(vec3(0.95, 0.62, 0.22), vec3(1.0, 0.86, 0.55), smoothstep(0.5, 1.1, vLook.z));
    a *= min(1.0, vLook.z) * (1.0 - smoothstep(0.5, 0.75, near));
    o = vec4(gold * a, a * 0.75);
    return;
  }
  // Petal with a painted outline, a notch at the tip and a paler back.
  float half_ = 0.50 * pow(max(0.0, 1.0 - vP.x * vP.x), 0.75) * (0.82 + 0.28 * vP.x);
  float edge = half_ - abs(vP.y + 0.10 * vP.x * vP.x);
  float px = 1.6 / vPlace.z;
  float a = smoothstep(0.0, px, edge);
  float back = step(0.0, cos(vLook.y));
  vec3 tone = mix(vec3(0.36, 0.40, 0.72), vec3(0.62, 0.62, 0.88), back * 0.6 + 0.4 * (vP.x * 0.5 + 0.5));
  tone = mix(tone, vec3(0.10, 0.11, 0.24), smoothstep(px * 2.4, px * 0.8, edge) * 0.8);
  tone *= 1.0 + paper(vQ) * 2.0;
  tone = sky(tone) + tone * vec3(1.0, 0.62, 0.25) * lamp * 1.5;
  a *= vLook.z * open * 0.94;
  o = vec4(tsLinearToSrgb(tone) * a, a);
}
`;

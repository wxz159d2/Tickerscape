import { FOG_GLSL, PICTURE_GLSL, TONEMAP_GLSL } from "@tickerscape/theme-sdk/webgl";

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
`;

/** Positions are pixels of a 1600x900 view of the painting, y down. */
export const PICTURE_FS = /* glsl */ `${HEAD}
uniform sampler2D uPlate, uMasks;
in vec2 uv;
out vec4 o;

vec3 plate(vec2 q, float lod) { return textureLod(uPlate, tsTexel(q), lod).rgb; }

// Never carries hair or hills into the sky.
vec3 washAt(vec2 q, vec3 here, float lod) {
  return mix(plate(q, lod), here, smoothstep(0.004, 0.03, textureLod(uMasks, tsTexel(q), 4.0).b));
}

/** One bank of the sea of clouds: rgb shade in x, cover in y. */
vec2 bank(vec2 q, float level, float scale, float speed, float seed) {
  vec2 p = vec2(q.x * scale, q.y * scale * 2.3);
  vec2 flow = vec2(uPhase * speed + uTime * speed * 0.25, uTime * 0.016);
  // The second noise bends the first one, so the cloud boils instead of sliding.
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

void main() {
  vec2 q = tsPicture(uv);
  vec3 m = texture(uMasks, tsTexel(q)).rgb;
  float gust = gustAt(q.x);
  float force = uWind + gust * 1.1;

  // Edge-safe grass micro-sway: clamped inside m.g so ridges & cloak never smear; wind reads via light waves
  float roll = sin(q.x * 0.014 + q.y * 0.010 - uPhase * 3.4) * 0.6 + sin(q.x * 0.037 - uPhase * 5.9 + q.y * 0.02) * 0.4;
  float blades = tsValueNoise(vec2(q.x * 0.09 - uPhase * 2.0, q.y * 0.03)) - 0.5;
  vec2 grassCand = q - vec2((0.6 + roll) * 1.15 * force + blades * 0.95 * force, (roll * 0.35 + gust * 0.4) * force) * m.g;
  float candGrass = texture(uMasks, tsTexel(grassCand)).g;
  vec2 src = mix(q, grassCand, smoothstep(0.15, 0.55, candGrass) * smoothstep(0.15, 0.55, m.g));

  // Edge-safe cloth & hair micro-ripple: strictly interior-clamped to m.r so watercolor silhouette stays razor-sharp
  vec2 along = normalize(vec2(0.72, 0.69));
  float run = dot(q - vec2(1180.0, 470.0), along);
  float beat = uPhase * 4.2 + uTime * 0.85;
  float fold = sin(run * 0.034 - beat) * 0.65 + sin(run * 0.061 - beat * 1.45 + q.x * 0.01) * 0.35;
  float hairWave = sin(q.x * 0.10 - beat * 1.8 + q.y * 0.05) * 0.7 + sin(q.y * 0.16 - beat * 1.2) * 0.5;
  vec2 cloth = vec2(-along.y, along.x) * fold * (0.9 + 1.4 * force) + along * force * 0.7;
  vec2 hair = vec2(0.6 + hairWave * 0.6, hairWave * 0.45) * (0.45 + 0.75 * force);
  vec2 clothCand = src - mix(hair, cloth, smoothstep(405.0, 450.0, q.y)) * m.r;
  float candCloth = texture(uMasks, tsTexel(clothCand)).r;
  src = mix(src, clothCand, smoothstep(0.18, 0.62, candCloth) * smoothstep(0.18, 0.62, m.r));

  // Subtle interior breathing in the shoulders
  vec2 back = q - vec2(1190.0, 500.0);
  src -= back * 0.004 * (0.5 + 0.5 * sin(uTime * 1.35)) * exp(-dot(back / vec2(85.0, 75.0), back / vec2(85.0, 75.0))) * m.r;

  vec3 c = texture(uPlate, tsTexel(src)).rgb;
  float near = texture(uMasks, tsTexel(src)).b;

  // Sky: the soft washes drift and swirl, while the paper stays where it is.
  float open = 1.0 - smoothstep(0.02, 0.14, textureLod(uMasks, tsTexel(q), 5.0).b);
  open *= smoothstep(470.0, 330.0, q.y);
  if (open > 0.01) {
    float lod = 3.2;
    vec3 grain = c - plate(src, lod);
    vec2 v = vec2(1.0, 0.0) * 46.0 + (vec2(tsValueNoise(q * 0.006), tsValueNoise(q * 0.006 + 31.0)) - 0.5) * 60.0;
    float cycle = uTime * 0.045 + uPhase * 0.035;
    float a = fract(cycle), b = fract(cycle + 0.5);
    vec3 here = plate(q, lod);
    vec3 wa = washAt(q - v * (a - 0.5) * open, here, lod);
    vec3 wb = washAt(q - v * (b - 0.5) * open + vec2(37.0, 9.0) * open, here, lod);
    vec3 wash = mix(wa, wb, abs(a * 2.0 - 1.0));
    float bloom = tsFbm(vec2(q.x * 0.0030 - uPhase * 0.10, q.y * 0.0062 + uTime * 0.010));
    wash *= 0.80 + 0.44 * smoothstep(0.25, 0.75, bloom);
    c = mix(c, wash + grain, open);
  }
  // Cloud shadows travel over the hills and the meadow.
  float shade = tsFbm(vec2(q.x * 0.0026 - uPhase * 0.17, q.y * 0.0060));
  c *= mix(1.0, 0.80 + 0.42 * smoothstep(0.25, 0.75, shade), smoothstep(0.1, 0.25, near) * 0.8);
  // Wind turns the pale side of the grass up, and travels as soft fabric-fold shading across the cloak.
  c *= 1.0 + m.g * (max(roll, 0.0) * 0.36 * force + gust * 0.26);
  c *= 1.0 + m.r * (fold * 0.095 * (0.6 + force * 0.65));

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

  // Sea of clouds: dramatic surge on crash, parting low & golden on rally.
  float rise = (uClouds - 0.35) * 165.0 + (0.5 - uWarmth) * 65.0;
  vec3 cream = sky(mix(vec3(0.48, 0.44, 0.48), vec3(0.94, 0.74, 0.46), uWarmth));
  vec3 blue = sky(mix(vec3(0.16, 0.22, 0.34), vec3(0.32, 0.34, 0.40), uWarmth));
  vec3 fogged = day;
  for (int i = 0; i < 4; i++) {
    float k = float(i);
    float level = 548.0 + k * 58.0 - rise * (0.6 + k * 0.2) + (q.x - 500.0) * 0.022;
    float depth = 0.36 + k * 0.17;
    float behind = 1.0 - smoothstep(depth - 0.06, depth + 0.04, near);
    if (behind < 0.01) continue;
    vec2 cloud = bank(q, level, 0.0036 - k * 0.0005, 0.10 + k * 0.05, k * 17.3);
    vec3 tone = mix(blue, cream, clamp(0.28 + cloud.x * 0.65 + k * 0.03, 0.0, 1.15));
    fogged = mix(fogged, tone, cloud.y * behind * (0.66 + 0.10 * k));
  }
  c = fogged * (1.0 + paper(q));

  // The lantern breathes light onto the cloak, boots and grass (stands out vividly as a beacon on crash).
  vec2 d = q - LANTERN;
  float r = length(d * vec2(1.0, 1.15));
  float reach = exp(-r * r / (165.0 * 165.0)) * smoothstep(0.75, 0.95, near);
  float dusk = mix(1.65, 0.78, uWarmth);
  c *= 1.0 + reach * vec3(1.0, 0.62, 0.24) * (uFlame - 0.58) * 2.1 * dusk;
  c += vec3(1.0, 0.60, 0.20) * exp(-pow(length((d - vec2(0.0, -6.0)) / vec2(26.0, 34.0)), 2.0)) * (uFlame - 0.52) * 0.85 * dusk;
  c += vec3(1.0, 0.58, 0.22) * exp(-r / 68.0) * 0.085 * uFlame * dusk;

  o = vec4(tsDither(tsLinearToSrgb(tsSoftShoulder(c, 0.13)), gl_FragCoord.xy, uTime), 1.0);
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
uniform sampler2D uMasks;
in vec2 vP, vQ;
flat in vec4 vPlace, vLook;
out vec4 o;
void main() {
  float near = texture(uMasks, tsTexel(vQ)).b;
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

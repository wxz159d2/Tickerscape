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
  float reach = exp(-r * r / (170.0 * 170.0)) * nearWeight;
  float dusk = mix(1.65, 0.78, uWarmth);
  c *= 1.0 + reach * vec3(1.0, 0.62, 0.24) * (uFlame - 0.58) * 2.0 * dusk;
  c += vec3(1.0, 0.58, 0.22) * exp(-r / 72.0) * 0.075 * uFlame * dusk * nearWeight;
  return c;
}
`;

/**
 * Pass 1: Cleanly inpainted background landscape (zero UV warping!).
 * Renders living watercolor sky wash, cloud shadows, diagonal golden sunbeams on rally,
 * 4-layer billowing sea of clouds, and hillside lantern ground bounce.
 */
export const PICTURE_FS = /* glsl */ `${HEAD}
uniform sampler2D uPlate, uMasks;
in vec2 uv;
out vec4 o;

vec3 plate(vec2 q, float lod) { return textureLod(uPlate, tsTexel(q), lod).rgb; }

vec3 washAt(vec2 q, vec3 here, float lod) {
  return mix(plate(q, lod), here, smoothstep(0.004, 0.03, textureLod(uMasks, tsTexel(q), 4.0).b));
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

void main() {
  vec2 q = tsPicture(uv);
  vec3 c = texture(uPlate, tsTexel(q)).rgb;
  float rawNear = texture(uMasks, tsTexel(q)).b;

  // Exclude the old painted traveller silhouette from background cloud occlusion:
  // above the hillside slope, clamp nearness so clouds flow cleanly behind the live cutout.
  float hillSlopeY = 930.0 - q.x * 0.255;
  float near = q.y < hillSlopeY ? min(rawNear, 0.44) : rawNear;

  // Sky: soft watercolor washes drift and swirl while paper grain stays fixed.
  float open = 1.0 - smoothstep(0.02, 0.14, min(textureLod(uMasks, tsTexel(q), 5.0).b, q.y < hillSlopeY ? 0.44 : 1.0));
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
    float bloom = tsFbm(vec2(q.x * 0.0030 - uPhase * 0.10, q.y * 0.0062 + uTime * 0.010));
    wash *= 0.80 + 0.44 * smoothstep(0.25, 0.75, bloom);
    c = mix(c, wash + grain, open);
  }

  // Cloud shadows travel over the hills and meadow.
  float shade = tsFbm(vec2(q.x * 0.0026 - uPhase * 0.17, q.y * 0.0060));
  c *= mix(1.0, 0.80 + 0.42 * smoothstep(0.25, 0.75, shade), smoothstep(0.1, 0.25, near) * 0.8);

  // Wind sheen ripples across the hillside grass without stretching a single background pixel.
  float hillMask = smoothstep(hillSlopeY - 25.0, hillSlopeY + 35.0, q.y);
  float gust = gustAt(q.x);
  float force = uWind + gust * 1.1;
  float roll = sin(q.x * 0.014 + q.y * 0.010 - uPhase * 3.4) * 0.6 + sin(q.x * 0.037 - uPhase * 5.9 + q.y * 0.02) * 0.4;
  c *= 1.0 + hillMask * (max(roll, 0.0) * 0.20 * force + gust * 0.16);

  vec3 day = sky(c);

  // Golden-hour crepuscular sunbeams sweeping across the open valley on rally.
  float sunAmt = smoothstep(0.45, 0.96, uWarmth);
  if (sunAmt > 0.01) {
    vec2 sunOrigin = vec2(320.0, -140.0);
    vec2 toSun = q - sunOrigin;
    float rayAngle = toSun.x / max(toSun.y, 80.0);
    float rays = tsValueNoise(vec2(rayAngle * 7.5 - uPhase * 0.12, uTime * 0.06))
               * tsValueNoise(vec2(rayAngle * 16.0 + uPhase * 0.08, uTime * 0.04 + 5.1));
    rays = smoothstep(0.18, 0.65, rays) * smoothstep(780.0, 120.0, q.y) * smoothstep(1.8, 0.15, abs(rayAngle - 0.55));
    day += vec3(1.0, 0.78, 0.42) * rays * sunAmt * 0.28 * (1.0 - smoothstep(0.65, 0.95, near));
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
  c = applyLantern(c, q, hillMask);

  o = vec4(tsDither(tsLinearToSrgb(tsSoftShoulder(c, 0.13)), gl_FragCoord.xy, uTime), 1.0);
}
`;

/**
 * Pass 2: Live2D-style deformable triangle mesh for the transparent RGBA traveller cutout.
 * Boots & lantern stay 100% anchored to the hill; chest breathes gently; cloak ripples with
 * a genuine traveling wind wave over the clean inpainted mountain ridge; hair strands flutter
 * freely against the open twilight sky.
 */
export const TRAVELLER_VS = /* glsl */ `${HEAD}
${DEFORM_GLSL}
layout(location = 0) in vec2 aLocal;
uniform vec4 uRect; // (x, y, w, h) in 1600x900 picture coords
out vec2 vUv;
out vec2 vQ;
out float vFold;
out float vCloakMask;

void main() {
  vec2 q0 = tsMeshPoint(aLocal, uRect);
  vec2 q = q0;

  float gust = gustAt(1180.0);
  float force = uWind + gust * 1.15;
  float beat = uPhase * 4.4 + uTime * 1.15;

  // Ground anchor: everything below y=690 (boots, lantern, grass base) stays firmly planted.
  float grounded = smoothstep(715.0, 620.0, q0.y);

  // 1. Subtle organic torso breathing around chest/shoulders (1160, 505)
  float breathWave = sin(uTime * 1.35) * 0.5 + 0.5;
  q += tsPinBreath(q0, vec2(1155.0, 515.0), vec2(125.0, 115.0), 0.014 * breathWave) * grounded;

  // 2. Flowing green cloak wave: pinned at shoulder/collar (1155, 455), flowing down-right to hem (1450, 720)
  float cloakRegion = smoothstep(1075.0, 1175.0, q0.x)
                    * smoothstep(420.0, 480.0, q0.y)
                    * smoothstep(765.0, 695.0, q0.y);
  // Keep the lower seated edge near the grass gently pinned, letting the outer trailing hem billow freely!
  float hemFree = smoothstep(1150.0, 1290.0, q0.x) * smoothstep(740.0, 620.0, q0.y);
  float cloakWeight = clamp(cloakRegion * (0.35 + 0.65 * hemFree), 0.0, 1.0);
  vec3 cloth = tsPinClothWave(
    q0,
    vec2(1155.0, 455.0),
    normalize(vec2(0.70, 0.71)),
    320.0,
    beat,
    0.026,
    (3.2 + 9.5 * force) * cloakWeight,
    (1.2 + 4.5 * force) * cloakWeight
  );
  q += cloth.xy;

  // 3. Independent windswept hair strands: pinned at crown/face (1135, 365), fluttering right/up-right
  float hairRegion = smoothstep(435.0, 385.0, q0.y) * smoothstep(1105.0, 1175.0, q0.x);
  vec3 hair = tsPinClothWave(
    q0,
    vec2(1125.0, 365.0),
    normalize(vec2(0.92, -0.22)),
    120.0,
    beat * 1.55 + 1.2,
    0.055,
    (2.4 + 5.8 * force) * hairRegion,
    (0.8 + 2.8 * force) * hairRegion
  );
  q += hair.xy;

  // 4. Tiny gentle head nod/turn breathing (strictly subtle, anchored at neck 1140, 415)
  float headRegion = smoothstep(445.0, 405.0, q0.y);
  q = tsPinPivotRotate(q, vec2(1140.0, 418.0), sin(uTime * 0.62) * 0.012 + gust * 0.015, headRegion);

  vUv = vec2(aLocal.x, 1.0 - aLocal.y);
  vQ = q;
  vFold = cloth.z * cloakWeight + hair.z * hairRegion * 0.5;
  vCloakMask = cloakWeight;
  gl_Position = tsClip(q);
}
`;

export const TRAVELLER_FS = /* glsl */ `${HEAD}
uniform sampler2D uFigure;
in vec2 vUv;
in vec2 vQ;
in float vFold;
in float vCloakMask;
out vec4 o;

void main() {
  vec4 tex = texture(uFigure, vUv);
  if (tex.a < 0.01) discard;

  vec3 c = tex.rgb;

  // Moving fabric fold shading synced to the live vertex wave
  c *= 1.0 + vFold * 0.14;

  // Cloud shadow mottling so the traveller shares the exact sky lighting
  float shade = tsFbm(vec2(vQ.x * 0.0026 - uPhase * 0.17, vQ.y * 0.0060));
  c *= 0.88 + 0.24 * smoothstep(0.25, 0.75, shade);

  // Match background mood grading & screen-space paper grain
  c = sky(c) * (1.0 + paper(vQ));

  // Subtle rim-light on rally (warm sunlit top-left edge) so cutout fuses into the golden sky
  float sunRim = smoothstep(0.45, 0.95, uWarmth) * smoothstep(1260.0, 1020.0, vQ.x) * smoothstep(640.0, 320.0, vQ.y);
  c += vec3(0.18, 0.13, 0.06) * sunRim * 0.25;

  // Warm flickering lantern glow onto cloak, boots, and lantern glass itself
  c = applyLantern(c, vQ, 1.0);
  vec2 ld = vQ - LANTERN;
  float dusk = mix(1.65, 0.78, uWarmth);
  c += vec3(1.0, 0.60, 0.20) * exp(-pow(length((ld - vec2(0.0, -6.0)) / vec2(26.0, 34.0)), 2.0)) * (uFlame - 0.52) * 0.85 * dusk;

  vec3 srgb = tsDither(tsLinearToSrgb(tsSoftShoulder(c, 0.13)), gl_FragCoord.xy, uTime);
  o = vec4(srgb * tex.a, tex.a);
}
`;

/**
 * Pass 3: Procedural watercolor hillside grass blades swaying cleanly in the breeze.
 * Replaces painted-grass UV stretching with crisp, organic tapered geometry blades.
 */
export const GRASS_VS = /* glsl */ `${HEAD}
layout(location = 0) in vec4 aBlade; // rootX, rootY, height, lean
layout(location = 1) in vec4 aStyle; // width, seed, hueShift, depth
out vec2 vLocal;
out vec2 vQ;
out float vSeed;
out float vHue;

void main() {
  // 5-segment tapered ribbon (12 vertices per blade, triangle strip via indexed or quad? Use 6-vertex triangle pair per segment? No, 10 verts -> 8 triangles)
  // Using TRIANGLE_STRIP with 10 vertices per blade (5 levels, t = 0..1)
  float t = float(gl_VertexID >> 1) / 4.0;
  float side = (gl_VertexID & 1) == 0 ? -1.0 : 1.0;

  vec2 root = aBlade.xy;
  float h = aBlade.z;
  float lean = aBlade.w;
  float w = aStyle.x * (1.0 - t * 0.88);
  float seed = aStyle.y;

  float gust = gustAt(root.x);
  float force = uWind + gust * 1.25;
  float sway = sin(uPhase * 3.2 - root.x * 0.015 + seed * 6.283) * 0.65
             + sin(uPhase * 5.6 - root.x * 0.032 + seed * 11.0) * 0.35;
  float bend = (lean + (0.28 + sway * 0.55) * force) * t * t;

  // Constant-length arc approximation so blades bend gracefully without stretching
  float dx = sin(bend) * h * t;
  float dy = -cos(bend * 0.72) * h * t;
  vec2 tangent = normalize(vec2(cos(bend) * bend * 0.4 + sin(bend), -cos(bend * 0.72)));
  vec2 normal = vec2(-tangent.y, tangent.x);

  vec2 q = root + vec2(dx, dy) + normal * (side * w * 0.5);
  vLocal = vec2(side, t);
  vQ = q;
  vSeed = seed;
  vHue = aStyle.z;
  gl_Position = tsClip(q);
}
`;

export const GRASS_FS = /* glsl */ `${HEAD}
in vec2 vLocal;
in vec2 vQ;
in float vSeed;
in float vHue;
out vec4 o;

void main() {
  float edge = abs(vLocal.x);
  float tipFade = smoothstep(1.0, 0.88, vLocal.y);
  float aa = smoothstep(1.0, 0.72, edge) * smoothstep(0.0, 0.08, vLocal.y) * tipFade;
  if (aa < 0.02) discard;

  // Watercolor olive/sage blade fill with subtle hand-inked outer edge
  vec3 base = mix(vec3(0.085, 0.125, 0.072), vec3(0.165, 0.195, 0.095), vLocal.y * 0.75 + vHue * 0.25);
  vec3 ink = vec3(0.032, 0.045, 0.035);
  vec3 c = mix(base, ink, smoothstep(0.55, 0.92, edge) * 0.68);
  c = sky(c) * (1.0 + paper(vQ) * 1.4);
  c = applyLantern(c, vQ, 1.0);

  vec3 srgb = tsDither(tsLinearToSrgb(tsSoftShoulder(c, 0.13)), gl_FragCoord.xy, uTime);
  float a = aa * 0.88;
  o = vec4(srgb * a, a);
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

import { FOG_GLSL, PICTURE_GLSL, TONEMAP_GLSL } from "@tickerscape/theme-sdk/webgl";
import { CENTRE_Y, FOCAL } from "./jelly.ts";

const HEAD = /* glsl */ `#version 300 es
precision highp float;
uniform float uTime, uSwellPhase, uSwell, uLight, uMurk;
${PICTURE_GLSL}
const vec3 AQUA = vec3(0.22, 0.82, 1.0);
const vec3 ROSE = vec3(0.95, 0.42, 0.72);
vec3 daylight() { return mix(vec3(0.18, 0.30, 0.52), vec3(1.38, 1.30, 1.14), uLight); }
// Colour of the open water behind everything at a row of the picture.
vec3 water(float y) {
  return mix(vec3(0.012, 0.105, 0.150), vec3(0.004, 0.040, 0.085), clamp(y / 620.0, 0.0, 1.0)) * daylight();
}
// Share of an object's own colour that survives z metres of water.
float through(float z) { return exp(-z * mix(0.030, 0.105, uMurk)); }
vec3 pigment(float hue) { return hue > 0.75 ? ROSE : hue > 0.25 ? vec3(0.62, 0.60, 1.0) : AQUA; }
`;

const OCCLUDE = /* glsl */ `
uniform sampler2D uDepth;
float reefAt(vec2 q) { return 1.5 * pow(24.0, texture(uDepth, tsTexel(q)).r); }
float unhidden(vec2 q, float z) { return smoothstep(0.92, 1.04, reefAt(q) / z); }
`;

/** Slow, soft things, drawn at a quarter of the size: RG refraction, B silt, A light shafts. */
export const SOFT_FS = /* glsl */ `${HEAD}
in vec2 uv;
out vec4 o;
${FOG_GLSL}
void main() {
  vec2 q = tsPicture(uv);
  // Shafts of light lean out from one point above the picture.
  vec2 ray = q - vec2(420.0, -520.0);
  float angle = ray.x / ray.y;
  float beams = tsValueNoise(vec2(angle * 11.0 + uTime * 0.05, uTime * 0.07))
    * tsValueNoise(vec2(angle * 27.0 - uTime * 0.09, uTime * 0.11 + 4.0));
  beams = smoothstep(0.16, 0.62, beams) * exp(-max(q.y, 0.0) / 430.0) * smoothstep(1.35, 0.2, abs(angle));
  o = vec4(
    vec2(tsValueNoise(q * 0.012 + uTime * 0.21), tsValueNoise(q * 0.012 - uTime * 0.17 + 5.0)) - 0.5,
    tsFbm(q * vec2(0.0028, 0.0055) - vec2(uTime * 0.016, uTime * -0.004)),
    beams
  );
}
`;

/** Positions are pixels of a 1600x900 view of the reef, y down. */
export const REEF_FS = /* glsl */ `${HEAD}
uniform sampler2D uPlate, uSoft;
uniform vec4 uJellies[12]; // position in metres, glow (negative is rose)
in vec2 uv;
out vec4 o;
${OCCLUDE}
${FOG_GLSL}
${TONEMAP_GLSL}

// Soft corals and grass: foot x, foot y, height, half width.
const vec4 SOFT[11] = vec4[11](
  vec4(1045.0, 728.0, 125.0, 62.0), vec4(1112.0, 690.0, 118.0, 62.0), vec4(1180.0, 640.0, 80.0, 45.0),
  vec4(430.0, 585.0, 115.0, 42.0), vec4(637.0, 585.0, 92.0, 44.0), vec4(245.0, 558.0, 105.0, 66.0),
  vec4(88.0, 596.0, 88.0, 52.0), vec4(375.0, 540.0, 66.0, 40.0), vec4(1290.0, 452.0, 72.0, 46.0),
  vec4(470.0, 930.0, 225.0, 205.0), vec4(1500.0, 690.0, 95.0, 110.0)
);

float caustic(vec2 p) {
  vec2 a = p + vec2(tsValueNoise(p * 0.9 + uTime * 0.13), tsValueNoise(p * 0.9 - uTime * 0.11 + 8.0)) * 1.3;
  float n = abs(tsValueNoise(a * 1.7 + uTime * 0.10) - 0.5) + abs(tsValueNoise(a * 2.9 - uTime * 0.13) - 0.5) * 0.6;
  return pow(max(0.0, 1.0 - n * 2.3), 5.0);
}

void main() {
  vec2 q = tsPicture(uv);
  vec2 src = q;
  vec4 soft = texture(uSoft, uv);
  for (int i = 0; i < 11; i++) {
    vec4 s = SOFT[i];
    float up = (s.y - q.y) / s.z;
    if (up < 0.0 || up > 1.6) continue;
    float own = exp(-pow((q.x - s.x) / s.w, 2.0)) * smoothstep(1.6, 1.0, up);
    float lag = uSwellPhase * 0.75 - up * 0.9 - s.x * 0.0016;
    float sway = sin(lag) + 0.35 * sin(lag * 2.3 + float(i)) + 0.12 * sin(uTime * 2.1 + q.x * 0.09);
    src.x -= sway * own * pow(up, 1.4) * s.z * (0.030 + 0.085 * uSwell);
    src.y -= abs(sway) * own * up * 1.6 * uSwell;
  }
  // Slow refraction in the distance.
  float bendy = smoothstep(4.0, 20.0, reefAt(q));
  src += soft.rg * 3.2 * bendy;

  vec3 c = texture(uPlate, tsTexel(src)).rgb;
  float z = reefAt(src);
  float solid = smoothstep(34.0, 26.0, z);
  vec3 world = vec3((q.x - 800.0) / ${FOCAL}.0 * z, (${CENTRE_Y}.0 - q.y) / ${FOCAL}.0 * z, z);

  c *= daylight();
  // Clouds above the surface make the whole reef breathe between dim and bright.
  if (solid > 0.0) {
    float roam = tsFbm(world.xz * 0.16 + vec2(uTime * 0.035, 0.0));
    c *= mix(1.0, 0.72 + 0.62 * roam, solid);
    float net = caustic(world.xz * 0.9 + world.y * 0.35) * solid;
    c += c * net * (0.20 + 2.1 * uLight) * exp(-z * 0.082) * (1.0 - 0.62 * uMurk);

    // Light of the jellyfish on the coral, with real distances.
    for (int i = 0; i < 12; i++) {
      vec4 j = uJellies[i];
      if (j.w == 0.0) continue;
      vec3 d = world - j.xyz;
      float on = abs(j.w) / (0.55 + dot(d, d) * 0.85);
      c += (c * 5.5 + 0.006) * (j.w > 0.0 ? AQUA : ROSE) * on * solid * through(z);
    }
  }

  // The water of the painting just above the ridge, so far rock melts into it.
  vec3 open = textureLod(uPlate, tsTexel(vec2(q.x, min(q.y, 215.0))), 5.0).rgb * daylight();
  float far = 1.5 * pow(24.0, textureLod(uDepth, tsTexel(src), 3.0).r);
  // The hole of the arch keeps its painted shade.
  far = mix(far, min(far, 15.0), smoothstep(300.0, 360.0, q.y));
  z = mix(z, min(z, 15.0), smoothstep(300.0, 360.0, q.y));
  float haze = 1.0 - exp(-mix(z, far, smoothstep(9.0, 14.0, z)) * mix(0.004, 0.115, uMurk));
  c = mix(c, open, haze * mix(0.45, 0.94, uMurk));
  // Clouds of fine sediment.
  c = mix(c, open * 1.25 + vec3(0.003, 0.008, 0.009), smoothstep(0.42, 0.82, soft.b) * smoothstep(1.8, 7.0, z) * (0.05 + 0.42 * uMurk));

  c += vec3(0.16, 0.52, 0.58) * soft.a * (1.0 - exp(-max(min(z, 16.0) - 1.6, 0.0) * 0.14)) * uLight * uLight * 0.95 * (1.0 - 0.52 * uMurk);
  // Sunlight breaks on the surface far above.
  float top = exp(-max(q.y, 0.0) / 76.0) * exp(-pow((q.x - 480.0) / 640.0, 2.0));
  float glitter = 0.35 + 0.9 * tsValueNoise(vec2(q.x * 0.016 + uTime * 0.35, q.y * 0.05 - uTime * 0.2));
  c += vec3(0.16, 0.44, 0.48) * top * glitter * uLight * 0.78;

  o = vec4(tsDither(tsLinearToSrgb(tsSoftShoulder(c, 0.14)), gl_FragCoord.xy, uTime), 1.0);
}
`;

export const BELL_VS = /* glsl */ `${HEAD}
layout(location = 0) in vec2 aAt; // around 0..1, from the top 0 to the rim 1
uniform vec4 uPlace;              // position in metres, radius
uniform vec4 uLook;               // squeeze, hue, glow, presence
uniform vec3 uUp, uSide, uFront;
uniform float uSeed, uFocal;
out vec2 vAt, vQ;
out vec3 vNormal, vWorld;

vec3 shape(float a, float v) {
  float s = uLook.x;
  float bend = v * 1.62;
  // The squeeze runs from the top down, so the rim closes last.
  float close = s * smoothstep(0.15, 1.0, v) * 0.34;
  float r = sin(min(bend, 1.5708)) * (1.0 - close);
  float y = cos(bend) * 0.66 * (1.0 + 0.22 * s) - 0.28 * s * v * v;
  // Eight soft lobes on the rim, and a slow wobble.
  float rim = smoothstep(0.72, 1.0, v);
  r *= 1.0 + rim * (0.035 * cos(a * 8.0) + 0.022 * sin(a * 3.0 + uTime * 0.9 + uSeed));
  y -= rim * (0.045 * cos(a * 8.0) + 0.03 * sin(a * 2.0 - uTime * 0.7));
  return vec3(cos(a) * r, y, sin(a) * r) * uPlace.w;
}
vec3 place(vec3 p) { return uPlace.xyz + uSide * p.x + uUp * p.y + uFront * p.z; }

void main() {
  float a = aAt.x * 6.2831853;
  vec3 p = place(shape(a, aAt.y));
  float v = max(aAt.y, 0.03);
  vec3 da = place(shape(a + 0.03, v)) - place(shape(a - 0.03, v));
  vec3 dv = place(shape(a, v + 0.02)) - place(shape(a, v - 0.02));
  vNormal = normalize(cross(da, dv));
  vWorld = p;
  vAt = vec2(a, aAt.y);
  vQ = vec2(800.0, ${CENTRE_Y}.0) + vec2(p.x, -p.y) * uFocal / p.z;
  gl_Position = tsClip(vQ);
}
`;

export const BELL_FS = /* glsl */ `${HEAD}
uniform vec4 uPlace, uLook;
uniform float uSeed;
in vec2 vAt, vQ;
in vec3 vNormal, vWorld;
out vec4 o;
${OCCLUDE}
${TONEMAP_GLSL}
void main() {
  vec3 n = normalize(vNormal);
  float facing = abs(dot(n, normalize(vWorld)));
  float v = vAt.y;
  // Thin skin: clear when seen head on, milky where the eye looks along it.
  float edge = pow(1.0 - facing, 2.2);
  float lit = 0.5 + 0.5 * abs(n.y);
  vec3 tint = pigment(uLook.y);

  float canal = pow(0.5 + 0.5 * cos(vAt.x * 16.0 + sin(v * 9.0) * 0.5), 14.0) * smoothstep(0.28, 0.5, v) * smoothstep(1.0, 0.8, v);
  // Four horseshoes near the top, as in moon jellies.
  float quarter = mod(vAt.x, 1.5707963) - 0.7853982;
  vec2 organ = vec2(v * cos(quarter) - 0.30, v * sin(quarter));
  float shoe = smoothstep(0.055, 0.015, abs(length(organ) - 0.115)) * smoothstep(0.10, -0.02, organ.x - 0.05);
  float rim = smoothstep(0.90, 0.98, v);
  vec2 disc = vec2(cos(vAt.x), sin(vAt.x)) * v;
  float freckle = smoothstep(0.80, 0.95, sin(disc.x * 47.0 + uSeed) * sin(disc.y * 43.0)) * (1.0 - rim);

  vec3 day = daylight();
  vec3 skin = mix(vec3(0.30, 0.52, 0.62), tint * 0.75, 0.45) * day;
  vec3 c = skin * (0.055 + 0.50 * edge) * lit;
  c += skin * (canal * 0.07 + rim * 0.20 + freckle * 0.05);
  c += mix(tint, vec3(1.0, 0.72, 0.80), 0.35) * shoe * 0.16 * (0.4 + day);
  // Own light: organs and rim first, then a wave that runs down the bell.
  float glow = uLook.z;
  float wave = exp(-pow((fract(uTime * 0.45 + uSeed) * 1.6 - 0.2 - v) / 0.16, 2.0));
  c += tint * glow * (0.05 + shoe * 0.85 + rim * 0.75 + canal * 0.42 + edge * 0.45 + wave * 0.16);
  float a = clamp(0.05 + edge * 0.52 + rim * 0.16 + shoe * 0.26 + canal * 0.05, 0.0, 0.85);

  c = mix(water(vQ.y) * a, c * 0.34, through(uPlace.z * 0.8));
  // The outline is thinner than a pixel; fade it instead of showing steps.
  float seen = unhidden(vQ, vWorld.z) * uLook.w * smoothstep(0.0, 0.13, facing);
  o = vec4(tsLinearToSrgb(tsSoftShoulder(c, 0.2)) * seen, a * seen);
}
`;

export const RIBBON_VS = /* glsl */ `${HEAD}
layout(location = 0) in vec4 aPlace; // x, y in the picture, along 0..1, across -1..1
layout(location = 1) in vec4 aKind;  // distance, 1 for a frilled arm, number
out vec4 vPlace;
out float vZ;
flat out float vArm, vNumber;
void main() {
  vPlace = aPlace;
  vZ = aKind.x;
  vArm = aKind.y;
  vNumber = aKind.z;
  gl_Position = tsClip(aPlace.xy);
}
`;

export const RIBBON_FS = /* glsl */ `${HEAD}
uniform float uHue, uGlow, uPresence;
in vec4 vPlace;
in float vZ;
flat in float vArm, vNumber;
out vec4 o;
${OCCLUDE}
${TONEMAP_GLSL}
void main() {
  float along = vPlace.z, across = vPlace.w;
  vec3 tint = pigment(uHue), c;
  float a;
  if (vArm > 0.5) {
    // Folded lace: the border ripples and the folds catch light.
    float lace = 0.72 + 0.2 * sin(along * 46.0 + across * 2.0 + vNumber) + 0.08 * sin(along * 97.0);
    float body = smoothstep(lace, lace - 0.25, abs(across));
    float fold = 0.5 + 0.5 * sin(across * 7.0 + along * 25.0 + vNumber * 2.0);
    a = body * (0.10 + 0.22 * fold) * (1.0 - along * 0.8);
    c = mix(vec3(0.45, 0.60, 0.66), tint, 0.5) * daylight() * a * 0.65;
    c += tint * uGlow * body * (0.10 + fold * 0.34) * (1.0 - along);
  } else {
    float body = 1.0 - across * across;
    float beads = 0.6 + 0.4 * sin(along * 120.0 + vNumber * 3.0);
    a = body * 0.34 * (1.0 - along * 0.85) * beads;
    float spark = exp(-pow((fract(uTime * 0.28 + vNumber * 0.13) * 1.3 - along) / 0.08, 2.0));
    c = mix(vec3(0.42, 0.58, 0.64), tint, 0.4) * daylight() * a * 0.62;
    c += tint * uGlow * body * (0.22 + spark * 0.9) * (1.0 - along * 0.7);
  }
  // Threads fade out instead of ending.
  c *= vArm > 0.5 ? 0.30 : 0.24;
  a *= 0.6;
  c = mix(water(vPlace.y) * a, c, through(vZ * 0.8));
  float seen = unhidden(vPlace.xy, vZ) * uPresence;
  o = vec4(tsLinearToSrgb(c) * seen, a * seen);
}
`;

export const SPRITE_VS = /* glsl */ `${HEAD}
layout(location = 0) in vec4 aPlace; // x, y, size, kind (0 speck, 1 bubble, 2 halo, 3 manta, 4 plankton)
layout(location = 1) in vec4 aLook;  // seed, age, strength, distance
out vec2 vP, vQ;
flat out vec4 vPlace, vLook;
void main() {
  vP = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  vQ = aPlace.xy + vP * aPlace.z;
  vPlace = aPlace;
  vLook = aLook;
  gl_Position = tsClip(vQ);
}
`;

export const SPRITE_FS = /* glsl */ `${HEAD}
in vec2 vP, vQ;
flat in vec4 vPlace, vLook;
out vec4 o;
${OCCLUDE}
${TONEMAP_GLSL}
void main() {
  float seen = unhidden(vQ, vLook.w) * vLook.z;
  float r = length(vP);
  if (vPlace.w > 3.5) {
    // Living light: a sharp point in a soft halo, teal with some violet among it.
    float halo = max(0.0, 1.0 - r), core = smoothstep(0.38, 0.10, r);
    halo *= halo * 0.5;
    vec3 tint = mix(vec3(0.16, 0.82, 0.92), vec3(0.42, 0.50, 1.0), step(0.72, fract(vLook.x * 0.37)));
    o = vec4((tint * (halo + core * 0.7) + vec3(0.5) * core) * seen * through(vLook.w * 0.55), 0.0);
    return;
  }
  if (vPlace.w > 2.5) {
    // A manta far away, seen from slightly below; the wing tips trail the beat.
    vec2 p = vP;
    float x = abs(p.x);
    float lift = -vLook.x * 0.30 * x * x - 0.10 * x + 0.14 * cos(vLook.y - 1.1) * x * x * x;
    float y = p.y - lift - 0.02;
    float chord = 0.17 * pow(max(0.0, 1.0 - x), 0.62) * (1.0 - 0.25 * x) + 0.07 * exp(-x * x * 90.0);
    float body = smoothstep(0.03, -0.01, abs(y) - chord) * smoothstep(1.0, 0.95, x);
    float tail = smoothstep(0.012, 0.0, abs(p.x - 0.05 * sin(p.y * 6.0 + uTime))) * smoothstep(0.1, 0.16, p.y) * smoothstep(0.62, 0.3, p.y);
    float a = max(body, tail * 0.6) * 0.62 * seen;
    o = vec4(tsLinearToSrgb(water(vQ.y) * 0.42) * a, a);
    return;
  }
  if (vPlace.w > 1.5) {
    float a = pow(max(0.0, 1.0 - r), 2.4);
    o = vec4(pigment(vLook.x) * a * seen * 0.34 * through(vLook.w * 0.8), 0.0);
    return;
  }
  if (vPlace.w > 0.5) {
    float ring = smoothstep(0.62, 0.92, r) * smoothstep(1.0, 0.94, r);
    vec2 s = vP + vec2(0.35, 0.4);
    float spot = exp(-dot(s, s) * 16.0);
    vec3 c = vec3(0.45, 0.80, 0.86) * (ring * 0.55 + spot * 0.9 + 0.05 * step(r, 1.0)) * (0.35 + 0.65 * uLight);
    o = vec4(c * seen * 0.75, ring * 0.2 * seen);
    return;
  }
  float a = smoothstep(1.0, 0.2, r) * seen * (0.10 + 0.16 * uLight + 0.12 * uMurk);
  a *= 0.7 + 0.3 * sin(uTime * 0.8 + vLook.x);
  o = vec4(vec3(0.55, 0.85, 0.90) * a, a * 0.3);
}
`;

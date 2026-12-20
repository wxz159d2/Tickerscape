// WebGL2 GLSL ES 3.00 shaders for integrated 3D aquarium (W08h Step 0c).
// Shares one 3D camera, physical water light absorption, world-space caustics,
// species-specific 3D fish silhouettes with translucent fluttering fins, and DoF/bloom.

import { DEFOCUS_GLSL, TONEMAP_GLSL } from "@tickerscape/theme-sdk/webgl";

const HEAD = /* glsl */ `#version 300 es
precision highp float;
uniform float uTime, uSwellPhase, uAspect, uActivity, uLight, uClarity, uFeed;
uniform vec2 uRes, uFit;
const float LENS = 2.1;
const float HORIZON = 0.10;
const float DEPTH_MIN = 1.5;
const float DEPTH_MAX = 36.0;

vec4 project(vec3 p) {
  return vec4(p.x * LENS / uAspect, p.y * LENS + HORIZON * p.z, p.z * 1.01 - 0.505, p.z);
}
float toDepth(float z) {
  return (1.01 - 0.505 / z) * 0.5 + 0.5;
}
vec3 unproject(vec2 uv, float z) {
  vec2 n = uv * 2.0 - 1.0;
  return vec3(n.x * uAspect / LENS * z, (n.y - HORIZON) / LENS * z, z);
}
vec2 cover(vec2 uv) {
  return (uv - 0.5) * uFit + 0.5;
}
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

// World-space underwater caustics shared by the reef floor and fish backs above it.
float caustic(vec3 p) {
  vec2 q = (p.xz + p.y * vec2(0.35, 0.1)) * 2.1;
  float t = uTime * 0.55;
  float s = 0.0;
  mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
  vec2 w = q;
  for (int i = 0; i < 4; i++) {
    w = m * w + vec2(sin(w.y * 1.3 + t), cos(w.x * 1.4 - t * 0.9)) * 0.65;
    s += 1.0 / (0.08 + abs(sin(w.x * 1.1) + cos(w.y * 1.1)) * 1.6);
  }
  return pow(s * 0.115, 2.2);
}

// Physical Beer-Lambert water absorption: red attenuates fastest, then green.
vec3 absorb(float z) {
  return exp(-z * vec3(0.20, 0.072, 0.058) * mix(2.1, 0.8, uClarity));
}
vec3 downLight() {
  return mix(vec3(0.06, 0.16, 0.26), vec3(0.48, 0.88, 0.90), uLight) * 1.18;
}
vec3 gradeWater(vec3 c) {
  return c * mix(vec3(0.32, 0.44, 0.66), vec3(1.14, 1.32, 1.24), uLight);
}
`;

export const REEF_FS = /* glsl */ `${HEAD}
uniform sampler2D uPlate, uDepth; // uDepth: R=log-depth, G=coral/seagrass sway, B=dark-rock lift
in vec2 uv;
out vec4 o;

void main() {
  vec2 p = cover(uv);
  vec3 dm = texture(uDepth, p).rgb;
  float z = DEPTH_MIN * pow(DEPTH_MAX / DEPTH_MIN, dm.r);
  float swayMask = dm.g;
  float darkLift = dm.b;

  // Sea-fans, soft corals, and seagrass sway gently with the ocean swell; solid rocks stay fixed.
  float swell = sin(uSwellPhase * 1.15 + p.x * 9.0 + p.y * 5.0) * 0.6
              + sin(uSwellPhase * 1.9 + p.x * 21.0) * 0.4;
  vec2 sway = vec2(swell * 0.0024 * (0.55 + uActivity), 0.0) * swayMask;
  vec3 c = texture(uPlate, clamp(p + sway, vec2(0.001), vec2(0.999))).rgb;
  vec3 water = textureLod(uPlate, p, 6.0).rgb;

  // Brighten the dark boulders by their own colour; adding light would wash them into flat grey.
  c *= 1.0 + vec3(0.55, 0.75, 0.80) * darkLift * (0.5 + uLight * 0.8);

  vec3 world = unproject(uv, z);
  float lum = dot(c, vec3(0.2, 0.6, 0.2));
  float lit = smoothstep(0.018, 0.11, lum);
  float k = caustic(world) * lit * exp(-z * 0.125) * smoothstep(35.0, 18.0, z);
  // Where near rock meets far ground the distance in between is no real place; no light pattern there.
  vec2 e = 2.0 / vec2(textureSize(uDepth, 0));
  float d0 = texture(uDepth, p + vec2(e.x, 0.0)).r, d1 = texture(uDepth, p - vec2(e.x, 0.0)).r;
  float d2 = texture(uDepth, p + vec2(0.0, e.y)).r, d3 = texture(uDepth, p - vec2(0.0, e.y)).r;
  float seam = max(max(d0, d1), max(d2, d3)) - min(min(d0, d1), min(d2, d3));
  k *= 1.0 - smoothstep(0.04, 0.12, seam);
  c *= 0.82 + k * (0.28 + 1.55 * uLight) * (0.38 + uClarity * 0.62);

  float haze = (1.0 - exp(-z * 0.105)) * (1.0 - uClarity) * 0.88;
  c = mix(c, water, haze);
  o = vec4(gradeWater(c), z);
  gl_FragDepth = toDepth(z);
}
`;

export const FISH_VS = /* glsl */ `${HEAD}
layout(location = 0) in vec3 aGrid; // u (0 tail..1 nose), v (-1..1), side (-1/+1)
layout(location = 1) in vec4 aPos;  // x, y, z, length
layout(location = 2) in vec4 aDir;  // heading xyz, swim phase
layout(location = 3) in vec4 aKind; // species (0/1/2), height ratio, flex, tint
centroid out vec2 vUv;
out vec3 vPos, vN;
out float vKind, vTint, vBody;

// Species-specific 3D body profile so fusiliers are sleek, chromis fuller, anthias tapered.
float halfProfile(float u, float kind) {
  float span = kind < 0.5 ? 0.90 : kind < 1.5 ? 0.82 : 0.86;
  float start = kind < 0.5 ? 0.12 : kind < 1.5 ? 0.18 : 0.15;
  float p = kind < 0.5 ? 0.58 : kind < 1.5 ? 0.72 : 0.62;
  float peak = kind < 0.5 ? 0.56 : kind < 1.5 ? 0.66 : 0.60;
  return peak * pow(max(sin(3.14159 * clamp((u - start) / span, 0.0, 1.0)), 0.0), p);
}

float bulge(float u, float v, float kind) {
  float h = max(halfProfile(u, kind), 0.02);
  float q = (v + 0.04) / h;
  return sqrt(max(1.0 - q * q, 0.0)) * h;
}

void main() {
  float u = aGrid.x, v = aGrid.y, s = aGrid.z;
  float kind = aKind.x;
  vec3 F = normalize(aDir.xyz);
  vec3 R = normalize(cross(vec3(0.0, 1.0, 0.0), F));
  vec3 U = cross(F, R);

  float L = aPos.w;
  float H = L * aKind.y;
  float W = L * (kind < 0.5 ? 0.086 : kind < 1.5 ? 0.118 : 0.096);
  float back = 1.0 - u;

  float b = bulge(u, v, kind);
  float finMask = smoothstep(0.14, 0.02, b);

  // Body wave travels head-to-tail in depth; thin fins add delicate trailing flutter.
  float finFlutter = finMask * 0.032 * sin(aDir.w * 1.45 - back * 7.8 + abs(v) * 2.5);
  float wave = aKind.z * (0.018 * u + 0.125 * pow(back, 1.7)) * sin(aDir.w - back * 4.6) + finFlutter;
  float slope = -aKind.z * 0.125 * pow(back, 1.2) * 1.7 * sin(aDir.w - back * 4.6)
              + aKind.z * 0.125 * pow(back, 1.7) * 4.6 * cos(aDir.w - back * 4.6);

  float e = 0.03;
  vec3 pos = aPos.xyz + F * (u - 0.5) * L + U * v * H * 0.5 + R * (s * b * W + wave * L);
  float du = (bulge(min(u + e, 1.0), v, kind) - bulge(max(u - e, 0.0), v, kind)) / (2.0 * e) * W / L;
  float dv = (bulge(u, v + e, kind) - bulge(u, v - e, kind)) / (2.0 * e) * W / (H * 0.5);

  vN = normalize(R * s - F * (du * 0.8 + s * slope) - U * clamp(dv, -3.0, 3.0));
  vUv = vec2(u, v * 0.5 + 0.5);
  vPos = pos;
  vKind = kind;
  vTint = aKind.w;
  vBody = b;
  gl_Position = project(pos);
}
`;

export const FISH_FS = /* glsl */ `${HEAD}
uniform sampler2D uA, uB, uC, uPlate;
centroid in vec2 vUv;
in vec3 vPos, vN;
in float vKind, vTint, vBody;
out vec4 o;

void main() {
  vec4 t = vKind < 0.5 ? texture(uA, vUv) : vKind < 1.5 ? texture(uB, vUv) : texture(uC, vUv);
  if (t.a < 0.42) discard;

  vec3 N = normalize(vN);
  vec3 V = normalize(-vPos);
  float fin = smoothstep(0.12, 0.02, vBody);
  vec3 skin = pow(t.rgb, vec3(1.12)) * vTint;
  vec3 light = downLight();

  // Overhead sunlight + sand bounce + shared world-space caustics on fish backs.
  float sky = 0.5 + 0.5 * N.y;
  float k = caustic(vPos);
  vec3 water = gradeWater(textureLod(uPlate, cover(gl_FragCoord.xy / uRes), 6.0).rgb);
  vec3 lit = light * (0.24 + 1.15 * sky * sky)
           + light * vec3(0.9, 1.0, 0.9) * k * max(N.y, 0.0) * (0.32 + uLight);

  // Thin fins transmit ambient water & sunlit backlight for realistic translucency.
  vec3 finCol = mix(skin * light * 0.92, water * 1.18 + light * 0.22, 0.44);
  vec3 c = mix(skin * lit, finCol, fin * 0.72);

  vec3 Hh = normalize(V + normalize(vec3(0.15, 1.0, -0.15)));
  float gloss = pow(max(dot(N, Hh), 0.0), 26.0) * (1.0 - fin);
  c += light * gloss * 0.22 * (0.5 + k);
  c += water * pow(1.0 - max(dot(N, V), 0.0), 3.0) * 0.34 * (1.0 - fin);

  vec3 T = absorb(vPos.z);
  c = c * T + water * (1.0 - T) * 1.02;
  o = vec4(c, vPos.z);
}
`;

/**
 * The lens, shared with the half-size blur: focus distance, near and far strength.
 * The painting already has its own soft foreground, so the near side stays as painted.
 */
export const LENS_OPTIONS = { focus: 4.2, nearScale: 1, farScale: 11 } as const;

export const LENS_FS = /* glsl */ `${HEAD}
uniform sampler2D uTex, uBlur;
in vec2 uv;
out vec4 o;
${DEFOCUS_GLSL}

void main() {
  vec4 c = texture(uTex, uv);
  vec3 col = tsDefocus(c, uBlur, uv, uRes, ${LENS_OPTIONS.focus.toFixed(1)}, ${LENS_OPTIONS.nearScale.toFixed(1)}, ${LENS_OPTIONS.farScale.toFixed(1)});

  // Volumetric sunlit shafts: deeper pixels accumulate more water column in front.
  vec2 q = vec2(uv.x * uAspect, uv.y);
  float a = (q.x - 0.50) / (2.1 - q.y) * 4.2;
  float t = uTime * 0.14;
  float beam = noise(vec2(a * 2.3 + t, t * 1.7)) * noise(vec2(a * 5.1 - t * 1.4, 7.0 + t)) * 1.5
             + 0.22 * noise(vec2(a * 9.0 + t * 2.0, t * 3.0));
  beam = smoothstep(0.22, 1.25, beam) * smoothstep(0.22, 1.05, uv.y);
  col += vec3(0.16, 0.50, 0.56) * beam * (1.0 - exp(-c.a * 0.10)) * (0.04 + uLight * 0.42) * (0.42 + uClarity * 0.58);
  o = vec4(col, 1.0);
}
`;

export const DUST_VS = /* glsl */ `${HEAD}
layout(location = 0) in vec4 a; // x, y, z, radius
layout(location = 1) in vec2 b; // kind, seed
out vec2 q;
out float vA;
flat out float vKind;
out float vZ;

void main() {
  q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  float d = 1.0 / 4.2 - 1.0 / a.z;
  float blur = min(abs(d) * (d > 0.0 ? 11.0 : 16.0), 16.0) / 1080.0 * 2.0;
  float r = a.w * LENS / a.z;
  float big = max(r, 0.0016) + blur;
  vA = clamp(r * r / (big * big), 0.02, 1.0);
  vKind = b.x;
  vZ = a.z;
  vec4 p = project(a.xyz);
  p.xy += q * big * vec2(1.0 / uAspect, b.x > 0.5 && b.x < 1.5 ? 0.82 : 1.0) * p.w;
  gl_Position = p;
}
`;

export const DUST_FS = /* glsl */ `${HEAD}
uniform sampler2D uScene;
in vec2 q;
in float vA, vZ;
flat in float vKind;
out vec4 o;

void main() {
  float r = length(q);
  if (r > 1.0) discard;
  vec2 uv = gl_FragCoord.xy / uRes;
  float front = smoothstep(-0.3, 0.3, texture(uScene, uv).a - vZ);
  vec3 light = downLight() * absorb(vZ);
  if (vKind < 0.5) {
    o = vec4(light * 0.55, (1.0 - r * r) * vA * front * 0.75);
  } else if (vKind < 1.5) {
    vec3 behind = texture(uScene, uv - q * 0.006).rgb;
    float edge = smoothstep(0.72, 1.0, r);
    float top = smoothstep(0.2, 0.9, q.y) * smoothstep(0.55, 0.9, r) * smoothstep(1.0, 0.92, r);
    vec2 hl = q - vec2(-0.3, 0.42);
    o = vec4(
      behind * (1.0 - edge * 0.45) + light * (top * 1.1 + exp(-dot(hl, hl) * 22.0) * 0.9),
      smoothstep(1.0, 0.86, r) * front * min(1.0, vA * 2.5)
    );
  } else {
    o = vec4(light * vec3(1.5, 1.1, 0.6), (1.0 - r) * vA * front * uFeed);
  }
}
`;

export const FINAL_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uTex, uBloom;
uniform float uTime;
in vec2 uv;
out vec4 o;

${TONEMAP_GLSL}

void main() {
  vec3 c = texture(uTex, uv).rgb + texture(uBloom, uv).rgb * 0.16;
  vec2 v = uv - 0.5;
  c *= 1.0 - dot(v, v) * 0.42;
  c = tsSoftShoulder(c, 0.30);
  c = tsLinearToSrgb(c);
  o = vec4(tsDither(c, gl_FragCoord.xy, uTime), 1.0);
}
`;

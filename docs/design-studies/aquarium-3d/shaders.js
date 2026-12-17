export { FULL_VS, BLUR_FS, BRIGHT_FS } from "../leek-field-3d/shaders.js";
const HEAD = `#version 300 es
precision highp float;
uniform float uTime, uAspect, uActivity, uLight, uClarity, uFeed;
uniform vec2 uRes, uFit;
const float LENS = 2.1;
const float HORIZON = 0.10;
const float FLOOR = -1.25; // metres below the lens
vec4 project(vec3 p) { return vec4(p.x * LENS / uAspect, p.y * LENS + HORIZON * p.z, p.z * 1.01 - 0.505, p.z); }
float toDepth(float z) { return (1.01 - 0.505 / z) * 0.5 + 0.5; }
vec3 unproject(vec2 uv, float z) { vec2 n = uv * 2.0 - 1.0; return vec3(n.x * uAspect / LENS * z, (n.y - HORIZON) / LENS * z, z); }
vec2 cover(vec2 uv) { return (uv - 0.5) * uFit + 0.5; }
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
// The light pattern belongs to the world: the same spot lights the rock and the fish above it.
float caustic(vec3 p) {
  vec2 q = (p.xz + p.y * vec2(0.35, 0.1)) * 2.1;
  float t = uTime * 0.55, s = 0.0;
  mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
  vec2 w = q;
  for (int i = 0; i < 4; i++) {
    w = m * w + vec2(sin(w.y * 1.3 + t), cos(w.x * 1.4 - t * 0.9)) * 0.65;
    s += 1.0 / (0.08 + abs(sin(w.x * 1.1) + cos(w.y * 1.1)) * 1.6);
  }
  return pow(s * 0.115, 2.2);
}
// Water removes red first, then green. Light has also travelled down from the surface.
vec3 absorb(float z) { return exp(-z * vec3(0.20, 0.072, 0.058) * mix(2.1, 0.8, uClarity)); }
vec3 down() { return mix(vec3(0.07, 0.19, 0.27), vec3(0.34, 0.74, 0.78), uLight) * 1.15; }
vec3 gradeWater(vec3 c) { return c * mix(vec3(0.42, 0.52, 0.72), vec3(1.05, 1.22, 1.18), uLight); }
`;
export const REEF_FS = `${HEAD}
uniform sampler2D uPlate, uFar, uMid, uNear;
in vec2 uv; out vec4 o;
void main() {
  vec2 p = cover(uv);
  float far = texture(uFar, p).a, mid = texture(uMid, p).a, near = texture(uNear, p).a;
  // Distance of each part of the picture: water, far ridge, sloping reef, boulders.
  float ground = p.y < 0.49 ? clamp(FLOOR * LENS / min((p.y * 2.0 - 1.0) - HORIZON, -0.05), 1.8, 26.0) : 40.0;
  float z = ground;
  if (far > 0.5) z = min(z, 17.0);
  if (mid > 0.5) z = min(z, mix(2.5, 9.5, smoothstep(0.02, 0.62, p.y)));
  if (near > 0.5) z = min(z, 2.0);
  // Soft corals lean with the swell; rock does not move because the weight follows the coral tops.
  float swell = sin(uTime * 0.8 + p.x * 9.0 + p.y * 5.0) * 0.6 + sin(uTime * 1.3 + p.x * 21.0) * 0.4;
  float crest = mid * smoothstep(0.95, 0.35, texture(uMid, p + vec2(0.0, 0.035)).a);
  vec2 sway = vec2(swell * 0.0016 * (0.6 + uActivity), 0.0) * crest;
  vec3 c = texture(uPlate, p + sway).rgb;
  vec3 water = textureLod(uPlate, p, 6.0).rgb;
  vec3 world = unproject(uv, z);
  float lum = dot(c, vec3(0.2, 0.6, 0.2));
  float lit = smoothstep(0.02, 0.12, lum);
  float k = caustic(world) * lit * exp(-z * 0.13) * smoothstep(38.0, 20.0, z);
  c *= 0.80 + k * (0.30 + 1.05 * uLight) * (0.4 + uClarity * 0.6);
  float haze = (1.0 - exp(-z * 0.10)) * (1.0 - uClarity) * 0.8;
  c = mix(c, water, haze);
  o = vec4(gradeWater(c), z);
  gl_FragDepth = toDepth(z);
}`;

export const FISH_VS = `${HEAD}
layout(location = 0) in vec3 aGrid; // along (0 tail, 1 nose), height (-1..1), side
layout(location = 1) in vec4 aPos;  // x, y, z, length
layout(location = 2) in vec4 aDir;  // heading, phase
layout(location = 3) in vec4 aKind; // species, height ratio, flex, tint
centroid out vec2 vUv; out vec3 vPos, vN; out float vKind, vTint, vBody;
// Thickness of the body; fins stay thin.
float half_(float u) { return 0.60 * pow(max(sin(3.1416 * clamp((u - 0.13) / 0.90, 0.0, 1.0)), 0.0), 0.62); }
float bulge(float u, float v) { float h = max(half_(u), 0.02), q = (v + 0.05) / h; return sqrt(max(1.0 - q * q, 0.0)) * h; }
void main() {
  float u = aGrid.x, v = aGrid.y, s = aGrid.z;
  vec3 F = normalize(aDir.xyz), R = normalize(cross(vec3(0, 1, 0), F)), U = cross(F, R);
  float L = aPos.w, H = L * aKind.y, W = L * mix(0.085, 0.10, step(0.5, aKind.x));
  float back = 1.0 - u;
  // A wave runs from head to tail, so the body bends in depth, not in the picture plane.
  float wave = aKind.z * (0.018 * u + 0.12 * pow(back, 1.7)) * sin(aDir.w - back * 4.6);
  float slope = -aKind.z * 0.12 * pow(back, 1.2) * 1.7 * sin(aDir.w - back * 4.6) + aKind.z * 0.12 * pow(back, 1.7) * 4.6 * cos(aDir.w - back * 4.6);
  float b = bulge(u, v), e = 0.03;
  vec3 pos = aPos.xyz + F * (u - 0.5) * L + U * v * H * 0.5 + R * (s * b * W + wave * L);
  float du = (bulge(min(u + e, 1.0), v) - bulge(max(u - e, 0.0), v)) / (2.0 * e) * W / L;
  float dv = (bulge(u, v + e) - bulge(u, v - e)) / (2.0 * e) * W / (H * 0.5);
  vN = normalize(R * s - F * (du * 0.8 + s * slope) - U * clamp(dv, -3.0, 3.0));
  vUv = vec2(u, v * 0.5 + 0.5);
  vPos = pos; vKind = aKind.x; vTint = aKind.w; vBody = b;
  gl_Position = project(pos);
}`;

export const FISH_FS = `${HEAD}
uniform sampler2D uA, uB, uC, uPlate;
centroid in vec2 vUv; in vec3 vPos, vN; in float vKind, vTint, vBody; out vec4 o;
void main() {
  vec4 t = vKind < 0.5 ? texture(uA, vUv) : vKind < 1.5 ? texture(uB, vUv) : texture(uC, vUv);
  if (t.a < 0.45) discard;
  vec3 N = normalize(vN), V = normalize(-vPos);
  float fin = smoothstep(0.10, 0.02, vBody);
  vec3 skin = pow(t.rgb, vec3(1.12)) * vTint;
  vec3 light = down();
  // Light comes from above; the belly only gets what the sand reflects.
  float sky = 0.5 + 0.5 * N.y;
  float k = caustic(vPos);
  vec3 water = gradeWater(textureLod(uPlate, cover(gl_FragCoord.xy / uRes), 6.0).rgb);
  vec3 lit = light * (0.22 + 1.15 * sky * sky) + light * vec3(0.9, 1.0, 0.9) * k * max(N.y, 0.0) * (0.3 + uLight);
  vec3 c = skin * mix(lit, light * 0.85, fin * 0.6);
  vec3 Hh = normalize(V + normalize(vec3(0.15, 1.0, -0.15)));
  float gloss = pow(max(dot(N, Hh), 0.0), 26.0) * (1.0 - fin);
  c += light * gloss * 0.22 * (0.5 + k);
  c += water * pow(1.0 - max(dot(N, V), 0.0), 3.0) * 0.35 * (1.0 - fin);
  vec3 T = absorb(vPos.z);
  c = c * T + water * (1.0 - T) * 1.02;
  o = vec4(c, vPos.z);
}`;

export const LENS_FS = `${HEAD}
uniform sampler2D uTex; in vec2 uv; out vec4 o;
const float FOCUS = 4.2;
float coc(float z) {
  float d = 1.0 / FOCUS - 1.0 / max(z, 0.4);
  return min(uRes.y / 1080.0 * (d > 0.0 ? d * 11.0 : -d * 16.0), 16.0);
}
void main() {
  vec4 c = texture(uTex, uv);
  float cc = coc(c.a), total = 1.0, R = max(cc, 8.0 * uRes.y / 1080.0);
  vec3 sum = c.rgb;
  for (int i = 1; i < 40; i++) {
    float r = sqrt(float(i) / 40.0) * R, a = float(i) * 2.39996;
    vec4 s = texture(uTex, uv + vec2(cos(a), sin(a)) * r / uRes);
    float sc = coc(s.a);
    if (s.a > c.a) sc = min(sc, cc);
    float w = smoothstep(r - 0.8, r + 0.8, sc);
    sum += s.rgb * w; total += w;
  }
  vec3 col = sum / total;
  // Shafts are a volume: the more water in front of a thing, the more of the shaft you see on it.
  vec2 q = vec2(uv.x * uAspect, uv.y);
  float a = (q.x - 0.50) / (2.1 - q.y) * 4.2;
  float t = uTime * 0.12;
  float beam = noise(vec2(a * 2.3 + t, t * 1.7)) * noise(vec2(a * 5.1 - t * 1.4, 7.0 + t)) * 1.5 + 0.22 * noise(vec2(a * 9.0 + t * 2.0, t * 3.0));
  beam = smoothstep(0.22, 1.25, beam) * smoothstep(0.22, 1.05, uv.y);
  col += vec3(0.16, 0.50, 0.56) * beam * (1.0 - exp(-c.a * 0.10)) * (0.03 + uLight * 0.40) * (0.4 + uClarity * 0.6);
  o = vec4(col, 1.0);
}`;

export const DUST_VS = `${HEAD}
layout(location = 0) in vec4 a; // x, y, z, radius
layout(location = 1) in vec2 b; // kind, seed
out vec2 q; out float vA; flat out float vKind; out float vZ;
void main() {
  q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  float d = 1.0 / 4.2 - 1.0 / a.z;
  float blur = min(abs(d) * (d > 0.0 ? 11.0 : 16.0), 16.0) / 1080.0 * 2.0;
  float r = a.w * LENS / a.z, big = max(r, 0.0016) + blur;
  vA = clamp(r * r / (big * big), 0.02, 1.0); vKind = b.x; vZ = a.z;
  vec4 p = project(a.xyz);
  p.xy += q * big * vec2(1.0 / uAspect, b.x > 0.5 && b.x < 1.5 ? 0.82 : 1.0) * p.w;
  gl_Position = p;
}`;
export const DUST_FS = `${HEAD}
uniform sampler2D uScene; in vec2 q; in float vA, vZ; flat in float vKind; out vec4 o;
void main() {
  float r = length(q); if (r > 1.0) discard;
  vec2 uv = gl_FragCoord.xy / uRes;
  float front = smoothstep(-0.3, 0.3, texture(uScene, uv).a - vZ); // hidden behind rock and fish
  vec3 light = down() * absorb(vZ);
  if (vKind < 0.5) o = vec4(light * 0.55, (1.0 - r * r) * vA * front * 0.75);
  else if (vKind < 1.5) { // bubble: a bright top, a dark edge, mostly the water behind it
    vec3 behind = texture(uScene, uv - q * 0.006).rgb;
    float edge = smoothstep(0.72, 1.0, r), top = smoothstep(0.2, 0.9, q.y) * smoothstep(0.55, 0.9, r) * smoothstep(1.0, 0.92, r);
    o = vec4(behind * (1.0 - edge * 0.45) + light * (top * 1.1 + exp(-dot(q - vec2(-.3, .42), q - vec2(-.3, .42)) * 22.0) * 0.9), smoothstep(1.0, 0.86, r) * front * min(1.0, vA * 2.5));
  } else o = vec4(light * vec3(1.5, 1.1, 0.6), (1.0 - r) * vA * front * uFeed);
}`;
export const FINAL_FS = `#version 300 es
precision highp float; uniform sampler2D uTex, uBloom; uniform float uTime; in vec2 uv; out vec4 o;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void main() {
  vec3 c = texture(uTex, uv).rgb + texture(uBloom, uv).rgb * 0.16;
  vec2 v = uv - 0.5; c *= 1.0 - dot(v, v) * 0.45;
  c = c * (1.0 + c * 0.12) / (1.0 + c * 0.30);
  c = mix(c * 12.92, 1.055 * pow(max(c, 0.0031), vec3(1.0 / 2.4)) - 0.055, step(0.0031, c));
  o = vec4(c + (hash(gl_FragCoord.xy + fract(uTime)) - 0.5) / 128.0, 1);
}`;

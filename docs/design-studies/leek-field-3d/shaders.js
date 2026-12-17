const HEAD = `#version 300 es
precision highp float;
uniform float uTime, uGrowth, uWind, uSun, uRain, uCut, uAspect;
uniform vec2 uRes, uFit, uRow;
const float EYE = 0.72;      // camera height in metres
const float LENS = 1.9;
const float HORIZON = -0.06; // lens shift that matches the horizon of the plate
const float FAR = 72.0;

float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; } return s; }

float terrain(vec2 p) { // p = (x, distance)
  float rise = smoothstep(6.0, FAR, p.y);
  return rise * (1.5 + 0.066 * p.x + 0.9 * sin(p.x * 0.045 + 1.0)) + 0.05 * sin(p.y * 0.4 + p.x * 0.2) * rise;
}
vec4 project(vec3 p) {
  return vec4(p.x * LENS / uAspect, (p.y - EYE) * LENS + HORIZON * p.z, p.z * 1.0042 - 0.6013, p.z);
}
vec2 cover(vec2 uv) { return (uv - 0.5) * uFit + 0.5; }
vec3 sunDir() { return normalize(vec3(-0.27 * uAspect / LENS * uFit.x / uFit.x, 0.075, 1.0)); }
// One wind field moves every leaf and the mist.
float gust(vec2 p) {
  vec2 q = p * 0.22 - vec2(uTime * (0.35 + uWind * 1.3), uTime * 0.12);
  return fbm(q) * 1.3 - 0.35 + 0.25 * sin(p.x * 1.3 - uTime * (1.4 + uWind * 2.0));
}
float warm() { return uSun * (1.0 - uRain * 0.8); }
vec3 sunLight() { return mix(vec3(0.16, 0.2, 0.27), vec3(5.2, 2.5, 0.95), warm()) * (1.0 - uRain * 0.6); }
vec3 skyLight() { return mix(vec3(0.17, 0.21, 0.28), vec3(0.29, 0.25, 0.31), warm()); }
vec3 gradePlate(vec3 c) {
  float l = dot(c, vec3(0.3, 0.6, 0.1));
  c = mix(c, l * vec3(0.72, 0.86, 1.06), (1.0 - warm()) * 0.75);
  return c * mix(0.62, 1.12, uSun) * (1.0 - uRain * 0.25);
}
`;
const HAZE = `
uniform sampler2D uPlate;
// Distance dissolves into the colour the plate has at the horizon in the same direction.
vec3 haze(vec3 col, float z, vec2 world) {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 air = gradePlate(textureLod(uPlate, vec2(cover(uv).x, 0.47), 6.0).rgb);
  float mist = fbm(world * 0.09 - vec2(uTime * (0.05 + uWind * 0.12), 0.0));
  float density = 0.011 + uRain * 0.02;
  float a = 1.0 - exp(-density * z * (0.55 + mist * 1.1));
  // Low sun lights the haze between the camera and the far rows.
  float toSun = exp(-abs((cover(uv).x - 0.365)) * 4.2);
  a = clamp(a * (1.0 + toSun * warm() * 0.8), 0.0, 1.0);
  return mix(col, air * (0.80 + 0.28 * toSun * warm()), a * 0.95);
}
`;
export const FULL_VS = `#version 300 es
out vec2 uv;
void main() { uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(uv * 2.0 - 1.0, 0, 1); }`;

export const SKY_FS = `${HEAD}
uniform sampler2D uPlate;
in vec2 uv; out vec4 o;
void main() { o = vec4(gradePlate(texture(uPlate, cover(uv)).rgb), 120.0); }`;

export const SOIL_VS = `${HEAD}
uniform vec2 uGrid;
out vec3 vPos;
void main() {
  int cell = gl_VertexID / 6, k = gl_VertexID % 6;
  int gx = int(uGrid.x);
  vec2 c = vec2(cell % gx, cell / gx) + vec2(k == 1 || k == 2 || k == 4 ? 1 : 0, k == 2 || k == 4 || k == 5 ? 1 : 0);
  c /= uGrid;
  float z = 0.8 * pow(FAR / 0.8, c.y);
  float x = (c.x * 2.0 - 1.0) * (z * uAspect / LENS * 1.04 + 0.3);
  vPos = vec3(x, terrain(vec2(x, z)), z);
  gl_Position = project(vPos);
}`;

export const SOIL_FS = `${HEAD}${HAZE}
in vec3 vPos; out vec4 o;
float height(vec2 p) {
  float r = (p.x - uRow.y * p.y) / uRow.x;
  return 0.045 * cos(r * 6.2832) + 0.042 * fbm(p * 7.0) + 0.011 * fbm(p * 37.0);
}
void main() {
  vec2 p = vPos.xz;
  float z = vPos.z;
  float r = (p.x - uRow.y * z) / uRow.x;
  float px = fwidth(r);
  float e = 0.012 + z * 0.002;
  float h = height(p);
  vec3 n = normalize(vec3(h - height(p + vec2(e, 0)), e, h - height(p + vec2(0, e))));
  float lumps = fbm(p * 23.0);
  vec3 soil = mix(vec3(0.030, 0.019, 0.013), vec3(0.085, 0.055, 0.037), lumps * 0.7 + fbm(p * 3.0) * 0.4);
  vec3 S = sunDir();
  float shade = mix(1.0, 0.42, uGrowth);
  float wet = uRain * 0.8;
  vec3 col = soil * (1.0 - wet * 0.4) * (skyLight() * 1.5 * (0.55 + h * 5.0) + sunLight() * max(dot(n, S), 0.0) * 0.55 * shade);
  float spec = pow(max(dot(reflect(normalize(vPos - vec3(0, EYE, 0)), n), S), 0.0), 18.0);
  col += (sunLight() * 0.10 + skyLight() * 0.2) * spec * (0.12 + wet);
  // Leaves are too small to draw one by one far away: they become the colour of the rows.
  float far = smoothstep(17.0, 36.0, z);
  float across = 0.5 + 0.5 * cos(r * 6.2832);
  float rowMask = mix(smoothstep(0.75 - uGrowth * 0.7, 1.0, across + uGrowth * 0.1), 0.2 + 0.6 * uGrowth, clamp(px * 1.6, 0.0, 1.0));
  float patches = 0.65 + 0.7 * fbm(p * vec2(0.5, 0.22));
  float g = gust(p);
  vec3 crop = mix(vec3(0.055, 0.075, 0.028), vec3(0.040, 0.105, 0.030), uGrowth) * patches;
  crop = crop * (skyLight() * 1.7 + sunLight() * (0.20 + 0.12 * g));
  col = mix(col, crop, far * rowMask * (0.35 + 0.65 * uGrowth));
  o = vec4(haze(col, z, p), z);
}`;

export const BLADE_VS = `${HEAD}
layout(location = 0) in vec4 a; // x, distance, angle, length
layout(location = 1) in vec4 b; // lean, width, seed, seed2
centroid out vec3 vPos, vN;
centroid out vec4 vInfo; // along, across, canopy height, seed
centroid out float vCover;
void main() {
  float t = float(gl_VertexID >> 1) / 7.0, side = (gl_VertexID & 1) == 0 ? -1.0 : 1.0;
  float alive = smoothstep(0.0, 0.12, 0.4 + uGrowth * 0.75 - b.z);
  float front = (1.0 - uCut) * 2.6 - 1.3;
  float cutHere = uCut > 0.01 ? smoothstep(0.0, 0.15, a.x * LENS / uAspect / a.y - front) * uCut : 0.0;
  float canopy = mix(0.10, 0.42, uGrowth);
  float L = canopy * a.w * alive * (1.0 - 0.75 * cutHere);
  vec2 dir = vec2(cos(a.z), sin(a.z));
  float g = gust(a.xy);
  float flutter = sin(uTime * (3.0 + b.w * 3.0) + b.w * 40.0) * 0.05 * (0.3 + uWind);
  vec2 push = dir * b.x * (0.45 + uGrowth * 0.75) + vec2(0.95, -0.12) * (g * (0.10 + uWind * 0.75)) + dir.yx * flutter;
  float bend = length(push);
  // Integrate a curve of constant length, so wind never stretches a leaf.
  vec2 pd = push / max(bend, 1e-4);
  float theta = min(bend * 2.3, 2.6) * t;
  float k = max(min(bend * 2.3, 2.6), 1e-3);
  float out_ = L * (1.0 - cos(theta)) / k, up = L * sin(theta) / k;
  vec3 pos = vec3(a.x + pd.x * out_, terrain(a.xy) + 0.02 + up, a.y + pd.y * out_);
  vec3 tangent = normalize(vec3(pd.x * sin(theta), cos(theta), pd.y * sin(theta)));
  vec3 view = normalize(vec3(0, EYE, 0) - pos);
  vec3 wide = normalize(vec3(-dir.y, 0.0, dir.x));
  // Strap leaves twist slowly, so part of each leaf catches the light.
  wide = normalize(mix(wide, normalize(cross(tangent, view)), 0.35 + 0.3 * sin(b.w * 30.0 + t * 2.2)));
  float taper = min(1.0, 0.7 + t * 1.2) * (1.0 - pow(t, 3.0) * 0.97);
  float w = b.y * taper * (0.75 + 0.35 * uGrowth);
  // Never thinner than a pixel: a thin leaf gets fainter instead of flickering.
  float pixel = pos.z / (LENS * uRes.y * 0.5) * mix(0.28, 0.55, smoothstep(5.0, 12.0, pos.z));
  vCover = clamp(w / pixel, 0.0, 1.0);
  pos += wide * side * max(w, pixel);
  vPos = pos;
  vN = normalize(cross(tangent, wide) + wide * side * 0.45);
  vInfo = vec4(t, side, clamp(up / canopy, 0.0, 1.2), b.z);
  gl_Position = project(pos);
  if (L < 0.004) gl_Position = vec4(2, 2, 2, 1);
}`;

export const BLADE_FS = `${HEAD}${HAZE}
centroid in vec3 vPos, vN; centroid in vec4 vInfo; centroid in float vCover; out vec4 o;
void main() {
  float t = vInfo.x, h = vInfo.z, seed = vInfo.w;
  // The far rings dissolve into the row colour of the soil shader.
  float keep = mix(1.0, vCover, smoothstep(7.0, 14.0, vPos.z)) * (1.0 - smoothstep(24.0, 39.0, vPos.z));
  if (keep < 0.98 && hash(floor(gl_FragCoord.xy) + seed * 91.0) > keep) discard;
  vec3 N = normalize(vN), V = normalize(vec3(0, EYE, 0) - vPos), S = sunDir();
  if (dot(N, V) < 0.0) N = -N;
  vec3 leaf = mix(vec3(0.022, 0.074, 0.027), vec3(0.040, 0.108, 0.034), fract(seed * 7.3));
  leaf = mix(leaf, vec3(0.115, 0.115, 0.035), (1.0 - uGrowth) * 0.45 + smoothstep(0.86, 1.0, t) * 0.5 * step(0.6, fract(seed * 13.0)));
  leaf = mix(leaf, vec3(0.21, 0.24, 0.15), smoothstep(0.14, 0.0, t) * 0.8);
  float veins = 0.93 + 0.07 * cos(vInfo.y * 22.0);
  leaf *= veins * (1.0 - 0.18 * (1.0 - abs(vInfo.y)) );
  // A low sun reaches only the tops; the canopy shades everything below.
  float lit = exp(-max(0.0, 0.96 - h) * (1.6 + uGrowth * 2.8)) * (0.55 + 0.45 * smoothstep(0.25, 0.6, fbm(vPos.xz * 0.35 - uTime * 0.03)));
  float ao = mix(0.16, 1.0, smoothstep(0.0, 0.85, h));
  float through = max(-dot(N, S), 0.0);
  float facing = pow(max(dot(-V, S), 0.0), 5.0);
  vec3 col = leaf * skyLight() * ao * (1.25 + 0.55 * N.y);
  col += leaf * sunLight() * lit * (max(dot(N, S), 0.0) * 0.55);
  col += leaf * vec3(1.45, 1.22, 0.42) * sunLight() * lit * through * (0.42 + 2.1 * facing);
  float sheen = pow(1.0 - max(dot(N, V), 0.0), 3.0);
  col += (sunLight() * 0.012 * facing * lit + skyLight() * 0.05 * ao) * sheen * (1.0 + uRain * 2.5);
  float g = gust(vPos.xz);
  col *= 0.9 + 0.22 * g;
  o = vec4(haze(col, vPos.z, vPos.xz), vPos.z);
}`;

export const DOF_FS = `#version 300 es
precision highp float;
uniform sampler2D uTex; uniform vec2 uRes;
in vec2 uv; out vec4 o;
const float FOCUS = 2.7;
float coc(float z) {
  float d = 1.0 / FOCUS - 1.0 / max(z, 0.3);
  return min(uRes.y / 1080.0 * (d > 0.0 ? d * 9.5 : -d * 17.0), 18.0);
}
void main() {
  vec4 c = texture(uTex, uv);
  float cc = coc(c.a), total = 1.0;
  vec3 sum = c.rgb;
  float R = max(cc, 8.0 * uRes.y / 1080.0);
  for (int i = 1; i < 44; i++) {
    float r = sqrt(float(i) / 44.0) * R, a = float(i) * 2.39996;
    vec4 s = texture(uTex, uv + vec2(cos(a), sin(a)) * r / uRes);
    float sc = coc(s.a);
    if (s.a > c.a) sc = min(sc, cc); // things behind never smear over sharp things in front
    float w = smoothstep(r - 0.8, r + 0.8, sc);
    sum += s.rgb * w; total += w;
  }
  o = vec4(sum / total, 1.0);
}`;
export const BRIGHT_FS = `#version 300 es
precision highp float; uniform sampler2D uTex; in vec2 uv; out vec4 o;
void main() { vec3 c = min(texture(uTex, uv).rgb, vec3(6.0)); float l = max(c.r, max(c.g, c.b)); o = vec4(c * smoothstep(0.45, 1.1, l), 1); }`;
export const BLUR_FS = `#version 300 es
precision highp float; uniform sampler2D uTex; uniform vec2 uStep; in vec2 uv; out vec4 o;
void main() { vec3 s = vec3(0); float t = 0.0; for (int i = -6; i <= 6; i++) { float w = exp(-float(i * i) / 14.0); s += texture(uTex, uv + uStep * float(i)).rgb * w; t += w; } o = vec4(s / t, 1); }`;
export const FINAL_FS = `#version 300 es
precision highp float;
uniform sampler2D uTex, uBloom; uniform float uTime, uSun, uRain; uniform vec2 uRes;
in vec2 uv; out vec4 o;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float streak(vec2 p, float scale) {
  p.x += p.y * 0.12; p *= vec2(scale * 2.2, scale * 0.09);
  p.y += uTime * 2.6 + hash(vec2(floor(p.x), scale)) * 9.0;
  vec2 f = fract(p) - 0.5;
  return step(1.0 - uRain * 0.55, hash(floor(p))) * smoothstep(0.09, 0.0, abs(f.x)) * smoothstep(0.5, 0.1, abs(f.y));
}
void main() {
  vec3 c = texture(uTex, uv).rgb + texture(uBloom, uv).rgb * (0.10 + uSun * 0.16);
  vec2 q = uv * vec2(uRes.x / uRes.y, 1.0);
  c += vec3(0.5, 0.6, 0.72) * 0.055 * uRain * (streak(q, 26.0) + streak(q, 44.0) * 0.6);
  vec2 v = uv - 0.5;
  c *= 1.0 - dot(v, v) * 0.42;
  c = c * (1.0 + c * 0.12) / (1.0 + c * 0.32); // soft shoulder
  c = mix(c * 12.92, 1.055 * pow(max(c, 0.0031), vec3(1.0 / 2.4)) - 0.055, step(0.0031, c));
  o = vec4(c + (hash(gl_FragCoord.xy + fract(uTime)) - 0.5) / 128.0, 1);
}`;

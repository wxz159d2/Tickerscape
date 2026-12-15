// GLSL for the rainy window. Art direction: docs/design-studies/wallpaper-art.

export const QUAD_VS = `#version 300 es
out vec2 uv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const NOISE = `
float hash(float n) { return fract(sin(n * 91.345) * 47453.5453); }
float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash2(i), hash2(i+vec2(1,0)), f.x), mix(hash2(i+vec2(0,1)), hash2(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }`;

export const SKYLINE_FS = `#version 300 es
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
    c = mix(c, road, (1.0 - smoothstep(ground - 0.05, ground + 0.012, p.y)));
    // Street haze hides the line where the buildings meet the road.
    float mist = exp(-abs(p.y - ground - 0.02) * 22.0);
    c += (haze * 0.8 + vec3(0.05, 0.026, 0.011) * (0.4 + fbm(vec2(p.x * 14.0, 3.0)))) * mist;
  }
  o = vec4(c, 1.0);
}`;

export const LIGHT_VS = `#version 300 es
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

export const LIGHT_FS = `#version 300 es
precision highp float; in vec2 q; in vec3 c; flat in float kind; out vec4 o; uniform float focus;
void main() {
  float d = length(q), m;
  if (kind > 0.5) m = exp(-q.x * q.x * 5.0) * pow(max(0.0, 1.0 - abs(q.y)), 1.6) * 0.5;
  else m = (1.0 - smoothstep(0.82, 1.0, d)) * mix(1.0, 0.7 + 0.4 * pow(d, 4.0), focus);
  o = vec4(c * m, 0.0);
}`;

export const COPY_FS = `#version 300 es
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

export const DROP_VS = `#version 300 es
layout(location=0) in vec4 a; layout(location=1) in float b; uniform float aspect, grow; out vec2 q; out float seed, big;
void main() {
  q = (vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0) * 1.15; seed = b; big = smoothstep(0.004, 0.013, a.z);
  vec2 s = vec2(a.z, a.z * a.w) * grow;
  gl_Position = vec4(((a.xy + q * s) / vec2(aspect, 1.0)) * 2.0 - 1.0, 0.0, 1.0);
}`;

export const DROP_FS = `#version 300 es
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

export const FADE_FS = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D src; uniform float keep;
void main() { o = vec4(max(0.0, texture(src, uv).r * keep - 0.0004), 0.0, 0.0, 1.0); }`;

export const GLASS_FS = `#version 300 es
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
    inside += soft * 0.75 * (1.0 - smoothstep(-0.85, 0.1, n.y)) * smoothstep(0.2, 0.75, rim);
    inside += (soft * 1.6 + 0.16) * (1.0 - smoothstep(0.05, 0.20, length(n - vec2(-0.2, 0.26))));
    c = mix(c, inside, w.a);
  }
  vec2 v = uv - 0.5;
  c *= 1.0 - dot(v, v) * 0.85;
  c = pow(film(c), vec3(1.0 / 2.2));
  c += (hash2(gl_FragCoord.xy + fract(time) * 61.0) - 0.5) * 0.018;
  o = vec4(c, 1.0);
}`;

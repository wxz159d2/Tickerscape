// GLSL for the rainy window. Art direction: docs/design-studies/wallpaper-art.

export const QUAD_VS = `#version 300 es
out vec2 uv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const NOISE = `
float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash2(i), hash2(i+vec2(1,0)), f.x), mix(hash2(i+vec2(0,1)), hash2(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }`;

// The still street: lamps switch on and off, the sky and all tones follow the mood.
export const PLATE_FS = `#version 300 es
precision highp float; in vec2 uv; out vec4 o;
uniform sampler2D plate, skyMask; uniform vec2 fit, vp; uniform vec3 tint, top, glow; uniform float lit, warmth;
${NOISE}
float lum(vec3 c) { return dot(c, vec3(0.3, 0.55, 0.15)); }
void main() {
  vec2 p = (uv - 0.5) * fit + 0.5;
  vec3 c = texture(plate, p).rgb;
  float sky = texture(skyMask, p).r, toStreet = length((p - vp) * vec2(1.6, 1.0));

  float l = lum(c), around = lum(textureLod(plate, p, 5.0).rgb);
  float lamp = smoothstep(0.04, 0.3, l - around) * (1.0 - sky);   // small and brighter than their surroundings
  float on = smoothstep(-0.12, 0.06, lit - hash2(floor(p * vec2(96.0, 60.0))));
  c *= mix(1.0, mix(0.12, 1.0 + 9.0 * l * l, on), lamp);          // switch lamps, then restore their range
  c = mix(vec3(lum(c)), c, mix(0.6, 1.12, warmth));               // falling markets lose colour
  c *= mix(vec3(1.0), tint, 0.75) * mix(0.62, 1.12, warmth);
  c += glow * (0.35 * exp(-toStreet * 7.0) + l * 1.2);            // air and wet surfaces pick up the sky

  float up = (p.y - vp.y) / (1.0 - vp.y);
  float cloud = fbm(vec2(p.x * 5.0, p.y * 7.0)) - 0.5;
  vec3 air = mix(glow, top, smoothstep(-0.05, 0.75, up + cloud * 0.55));
  air += glow * 0.8 * exp(-toStreet * 3.2);
  o = vec4(mix(c, air, sky), 1.0);
}`;

// Round-aperture blur: every bright point opens into a disc.
export const BOKEH_FS = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D src; uniform float aspect, radius;
void main() {
  vec3 s = vec3(0.0); float w = 0.0;
  for (int i = 0; i < 256; i++) {
    float r = sqrt((float(i) + 0.5) / 256.0), a = float(i) * 2.39996;
    vec3 c = textureLod(src, uv + vec2(cos(a) / aspect, sin(a)) * r * radius, 1.0).rgb;
    float k = (1.0 + 2.5 * min(4.0, max(c.r, max(c.g, c.b)))) * (0.75 + 0.35 * r * r);
    s += c * k; w += k;
  }
  o = vec4(s / w, 1.0);
}`;

export const LIGHT_VS = `#version 300 es
layout(location=0) in vec3 a; layout(location=1) in vec3 col; layout(location=2) in vec2 b;
uniform float aspect, focus; uniform vec3 tint; out vec2 q; out vec3 c; flat out float kind;
void main() {
  q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0; kind = b.y;
  float size = a.z / 1080.0;
  vec2 s = vec2(size);
  if (kind > 0.5) s = vec2(size * 0.8, size * 3.6);        // wet road streak
  else s = mix(vec2(max(size * 0.16, 0.0022)), s, focus);  // sharp point -> bokeh disc
  float density = kind > 0.5 ? 1.0 : mix(5.0, 1.0, focus);
  c = col * mix(vec3(1.0), tint, 0.55) * b.x * density;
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
precision highp float; in vec2 uv; out vec4 o; uniform sampler2D src;
void main() { o = textureLod(src, uv, 0.0); }`;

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

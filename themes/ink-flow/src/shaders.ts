// Glowing ink in dark water: a grid fluid solver (advect, swirl, pressure) and
// the final look. The ink texture stores three pigments, not colours, so the
// mood can recolour ink that is already in the water.
const HEAD = `#version 300 es
precision highp float; in vec2 uv; out vec4 o;`;

const NEIGHBOURS = `vec2 px = 1.0 / vec2(textureSize(src, 0));
  vec4 L = texture(src, uv - vec2(px.x, 0)), R = texture(src, uv + vec2(px.x, 0));
  vec4 B = texture(src, uv - vec2(0, px.y)), T = texture(src, uv + vec2(0, px.y));`;

export const ADVECT_FS = `${HEAD}
uniform sampler2D velocity, src; uniform float dt, aspect, keep;
void main() { o = texture(src, uv - dt * texture(velocity, uv).xy / vec2(aspect, 1.0)) * keep; }`;

export const COPY_FS = `${HEAD}
uniform sampler2D src;
void main() { o = texture(src, uv); }`;

export const CURL_FS = `${HEAD}
uniform sampler2D src;
void main() { ${NEIGHBOURS} o = vec4((R.y - L.y - T.x + B.x) * 0.5, 0, 0, 1); }`;

export const FORCE_FS = `${HEAD}
uniform sampler2D velocity, curl, ink; uniform float dt, swirl, lift;
void main() {
  vec2 px = 1.0 / vec2(textureSize(curl, 0));
  float l = abs(texture(curl, uv - vec2(px.x, 0)).x), r = abs(texture(curl, uv + vec2(px.x, 0)).x);
  float b = abs(texture(curl, uv - vec2(0, px.y)).x), t = abs(texture(curl, uv + vec2(0, px.y)).x);
  vec2 g = vec2(t - b, l - r); g /= length(g) + 1e-4;
  vec2 v = texture(velocity, uv).xy + g * texture(curl, uv).x * swirl * dt;
  v.y += lift * min(dot(texture(ink, uv).rgb, vec3(0.33)), 1.0) * dt;
  v *= 1.0 - 0.22 * dt;
  vec2 edge = smoothstep(vec2(0.0), vec2(0.03), uv) * smoothstep(vec2(0.0), vec2(0.03), 1.0 - uv);
  o = vec4(v * edge.x * edge.y, 0, 1);
}`;

export const DIVERGENCE_FS = `${HEAD}
uniform sampler2D src;
void main() { ${NEIGHBOURS} o = vec4((R.x - L.x + T.y - B.y) * 0.5, 0, 0, 1); }`;

export const PRESSURE_FS = `${HEAD}
uniform sampler2D src, divergence;
void main() { ${NEIGHBOURS} o = vec4((L.x + R.x + B.x + T.x - texture(divergence, uv).x) * 0.25, 0, 0, 1); }`;

export const PROJECT_FS = `${HEAD}
uniform sampler2D src, velocity;
void main() { ${NEIGHBOURS} o = vec4(texture(velocity, uv).xy - 0.5 * vec2(R.x - L.x, T.x - B.x), 0, 1); }`;

/** Soft round dabs of force or pigment. */
export const DAB_VS = `#version 300 es
layout(location=0) in vec3 at; layout(location=1) in vec3 amount;
uniform float aspect; out vec2 q; out vec3 add;
void main() {
  q = (vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0) * 3.0; add = amount;
  gl_Position = vec4((at.xy + q * at.z / vec2(aspect, 1.0)) * 2.0 - 1.0, 0.0, 1.0);
}`;

export const DAB_FS = `#version 300 es
precision highp float; in vec2 q; in vec3 add; out vec4 o;
void main() { o = vec4(add * exp(-dot(q, q)), 0.0); }`;

export const LOOK_FS = `${HEAD}
uniform sampler2D ink; uniform vec3 deep, mainCol, sideCol, sparkCol; uniform float aspect, time, glow;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec3 film(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
// Mostly scales all channels together: bright ink keeps its colour instead of turning white.
vec3 tone(vec3 c) { float m = max(c.r, max(c.g, c.b)) + 1e-5; return mix(c * film(vec3(m)).r / m, film(c), 0.45); }
vec3 tinted(vec3 p) { return mainCol * p.r + sideCol * p.g + sparkCol * p.b; }
float density(vec2 p) { vec3 c = texture(ink, p).rgb; return c.r + c.g + c.b; }
void main() {
  vec2 at = (uv - 0.5) * 0.84 + 0.5;  // keep the walls of the tank off screen
  vec2 px = 1.6 / vec2(textureSize(ink, 0));
  vec3 c = tinted(texture(ink, at).rgb);
  float l = max(c.r, max(c.g, c.b));
  c *= smoothstep(0.015, 0.36, l) * (0.85 + 1.5 * l);  // thin ink sinks into the dark, dense ink glows
  vec2 slope = vec2(density(at + vec2(px.x, 0)) - density(at - vec2(px.x, 0)),
                    density(at + vec2(0, px.y)) - density(at - vec2(0, px.y)));
  vec3 n = normalize(vec3(-slope, 0.24));
  c *= 0.35 + 1.5 * pow(max(dot(n, normalize(vec3(-0.5, 0.65, 0.75))), 0.0), 3.0);  // silk sheen
  vec3 halo = tinted(textureLod(ink, at, 4.0).rgb + textureLod(ink, at, 6.5).rgb) * 0.12;
  vec2 v = (uv - 0.5) * vec2(aspect * 0.6, 1.0);
  c = deep * (1.15 - 1.3 * dot(v, v)) + (c + halo) * glow;
  c = pow(tone(max(c, 0.0)), vec3(1.0 / 2.2)) + (hash(gl_FragCoord.xy + fract(time)) - 0.5) * 0.014;
  o = vec4(c, 1.0);
}`;

import { FOG_GLSL, PICTURE_GLSL, TONEMAP_GLSL } from "@tickerscape/theme-sdk/webgl";

const HEAD = /* glsl */ `#version 300 es
precision highp float;
uniform float uTime, uPhase, uWind, uWarmth, uMist;
${PICTURE_GLSL}
float blob(vec2 d, vec2 r) { d /= r; return exp(-dot(d, d)); }
const vec3 TEAL = vec3(0.16, 1.0, 0.74);
const vec3 AMBER = vec3(1.0, 0.60, 0.16);
`;

/** Positions are pixels of a 1600x900 view of the painting, y down. */
export const PICTURE_FS = /* glsl */ `${HEAD}
uniform sampler2D uPlate, uMasks;
uniform vec4 uFox;        // breath, head angle, blink, tail
uniform vec2 uEars;
uniform vec4 uLights[14]; // x, y, light (negative is teal), water row below it
uniform vec4 uRings[5];   // x, y, age, strength
uniform vec4 uLilies[8];  // x, y, radius, opening
in vec2 uv;
out vec4 o;
${FOG_GLSL}
${TONEMAP_GLSL}

vec2 turn(vec2 q, vec2 c, float a) {
  vec2 d = q - c;
  return c + vec2(d.x * cos(a) - d.y * sin(a), d.x * sin(a) + d.y * cos(a));
}

// Where in the painting the fox at q comes from.
vec2 foxSource(vec2 q) {
  vec2 chest = q - vec2(520.0, 560.0), belly = q - vec2(420.0, 560.0);
  vec2 s = q;
  s -= chest / vec2(60.0, 70.0) * 2.0 * uFox.x * blob(chest, vec2(62.0, 78.0));
  s -= vec2(0.0, belly.y) / 60.0 * 1.6 * uFox.x * blob(belly, vec2(90.0, 62.0));
  float head = smoothstep(1.0, 0.35, length((q - vec2(586.0, 446.0)) / vec2(105.0, 92.0)));
  s = mix(s, turn(s, vec2(556.0, 500.0), uFox.y), head);
  vec2 el = q - vec2(533.0, 412.0), er = q - vec2(591.0, 404.0);
  s += vec2(5.0, -2.0) * uEars.x * blob(el, vec2(17.0, 24.0));
  s += vec2(5.0, -2.0) * uEars.y * blob(er, vec2(12.0, 18.0));
  float tail = smoothstep(350.0, 240.0, q.x) * smoothstep(570.0, 610.0, q.y) * smoothstep(225.0, 245.0, q.x) * smoothstep(730.0, 690.0, q.y);
  s.y += uFox.w * 8.0 * tail;
  return s;
}

// Slope of small travelling waves; p is in metres on the water.
vec2 ripple(vec2 p, float t) {
  vec2 e = vec2(0.14, 0.0);
  vec2 a = p * vec2(0.9, 1.5) + vec2(t * 0.35, -t * 0.22);
  vec2 b = p * vec2(2.1, 3.1) + vec2(-t * 0.5, -t * 0.41);
  float h = tsValueNoise(a) + 0.5 * tsValueNoise(b);
  return vec2(
    tsValueNoise(a + e) + 0.5 * tsValueNoise(b + e) - h,
    tsValueNoise(a + e.yx) + 0.5 * tsValueNoise(b + e.yx) - h
  ) / e.x;
}

void main() {
  vec2 q = tsPicture(uv);
  vec3 m = texture(uMasks, tsTexel(q)).rgb;
  float water = m.r, near = m.b;

  // Leaves hang from branches: one gust passes through them, with small shivers on top.
  float gust = sin(q.x * 0.006 - uPhase * 1.9 + q.y * 0.002) * 0.6 + sin(q.x * 0.017 - uPhase * 3.1) * 0.4;
  float shiver = tsValueNoise(q * 0.028 + vec2(uPhase * 2.2, 0.0)) - 0.5;
  vec2 src = q - vec2(uWind * (1.0 + gust) * 9.0 + shiver * 5.0 * uWind, gust * uWind * 2.5) * m.g;
  src = foxSource(src);

  // Lily pads ride on the slow swell.
  float pads = smoothstep(560.0, 600.0, q.y) * smoothstep(900.0, 1000.0, q.x) * (1.0 - near * 0.8);
  src += vec2(sin(uTime * 0.6 + q.y * 0.02), sin(uTime * 0.85 + q.x * 0.013)) * vec2(1.6, 1.3) * pads * smoothstep(540.0, 800.0, q.y);

  // Opening lilies grow a little from their centre.
  float bloom = 0.0;
  for (int i = 0; i < 8; i++) {
    vec4 l = uLilies[i];
    if (l.w <= 0.0) continue;
    vec2 d = q - l.xy;
    src -= d * 0.26 * l.w * smoothstep(1.9, 0.7, length(d) / l.z);
    bloom += l.w * (blob(d, vec2(l.z * 0.9)) * 1.4 + 0.5 * blob(d, vec2(l.z * 3.4, l.z * 2.2)));
  }

  vec2 slope = vec2(0.0);
  float t = clamp((q.y - 520.0) / 380.0, 0.0, 1.0);
  if (water > 0.01) {
    float z = 1.0 / (t + 0.09);
    slope = ripple(vec2((q.x - 800.0) * z * 0.011, z * 3.2), uTime * (0.8 + uWind * 1.5)) * (0.5 + uWind * 1.3);
    for (int i = 0; i < 5; i++) {
      vec4 r = uRings[i];
      vec2 d = (q - r.xy) * vec2(1.0, 3.0);
      float dist = length(d), size = 12.0 + r.z * 46.0 * (0.4 + t);
      float wave = sin((dist - size) * 0.32) * exp(-abs(dist - size) * 0.07) * exp(-r.z * 0.55) * r.w;
      slope += d / max(dist, 1.0) * wave * 2.6;
    }
    vec2 moved = src + slope * vec2(5.0, 9.0) * (0.25 + t);
    // Do not pull pads or the log into the open water.
    src = mix(src, moved, water * texture(uMasks, tsTexel(moved)).r);
  }

  vec2 st = tsTexel(src);
  vec3 c = texture(uPlate, st).rgb;

  // Eyelid: fur from above the eye slides down over it.
  if (uFox.z > 0.01) {
    vec2 e = turn(src, vec2(590.0, 453.5), -0.18) - vec2(590.0, 453.5);
    float eye = smoothstep(1.25, 0.95, length(e / vec2(11.5, 8.5)));
    float lid = mix(-9.0, 5.5, uFox.z);
    vec3 fur = texture(uPlate, tsTexel(vec2(src.x - 2.0, 438.0 + e.y * 0.4))).rgb;
    c = mix(c, fur, eye * smoothstep(lid + 1.2, lid - 1.2, e.y));
    c *= 1.0 - 0.8 * eye * exp(-pow((e.y - lid) / 1.3, 2.0)) * smoothstep(0.2, 0.6, uFox.z);
  }

  vec3 night = mix(vec3(0.62, 0.80, 1.12), vec3(1.0), smoothstep(0.0, 0.5, uWarmth));
  night = mix(night, vec3(1.22, 1.10, 0.94), smoothstep(0.5, 1.0, uWarmth));
  float cloud = tsFbm(vec2(q.x * 0.0021 - uPhase * 0.16, q.y * 0.0035 + uTime * 0.012));
  float veil = smoothstep(0.62 - 0.4 * (1.0 - uWarmth), 0.95, cloud + 0.12);

  if (near < 0.2) {
    // Painted stars: take out the steady light, put back a twinkling one.
    vec3 soft = textureLod(uPlate, st, 4.0).rgb;
    float star = max(0.0, dot(c - soft, vec3(0.33))) * smoothstep(60.0, 85.0, length(q - vec2(955.0, 118.0)));
    vec2 cell = floor(q / 7.0);
    float beat = sin(uTime * (1.2 + 3.5 * tsHash21(cell)) + 40.0 * tsHash21(cell + 9.0));
    c += star * (beat * 1.1 + 0.1) * (1.0 - near * 5.0);
    vec3 cloudy = soft * 1.25 + vec3(0.010, 0.016, 0.026);
    c = mix(c, cloudy, veil * 0.75 * (1.0 - near * 5.0));
  }
  // Moonlight: a halo in thin cloud, and patches of light moving over the wood.
  float moon = 1.0 - veil * 0.6;
  c += vec3(0.30, 0.36, 0.34) * exp(-length(q - vec2(955.0, 118.0)) / 95.0) * (0.10 + 0.22 * cloud) * moon * (1.0 - near);
  c *= mix(1.0, 0.76 + 0.5 * tsFbm(q * 0.0034 - vec2(uPhase * 0.2, 0.0)), smoothstep(0.15, 0.4, near) * 0.75);

  if (water > 0.01) {
    c *= clamp(1.0 + slope.y * 0.16 * water, 0.6, 1.5);
    float path = exp(-pow((q.x - 958.0 + slope.x * 26.0) / mix(34.0, 78.0, t), 2.0));
    float glint = smoothstep(0.35, 1.25, slope.y + 0.25) * path;
    c += vec3(0.62, 0.74, 0.70) * glint * 0.26 * moon * water;
  }

  // Firefly light falls on leaves, fur and wood, and runs across the water.
  vec3 light = vec3(0.0);
  for (int i = 0; i < 14; i++) {
    vec4 l = uLights[i];
    float on = abs(l.z);
    vec3 tint = l.z > 0.0 ? AMBER : TEAL;
    float size = (l.w - 505.0) * 0.17 + 12.0;
    vec2 d = q - l.xy;
    light += tint * on * exp(-dot(d, d) / (size * size * 2.2));
    vec2 r = q - vec2(l.x + slope.x * 8.0, l.w);
    light += tint * on * water * 0.8 * exp(-pow(r.x / (size * 0.55), 2.0) - pow(r.y / (size * 1.5), 2.0)) * clamp(0.5 + slope.y, 0.0, 1.4);
  }
  light = light / (1.0 + dot(light, vec3(0.33)) * 0.7);
  c += c * light * 1.9 + light * 0.012;
  c += vec3(0.36, 0.52, 0.95) * bloom * 0.32 + c * bloom * 1.5;

  // Mist lies on the far water and drifts between the trunks, behind the fox.
  vec2 flow = vec2(uPhase * 0.55, uTime * 0.02);
  vec2 fq = q * vec2(0.0034, 0.0105);
  float wisp = tsFbm(fq - flow + tsFbm(fq * 1.9 + flow * 0.4) * 0.9);
  float bank = blob(q - vec2(q.x, 500.0), vec2(1.0, 62.0)) + 0.35 * blob(q - vec2(q.x, 610.0), vec2(1.0, 70.0)) * water;
  float fog = smoothstep(0.34, 0.85, wisp) * bank * (0.45 + 1.0 * uMist) * smoothstep(1.0, 0.55, near);
  vec3 fogColour = vec3(0.095, 0.155, 0.185) * (0.75 + 0.6 * wisp) * moon + light * 0.035;
  c = mix(c, fogColour, clamp(fog, 0.0, 0.86));

  c *= night * mix(0.80, 1.10, uWarmth);
  o = vec4(tsDither(tsLinearToSrgb(tsSoftShoulder(c, 0.14)), gl_FragCoord.xy, uTime), 1.0);
}
`;

export const SPRITE_VS = /* glsl */ `${HEAD}
layout(location = 0) in vec4 aPlace; // x, y, size, kind (0 firefly, 1 its reflection, 2 leaf)
layout(location = 1) in vec4 aLook;  // spin or seed, tilt, strength, tint
layout(location = 2) in vec4 aMore;  // nearness, velocity x
out vec2 vP, vQ;
flat out vec4 vLook, vPlace;
flat out float vNear;
void main() {
  vP = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  vec2 d = vP * aPlace.z;
  if (aPlace.w > 1.5) {
    d = vec2(vP.x, vP.y * aLook.y) * aPlace.z;
    d = vec2(d.x * cos(aLook.x) - d.y * sin(aLook.x), d.x * sin(aLook.x) + d.y * cos(aLook.x));
  } else if (aPlace.w > 0.5) {
    d.y *= 2.0;
  }
  vQ = aPlace.xy + d;
  vLook = aLook;
  vPlace = aPlace;
  vNear = aMore.x;
  gl_Position = tsClip(vQ);
}
`;

export const SPRITE_FS = /* glsl */ `${HEAD}
uniform sampler2D uMasks;
in vec2 vP, vQ;
flat in vec4 vLook, vPlace;
flat in float vNear;
out vec4 o;
${TONEMAP_GLSL}
void main() {
  vec3 m = texture(uMasks, tsTexel(vQ)).rgb;
  if (vPlace.w > 1.5) {
    float shape = smoothstep(0.05, -0.05, abs(vP.y) - 0.42 * (1.0 - vP.x * vP.x));
    float vein = smoothstep(0.07, 0.02, abs(vP.y)) * 0.25;
    vec3 leaf = tsLinearToSrgb(vec3(0.050, 0.075, 0.040) * (1.0 + vein + 0.5 * vP.y));
    float a = shape * vLook.z * (1.0 - step(0.95, m.b));
    o = vec4(leaf * a, a);
    return;
  }
  // Hidden by whatever stands nearer than the insect.
  float open = 1.0 - smoothstep(vNear - 0.02, vNear + 0.14, m.b);
  vec2 p = vP;
  float strength = vLook.z * open;
  if (vPlace.w > 0.5) {
    strength *= m.r;
    p.x += sin(vQ.y * 0.34 + uTime * 3.1 + vLook.x) * 0.16 * (1.0 + uWind);
    strength *= 0.65 + 0.5 * sin(vQ.y * 0.55 - uTime * 2.3);
  }
  float r = length(p);
  float core = smoothstep(0.17, 0.05, r);
  float halo = pow(max(0.0, 1.0 - r), 3.2) * 0.62;
  vec3 tint = vLook.w > 0.75 ? AMBER : vLook.w > 0.25 ? vec3(0.55, 0.72, 1.0) : TEAL;
  vec3 c = (mix(tint, vec3(1.0), 0.72) * core * 1.1 + tint * halo) * strength;
  if (vPlace.w < 0.5 && vPlace.z > 26.0) {
    // The nearest ones show beating wings.
    float beat = 0.5 + 0.5 * sin(uTime * 46.0 + vLook.x);
    vec2 wing = vec2(abs(p.x) - 0.10, p.y + 0.10 + 0.08 * beat);
    c += vec3(0.8, 0.85, 0.75) * smoothstep(1.0, 0.2, length(wing / vec2(0.12, 0.05))) * 0.16 * open;
  }
  o = vec4(c, 0.0);
}
`;

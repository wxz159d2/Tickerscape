import { DEFORM_GLSL, FOG_GLSL, PICTURE_GLSL, TONEMAP_GLSL } from "@tickerscape/theme-sdk/webgl";

const HEAD = /* glsl */ `#version 300 es
precision highp float;
uniform float uTime, uPhase, uWind, uWarmth, uMist;
${PICTURE_GLSL}
float blob(vec2 d, vec2 r) { d /= r; return exp(-dot(d, d)); }
const vec3 TEAL = vec3(0.16, 1.0, 0.74);
const vec3 AMBER = vec3(1.0, 0.60, 0.16);
`;

const LIGHT_GLSL = /* glsl */ `
uniform vec4 uLights[14]; // x, y, light (negative is teal), water row below it
vec3 lightTint(float sign) {
  vec3 base = sign > 0.0 ? AMBER : TEAL;
  return mix(mix(TEAL, base, 0.45), mix(base, AMBER, 0.72), uWarmth);
}
`;

const GRADE_GLSL = /* glsl */ `
${TONEMAP_GLSL}
vec3 grade(vec3 c) {
  vec3 night = mix(vec3(0.46, 0.70, 1.14), vec3(1.0), smoothstep(0.0, 0.5, uWarmth));
  night = mix(night, vec3(1.30, 1.12, 0.84), smoothstep(0.5, 1.0, uWarmth));
  c *= night * mix(0.68, 1.18, uWarmth);
  return tsDither(tsLinearToSrgb(tsSoftShoulder(c, 0.14)), gl_FragCoord.xy, uTime);
}
// Light adds up, but many insects together never burn the picture out.
vec3 tame(vec3 light) { return light / (1.0 + dot(light, vec3(0.33)) * 0.65); }
`;

/**
 * Everything soft and slow, drawn at a quarter of the size: R cloud, G dappled
 * moonlight, B wisps of mist, A gusts on the water. Nothing here has an edge, so nobody can tell.
 */
export const FIELDS_FS = /* glsl */ `${HEAD}
in vec2 uv;
out vec4 o;
${FOG_GLSL}
void main() {
  vec2 q = tsPicture(uv);
  float cloud = tsFbm(vec2(q.x * 0.0021 - uPhase * 0.16, q.y * 0.0035 + uTime * 0.012));
  float dapple = 0.72 + 0.56 * tsFbm(q * 0.0036 - vec2(uPhase * 0.24, uTime * 0.02));
  vec2 flow = vec2(uPhase * 0.55, uTime * 0.02);
  vec2 fq = q * vec2(0.0034, 0.0105);
  // A: where gusts roughen the pond, on the water's own perspective.
  float t = clamp((q.y - 520.0) / 380.0, 0.0, 1.0);
  float z = 1.0 / (t + 0.09);
  vec2 wp = vec2((q.x - 800.0) * z * 0.011, z * 3.2);
  float gusts = tsValueNoise(wp * vec2(0.20, 0.32) + vec2(-uPhase * 0.85, uTime * 0.025)) * 0.65
              + tsValueNoise(wp * vec2(0.47, 0.71) + vec2(-uPhase * 1.4, 0.0)) * 0.35;
  o = vec4(cloud, dapple, tsFbm(fq - flow + tsFbm(fq * 1.9 + flow * 0.4) * 0.9), gusts);
}
`;

/** Firefly light falling on the scene, also at a quarter of the size. */
export const LIGHT_FS = /* glsl */ `${HEAD}
${LIGHT_GLSL}
in vec2 uv;
out vec4 o;
void main() {
  vec2 q = tsPicture(uv);
  vec3 light = vec3(0.0);
  for (int i = 0; i < 14; i++) {
    vec4 l = uLights[i];
    float size = (l.w - 505.0) * 0.18 + 14.0;
    vec2 d = q - l.xy;
    light += lightTint(l.z) * abs(l.z) * exp(-dot(d, d) / (size * size * 2.4));
  }
  o = vec4(light, 1.0);
}
`;

/** Positions are pixels of a 1600x900 view of the painting, y down. */
export const PICTURE_FS = /* glsl */ `${HEAD}
uniform sampler2D uPlate, uMasks, uFields, uLight;
uniform vec4 uRings[9];   // x, y, age, strength
uniform vec4 uLilies[8];  // x, y, radius, opening
in vec2 uv;
out vec4 o;
${FOG_GLSL}
${LIGHT_GLSL}
${GRADE_GLSL}
// Slope of long, level waves that travel towards the viewer; p is in metres on the water.
vec2 ripple(vec2 p, float t) {
  float n = tsValueNoise(p * vec2(0.55, 0.9) + vec2(t * 0.10, -t * 0.12));
  float a = sin(p.y * 4.6 + p.x * 0.35 + n * 3.8 + t * 0.75);
  float b = sin(p.y * 9.7 - p.x * 0.80 + n * 5.4 + t * 1.10);
  float c = sin(p.y * 19.0 + p.x * 1.60 - n * 7.0 + t * 1.60);
  return vec2(b * 0.5 + c * 0.3, a * 0.55 + b * 0.30 + c * 0.22) * 0.8;
}

void main() {
  vec2 q = tsPicture(uv);
  vec3 m = texture(uMasks, tsTexel(q)).rgb;
  float water = m.r, near = m.b;
  vec4 field = texture(uFields, uv);

  // Edge-safe micro-rustle for hanging leaves: clamped inside m.g so sky/water never bleed into foliage
  float gust = sin(q.x * 0.006 - uPhase * 1.8 + q.y * 0.002) * 0.6 + sin(q.x * 0.017 - uPhase * 3.0) * 0.4;
  float shiver = tsValueNoise(q * 0.028 + vec2(uPhase * 2.0, 0.0)) - 0.5;
  vec2 leafCand = q - vec2(uWind * (1.0 + gust) * 2.2 + shiver * 1.1 * uWind, gust * uWind * 0.8) * m.g;
  float candLeaf = texture(uMasks, tsTexel(leafCand)).g;
  vec2 src = mix(q, leafCand, smoothstep(0.12, 0.55, candLeaf) * smoothstep(0.12, 0.55, m.g));

  // Opening lilies glow; the painted flower itself stays whole and still.
  float bloom = 0.0;
  for (int i = 0; i < 8; i++) {
    vec4 l = uLilies[i];
    if (l.w <= 0.0) continue;
    vec2 d = q - l.xy;
    bloom += l.w * (blob(d, vec2(l.z * 0.95)) * 1.65 + 0.65 * blob(d, vec2(l.z * 3.6, l.z * 2.4)));
  }

  // The pond is a still mirror: the painted water hardly moves, its life is in the light.
  // Only the rings of leaves and water striders bend the reflections, as they would on real water.
  vec2 slope = vec2(0.0);
  float rough = 0.0, tw = 0.0;
  float t = clamp((q.y - 520.0) / 380.0, 0.0, 1.0);
  if (water > 0.01) {
    float z = 1.0 / (t + 0.09);
    vec2 wp = vec2((q.x - 800.0) * z * 0.011, z * 3.2);
    tw = uTime * (0.8 + uWind * 1.5);
    slope = ripple(wp, tw) * (0.3 + uWind * 0.5);
    // Cat's paws: patches roughened by gusts drift across with the breeze (from the fields pass).
    rough = smoothstep(0.52, 0.80, field.a) * clamp(0.15 + uWind * 1.05, 0.0, 1.0);
    vec2 rings = vec2(0.0);
    for (int i = 0; i < 9; i++) {
      vec4 r = uRings[i];
      if (r.w * exp(-r.z * mix(1.7, 0.55, r.w)) < 0.02) continue;
      vec2 d = (q - r.xy) * vec2(1.0, 3.0);
      float dist = length(d), size = 12.0 + r.z * 46.0 * (0.4 + t);
      float wave = sin((dist - size) * 0.32) * exp(-abs(dist - size) * 0.07) * exp(-r.z * mix(1.7, 0.55, r.w)) * r.w;
      rings += d / max(dist, 1.0) * wave * 2.6;
    }
    slope += rings;
    // Under a pixel of sideways shiver, a little more inside a gust patch.
    float shiver = tsValueNoise(vec2(q.x * 0.03, q.y * 0.8) + vec2(tw * 0.9, 0.0)) - 0.5;
    vec2 moved = src + rings * vec2(1.6, 4.2) * (0.25 + t)
               + vec2(slope.x * 0.35 * (1.0 - t) + shiver * (0.4 + 1.2 * rough), 0.0);
    // Pads and flowers are not in the water mask: they lie still and the ripples pass around them.
    src = mix(src, moved, water * texture(uMasks, tsTexel(moved)).r);
  }

  vec2 st = tsTexel(src);
  vec3 c = texture(uPlate, st).rgb;

  float cloud = field.r;
  float veil = smoothstep(0.58 - 0.48 * (1.0 - uWarmth), 0.92, cloud + 0.14);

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
  // Moonlight: a halo in thin cloud, and living dappled light sweeping across leaves & fur.
  float moon = 1.0 - veil * 0.72;
  vec3 moonTone = mix(vec3(0.24, 0.36, 0.46), vec3(0.46, 0.40, 0.28), uWarmth);
  c += moonTone * exp(-length(q - vec2(955.0, 118.0)) / 108.0) * (0.12 + 0.26 * cloud) * moon * (1.0 - near);
  c *= mix(1.0, field.g, smoothstep(0.15, 0.4, near) * 0.78);
  // Subtle wind-shimmer sheen across hanging leaves (motion via light, not edge-smearing warp)
  c *= 1.0 + m.g * (0.10 + 0.14 * gust) * uWind * moon;

  if (water > 0.01) {
    // A gust patch blurs the mirror and dulls it a little; the rest stays sharp.
    if (rough > 0.01) c = mix(c, textureLod(uPlate, st, 2.5).rgb * 0.9, rough * 0.55 * water);
    c *= 1.0 + slope.y * 0.035 * water;
    // The moon's path breaks into short level dashes that come and go.
    float path = exp(-pow((q.x - 958.0) / mix(30.0, 78.0, t), 2.0));
    if (path > 0.01) {
      float dash = tsValueNoise(vec2(q.x * 0.05, q.y * 0.55) + vec2(tw * 0.35, -tw * 0.9));
      float glint = smoothstep(0.58, 0.92, dash + slope.y * 0.12) * path * (0.75 + rough * 0.8);
      vec3 glintCol = mix(vec3(0.46, 0.68, 0.86), vec3(0.96, 0.82, 0.54), uWarmth);
      c += glintCol * glint * mix(0.20, 0.50, uWarmth) * moon * water;
    }
  }

  // Firefly light falls on leaves, fur and wood, and runs across the water.
  // Mood smoothly shifts firefly illumination from cool teal (crash) to warm amber-gold (rally).
  vec3 light = texture(uLight, uv).rgb;
  if (water > 0.01) {
    for (int i = 0; i < 14; i++) {
      vec4 l = uLights[i];
      float size = (l.w - 505.0) * 0.18 + 14.0;
      // A firefly's reflection is a tall streak cut into level bands that shiver.
      vec2 far = (q - vec2(l.x, l.w)) / (size * vec2(0.46, 2.1));
      if (abs(far.y) > 3.0 || abs(far.x) > 3.0 + 7.0 / size) continue;
      float tremble = (tsValueNoise(vec2(q.y * 0.3, tw * 1.3 + float(i) * 7.1)) - 0.5) * (2.0 + 5.0 * (uWind + rough));
      vec2 r = far - vec2(tremble / (size * 0.46), 0.0);
      float bands = 0.55 + 0.9 * (tsValueNoise(vec2(q.x * 0.025 + float(i) * 3.1, q.y * 0.6 - tw * 1.4)) - 0.5);
      light += lightTint(l.z) * abs(l.z) * water * 0.9 * exp(-dot(r, r)) * bands;
    }
  }
  light = tame(light);
  c += c * light * mix(1.4, 2.4, uWarmth) + light * mix(0.010, 0.022, uWarmth);
  c += mix(vec3(0.32, 0.58, 0.95), vec3(0.96, 0.78, 0.46), uWarmth) * bloom * 0.38 + c * bloom * 1.65;

  // Mist lies on the far water and drifts between the trunks, behind the fox (denser on crash).
  float wisp = field.b;
  float bank = blob(q - vec2(q.x, 500.0), vec2(1.0, 68.0)) + 0.42 * blob(q - vec2(q.x, 610.0), vec2(1.0, 78.0)) * water;
  float fog = smoothstep(0.30, 0.84, wisp) * bank * (0.35 + (1.0 - uWarmth) * 0.55 + 1.0 * uMist) * smoothstep(0.72, 0.40, near);
  vec3 fogColour = mix(vec3(0.075, 0.140, 0.210), vec3(0.145, 0.175, 0.165), uWarmth) * (0.75 + 0.6 * wisp) * moon + light * 0.045;
  c = mix(c, fogColour, clamp(fog, 0.0, 0.90));

  o = vec4(grade(c), 1.0);
}
`;

/**
 * The fox is its own layer on a fine mesh: it breathes, follows the friend firefly
 * with its head, flicks its ears, sways its tail and blinks. Its paws stay put.
 */
export const FOX_VS = /* glsl */ `${HEAD}
layout(location = 0) in vec2 aLocal;
uniform vec4 uRect; // x, y, w, h in 1600x900 picture space
uniform vec4 uFox;  // breath, head angle, blink, tail
uniform vec2 uEars;
out vec2 vUv, vQ, vRest;
${DEFORM_GLSL}

void main() {
  vec2 q = tsMeshPoint(aLocal, uRect);
  vUv = vec2(aLocal.x, 1.0 - aLocal.y);
  vRest = q;

  // Keep paws, mossy fallen log, and lower-left ferns 100% anchored.
  float aboveLog = smoothstep(615.0, 565.0, q.y);
  vec2 p = q;

  // 1. Subtle ribcage & belly breathing
  vec2 breathDisp =
    tsPinBreath(p, vec2(520.0, 560.0), vec2(58.0, 68.0), 0.016 * uFox.x) +
    vec2(0.0, tsPinBreath(p, vec2(435.0, 565.0), vec2(74.0, 54.0), 0.014 * uFox.x).y);
  p += breathDisp * aboveLog;

  // 2. Gentle head turn following the friend firefly (neck pivot at 552, 492)
  float headMask = smoothstep(515.0, 558.0, q.x) * smoothstep(522.0, 476.0, q.y);
  p = tsPinPivotRotate(p, vec2(552.0, 492.0), -uFox.y * 1.15, headMask);

  // 3. Independent ear flicks (back ear around 552, 434; front ear around 594, 424)
  float leftEarMask = blob(q - vec2(548.0, 424.0), vec2(26.0, 24.0)) * smoothstep(446.0, 422.0, q.y);
  float rightEarMask = blob(q - vec2(594.0, 418.0), vec2(24.0, 22.0)) * smoothstep(442.0, 418.0, q.y);
  p = tsPinPivotRotate(p, vec2(555.0, 444.0), -uEars.x * 0.065, leftEarMask);
  p = tsPinPivotRotate(p, vec2(596.0, 436.0), uEars.y * 0.065, rightEarMask);

  // 4. Soft bushy tail sway (tail root at 384, 574; anchored well above the mossy log)
  float tailMask =
    smoothstep(392.0, 344.0, q.x) *
    smoothstep(525.0, 568.0, q.y) *
    smoothstep(692.0, 650.0, q.y);
  p = tsPinPivotRotate(p, vec2(384.0, 574.0), uFox.w * 0.042, tailMask);

  vQ = p;
  gl_Position = tsClip(p);
}
`;

export const FOX_FS = /* glsl */ `${HEAD}
uniform sampler2D uLayer, uFields, uLight;
uniform vec4 uRect;
uniform vec4 uFox;
in vec2 vUv, vQ, vRest;
out vec4 o;
${GRADE_GLSL}

vec2 turn(vec2 q, vec2 c, float a) {
  vec2 d = q - c;
  return c + vec2(d.x * cos(a) - d.y * sin(a), d.x * sin(a) + d.y * cos(a));
}

void main() {
  vec4 tex = texture(uLayer, vUv);
  if (tex.a < 0.008) discard;
  vec3 c = tex.rgb;

  // Natural eyelid blink: fur from above the eye slides down over it.
  if (uFox.z > 0.01) {
    vec2 e = turn(vRest, vec2(590.0, 453.5), -0.18) - vec2(590.0, 453.5);
    float eye = smoothstep(1.25, 0.95, length(e / vec2(11.5, 8.5)));
    if (eye > 0.001) {
      float lid = mix(-9.0, 5.5, uFox.z);
      vec2 furQ = vec2(vRest.x - 2.0, 438.0 + e.y * 0.4);
      vec2 furLocal = (furQ - uRect.xy) / uRect.zw;
      vec3 fur = texture(uLayer, vec2(furLocal.x, 1.0 - furLocal.y)).rgb;
      c = mix(c, fur, eye * smoothstep(lid + 1.2, lid - 1.2, e.y));
      c *= 1.0 - 0.8 * eye * exp(-pow((e.y - lid) / 1.3, 2.0)) * smoothstep(0.2, 0.6, uFox.z);
    }
  }

  vec2 at = (tsTexel(vQ) - uOffset) / uScale + 0.5;
  c *= mix(1.0, texture(uFields, at).g, 0.78);
  vec3 light = tame(texture(uLight, at).rgb);
  c += c * light * mix(1.4, 2.4, uWarmth) + light * mix(0.010, 0.022, uWarmth);
  o = vec4(grade(c) * tex.a, tex.a);
}
`;

export const SPRITE_VS = /* glsl */ `${HEAD}
layout(location = 0) in vec4 aPlace; // x, y, size, kind (0 firefly, 1 its reflection, 2 leaf, 3 water strider)
layout(location = 1) in vec4 aLook;  // spin or seed, tilt, strength, tint
layout(location = 2) in vec4 aMore;  // nearness, velocity x
out vec2 vP, vQ;
flat out vec4 vLook, vPlace;
flat out float vNear;
void main() {
  vP = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  vec2 d = vP * aPlace.z;
  if (aPlace.w > 2.5) {
    d.y *= 0.5;
  } else if (aPlace.w > 1.5) {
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
  if (vPlace.w > 2.5) {
    // A water strider: a thin body on four long legs, each foot in a small bright dimple.
    vec2 p = vec2(vP.x * (vLook.x < 0.0 ? -1.0 : 1.0), vP.y * 1.2);
    float px = 1.3 / vPlace.z;
    float body = smoothstep(0.11 + px, 0.11, length(vec2(max(0.0, abs(p.x) - 0.30), p.y)));
    vec2 l = vec2(abs(p.x), abs(p.y));
    float leg = smoothstep(0.03 + px, 0.03, abs(l.y - (l.x - 0.06) * 0.95)) * step(l.x, 0.74) * step(0.08, l.x);
    float foot = exp(-dot(l - vec2(0.74, 0.64), l - vec2(0.74, 0.64)) * 60.0);
    float a = max(body, leg * 0.75) * vLook.z * m.r;
    vec3 dimple = mix(vec3(0.42, 0.62, 0.74), vec3(0.80, 0.72, 0.50), uWarmth) * foot * 0.42 * vLook.z * m.r;
    o = vec4(vec3(0.020, 0.030, 0.035) * a + dimple, a);
    return;
  }
  if (vPlace.w > 1.5) {
    float shape = smoothstep(0.05, -0.05, abs(vP.y) - 0.24 * (1.0 - vP.x * vP.x));
    float vein = smoothstep(0.07, 0.02, abs(vP.y)) * 0.25;
    vec3 leaf = tsLinearToSrgb(mix(vec3(0.030, 0.085, 0.075), vec3(0.060, 0.100, 0.055), uWarmth) * (1.0 + vein + 0.5 * vP.y));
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
  vec3 baseTint = vLook.w > 0.75 ? AMBER : vLook.w > 0.25 ? vec3(0.55, 0.72, 1.0) : TEAL;
  vec3 tint = vLook.w > 0.25 && vLook.w <= 0.75
    ? baseTint
    : mix(mix(TEAL, baseTint, 0.45), mix(baseTint, AMBER, 0.72), uWarmth);
  vec3 c = (mix(tint, vec3(1.0), 0.72) * core * 1.15 + tint * halo * 1.15) * strength * mix(0.75, 1.25, uWarmth);
  if (vPlace.w < 0.5 && vPlace.z > 26.0) {
    // The nearest ones show beating wings, lit by their own glow.
    float beat = 0.5 + 0.5 * sin(uTime * 46.0 + vLook.x);
    vec2 wing = vec2(abs(p.x) - 0.10, p.y + 0.10 + 0.08 * beat);
    c += vec3(0.8, 0.85, 0.75) * smoothstep(1.0, 0.2, length(wing / vec2(0.12, 0.05))) * 0.16 * strength;
  }
  o = vec4(c, 0.0);
}
`;

import { DEFORM_GLSL, FOG_GLSL, PICTURE_GLSL, TONEMAP_GLSL } from "@tickerscape/theme-sdk/webgl";

const HEAD = /* glsl */ `#version 300 es
precision highp float;
uniform float uTime, uPhase, uWind, uWarmth, uMist;
${PICTURE_GLSL}
float blob(vec2 d, vec2 r) { d /= r; return exp(-dot(d, d)); }
const vec3 TEAL = vec3(0.16, 1.0, 0.74);
const vec3 AMBER = vec3(1.0, 0.60, 0.16);
`;

const LIGHTING_HELPER = /* glsl */ `
vec3 nightGrade(float warmth) {
  vec3 night = mix(vec3(0.46, 0.70, 1.14), vec3(1.0), smoothstep(0.0, 0.5, warmth));
  return mix(night, vec3(1.30, 1.12, 0.84), smoothstep(0.5, 1.0, warmth));
}

vec3 fireflyLightAt(vec2 q, vec4 lights[14], float warmth) {
  vec3 light = vec3(0.0);
  for (int i = 0; i < 14; i++) {
    vec4 l = lights[i];
    float on = abs(l.z);
    if (on < 0.001) continue;
    vec3 baseTint = l.z > 0.0 ? AMBER : TEAL;
    vec3 tint = mix(mix(TEAL, baseTint, 0.45), mix(baseTint, AMBER, 0.72), warmth);
    float size = (l.w - 505.0) * 0.18 + 14.0;
    vec2 d = q - l.xy;
    light += tint * on * exp(-dot(d, d) / (size * size * 2.4));
  }
  return light / (1.0 + dot(light, vec3(0.33)) * 0.65);
}
`;

/**
 * Pass 1: Clean background plate (`pond.webp`, 2560x1440 RGB).
 * Renders starry sky, clouds, moonlight halo, water ripples/rings, preserved lily pad drift,
 * opening water lilies, firefly water reflections, and drifting pond mist.
 * Foreground trunks and fox+log are drawn in separate RGBA passes on top of the mist,
 * so no edge-mask hacks or background foliage/fox UV warps are needed here.
 */
export const PICTURE_FS = /* glsl */ `${HEAD}
uniform sampler2D uPlate, uMasks;
uniform vec4 uLights[14]; // x, y, light (negative is teal), water row below it
uniform vec4 uRings[5];   // x, y, age, strength
uniform vec4 uLilies[8];  // x, y, radius, opening
in vec2 uv;
out vec4 o;
${FOG_GLSL}
${TONEMAP_GLSL}
${LIGHTING_HELPER}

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
  vec2 src = q;

  // Lily pads lie on the water and ride its slow swell together, so their outlines stay whole.
  float pads = smoothstep(560.0, 600.0, q.y) * smoothstep(900.0, 1000.0, q.x) * (1.0 - near * 0.8);
  src += vec2(sin(uTime * 0.6 + q.y * 0.02), sin(uTime * 0.85 + q.x * 0.013)) * vec2(1.3, 1.0) * pads * smoothstep(540.0, 800.0, q.y);

  // Opening lilies: subtle core pulse + radiant bloom light halo
  float bloom = 0.0;
  for (int i = 0; i < 8; i++) {
    vec4 l = uLilies[i];
    if (l.w <= 0.0) continue;
    vec2 d = q - l.xy;
    src -= d * 0.065 * l.w * smoothstep(1.6, 0.6, length(d) / l.z);
    bloom += l.w * (blob(d, vec2(l.z * 0.95)) * 1.65 + 0.65 * blob(d, vec2(l.z * 3.6, l.z * 2.4)));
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
    // Do not pull lily pads into the open water.
    src = mix(src, moved, water * texture(uMasks, tsTexel(moved)).r);
  }

  vec2 st = tsTexel(src);
  vec3 c = texture(uPlate, st).rgb;

  vec3 night = nightGrade(uWarmth);
  float cloud = tsFbm(vec2(q.x * 0.0021 - uPhase * 0.16, q.y * 0.0035 + uTime * 0.012));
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

  // Moonlight halo and living dappled light sweeping across the far treeline.
  float moon = 1.0 - veil * 0.72;
  vec3 moonTone = mix(vec3(0.24, 0.36, 0.46), vec3(0.46, 0.40, 0.28), uWarmth);
  c += moonTone * exp(-length(q - vec2(955.0, 118.0)) / 108.0) * (0.12 + 0.26 * cloud) * moon * (1.0 - near);
  float dapple = 0.72 + 0.56 * tsFbm(q * 0.0036 - vec2(uPhase * 0.24, uTime * 0.02));
  c *= mix(1.0, dapple, smoothstep(0.15, 0.4, near) * 0.55);

  if (water > 0.01) {
    c *= clamp(1.0 + slope.y * 0.18 * water, 0.58, 1.55);
    float path = exp(-pow((q.x - 958.0 + slope.x * 26.0) / mix(34.0, 82.0, t), 2.0));
    float glint = smoothstep(0.32, 1.22, slope.y + 0.25) * path;
    vec3 glintCol = mix(vec3(0.46, 0.68, 0.86), vec3(0.96, 0.82, 0.54), uWarmth);
    c += glintCol * glint * mix(0.16, 0.44, uWarmth) * moon * water;
  }

  // Firefly light falls on shoreline, lilies, and runs across the open pond water.
  vec3 light = vec3(0.0);
  for (int i = 0; i < 14; i++) {
    vec4 l = uLights[i];
    float on = abs(l.z);
    if (on < 0.001) continue;
    vec3 baseTint = l.z > 0.0 ? AMBER : TEAL;
    vec3 tint = mix(mix(TEAL, baseTint, 0.45), mix(baseTint, AMBER, 0.72), uWarmth);
    float size = (l.w - 505.0) * 0.18 + 14.0;
    vec2 d = q - l.xy;
    light += tint * on * exp(-dot(d, d) / (size * size * 2.4));
    vec2 r = q - vec2(l.x + slope.x * 8.0, l.w);
    light += tint * on * water * 0.9 * exp(-pow(r.x / (size * 0.58), 2.0) - pow(r.y / (size * 1.55), 2.0)) * clamp(0.5 + slope.y, 0.0, 1.45);
  }
  light = light / (1.0 + dot(light, vec3(0.33)) * 0.65);
  c += c * light * mix(1.4, 2.4, uWarmth) + light * mix(0.010, 0.022, uWarmth);
  c += mix(vec3(0.32, 0.58, 0.95), vec3(0.96, 0.78, 0.46), uWarmth) * bloom * 0.38 + c * bloom * 1.65;

  // Drifting pond mist lies on the far water and flows cleanly BEHIND the near trunks & fox+log.
  vec2 flow = vec2(uPhase * 0.55, uTime * 0.02);
  vec2 fq = q * vec2(0.0034, 0.0105);
  float wisp = tsFbm(fq - flow + tsFbm(fq * 1.9 + flow * 0.4) * 0.9);
  float bank = blob(q - vec2(q.x, 500.0), vec2(1.0, 68.0)) + 0.42 * blob(q - vec2(q.x, 610.0), vec2(1.0, 78.0)) * water;
  float fog = smoothstep(0.30, 0.84, wisp) * bank * (0.35 + (1.0 - uWarmth) * 0.55 + 1.0 * uMist);
  vec3 fogColour = mix(vec3(0.075, 0.140, 0.210), vec3(0.145, 0.175, 0.165), uWarmth) * (0.75 + 0.6 * wisp) * moon + light * 0.045;
  c = mix(c, fogColour, clamp(fog, 0.0, 0.90));

  c *= night * mix(0.68, 1.18, uWarmth);
  o = vec4(tsDither(tsLinearToSrgb(tsSoftShoulder(c, 0.14)), gl_FragCoord.xy, uTime), 1.0);
}
`;

/**
 * Pass 2: Near framing tree trunks (`trunk-left.webp`, `trunk-right.webp`) rendered on
 * tight-cropped MeshGrid quads. Trunks and roots remain anchored while overhanging
 * willow fronds and upper canopy tips sway gently in the breeze.
 */
export const TRUNK_VS = /* glsl */ `${HEAD}
layout(location = 0) in vec2 aLocal;
uniform vec4 uRect; // x, y, w, h in 1600x900 picture space
uniform float uSide; // -1.0 = left trunk, +1.0 = right willow trunk
out vec2 vUv;
out vec2 vQ;
out float vSway;
${DEFORM_GLSL}

void main() {
  vec2 q = tsMeshPoint(aLocal, uRect);
  vUv = vec2(aLocal.x, 1.0 - aLocal.y);
  float swayMask = 0.0;
  vec2 disp = vec2(0.0);

  if (uSide > 0.0) {
    // Right willow: anchor solid trunk & roots (aLocal.x > 0.65); sway hanging fronds on left/top
    float frondMask = smoothstep(0.68, 0.36, aLocal.x) * smoothstep(0.76, 0.52, aLocal.y);
    vec3 w = tsPinClothWave(
      q,
      vec2(q.x, uRect.y),
      vec2(0.0, 1.0),
      260.0,
      uPhase * 2.1 + q.x * 0.015,
      0.014,
      (1.8 + 4.2 * uWind),
      0.0
    );
    disp = w.xy * frondMask;
    swayMask = frondMask * w.z;
  } else {
    // Left tree: anchor trunk & roots (aLocal.x < 0.42); subtle breeze rustle on overhanging right canopy
    float canopyMask = smoothstep(0.38, 0.72, aLocal.x) * smoothstep(0.62, 0.35, aLocal.y);
    vec3 w = tsPinClothWave(
      q,
      vec2(uRect.x + 210.0, uRect.y + 80.0),
      normalize(vec2(1.0, 0.25)),
      380.0,
      uPhase * 1.9 + q.y * 0.01,
      0.012,
      (1.2 + 2.8 * uWind),
      0.0
    );
    disp = w.xy * canopyMask;
    swayMask = canopyMask * w.z;
  }

  vec2 p = q + disp;
  vQ = p;
  vSway = swayMask;
  gl_Position = tsClip(p);
}
`;

export const TRUNK_FS = /* glsl */ `${HEAD}
uniform sampler2D uLayer;
uniform vec4 uLights[14];
in vec2 vUv;
in vec2 vQ;
in float vSway;
out vec4 o;
${FOG_GLSL}
${TONEMAP_GLSL}
${LIGHTING_HELPER}

void main() {
  vec4 tex = texture(uLayer, vUv);
  if (tex.a < 0.008) discard;
  vec3 c = tex.rgb;

  float cloud = tsFbm(vec2(vQ.x * 0.0021 - uPhase * 0.16, vQ.y * 0.0035 + uTime * 0.012));
  float veil = smoothstep(0.58 - 0.48 * (1.0 - uWarmth), 0.92, cloud + 0.14);
  float moon = 1.0 - veil * 0.72;
  float dapple = 0.72 + 0.56 * tsFbm(vQ * 0.0036 - vec2(uPhase * 0.24, uTime * 0.02));
  c *= mix(1.0, dapple, 0.65);
  c *= 1.0 + vSway * 0.08 * moon;

  vec3 light = fireflyLightAt(vQ, uLights, uWarmth);
  c += c * light * mix(1.4, 2.4, uWarmth) + light * mix(0.010, 0.022, uWarmth);

  c *= nightGrade(uWarmth) * mix(0.68, 1.18, uWarmth);
  vec3 outRgb = tsDither(tsLinearToSrgb(tsSoftShoulder(c, 0.14)), gl_FragCoord.xy, uTime);
  o = vec4(outRgb, tex.a);
}
`;

/**
 * Pass 3: Foreground fox & mossy fallen log (`fox-log.webp`) rendered on a tight-cropped
 * MeshGrid(32, 24). Keeps paws and mossy log anchored while animating subtle torso
 * breathing, head tracking toward the friend firefly, ear flicks, tail sway, and eyelid blink.
 */
export const FOX_VS = /* glsl */ `${HEAD}
layout(location = 0) in vec2 aLocal;
uniform vec4 uRect; // x, y, w, h in 1600x900 picture space
uniform vec4 uFox;  // breath, head angle, blink, tail
uniform vec2 uEars;
out vec2 vUv;
out vec2 vQ;
out vec2 vOrigQ;
${DEFORM_GLSL}

void main() {
  vec2 q = tsMeshPoint(aLocal, uRect);
  vUv = vec2(aLocal.x, 1.0 - aLocal.y);
  vOrigQ = q;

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
uniform sampler2D uLayer;
uniform vec4 uRect;
uniform vec4 uFox;
uniform vec4 uLights[14];
in vec2 vUv;
in vec2 vQ;
in vec2 vOrigQ;
out vec4 o;
${FOG_GLSL}
${TONEMAP_GLSL}
${LIGHTING_HELPER}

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
    vec2 e = turn(vOrigQ, vec2(590.0, 453.5), -0.18) - vec2(590.0, 453.5);
    float eye = smoothstep(1.25, 0.95, length(e / vec2(11.5, 8.5)));
    if (eye > 0.001) {
      float lid = mix(-9.0, 5.5, uFox.z);
      vec2 furQ = vec2(vOrigQ.x - 2.0, 438.0 + e.y * 0.4);
      vec2 furLocal = (furQ - uRect.xy) / uRect.zw;
      vec3 fur = texture(uLayer, vec2(furLocal.x, 1.0 - furLocal.y)).rgb;
      c = mix(c, fur, eye * smoothstep(lid + 1.2, lid - 1.2, e.y));
      c *= 1.0 - 0.8 * eye * exp(-pow((e.y - lid) / 1.3, 2.0)) * smoothstep(0.2, 0.6, uFox.z);
    }
  }

  float dapple = 0.72 + 0.56 * tsFbm(vQ * 0.0036 - vec2(uPhase * 0.24, uTime * 0.02));
  c *= mix(1.0, dapple, 0.72);

  vec3 light = fireflyLightAt(vQ, uLights, uWarmth);
  c += c * light * mix(1.4, 2.4, uWarmth) + light * mix(0.010, 0.022, uWarmth);

  c *= nightGrade(uWarmth) * mix(0.68, 1.18, uWarmth);
  vec3 outRgb = tsDither(tsLinearToSrgb(tsSoftShoulder(c, 0.14)), gl_FragCoord.xy, uTime);
  o = vec4(outRgb, tex.a);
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
  // Background-depth occlusion (distant treeline & bottom-right reeds).
  // Near trunks and fox+log occlude back-layer fireflies via real RGBA alpha layering.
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
    // The nearest ones show beating wings.
    float beat = 0.5 + 0.5 * sin(uTime * 46.0 + vLook.x);
    vec2 wing = vec2(abs(p.x) - 0.10, p.y + 0.10 + 0.08 * beat);
    c += vec3(0.8, 0.85, 0.75) * smoothstep(1.0, 0.2, length(wing / vec2(0.12, 0.05))) * 0.16 * open;
  }
  o = vec4(c, 0.0);
}
`;

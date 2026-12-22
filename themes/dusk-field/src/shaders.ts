import { DEFORM_GLSL, FOG_GLSL, PICTURE_GLSL, TONEMAP_GLSL } from "@tickerscape/theme-sdk/webgl";

const HEAD = /* glsl */ `#version 300 es
precision highp float;
uniform float uTime, uPhase, uWind, uWarmth, uHaze;
${PICTURE_GLSL}
${FOG_GLSL}
const vec2 SUN = vec2(585.0, 421.0);
const float HORIZON = 428.0;

/** Share of the sky that is covered: streaks in fine weather, a full deck before rain. */
float coverage() { return mix(0.86, 0.30, smoothstep(0.0, 0.75, uWarmth)); }
float gloom() { return smoothstep(0.42, 0.04, uWarmth); }

/** Cloud thickness at a point of the flat cloud deck. */
float deck(vec2 p) {
  vec2 q = p - vec2(uPhase * 0.20 + uTime * 0.006, 0.0);
  float bend = tsFbm(q * 0.8 + vec2(0.0, uTime * 0.010));
  float n = tsFbm(q * vec2(0.75, 1.0) + bend * 1.1 + vec2(uTime * 0.007, 0.0));
  float cover = coverage();
  return smoothstep(1.0 - cover, 1.34 - cover * 0.72, n + 0.16);
}
`;

/** rgb: light of the clouds, a: how much sky they hide. */
export const CLOUD_FS = /* glsl */ `${HEAD}
uniform sampler2D uPlate, uMasks;
in vec2 uv;
out vec4 o;
void main() {
  vec2 q = tsPicture(uv);
  float up = (HORIZON - q.y) / HORIZON;
  if (up < -0.02) { o = vec4(0.0); return; }
  // The deck is a plane above the field, so clouds bunch up toward the horizon.
  float far = 1.0 / (max(up, 0.0) + 0.10);
  vec2 p = vec2((q.x - 800.0) * 0.0023 * far, far * 1.05);
  vec2 toSun = normalize(vec2((SUN.x - 800.0) * 0.023, 10.0) - p);
  float d = deck(p);
  float shade = deck(p + toSun * 0.16) * 0.6 + deck(p + toSun * 0.42) * 0.4;
  vec2 s = (q - SUN) / vec2(1.0, 0.75);
  float glow = exp(-length(s) / 420.0);
  vec3 sky = textureLod(uPlate, tsTexel(q), 5.0).rgb;
  float g = gloom();
  // Lit from below and behind: bright thin edges, dull thick middles.
  vec3 rim = mix(vec3(1.0, 0.50, 0.24), vec3(0.62, 0.50, 0.48), g) * (0.22 + 1.15 * glow);
  vec3 body = mix(sky * 0.62 + vec3(0.020, 0.016, 0.026), vec3(0.085, 0.098, 0.125) * (0.7 + 0.8 * glow), g);
  float edge = (1.0 - d * 0.75) * exp(-shade * 2.1);
  vec3 c = body + rim * edge * mix(0.75, 0.35, g);
  float a = (1.0 - exp(-d * 2.6)) * smoothstep(0.0, 0.06, up) * mix(0.82, 0.97, g);
  o = vec4(c, a);
}
`;

/**
 * Everything soft, drawn at a quarter of the size: R cloud shadow on the field,
 * G light between the clouds smeared away from the sun, B mist, A puddles.
 */
export const AIR_FS = /* glsl */ `${HEAD}
uniform sampler2D uClouds;
in vec2 uv;
out vec4 o;
void main() {
  vec2 q = tsPicture(uv);
  float down = max(0.0, (q.y - HORIZON) / (900.0 - HORIZON));
  float z = 1.0 / (down + 0.055);
  vec2 ground = vec2((q.x - 800.0) * z * 0.0016, z);
  float shadow = q.y > HORIZON - 30.0 ? deck(vec2(ground.x * 0.55 + 3.0, ground.y * 0.16 + 1.0)) : 0.0;
  // Sunbeams: gaps between the clouds next to the sun, smeared outward.
  vec2 at = (tsTexel(SUN) - uOffset) / uScale + vec2(0.5, 0.53);
  float beam = 0.0;
  for (int i = 0; i < 20; i++) beam += 1.0 - texture(uClouds, mix(uv, at, (float(i) + 0.5) / 20.0 * 0.85)).a;
  vec2 flow = vec2(uPhase * 0.32 + uTime * 0.012, uTime * 0.014);
  vec2 fp = q * vec2(0.0042, 0.0165);
  float mist = tsFbm(fp - flow + tsFbm(fp * 1.3 - flow * 0.5) * 1.1);
  o = vec4(shadow, beam / 20.0, mist, tsFbm(vec2(q.x * 0.0075, q.y * 0.040)));
}
`;

/** Positions are pixels of a 1600x900 view of the photo, y down. */
export const PICTURE_FS = /* glsl */ `${HEAD}
uniform sampler2D uPlate, uMasks, uClouds, uAir;
in vec2 uv;
out vec4 o;
${TONEMAP_GLSL}

void main() {
  vec2 q = tsPicture(uv);
  vec3 m = texture(uMasks, tsTexel(q)).rgb;
  float near = m.b, sky = m.r;
  vec4 air = texture(uAir, uv);
  float down = max(0.0, (q.y - HORIZON) / (900.0 - HORIZON));
  float z = 1.0 / (down + 0.055);
  vec2 ground = vec2((q.x - 800.0) * z * 0.0016, z);

  // Wind waves cross the field in perspective. Plants bend, the soil stays.
  vec2 w = vec2(ground.x * 2.3 - uPhase * 2.6, ground.y * 1.25 - uPhase * 0.7);
  float wave = tsValueNoise(w) + 0.5 * tsValueNoise(w * 2.3 + 5.0) - 0.75;
  vec2 bend = vec2((0.9 + wave * 2.0) * 9.0 * down, wave * 2.0 * down);
  vec2 src = q - bend * uWind * m.g;
  vec3 c = texture(uPlate, tsTexel(src)).rgb;
  float g = gloom();
  float fine = smoothstep(0.5, 1.0, uWarmth);

  vec4 cloud = texture(uClouds, uv);
  vec3 skyTone = mix(vec3(1.0), vec3(0.30, 0.37, 0.52), g) * mix(vec3(1.0), vec3(1.28, 1.04, 0.76), fine);
  vec3 skyColour = mix(c * skyTone, cloud.rgb, cloud.a);
  float beam = air.g;
  vec2 fromSun = q - SUN;
  float fan = exp(-length(fromSun) / 360.0);
  float breath = 0.92 + 0.08 * sin(uTime * 0.23);
  vec3 sunlight = mix(vec3(1.0, 0.58, 0.20), vec3(0.45, 0.44, 0.48), g);
  vec3 glow = sunlight * fan * smoothstep(0.22, 0.92, beam) * mix(0.52, 0.08, g) * breath;

  // The field: cloud shadows, a warm sheen on bent grass, cooler when overcast.
  float shadow = air.r;
  vec3 land = c * mix(vec3(1.0), vec3(0.42, 0.54, 0.72), g) * mix(vec3(1.0), vec3(1.30, 1.12, 0.80), fine);
  land *= 1.0 - shadow * 0.46 * (1.0 - g * 0.6);
  float open = smoothstep(0.25, 0.32, near);
  float crest = smoothstep(0.0, 0.5, wave) * uWind;
  land *= 1.0 + crest * (0.35 + 1.1 * m.g) * open * 0.75;
  land += sunlight * crest * exp(-pow((q.x - SUN.x) / 620.0, 2.0)) * (1.0 - shadow) * 0.030 * open;
  // Wet soil mirrors the pale horizon.
  float wet = smoothstep(0.30, 0.03, uWarmth);
  float lum = dot(c, vec3(0.3, 0.55, 0.15));
  float furrow = smoothstep(0.050, 0.006, lum) * open;
  float puddle = smoothstep(0.42, 0.80, air.a);
  float ripple = 0.75 + 0.5 * tsValueNoise(vec2(q.x * 0.12, q.y * 0.5 - uTime * 3.0));
  land += vec3(0.070, 0.079, 0.094) * wet * furrow * (0.25 + 0.95 * puddle) * ripple * (1.0 - down * 0.5);

  c = mix(land, skyColour, sky) + glow * mix(1.0, 0.45, smoothstep(0.2, 0.6, near));

  // Curtains of rain far away, under the deck, drifting with the wind.
  float rainy = smoothstep(0.34, 0.06, uWarmth);
  if (rainy > 0.01 && near < 0.4) {
    float slant = q.x + (q.y - 200.0) * 0.22 - uPhase * 26.0;
    float curtain = smoothstep(0.30, 0.85, tsValueNoise(vec2(slant * 0.0052, 3.0)) * 0.85 + 0.15 * tsValueNoise(vec2(slant * 0.021, 9.0)));
    float thread = 0.90 + 0.20 * tsValueNoise(vec2(slant * 0.30, q.y * 0.030 - uTime * 2.6));
    float reach = smoothstep(120.0, 400.0, q.y) * (1.0 - smoothstep(0.22, 0.34, near));
    c = mix(c, vec3(0.140, 0.160, 0.195), curtain * thread * reach * rainy * 0.72);
  }

  // Valley mist: creeps between the hills and spills over the low edge of the field.
  float n = air.b;
  float low = 492.0 + (q.x - 520.0) * -0.02;
  float band = exp(-pow((q.y - low) / mix(34.0, 60.0, uHaze), 2.0)) * smoothstep(1050.0, 560.0, q.x);
  float lowField = exp(-pow((q.y - 560.0 + (q.x - 300.0) * 0.16) / 34.0, 2.0)) * smoothstep(900.0, 420.0, q.x) * 0.6;
  float fog = (band * (1.0 - smoothstep(0.36, 0.46, near)) + lowField);
  fog *= smoothstep(0.22, 0.68, n) * (0.45 + uHaze * 1.0) * (1.0 - sky);
  vec3 fogLight = mix(vec3(0.30, 0.235, 0.215), vec3(0.155, 0.170, 0.200), g) + sunlight * fan * mix(0.42, 0.10, g);
  c = mix(c, fogLight * (0.72 + 0.55 * n), clamp(fog, 0.0, 0.88));

  o = vec4(tsDither(tsLinearToSrgb(tsSoftShoulder(c, 0.15)), gl_FragCoord.xy, uTime), 1.0);
}
`;

/** Leaves and grass close to the lens: rooted at the bottom edge, free at the tips. */
export const PLANT_VS = /* glsl */ `${HEAD}
${DEFORM_GLSL}
layout(location = 0) in vec2 aLocal;
uniform vec4 uRect; // x, y, width, height in picture pixels
uniform float uReach; // how far the tallest tips swing
out vec2 vUv, vQ;
void main() {
  vec2 q = tsMeshPoint(aLocal, uRect);
  float up = clamp((900.0 - q.y) / uRect.w, 0.0, 1.0);
  // Gusts arrive from the left, so each stem answers a little later than the one before.
  float lag = uPhase * 2.1 - q.x * 0.006;
  float sway = sin(lag) * 0.55 + sin(lag * 2.3 + q.x * 0.031) * 0.30 + sin(lag * 4.7 + q.x * 0.067 + q.y * 0.02) * 0.15;
  float idle = sin(uTime * 0.9 + q.x * 0.02) * 0.08;
  float lean = (0.55 + sway) * uWind + idle;
  q += vec2(lean * uReach * pow(up, 1.6), abs(lean) * uReach * 0.22 * up * up);
  vUv = vec2(aLocal.x, 1.0 - aLocal.y);
  vQ = q;
  gl_Position = tsClip(q);
}
`;

export const PLANT_FS = /* glsl */ `${HEAD}
uniform sampler2D uPlant, uAir;
in vec2 vUv, vQ;
out vec4 o;
${TONEMAP_GLSL}
void main() {
  // Leaves tremble on their own while the stem swings.
  vec2 shake = vec2(sin(uPhase * 7.0 + vQ.y * 0.09 + vQ.x * 0.05), sin(uPhase * 8.3 + vQ.x * 0.08)) * uWind * vUv.y * 0.0022;
  vec4 plant = texture(uPlant, vUv + shake);
  if (plant.a < 0.004) discard;
  float g = gloom();
  float fine = smoothstep(0.5, 1.0, uWarmth);
  float beam = texture(uAir, (tsTexel(vQ) - uOffset) / uScale + 0.5).g;
  float facing = exp(-length(vQ - SUN) / 520.0);
  vec3 sunlight = mix(vec3(1.0, 0.58, 0.20), vec3(0.45, 0.44, 0.48), g);
  // Dusk takes the colour out of the green, rain even more.
  plant.rgb = mix(plant.rgb, vec3(dot(plant.rgb, vec3(0.30, 0.59, 0.11))) * vec3(1.06, 1.0, 0.80), mix(0.30, 0.55, g));
  // Against the light: dark bodies, and leaves that glow where they are thin.
  vec3 c = plant.rgb * mix(vec3(0.55), vec3(0.22, 0.28, 0.37), g) * mix(vec3(1.0), vec3(1.42, 1.14, 0.76), fine);
  float thin = smoothstep(0.02, 0.16, plant.g) * smoothstep(0.1, 0.9, beam);
  c += plant.rgb * sunlight * thin * facing * mix(1.25, 0.1, g);
  // Damp air between the lens and the leaves.
  c += sunlight * facing * mix(0.012, 0.010, g) * (0.5 + uHaze);
  o = vec4(tsDither(tsLinearToSrgb(tsSoftShoulder(c, 0.15)), gl_FragCoord.xy, uTime) * plant.a, plant.a);
}
`;

export const SPRITE_VS = /* glsl */ `${HEAD}
layout(location = 0) in vec4 aPlace; // x, y, size, kind (0 bird, 1 lit speck, 2 seed)
layout(location = 1) in vec4 aLook;  // wing beat, bank, strength, wing span or nearness
out vec2 vP, vQ;
flat out vec4 vPlace, vLook;
void main() {
  vP = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  vec2 d = vP * aPlace.z;
  if (aPlace.w < 0.5 || aPlace.w > 1.5) d = vec2(d.x * cos(aLook.y) - d.y * sin(aLook.y), d.x * sin(aLook.y) + d.y * cos(aLook.y));
  vQ = aPlace.xy + d;
  vPlace = aPlace;
  vLook = aLook;
  gl_Position = tsClip(vQ);
}
`;

export const SPRITE_FS = /* glsl */ `${HEAD}
uniform sampler2D uMasks;
in vec2 vP, vQ;
flat in vec4 vPlace, vLook;
out vec4 o;
${TONEMAP_GLSL}
void main() {
  float near = texture(uMasks, tsTexel(vQ)).b;
  if (vPlace.w > 1.5) {
    // A dandelion seed: a tuft of fine hairs above, the seed on its stalk below.
    vec2 p = vP - vec2(0.0, -0.32);
    float r = length(p), px = 1.3 / vPlace.z;
    float a = exp(-r * r * 11.0) * 0.55;
    if (vPlace.z > 6.0) {
      float turn = atan(p.x, -p.y);
      float hairs = smoothstep(0.55, 0.95, abs(cos(turn * 5.5))) * smoothstep(2.5, 1.7, abs(turn));
      a = max(a, hairs * smoothstep(0.64, 0.46, r) * (0.34 + 0.30 * r));
      a = max(a, smoothstep(0.02 + px, 0.02, abs(vP.x)) * step(-0.32, vP.y) * step(vP.y, 0.70) * 0.42);
      a = max(a, smoothstep(1.0 + px * 4.0, 1.0 - px * 4.0, length((vP - vec2(0.0, 0.78)) / vec2(0.05, 0.12))) * 0.8);
    }
    float back = exp(-length((vQ - SUN) * vec2(0.8, 1.0)) / 520.0);
    float gap = vLook.w < 0.35 ? 1.0 - smoothstep(0.9, 1.0, near) : 1.0;
    vec3 c = mix(vec3(0.95, 0.76, 0.52), vec3(0.62, 0.64, 0.68), gloom()) * (0.50 + 0.75 * back);
    a = min(1.0, a * vLook.z * gap * mix(0.8, 1.1, back));
    o = vec4(c * a, a * 0.7);
    return;
  }
  if (vPlace.w > 0.5) {
    // Dust and midges light up against the sun.
    float r = length(vP);
    float soft = mix(0.25, 0.9, vLook.w);
    float a = smoothstep(1.0, 1.0 - soft, r) * vLook.z;
    float back = exp(-length((vQ - SUN) * vec2(0.8, 1.0)) / 380.0);
    float gap = vLook.w < 0.5 ? 1.0 - smoothstep(0.9, 1.0, near) : 1.0;
    vec3 c = mix(vec3(1.0, 0.66, 0.34), vec3(0.5, 0.5, 0.55), gloom()) * a * back * gap * mix(0.75, 0.20, vLook.w);
    o = vec4(c, 0.0);
    return;
  }
  float open = 1.0 - smoothstep(0.30, 0.45, near) * step(vPlace.z, 10.0) - smoothstep(0.9, 1.0, near);
  float x = abs(vP.x) / vLook.w;
  // Wings are two bent segments that swing with the beat.
  float wing = -vLook.x * 0.62 * x * (1.25 - 0.45 * x) + 0.14 * x * x;
  float width = 0.17 * (1.0 - 0.75 * x);
  float px = 1.2 / vPlace.z;
  float a = smoothstep(width + px, width - px, abs(vP.y - wing)) * smoothstep(1.0, 0.94, x);
  a = max(a, smoothstep(1.0 + px * 3.0, 1.0 - px * 3.0, length(vP / vec2(0.16, 0.20))));
  a *= vLook.z * clamp(open, 0.0, 1.0) * min(1.0, vPlace.z / 3.5);
  float fade = exp(-length(vQ - SUN) / 260.0) * 0.35;
  vec3 c = mix(vec3(0.020, 0.017, 0.022), vec3(0.30, 0.16, 0.08), fade);
  o = vec4(tsLinearToSrgb(c) * a, a);
}
`;

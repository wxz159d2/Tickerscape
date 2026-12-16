export const BACKDROP_FS = `#version 300 es
precision highp float;

in vec2 uv;
out vec4 fragColor;

uniform sampler2D uField;
uniform vec2 uFit;
uniform float uSunlight;
uniform float uRain;
uniform float uDim;
uniform float uCut;

const vec2 SUN_POS = vec2(0.365, 0.535);

void main() {
  vec2 sampleUv = clamp((uv - 0.5) * uFit + 0.5, 0.001, 0.999);
  vec3 col = texture(uField, sampleUv).rgb;

  // Color grade: cool overcast slate when sunlight is low, warm golden hour when high
  float warmAmt = uSunlight * (1.0 - uRain * 0.68);
  vec3 coolGrade = vec3(0.62, 0.70, 0.86);
  vec3 warmGrade = vec3(1.12, 1.02, 0.88);
  col *= mix(coolGrade, warmGrade, warmAmt);

  // Subtle desaturation & atmospheric mist during rain
  float luma = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(col, vec3(luma * 0.80, luma * 0.86, luma * 0.95), uRain * 0.52);

  float valleyMist = smoothstep(0.18, 0.62, uv.y) * (1.0 - smoothstep(0.42, 0.95, uv.y));
  vec3 mistCol = mix(vec3(0.16, 0.20, 0.27), vec3(0.34, 0.39, 0.46), 0.35 + uSunlight * 0.4);
  col = mix(col, mistCol, uRain * (0.24 + valleyMist * 0.32));

  // Warm sunset bloom around the horizon sun (mapped with uFit so it tracks the plate sun)
  vec2 sunScreen = (SUN_POS - 0.5) / uFit + 0.5;
  vec2 sunDelta = (uv - sunScreen) * vec2(1.65, 1.0);
  float sunDist = length(sunDelta);
  float sunCore = exp(-sunDist * 4.5) * warmAmt * 0.34;
  float sunHalo = exp(-sunDist * 1.6) * warmAmt * 0.16;
  col += vec3(1.0, 0.72, 0.34) * sunCore + vec3(0.95, 0.56, 0.26) * sunHalo;

  // Harvest sweep glint across the field during sickle_cut
  if (uCut > 0.01) {
    float sweepX = (1.0 - uCut) * 1.2 - 0.1;
    float band = exp(-pow((uv.x - sweepX) * 11.0, 2.0)) * (1.0 - smoothstep(0.08, 0.52, uv.y));
    col += vec3(0.88, 0.98, 0.86) * band * uCut * 0.35;
  }

  col *= uDim;
  vec2 centered = uv - 0.5;
  col *= 1.0 - dot(centered, centered) * 0.24;
  col = clamp(col / (1.0 + max(col - 0.85, 0.0) * 0.6), 0.0, 1.0);
  fragColor = vec4(col, 1.0);
}`;

export const CLUMP_VS = `#version 300 es
precision highp float;

// Per-instance attributes:
// aBase:  (picX, picY, depth, baseHeight)
// aStyle: (variant, flip, phase, seed)
layout(location = 0) in vec4 aBase;
layout(location = 1) in vec4 aStyle;

uniform vec2 uFit;
uniform float uAspect;
uniform float uTime;
uniform float uGrowth;
uniform float uWind;
uniform float uCut;

out vec2 vUv;
out float vT;
out float vDepth;
out float vSeed;
out float vSunProx;
out float vCutFade;

const int SEGMENTS = 7;

void main() {
  int seg = gl_VertexID >> 1;
  float side = (gl_VertexID & 1) == 0 ? -1.0 : 1.0;
  float t = float(seg) / float(SEGMENTS);

  vT = t;
  vDepth = aBase.z;
  vSeed = aStyle.w;
  // Closer to the golden horizon sun (x ~ 0.365) catches warmer backlit translucency
  vSunProx = clamp(1.0 - abs(aBase.x - 0.38) * 1.45, 0.0, 1.0);

  // Map picture-space furrow position into screen-space using exact backdrop coverFit
  vec2 anchor = (aBase.xy - 0.5) / uFit + 0.5;

  // Growth controls clump height and smooth emergence along the furrows
  float densityMask = smoothstep(0.0, 0.22, (0.58 + uGrowth * 0.56) - aStyle.w);
  float cutFront = (1.0 - uCut) * 1.2 - 0.1;
  float cutMask = uCut > 0.01 ? (1.0 - smoothstep(0.0, 0.16, abs(anchor.x - cutFront))) : 0.0;
  vCutFade = cutMask * uCut;

  // Scale height with backdrop vertical coverFit so clumps stay locked to terrace proportions
  float h = (aBase.w / max(0.2, uFit.y)) * (0.42 + uGrowth * 0.80) * densityMask * (1.0 - vCutFade * 0.52);
  float halfW = (h * 0.58) / max(0.45, uAspect);

  // Base anchored to soil furrow (t=0); tips bend smoothly with out-of-sync travelling wind waves
  float waveSpeed = 1.25 + uWind * 2.8;
  float gust =
    sin(aBase.x * 6.2 - uTime * waveSpeed + aBase.y * 3.1 + aStyle.z) * 0.68 +
    sin(aBase.x * 14.0 - uTime * (waveSpeed * 1.4) + aStyle.z * 2.3) * 0.32;
  float bendAmp = (0.008 + uWind * 0.055) * (0.4 + aBase.z * 0.6);
  float bendX = ((gust * bendAmp + uWind * 0.028 * (0.4 + aBase.z * 0.6)) * pow(t, 1.8)) / max(0.45, uAspect);
  float droopY = abs(bendX) * 0.28 * t * uAspect;

  vec2 pos = vec2(anchor.x + side * halfW + bendX, anchor.y + h * t - droopY);

  // Atlas UV: 3 horizontal slots (each 1/3 width), optional horizontal flip
  float localU = (side * aStyle.y) * 0.5 + 0.5;
  float slot = floor(aStyle.x + 0.5);
  vUv = vec2((slot + localU) / 3.0, 1.0 - t);

  gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
}`;

export const CLUMP_FS = `#version 300 es
precision highp float;

in vec2 vUv;
in float vT;
in float vDepth;
in float vSeed;
in float vSunProx;
in float vCutFade;

uniform sampler2D uAtlas;
uniform float uGrowth;
uniform float uSunlight;
uniform float uRain;
uniform float uDim;

out vec4 fragColor;

void main() {
  vec4 tex = texture(uAtlas, vUv);
  if (tex.a < 0.02) discard;

  // Un-premultiply after premultiplied-alpha mipmap sampling to eliminate dark edge fringes
  vec3 col = tex.rgb / max(tex.a, 0.001);

  // Strongly backlit golden-hour shading on sunny days; legible cool overcast green on stormy days
  float warmAmt = uSunlight * (1.0 - uRain * 0.68);
  vec3 coolTint = vec3(0.56, 0.72, 0.76);
  vec3 warmTint = vec3(0.58, 0.52, 0.36);
  col *= mix(coolTint, warmTint, warmAmt);

  // Subtle lushness shift from olive (low growth) to deep jade (high growth)
  col *= mix(vec3(0.88, 0.90, 0.78), vec3(0.92, 1.06, 0.86), uGrowth);
  col *= 0.84 + vSeed * 0.28;

  // Soil-contact occlusion at the base so clumps emerge naturally from dark earth furrows
  float baseShadow = mix(0.28, 1.0, smoothstep(0.0, 0.32, vT));
  col *= baseShadow;

  // Warm backlit golden translucency on upper tips under sunset, or soft wet sheen under rain
  float tipMask = smoothstep(0.46, 0.96, vT);
  float rim = tipMask * warmAmt * (0.18 + vSunProx * 0.24);
  col += vec3(0.88, 0.58, 0.20) * rim;
  col += vec3(0.32, 0.44, 0.48) * tipMask * uRain * (0.18 + vDepth * 0.14);

  // Mild cool damp desaturation under rain while preserving green readability
  float luma = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(col, vec3(luma * 0.76, luma * 0.92, luma * 0.94), uRain * 0.32);

  // Atmospheric distance fade: farther terrace rows blend softly into the hillside
  vec3 valleyHaze = mix(vec3(0.14, 0.18, 0.23), vec3(0.24, 0.17, 0.11), warmAmt);
  float distFade = (1.0 - vDepth) * (0.40 + uRain * 0.18);
  col = mix(col, valleyHaze, clamp(distFade, 0.0, 0.66));

  col *= mix(0.86, 1.0, uDim);
  // Soft root alpha feathering hides the flat sprite bottom edge inside the dark furrow
  float rootFeather = smoothstep(0.0, 0.10, vT);
  float alpha = tex.a * rootFeather * mix(0.76, 1.0, vDepth);
  fragColor = vec4(clamp(col, 0.0, 1.0), alpha);
}`;

export const WEATHER_VS = `#version 300 es
precision highp float;

layout(location = 0) in vec4 aSpec;
layout(location = 1) in vec4 aStyle;

uniform float uAspect;

out vec2 vLocal;
out float vAlpha;
out float vKind;

void main() {
  vec2 corner = vec2((gl_VertexID & 1) == 0 ? -1.0 : 1.0, (gl_VertexID & 2) == 0 ? -1.0 : 1.0);
  vLocal = corner;
  vAlpha = aStyle.y;
  vKind = aStyle.z;

  vec2 local = vec2(corner.x * aSpec.z, corner.y * aSpec.w);
  float c = cos(aStyle.x);
  float s = sin(aStyle.x);
  vec2 rot = vec2(local.x * c - local.y * s, local.x * s + local.y * c);
  rot.x /= max(0.5, uAspect);

  vec2 pos = aSpec.xy + rot;
  gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
}`;

export const WEATHER_FS = `#version 300 es
precision highp float;

in vec2 vLocal;
in float vAlpha;
in float vKind;

out vec4 fragColor;

void main() {
  if (vKind < 0.5) {
    float core = exp(-vLocal.x * vLocal.x * 5.5) * (1.0 - abs(vLocal.y));
    float a = core * vAlpha;
    if (a < 0.01) discard;
    fragColor = vec4(vec3(0.76, 0.85, 0.94), a);
  } else {
    float r = length(vLocal);
    if (r > 1.0) discard;
    float a = (1.0 - smoothstep(0.1, 1.0, r)) * vAlpha;
    fragColor = vec4(vec3(1.0, 0.88, 0.56), a);
  }
}`;

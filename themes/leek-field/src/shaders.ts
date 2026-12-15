export const BACKDROP_FS = `#version 300 es
precision highp float;

in vec2 uv;
out vec4 fragColor;

uniform sampler2D uField;
uniform vec2 uFit;
uniform float uTime;
uniform float uSunlight;
uniform float uRain;
uniform float uDim;
uniform float uCut;

const vec2 SUN_POS = vec2(0.365, 0.535);

void main() {
  vec2 sampleUv = clamp((uv - 0.5) * uFit + 0.5, 0.001, 0.999);
  vec3 col = texture(uField, sampleUv).rgb;

  // Color grade: cool overcast blue-slate when sunlight is low, rich golden-hour warmth when high
  float warmAmt = uSunlight * (1.0 - uRain * 0.68);
  vec3 coolGrade = vec3(0.62, 0.70, 0.86);
  vec3 warmGrade = vec3(1.12, 1.02, 0.88);
  col *= mix(coolGrade, warmGrade, warmAmt);

  // Subtle desaturation & atmospheric mist during rain
  float luma = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(col, vec3(luma * 0.80, luma * 0.86, luma * 0.95), uRain * 0.52);

  // Overcast storm mist veiling the distant valley and upper sky
  float valleyMist = smoothstep(0.18, 0.62, uv.y) * (1.0 - smoothstep(0.42, 0.95, uv.y));
  vec3 mistCol = mix(vec3(0.16, 0.20, 0.27), vec3(0.34, 0.39, 0.46), 0.35 + uSunlight * 0.4);
  col = mix(col, mistCol, uRain * (0.24 + valleyMist * 0.32));

  // Warm sunset bloom radiating from the horizon sun
  vec2 sunDelta = (uv - SUN_POS) * vec2(1.65, 1.0);
  float sunDist = length(sunDelta);
  float sunCore = exp(-sunDist * 4.5) * warmAmt * 0.34;
  float sunHalo = exp(-sunDist * 1.6) * warmAmt * 0.16;
  col += vec3(1.0, 0.72, 0.34) * sunCore + vec3(0.95, 0.56, 0.26) * sunHalo;

  // Harvest sweep silver-gold glint across the field during sickle_cut
  if (uCut > 0.01) {
    float sweepX = (1.0 - uCut) * 1.2 - 0.1;
    float band = exp(-pow((uv.x - sweepX) * 11.0, 2.0)) * (1.0 - smoothstep(0.08, 0.52, uv.y));
    col += vec3(0.88, 0.98, 0.86) * band * uCut * 0.35;
  }

  // Market-closed dusk dimming + gentle vignette (preserve sRGB contrast without double gamma)
  col *= uDim;
  vec2 centered = uv - 0.5;
  col *= 1.0 - dot(centered, centered) * 0.26;

  col = clamp(col / (1.0 + max(col - 0.85, 0.0) * 0.6), 0.0, 1.0);
  fragColor = vec4(col, 1.0);
}`;

export const BLADE_VS = `#version 300 es
precision highp float;

// Per-instance attributes:
// aBase:  (x, y, depth, height)
// aStyle: (width, lean, seed, unused)
layout(location = 0) in vec4 aBase;
layout(location = 1) in vec4 aStyle;

uniform float uAspect;
uniform float uTime;
uniform float uGrowth;
uniform float uWind;
uniform float uCut;

out float vT;
out float vSide;
out float vDepth;
out float vSeed;
out vec2 vWorldPos;

const int SEGMENTS = 7;

void main() {
  int seg = gl_VertexID >> 1;
  float side = (gl_VertexID & 1) == 0 ? -1.0 : 1.0;
  float t = float(seg) / float(SEGMENTS);

  vT = t;
  vSide = side;
  vDepth = aBase.z;
  vSeed = aStyle.z;

  // Growth controls both stalk height and smooth distributed density across all depths
  float densityMask = smoothstep(0.0, 0.18, (0.42 + uGrowth * 0.68) - aStyle.z);
  float cutFront = (1.0 - uCut) * 1.2 - 0.1;
  float cutMask = uCut > 0.01 ? (1.0 - smoothstep(0.0, 0.18, abs(aBase.x - cutFront))) : 0.0;
  float cutTrim = 1.0 - cutMask * uCut * 0.48;
  float h = aBase.w * (0.34 + uGrowth * 0.92) * densityMask * cutTrim;

  // Travelling multi-octave wind wave sweeping across the hillside
  float waveSpeed = 1.35 + uWind * 3.1;
  float gust1 = sin(aBase.x * 5.8 - uTime * waveSpeed + aBase.y * 2.4 + aStyle.z * 1.8);
  float gust2 = sin(aBase.x * 13.5 - uTime * (waveSpeed * 1.45) + aStyle.z * 6.283);
  float breeze = (gust1 * 0.72 + gust2 * 0.28) * (0.012 + uWind * 0.068) * (0.45 + aBase.z * 0.65);
  float steadyWind = uWind * 0.038 * (0.45 + aBase.z * 0.65);

  float bend = (aStyle.y * h * 0.55 + breeze + steadyWind) * pow(t, 1.75);
  // Slight vertical dip as blade bends sideways so length feels conserved
  float droop = abs(bend) * 0.34 * t;

  // Smooth taper toward sharp pointed tip
  float halfWidth = aStyle.x * pow(max(0.0, 1.0 - t), 0.78);
  // Tangent approximation for clean perpendicular ribbon width
  vec2 tangent = normalize(vec2(bend * 1.75 / max(0.001, h), 1.0));
  vec2 normal = vec2(-tangent.y, tangent.x);

  vec2 center = vec2(aBase.x + bend / max(0.5, uAspect), aBase.y + h * t - droop);
  vec2 offset = vec2((normal.x * side * halfWidth) / max(0.5, uAspect), normal.y * side * halfWidth);
  vec2 pos = center + offset;

  vWorldPos = pos;
  gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
}`;

export const BLADE_FS = `#version 300 es
precision highp float;

in float vT;
in float vSide;
in float vDepth;
in float vSeed;
in vec2 vWorldPos;

uniform float uGrowth;
uniform float uSunlight;
uniform float uRain;
uniform float uDim;

out vec4 fragColor;

const vec2 SUN_POS = vec2(0.365, 0.535);

void main() {
  // Earthy shaded base -> lush natural olive-emerald mid-blade -> sunlit golden-green tip
  vec3 dryBase = vec3(0.07, 0.09, 0.04);
  vec3 lushBase = vec3(0.06, 0.15, 0.05);
  vec3 dryTip = vec3(0.29, 0.33, 0.15);
  vec3 lushTip = vec3(0.28, 0.49, 0.17);

  vec3 baseCol = mix(dryBase, lushBase, uGrowth);
  vec3 tipCol = mix(dryTip, lushTip, uGrowth);
  vec3 col = mix(baseCol, tipCol, smoothstep(0.05, 0.95, vT));

  // Per-blade organic hue variation
  col *= 0.80 + vSeed * 0.38;

  // Translucent backlit golden-amber rim catching sunset light from SUN_POS
  float warmAmt = uSunlight * (1.0 - uRain * 0.72);
  float edgeFactor = smoothstep(0.22, 0.96, abs(vSide));
  float sunProximity = exp(-length((vWorldPos - SUN_POS) * vec2(1.4, 1.0)) * 1.55);
  float backlit = (0.32 + 0.68 * edgeFactor) * smoothstep(0.22, 0.95, vT) * warmAmt * (0.38 + sunProximity * 0.72);
  col += vec3(0.95, 0.78, 0.26) * backlit * 0.52;

  // Cool damp sheen under rain
  float luma = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(col, vec3(luma * 0.74, luma * 0.88, luma * 0.94), uRain * 0.46);

  // Subtle atmospheric perspective blending distant hillside blades into valley air
  vec3 horizonHaze = mix(vec3(0.14, 0.17, 0.23), vec3(0.32, 0.25, 0.18), warmAmt);
  float farBlend = (1.0 - vDepth) * (0.32 + uRain * 0.24);
  col = mix(col, horizonHaze, farBlend);

  col *= uDim;

  // Soft root-to-tip and anti-aliased edge alpha so blades emerge naturally from the soil
  float rootAlpha = smoothstep(0.0, 0.14, vT);
  float edgeAlpha = 1.0 - smoothstep(0.70, 1.0, abs(vSide));
  float tipAlpha = 1.0 - smoothstep(0.92, 1.0, vT);
  float alpha = rootAlpha * edgeAlpha * tipAlpha * (0.72 + vDepth * 0.28);
  if (alpha < 0.02) discard;

  col = clamp(col, 0.0, 1.0);
  fragColor = vec4(col, alpha);
}`;

export const WEATHER_VS = `#version 300 es
precision highp float;

// aSpec:  (x, y, sizeX, sizeY)
// aStyle: (angleRad, alpha, kind: 0=rain, 1=mote, unused)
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
    // Slender translucent rain streak
    float core = exp(-vLocal.x * vLocal.x * 5.5) * (1.0 - abs(vLocal.y));
    float a = core * vAlpha;
    if (a < 0.01) discard;
    fragColor = vec4(vec3(0.76, 0.85, 0.94), a);
  } else {
    // Warm floating sunset pollen / dust mote
    float r = length(vLocal);
    if (r > 1.0) discard;
    float a = (1.0 - smoothstep(0.1, 1.0, r)) * vAlpha;
    fragColor = vec4(vec3(1.0, 0.88, 0.56), a);
  }
}`;

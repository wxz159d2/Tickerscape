export const BACKDROP_FS = `#version 300 es
precision highp float;

in vec2 uv;
out vec4 fragColor;

uniform sampler2D uReef;
uniform vec2 uFit;
uniform float uTime;
uniform float uBuoyancy;
uniform float uClarity;
uniform float uFeed;

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
    mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}

// Animated underwater caustic web (fine sparkling sunlight filaments)
float caustic(vec2 p, float t) {
  vec2 q = p * 11.0;
  float a = noise(q + vec2(t * 0.32, -t * 0.24));
  float b = noise(q * 1.75 - vec2(t * 0.26, t * 0.31) + a * 1.6);
  float ridge = 1.0 - abs(b * 2.0 - 1.0);
  float c2 = noise(q * 2.4 + vec2(-t * 0.19, t * 0.22) + b * 1.1);
  float ridge2 = 1.0 - abs(c2 * 2.0 - 1.0);
  return pow(clamp(ridge * 0.65 + ridge2 * 0.35, 0.0, 1.0), 5.5);
}

void main() {
  // Subtle underwater refraction shimmer near the surface
  vec2 sampleUv = (uv - 0.5) * uFit + 0.5;
  vec2 wobble = vec2(
    sin(uv.y * 14.0 + uTime * 0.9),
    cos(uv.x * 11.0 + uTime * 0.7)
  ) * 0.0012 * smoothstep(0.15, 0.9, uv.y);

  vec3 col = texture(uReef, clamp(sampleUv + wobble, 0.001, 0.999)).rgb;

  // Water color grade: deep indigo-teal when buoyancy is low, bright sunlit turquoise when high
  vec3 coolTint = vec3(0.55, 0.76, 1.05);
  vec3 warmTint = vec3(0.92, 1.12, 1.06);
  vec3 tint = mix(coolTint, warmTint, uBuoyancy);
  col *= tint;

  // Clarity controls deep-water haze and contrast
  vec3 fogColor = mix(vec3(0.015, 0.055, 0.095), vec3(0.03, 0.14, 0.19), uBuoyancy);
  float haze = (1.0 - uClarity) * (0.42 * smoothstep(0.0, 0.85, uv.y) + 0.12);
  col = mix(col, fogColor, clamp(haze, 0.0, 0.65));

  // Volumetric sunlit god rays descending diagonally from the surface
  float rayCoord = uv.x * 5.2 - uv.y * 1.35;
  float r1 = sin(rayCoord * 2.6 + uTime * 0.35) * 0.5 + 0.5;
  float r2 = sin(rayCoord * 5.1 - uTime * 0.22 + 1.4) * 0.5 + 0.5;
  float rays = pow(r1 * 0.65 + r2 * 0.35, 3.4) * smoothstep(0.22, 0.98, uv.y);
  float rayStrength = (0.07 + uClarity * 0.15) * (0.48 + uBuoyancy * 0.68);
  vec3 rayColor = mix(vec3(0.20, 0.56, 0.78), vec3(0.42, 0.90, 0.90), uBuoyancy);
  col += rayColor * rays * rayStrength;

  // Fine caustic light ripples projected onto the lower reef rocks
  float reefMask = (1.0 - smoothstep(0.06, 0.50, uv.y));
  float c = caustic(uv * vec2(1.75, 1.0), uTime);
  col += vec3(0.38, 0.88, 0.90) * c * reefMask * (0.045 + uClarity * 0.095) * (0.55 + uBuoyancy * 0.55);

  // Subtle surface shimmer during feeding_frenzy
  if (uFeed > 0.01) {
    float surfaceGlow = smoothstep(0.65, 1.0, uv.y) * uFeed * 0.18;
    col += vec3(0.95, 0.82, 0.45) * surfaceGlow;
  }

  // Gentle vignette
  vec2 centered = uv - 0.5;
  col *= 1.0 - dot(centered, centered) * 0.32;

  // Filmic tone mapping + sRGB encode
  col = col / (col + vec3(0.85));
  col = pow(max(col, 0.0), vec3(1.0 / 2.2));
  fragColor = vec4(col, 1.0);
}`;

export const FISH_VS = `#version 300 es
precision highp float;

// Per-instance attributes:
// aPosSize: (x, y, size, depth)
// aMotion:  (pitchRad, tailPhase, yaw in [-1, 1], variantSlot)
layout(location = 0) in vec4 aPosSize;
layout(location = 1) in vec4 aMotion;

uniform float uAspect;
uniform float uActivity;
uniform float uSlotCount;

out vec2 vUv;
out float vDepth;
out float vSideY;
out float vAbsYaw;
out float vSpine;
out float vTailBeat;

const int SEGMENTS = 8;

void main() {
  int seg = gl_VertexID >> 1;
  // side: -1 = ventral (belly), +1 = dorsal (top fin)
  float side = (gl_VertexID & 1) == 0 ? -1.0 : 1.0;
  // s: 0 = forked tail tip, 1 = nose
  float s = float(seg) / float(SEGMENTS);

  vDepth = aPosSize.w;
  vSideY = side;
  vSpine = s;

  float yaw = clamp(aMotion.z, -1.0, 1.0);
  float signYaw = yaw < 0.0 ? -1.0 : 1.0;
  float absYaw = abs(yaw);
  vAbsYaw = absYaw;

  float portraitScale = min(1.0, uAspect);
  // Narrow sharply through yaw=0 so the flip transition happens behind a slim silhouette
  float foreshorten = mix(0.08, 1.0, pow(absYaw, 0.72));
  float halfW = aPosSize.z * 1.15 * portraitScale * foreshorten;
  float halfH = aPosSize.z * 0.575 * portraitScale;

  // Lateral (left-right) tail sculling: viewed from the side, tail beat foreshortens
  // the rear peduncle & caudal fin horizontally and shifts body sheen, with near-zero vertical bend.
  float rearWeight = pow(1.0 - s, 1.55);
  float scull = sin(aMotion.y - s * 4.8) * (0.7 + uActivity * 0.5);
  vTailBeat = scull * rearWeight;
  float tailCompress = abs(scull) * 0.16 * rearWeight;
  float spineX = mix(s, 0.55, tailCompress);
  float microBob = sin(aMotion.y) * 0.012 * rearWeight * halfH;

  vec2 local = vec2(
    (spineX * 2.0 - 1.0) * halfW * signYaw,
    side * halfH + microBob
  );

  float c = cos(aMotion.x);
  float sn = sin(aMotion.x);
  vec2 rot = vec2(local.x * c - local.y * sn, local.x * sn + local.y * c);
  rot.x /= max(0.4, uAspect);

  vec2 pos = aPosSize.xy + rot;

  // Vertical atlas slots: each slot holds a right-facing fish (u=0 tail, u=1 nose)
  float slot = floor(aMotion.w + 0.5);
  float localV = 0.5 - side * 0.5;
  vUv = vec2(s, (slot + localV) / max(1.0, uSlotCount));

  gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
}`;

export const FISH_FS = `#version 300 es
precision highp float;

in vec2 vUv;
in float vDepth;
in float vSideY;
in float vAbsYaw;
in float vSpine;
in float vTailBeat;

uniform sampler2D uFishAtlas;
uniform float uBuoyancy;
uniform float uClarity;

out vec4 fragColor;

void main() {
  vec4 tex = texture(uFishAtlas, vUv);
  if (tex.a < 0.02) discard;

  // Un-premultiply after premultiplied-alpha mipmap sampling to eliminate dark edge fringes
  vec3 col = tex.rgb / max(tex.a, 0.001);

  // Underwater ambient color balance matching G3-C turquoise-to-indigo water
  vec3 deepWaterTint = vec3(0.42, 0.68, 0.86);
  vec3 sunlitTint = vec3(0.76, 0.94, 0.96);
  col *= mix(deepWaterTint, sunlitTint, uBuoyancy * 0.65 + vDepth * 0.35);

  // Subtle lateral sculling sheen as the tail beats left and right through overhead light
  col *= 1.0 + vTailBeat * 0.14;

  // Deepen shadow and soften alpha right across yaw=0 to veil the sprite orientation flip
  float turnShade = mix(0.45 + 0.25 * vSpine, 1.0, smoothstep(0.0, 0.30, vAbsYaw));
  float turnAlpha = mix(0.22, 1.0, smoothstep(0.0, 0.22, vAbsYaw));
  col *= turnShade;

  // Soft overhead sunlit dorsal rim highlight
  float dorsalRim = smoothstep(0.12, 0.88, vSideY) * (0.14 + uClarity * 0.22) * vDepth;
  col += vec3(0.46, 0.86, 0.94) * dorsalRim;

  // Underwater atmospheric perspective: distant fish blend softly into deep reef water
  vec3 waterFog = mix(vec3(0.04, 0.14, 0.22), vec3(0.08, 0.28, 0.35), uBuoyancy);
  float fogAmt = (1.0 - vDepth) * (0.56 + (1.0 - uClarity) * 0.24);
  col = mix(col, waterFog, clamp(fogAmt, 0.0, 0.82));

  float depthAlpha = mix(0.55 + uClarity * 0.20, 0.96, vDepth);
  fragColor = vec4(clamp(col, 0.0, 1.0), tex.a * depthAlpha * turnAlpha);
}`;

export const PARTICLE_VS = `#version 300 es
precision highp float;

// aSpec: (x, y, radius, kind: 0=bubble, 1=snow, 2=feed)
// aStyle: (alpha, unused, unused, unused)
layout(location = 0) in vec4 aSpec;
layout(location = 1) in vec4 aStyle;

uniform float uAspect;

out vec2 vLocal;
out float vKind;
out float vAlpha;

void main() {
  vec2 corner = vec2((gl_VertexID & 1) == 0 ? -1.0 : 1.0, (gl_VertexID & 2) == 0 ? -1.0 : 1.0);
  vLocal = corner;
  vKind = aSpec.w;
  vAlpha = aStyle.x;

  vec2 offset = vec2((corner.x * aSpec.z) / max(0.5, uAspect), corner.y * aSpec.z);
  vec2 pos = aSpec.xy + offset;
  gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
}`;

export const PARTICLE_FS = `#version 300 es
precision highp float;

in vec2 vLocal;
in float vKind;
in float vAlpha;

out vec4 fragColor;

void main() {
  float r = length(vLocal);
  if (r > 1.0) discard;

  if (vKind < 0.5) {
    // Translucent rising air bubble with Fresnel rim + top-left glint
    float rim = smoothstep(0.55, 0.92, r) * (1.0 - smoothstep(0.92, 1.0, r));
    float glint = exp(-dot(vLocal - vec2(-0.32, 0.32), vLocal - vec2(-0.32, 0.32)) * 18.0);
    float fill = (1.0 - r * r) * 0.08;
    float a = clamp((rim * 0.72 + glint * 0.9 + fill) * vAlpha, 0.0, 1.0);
    fragColor = vec4(vec3(0.76, 0.95, 1.0), a);
  } else if (vKind < 1.5) {
    // Soft suspended marine snow particle
    float a = (1.0 - smoothstep(0.15, 1.0, r)) * vAlpha;
    fragColor = vec4(vec3(0.72, 0.89, 0.94), a);
  } else {
    // Golden organic flake for feeding_frenzy
    float a = (1.0 - smoothstep(0.1, 1.0, r)) * vAlpha;
    fragColor = vec4(vec3(1.0, 0.86, 0.48), a);
  }
}`;

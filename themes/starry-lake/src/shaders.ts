// WebGL2 GLSL ES 3.00 shaders for starry-lake (W08h Step 1).
import { FOG_GLSL, WATER_REFLECTION_GLSL } from "@tickerscape/theme-sdk/webgl";

/**
 * Pass 1: Renders the living upper world (sky, twinkling stars, flowing Milky Way,
 * aurora on rally, drifting night clouds, meteors, wind-bent pines, flickering cabin
 * lantern, and occluded mountain-foot valley mist) into an offscreen RGBA16F target
 * so Pass 2 can reflect everything in real time on the rippling lake.
 */
export const UPPER_FS = /* glsl */ `#version 300 es
precision highp float;

in vec2 uv;
out vec4 fragColor;

uniform sampler2D uPlate;
uniform sampler2D uMasks; // R=sky, G=water, B=sway, A=fgOcclude
uniform float uTime;
uniform vec2 uWind;
uniform float uWindPhase;
uniform float uClarity;
uniform float uStarlight;
uniform float uMist;
uniform float uLanternGlow;
uniform vec4 uMeteors[8];     // (headX, headY, tailX, tailY)
uniform float uMeteorAlpha[8];

${FOG_GLSL}

float starLayer(vec2 p, float scale, float time, float density) {
  vec2 gv = fract(p * scale) - 0.5;
  vec2 id = floor(p * scale);
  float h1 = tsHash21(id);
  float h2 = tsHash21(id + 41.7);
  float h3 = tsHash21(id + 93.1);
  if (h1 > density) return 0.0;
  vec2 offset = (vec2(h2, h3) - 0.5) * 0.68;
  float d = length(gv - offset);
  float size = mix(0.025, 0.085, h3 * h3);
  float core = smoothstep(size, 0.0, d);
  // Each star twinkles at its own frequency and phase
  float freq = mix(1.2, 5.4, h2);
  float twinkle = 0.52 + 0.48 * sin(time * freq + h1 * 62.8318);
  return core * core * twinkle * mix(0.45, 1.35, h3);
}

float segmentDist(vec2 p, vec2 a, vec2 b, out float along) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  along = h;
  return length(pa - ba * h);
}

void main() {
  vec4 masks = texture(uMasks, uv);
  float skyMask = masks.r;
  float waterMask = masks.g;
  float swayMask = masks.b;
  float fgOcclude = clamp(
    (smoothstep(0.24, 0.16, uv.x) + smoothstep(0.81, 0.89, uv.x)) * (1.0 - skyMask) * (1.0 - waterMask),
    0.0,
    1.0
  );

  // Edge-safe micro-sway for pine crowns: clamped strictly inside swayMask so sky never smears
  vec2 sampleUv = uv;
  if (swayMask > 0.01 && waterMask < 0.5) {
    float gustWave = sin(uv.x * 8.5 - uWindPhase * 3.1 + uv.y * 2.2) * 0.65
                   + sin(uv.x * 16.5 - uWindPhase * 5.2) * 0.35;
    float wLen = min(length(uWind), 1.4);
    float bendX = (uWind.x * 0.0014 + gustWave * 0.0018 * wLen) * swayMask;
    float bendY = sin(uv.x * 10.0 - uWindPhase * 3.6) * 0.0007 * swayMask * wLen;
    vec2 cand = clamp(uv - vec2(bendX, bendY), vec2(0.001), vec2(0.999));
    float candSway = texture(uMasks, cand).b;
    float safe = smoothstep(0.08, 0.45, candSway) * smoothstep(0.08, 0.45, swayMask);
    sampleUv = mix(uv, cand, safe);
  }

  vec3 col = texture(uPlate, sampleUv).rgb;

  // Causal drifting moonlight cloud-shadow mottling across mountains & shoreline
  float moonShift = tsFbm(vec2(uv.x * 4.2 - uWindPhase * 0.38, uv.y * 3.0 + uTime * 0.04));
  float lightMod = mix(0.84, 1.18, moonShift);
  col *= mix(1.0, lightMod, (1.0 - skyMask) * 0.68);

  // Strong mood grading: crash = brooding stormy slate-blue, flat = balanced night, rally = clear deep indigo + warm moon
  vec3 coldTint = vec3(0.58, 0.74, 1.12);
  vec3 neutralTint = vec3(0.96, 0.99, 1.04);
  vec3 warmTint = vec3(1.22, 1.08, 0.90);
  vec3 moodTint = uClarity < 0.5
    ? mix(coldTint, neutralTint, uClarity * 2.0)
    : mix(neutralTint, warmTint, (uClarity - 0.5) * 2.0);
  col *= mix(vec3(1.0), moodTint, 0.65 + skyMask * 0.35);
  col *= mix(0.62, 1.18, uClarity);

  if (skyMask > 0.01 || uv.y > 0.66) {
    // 1. Drifting night clouds (heavy storm deck on crash, parting crystal clear on rally)
    float cloudCover = clamp((1.0 - uClarity) * 0.92 + uMist * 0.38, 0.04, 0.96);
    float c1 = tsAdvectedFog(uv, 0.74, 0.26, vec2(uWindPhase * 0.14, 0.0), 4.0, cloudCover);
    float c2 = tsAdvectedFog(uv, 0.60, 0.20, vec2(uWindPhase * 0.22 + 3.1, 0.0), 6.2, cloudCover * 0.78);
    // Falling markets close the whole sky: the painted stars, Milky Way and moon go behind the deck.
    float storm = smoothstep(0.45, 0.08, uClarity);
    // The mask is soft around the trees. Above the peaks, the blue of the painting tells sky from needles.
    vec3 painted = texture(uPlate, sampleUv).rgb;
    float blueSky = max(smoothstep(0.018, 0.034, painted.b - 0.4 * painted.g), smoothstep(0.70, 0.88, skyMask));
    float open = mix(skyMask * skyMask, blueSky, smoothstep(0.66, 0.72, uv.y));
    vec2 deckAt = vec2(uv.x * 2.6 - uWindPhase * 0.10, uv.y * 5.2 + uTime * 0.006);
    float deck = tsFbm(deckAt + tsFbm(deckAt * 1.7 + 4.0) * 0.8);
    float cloudDensity = clamp((c1 + c2) * skyMask, 0.0, 0.92);
    cloudDensity = max(cloudDensity, storm * mix(1.0, 0.80, smoothstep(0.50, 0.75, deck)) * open);
    float skyOpen = 1.0 - cloudDensity * 0.84;

    // 2. Flowing Milky Way luminescence along diagonal band (0.42, 0.56) -> (0.76, 0.99)
    vec2 mwOrigin = vec2(0.56, 0.78);
    vec2 mwRel = uv - mwOrigin;
    float cs = 0.68, sn = 0.73;
    vec2 mwCoord = vec2(mwRel.x * cs + mwRel.y * sn, -mwRel.x * sn + mwRel.y * cs);
    float bandEnv = exp(-(mwCoord.y * mwCoord.y) / 0.020) * smoothstep(-0.34, 0.28, mwCoord.x);
    float mwFlow = tsFbm(vec2(mwCoord.x * 7.0 - uTime * 0.055, mwCoord.y * 14.0 + uTime * 0.02));
    float mwDetail = tsFbm(vec2(mwCoord.x * 15.0 - uTime * 0.09, mwCoord.y * 22.0));
    vec3 mwColor = mix(vec3(0.30, 0.48, 0.86), vec3(0.76, 0.66, 0.96), mwDetail);
    float mwAmp = (0.14 + uStarlight * 0.44) * mix(0.35, 1.25, uClarity) * skyOpen * skyMask;
    col += mwColor * bandEnv * smoothstep(0.30, 0.82, mwFlow) * mwAmp;

    // 3. Procedural multi-scale twinkling stars (keep upper third calm & readable)
    float density = mix(0.05, 0.30, uStarlight);
    float s1 = starLayer(uv, 46.0, uTime, density);
    float s2 = starLayer(uv + 0.37, 82.0, uTime * 1.15, density * 0.78);
    float s3 = starLayer(uv + 0.71, 128.0, uTime * 0.85, density * 0.48);
    vec3 starCol = mix(vec3(0.72, 0.86, 1.0), vec3(1.0, 0.92, 0.74), uClarity);
    col += starCol * (s1 * 0.72 + s2 * 0.48 + s3 * 0.30) * skyOpen * skyMask * mix(0.45, 1.05, uClarity);

    // 4. Moonlight halo breathing around crescent moon (0.36, 0.855)
    vec2 md = (uv - vec2(0.36, 0.855)) * vec2(1.777, 1.0);
    float moonDist = length(md);
    float moonBreath = 0.92 + 0.08 * sin(uTime * 0.75);
    vec3 moonCol = mix(vec3(0.42, 0.62, 0.92), vec3(1.0, 0.88, 0.64), uClarity);
    col += moonCol * exp(-moonDist * 5.2) * (0.10 + uClarity * 0.28) * moonBreath * (0.35 + 0.65 * skyOpen) * skyMask;

    // 5. Flowing multi-ribbon Aurora Borealis on rally (automatically reflected in lake!)
    float auroraAmt = smoothstep(0.50, 0.92, uClarity) * skyOpen * skyMask;
    if (auroraAmt > 0.01) {
      float wave1 = sin(uv.x * 5.2 + uTime * 0.28 + tsFbm(vec2(uv.x * 2.8 - uTime * 0.07, 1.2)) * 2.5);
      float ribbonY1 = 0.68 + wave1 * 0.060;
      float curtain1 = smoothstep(ribbonY1 - 0.024, ribbonY1 + 0.018, uv.y)
                     * exp(-max(0.0, uv.y - ribbonY1) * 7.8);
      float shimmer1 = 0.52 + 0.48 * sin(uv.x * 24.0 - uTime * 1.05 + wave1 * 3.0);
      vec3 aurCol1 = mix(vec3(0.14, 0.86, 0.64), vec3(0.48, 0.34, 0.92), clamp((uv.y - ribbonY1) * 6.5, 0.0, 1.0));

      float wave2 = sin(uv.x * 4.0 - uTime * 0.22 + tsFbm(vec2(uv.x * 3.4 + uTime * 0.05, 4.7)) * 2.1);
      float ribbonY2 = 0.77 + wave2 * 0.045;
      float curtain2 = smoothstep(ribbonY2 - 0.02, ribbonY2 + 0.016, uv.y)
                     * exp(-max(0.0, uv.y - ribbonY2) * 9.0);
      float shimmer2 = 0.5 + 0.5 * sin(uv.x * 19.0 + uTime * 0.85 - wave2 * 2.4);
      vec3 aurCol2 = mix(vec3(0.24, 0.78, 0.82), vec3(0.76, 0.42, 0.88), clamp((uv.y - ribbonY2) * 7.0, 0.0, 1.0));

      col += (aurCol1 * curtain1 * shimmer1 * 0.46 + aurCol2 * curtain2 * shimmer2 * 0.28) * auroraAmt;
    }

    // 6. Composite night clouds over sky
    vec3 cloudCol = mix(vec3(0.045, 0.075, 0.135), vec3(0.11, 0.13, 0.19), uClarity);
    cloudCol = mix(cloudCol, mix(vec3(0.022, 0.040, 0.080), vec3(0.080, 0.118, 0.185), smoothstep(0.25, 0.75, deck)), storm);
    cloudCol += vec3(0.07, 0.10, 0.15) * exp(-moonDist * 6.5) * storm;
    col = mix(col, cloudCol, cloudDensity * mix(mix(0.86, 0.58, uClarity), 0.96, storm));

    // 7. Live shooting stars & meteor_shower streaks (automatically reflected in lake!)
    for (int i = 0; i < 8; i++) {
      float alpha = uMeteorAlpha[i];
      if (alpha <= 0.002) continue;
      vec4 seg = uMeteors[i];
      float along = 0.0;
      float d = segmentDist(uv * vec2(1.777, 1.0), seg.xy * vec2(1.777, 1.0), seg.zw * vec2(1.777, 1.0), along);
      float trail = exp(-d * 620.0) * pow(1.0 - along, 1.6);
      float head = exp(-length((uv - seg.xy) * vec2(1.777, 1.0)) * 430.0);
      vec3 mCol = mix(vec3(0.65, 0.85, 1.0), vec3(1.0, 0.96, 0.86), 1.0 - along);
      col += mCol * (trail * 0.95 + head * 1.35) * alpha * skyMask;
    }
  }

  // 8. Far cabin lantern (0.673, 0.442) + cabin window (0.728, 0.448) crisp warm causal flicker
  vec2 ld = (uv - vec2(0.673, 0.442)) * vec2(1.777, 1.0);
  float lDist = length(ld);
  vec3 lanternCol = vec3(1.0, 0.64, 0.24);
  col += lanternCol * (exp(-lDist * 190.0) * 0.9 + exp(-lDist * 48.0) * 0.10) * uLanternGlow;

  vec2 cd = (uv - vec2(0.726, 0.446)) * vec2(1.777, 1.0);
  float cDist = length(cd);
  col += vec3(1.0, 0.58, 0.22) * exp(-cDist * 130.0) * uLanternGlow * 0.30;

  // 9. Layered mountain-foot valley mist (occluded by foreground pines via fgOcclude!)
  float valleyMistDensity = clamp(0.22 + uMist * 0.68, 0.18, 0.88);
  float valleyMist = tsAdvectedFog(
    uv,
    0.46,
    0.085,
    vec2(uWindPhase * 0.46, 0.0),
    5.5,
    valleyMistDensity
  ) * (1.0 - fgOcclude) * (1.0 - waterMask * 0.7);
  vec3 mistCol = mix(vec3(0.11, 0.16, 0.24), vec3(0.18, 0.21, 0.28), uClarity);
  col = mix(col, mistCol, clamp(valleyMist * 0.68, 0.0, 0.78));

  fragColor = vec4(col, 1.0);
}
`;

/**
 * Pass 2: Composites the live upper scene, real-time mirrored & rippled lake
 * reflection, moonlight & lantern glints, concentric boat & fish ripples,
 * low lake mist, bobbing wooden rowboat, and ACES filmic tone mapping.
 */
export const COMPOSITE_FS = /* glsl */ `#version 300 es
precision highp float;

in vec2 uv;
out vec4 fragColor;

uniform sampler2D uUpper;
uniform sampler2D uMasks;
uniform sampler2D uBoat;
uniform vec2 uFitScale;
uniform vec2 uFitOffset;
uniform float uTime;
uniform vec2 uWind;
uniform float uWindPhase;
uniform float uClarity;
uniform float uWaves;
uniform float uMist;
uniform float uLanternGlow;
uniform float uBoatHeave;
uniform float uBoatRoll;
uniform vec4 uFishRipple; // (x, y, radius, alpha)

${WATER_REFLECTION_GLSL}
${FOG_GLSL}

// Boat UV bounding box in plate coordinates (bottom-up)
const vec2 BOAT_MIN = vec2(0.6398, 0.0806);
const vec2 BOAT_MAX = vec2(0.8918, 0.2924);
const vec2 BOAT_PIVOT = vec2(0.766, 0.145);

vec2 toBoatUv(vec2 puv, float heave, float roll, bool mirrorY) {
  vec2 p = puv;
  if (mirrorY) {
    // Mirror below the boat's waterline
    p.y = 0.142 + (0.142 - p.y);
  }
  p.y -= heave;
  vec2 rel = p - BOAT_PIVOT;
  float cs = cos(roll);
  float sn = sin(roll);
  rel = vec2(rel.x * cs - rel.y * sn, rel.x * sn + rel.y * cs);
  vec2 q = rel + BOAT_PIVOT;
  return (q - BOAT_MIN) / (BOAT_MAX - BOAT_MIN);
}

vec3 acesToneMap(vec3 x) {
  const float a = 2.51;
  const float b = 0.03;
  const float c = 2.43;
  const float d = 0.59;
  const float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  vec2 puv = uFitOffset + (uv - 0.5) * uFitScale;
  vec4 masks = texture(uMasks, clamp(puv, 0.001, 0.999));
  float waterMask = masks.g;
  float swayMask = masks.b;

  // Edge-safe micro-sway on foreground reeds (strictly inside swayMask, never pulling lake water)
  vec2 landUv = puv;
  if (swayMask > 0.01 && puv.y < 0.38 && waterMask < 0.5) {
    float reedWave = sin(puv.x * 14.0 - uWindPhase * 3.8 + puv.y * 4.5) * 0.65
                   + sin(puv.x * 26.0 - uWindPhase * 6.2) * 0.35;
    float wLen = min(length(uWind), 1.4);
    float dx = (uWind.x * 0.0014 + reedWave * 0.0018 * wLen) * swayMask;
    vec2 cand = clamp(vec2(puv.x - dx, puv.y), vec2(0.001), vec2(0.999));
    vec4 candM = texture(uMasks, cand);
    float safe = smoothstep(0.08, 0.45, candM.b) * (1.0 - smoothstep(0.1, 0.45, candM.g));
    landUv = mix(puv, cand, safe);
  }

  vec3 col = texture(uUpper, clamp(landUv, 0.001, 0.999)).rgb;

  // Real-time mirrored lake reflection
  if (waterMask > 0.005) {
    const float HORIZON_Y = 0.425;
    float depth = clamp((HORIZON_Y - puv.y) / HORIZON_Y, 0.0, 1.0);
    // Waves stay visibly alive even when calm/closed (floor 0.48)
    float waveAmp = mix(0.48, 1.38, uWaves);
    vec2 normal = tsWaterNormal(puv, depth, uWindPhase * 1.75 + uTime * 0.62, uWind, waveAmp);

    // Expanding concentric ripples around the bobbing rowboat hull
    float boatCycle1 = fract(uTime * 0.24);
    float boatCycle2 = fract(uTime * 0.24 + 0.5);
    float boatWake = tsRingRipple(puv, vec2(0.755, 0.145), 1.777, uTime, 0.05 + boatCycle1 * 0.14, 95.0) * (1.0 - boatCycle1)
                   + tsRingRipple(puv, vec2(0.755, 0.145), 1.777, uTime, 0.05 + boatCycle2 * 0.14, 95.0) * (1.0 - boatCycle2);
    normal += vec2(boatWake * 0.35, boatWake * 0.55) * mix(0.45, 1.0, uWaves);

    // Bonus: occasional fish-jump concentric ring ripple
    float fishGlint = 0.0;
    if (uFishRipple.w > 0.005) {
      float fWave = tsRingRipple(puv, uFishRipple.xy, 1.777, uTime * 1.2, uFishRipple.z, 130.0) * uFishRipple.w;
      normal += vec2(fWave * 0.6, fWave * 0.85);
      fishGlint = max(0.0, fWave) * 0.45;
    }

    vec3 deepWater = mix(vec3(0.014, 0.032, 0.062), vec3(0.022, 0.045, 0.088), uClarity);
    vec3 waterCol = tsWaterReflect(uUpper, puv, HORIZON_Y, normal, deepWater, uClarity);

    // Moonlight specular glint column under moon (x = 0.36)
    float moonSparkle = tsWaterGlint(puv, 0.36, HORIZON_Y, normal, mix(3.5, 9.5, uClarity));
    vec3 moonGlintCol = mix(vec3(0.45, 0.66, 0.96), vec3(1.0, 0.88, 0.62), uClarity);
    waterCol += moonGlintCol * moonSparkle * (0.16 + uClarity * 0.62);

    // Causal warm lantern shimmer column under cabin lantern (x = 0.673), synced to uLanternGlow
    float lanternShimmer = tsWaterGlint(puv, 0.673, HORIZON_Y, normal, 7.0);
    waterCol += vec3(1.0, 0.62, 0.24) * lanternShimmer * uLanternGlow * 0.42 * smoothstep(0.18, 0.42, puv.y);

    // Fish jump splash highlight
    waterCol += vec3(0.75, 0.88, 1.0) * fishGlint;

    // Live rippled mirrored boat reflection below the hull
    vec2 boatReflUv = toBoatUv(puv + normal * vec2(0.012, 0.016), uBoatHeave, -uBoatRoll, true);
    if (boatReflUv.x > 0.0 && boatReflUv.x < 1.0 && boatReflUv.y > 0.0 && boatReflUv.y < 1.0 && puv.y < 0.16) {
      vec4 br = texture(uBoat, boatReflUv);
      float fadeDown = smoothstep(0.02, 0.145, puv.y);
      waterCol = mix(waterCol, br.rgb * 0.34, br.a * 0.55 * fadeDown);
    }

    // Subtle low lake-surface mist drifting across the water
    float lakeMist = tsAdvectedFog(
      puv,
      0.37,
      0.085,
      vec2(uWindPhase * 0.48 + 7.2, 0.0),
      4.4,
      clamp(0.16 + uMist * 0.62, 0.12, 0.82)
    );
    vec3 mistCol = mix(vec3(0.09, 0.14, 0.22), vec3(0.16, 0.20, 0.28), uClarity);
    waterCol = mix(waterCol, mistCol, clamp(lakeMist * 0.52, 0.0, 0.65));

    col = mix(col, waterCol, waterMask);
  }

  // Live bobbing & rolling wooden rowboat on top of the lake surface
  vec2 boatUv = toBoatUv(puv, uBoatHeave, uBoatRoll, false);
  if (boatUv.x > 0.0 && boatUv.x < 1.0 && boatUv.y > 0.0 && boatUv.y < 1.0) {
    vec4 boatSample = texture(uBoat, boatUv);
    vec3 boatMood = mix(vec3(0.78, 0.86, 1.04), vec3(1.06, 1.0, 0.94), uClarity);
    col = mix(col, boatSample.rgb * boatMood * mix(0.8, 1.06, uClarity), boatSample.a);
  }

  // Subtle drifting shoreline fireflies & mist motes on foreground mossy banks & reeds
  if (puv.y < 0.444 && waterMask < 0.75) {
    vec2 cell = floor(puv * vec2(14.0, 9.0));
    float h1 = tsHash21(cell + 13.7);
    float h2 = tsHash21(cell + 51.3);
    bool farBank = cell.y > 2.5 && cell.x > 4.5 && cell.x < 11.5;
    if (h1 > 0.58 && !farBank) {
      vec2 center = (cell + 0.5 + 0.35 * vec2(
        sin(uTime * (0.45 + h2 * 0.5) + h1 * 18.0 + uWindPhase * 0.4),
        cos(uTime * (0.38 + h1 * 0.45) + h2 * 22.0)
      )) / vec2(14.0, 9.0);
      float fd = length((puv - center) * vec2(1.777, 1.0));
      float pulseGlow = 0.35 + 0.65 * pow(0.5 + 0.5 * sin(uTime * (1.4 + h2 * 2.1) + h1 * 31.0), 2.0);
      vec3 flyCol = mix(vec3(0.36, 0.80, 0.98), vec3(1.0, 0.84, 0.38), uClarity);
      // The window keeps the glow inside its own cell, so it is never cut off.
      float spark = (exp(-fd * 620.0) * 1.15 + exp(-fd * 180.0) * 0.22) * smoothstep(0.0165, 0.005, fd);
      col += flyCol * spark * pulseGlow * mix(0.35, 1.35, uClarity) * (1.0 - waterMask);
    }
  }

  // Tone map & gamma encode to sRGB
  vec3 mapped = acesToneMap(col * 1.18);
  vec3 srgb = pow(max(mapped, 0.0), vec3(1.0 / 2.2));
  fragColor = vec4(srgb, 1.0);
}
`;

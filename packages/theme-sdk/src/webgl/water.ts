// Shared GLSL ES 3.00 water reflection, perspective ripple, ring wake, and
// moonlight glint helpers for WebGL2 living themes.

/**
 * Reusable GLSL ES 3.00 snippet for perspective-scaled water ripples,
 * real-time flipped scene reflection, Fresnel blending, and specular glints.
 *
 * Include inside a `#version 300 es` fragment shader before `main()`.
 */
export const WATER_REFLECTION_GLSL = /* glsl */ `
vec2 tsWaterNormal(vec2 p, float depth, float phase, vec2 wind, float waveAmp) {
  // depth: 0 at horizon (fine ripples), 1 at foreground (larger swells)
  float persp = mix(18.0, 4.2, pow(clamp(depth, 0.0, 1.0), 0.7));
  vec2 q = vec2(p.x * persp * 0.45, p.y * persp);
  vec2 drift = wind * phase;

  float w1 = sin(q.x * 1.7 + q.y * 3.1 - drift.x * 3.4 + phase * 1.9);
  float w2 = sin(q.x * -2.3 + q.y * 4.7 - drift.x * 2.1 - phase * 2.4 + 1.3);
  float w3 = sin(q.x * 4.1 + q.y * 7.3 + drift.x * 4.2 + phase * 3.1 + 2.7);
  float w4 = sin(q.x * -0.9 + q.y * 2.1 - phase * 1.25 + 0.6);

  float dx = (w1 * 0.42 + w2 * -0.31 + w3 * 0.16 + w4 * -0.11);
  float dy = (w1 * 0.48 + w2 * 0.36 + w3 * 0.21 + w4 * 0.18);
  float scale = mix(0.28, 1.15, clamp(depth, 0.0, 1.0)) * waveAmp;
  return vec2(dx, dy) * scale;
}

float tsRingRipple(vec2 uv, vec2 center, float aspect, float time, float radius, float freq) {
  vec2 d = (uv - center) * vec2(aspect, 1.0);
  float dist = length(d);
  float env = exp(-abs(dist - radius) * 32.0) * exp(-dist * 5.0);
  return sin((dist - radius) * freq - time * 6.0) * env;
}

vec3 tsWaterReflect(
  sampler2D sceneTex,
  vec2 uv,
  float horizonY,
  vec2 normal,
  vec3 waterTint,
  float clarity
) {
  float depth = clamp((horizonY - uv.y) / max(horizonY, 0.001), 0.0, 1.0);
  float mirroredY = horizonY + (horizonY - uv.y);
  vec2 reflUv = vec2(
    clamp(uv.x + normal.x * mix(0.006, 0.026, depth), 0.002, 0.998),
    clamp(mirroredY + normal.y * mix(0.004, 0.022, depth), horizonY + 0.002, 0.998)
  );
  vec3 reflected = texture(sceneTex, reflUv).rgb;
  // Fresnel: grazing angle near horizon reflects strongly; foreground shows deeper water tint.
  float fresnel = mix(0.88, 0.44 + clarity * 0.24, pow(depth, 0.65));
  return mix(waterTint, reflected, fresnel);
}

float tsWaterGlint(vec2 uv, float lightX, float horizonY, vec2 normal, float sharpness) {
  float depth = clamp((horizonY - uv.y) / max(horizonY, 0.001), 0.0, 1.0);
  float spread = mix(0.018, 0.095, pow(depth, 0.8));
  float dx = (uv.x - lightX) + normal.x * 0.055;
  float column = exp(-(dx * dx) / max(spread * spread, 1e-5));
  float sparkle = pow(clamp(0.5 + normal.y * 0.65, 0.0, 1.0), sharpness);
  return column * sparkle * mix(0.35, 1.0, smoothstep(0.0, 0.15, depth));
}
`;

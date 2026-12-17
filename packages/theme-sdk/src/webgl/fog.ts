// Shared GLSL ES 3.00 advected layered fog / mist helpers driven by WindField.

/**
 * Reusable GLSL ES 3.00 snippet for seamless wind-advected FBM mist and fog.
 * Include inside a `#version 300 es` fragment shader before `main()`.
 */
export const FOG_GLSL = /* glsl */ `
float tsHash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float tsValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = tsHash21(i);
  float b = tsHash21(i + vec2(1.0, 0.0));
  float c = tsHash21(i + vec2(0.0, 1.0));
  float d = tsHash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float tsFbm(vec2 p) {
  float sum = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    sum += amp * tsValueNoise(p);
    p = rot * p * 2.03 + vec2(17.1, 31.7);
    amp *= 0.5;
  }
  return sum;
}

float tsAdvectedFog(vec2 uv, float bandY, float bandHeight, vec2 windOffset, float scale, float density) {
  float dy = (uv.y - bandY) / max(bandHeight, 0.001);
  float bandMask = exp(-dy * dy * 2.4);
  if (bandMask < 0.005) return 0.0;
  vec2 q = vec2(uv.x * scale - windOffset.x, uv.y * scale * 1.4 - windOffset.y);
  float n1 = tsFbm(q);
  float n2 = tsFbm(q * 1.85 + vec2(n1 * 0.7, -windOffset.x * 0.4));
  float wisp = smoothstep(0.28, 0.82, n1 * 0.6 + n2 * 0.4);
  return wisp * bandMask * density;
}
`;

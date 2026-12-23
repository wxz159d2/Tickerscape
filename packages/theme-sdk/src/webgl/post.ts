// Shared 3D camera projection, depth-of-field, bloom, tone-mapping, and quality
// tier helpers used by integrated living themes (W08h Step 0b/0c and beyond).

import {
  createMultisampledTarget,
  createProgram,
  createTarget,
  deleteMultisampledTarget,
  deleteTarget,
  fill,
  resolveMultisampled,
  use,
  type MultisampledTarget,
  type Program,
  type Target,
} from "./gl.ts";

export type QualityTier = "high" | "medium" | "low";

/**
 * Hysteretic quality tier selector that maps GPU frame time / scale cleanly
 * into `high`, `medium`, or `low` without rapid oscillation or popping.
 */
export class QualityTierSelector {
  private tier: QualityTier;
  private emaMs = 8;
  private holdFrames = 0;

  constructor(initial: QualityTier = "high") {
    this.tier = initial;
  }

  get current(): QualityTier {
    return this.tier;
  }

  /**
   * Feeds a measured render time (ms) or explicit resolution scale (`<= 1`).
   * Requires sustained pressure (30 frames) to drop and sustained headroom (90 frames)
   * to step back up so transitions never flicker.
   */
  record(frameMs: number, resolutionScale = 1): QualityTier {
    if (resolutionScale < 0.72) {
      this.tier = "low";
      this.holdFrames = 0;
      return this.tier;
    }
    if (resolutionScale < 0.88 && this.tier === "high") {
      this.tier = "medium";
      this.holdFrames = 0;
      return this.tier;
    }

    this.emaMs = this.emaMs * 0.92 + Math.max(0, frameMs) * 0.08;
    if (this.tier === "high" && this.emaMs > 18) {
      this.holdFrames += 1;
      if (this.holdFrames >= 30) {
        this.tier = "medium";
        this.holdFrames = 0;
      }
    } else if (this.tier === "medium" && this.emaMs > 20) {
      this.holdFrames += 1;
      if (this.holdFrames >= 30) {
        this.tier = "low";
        this.holdFrames = 0;
      }
    } else if (this.tier === "low" && this.emaMs < 10 && resolutionScale >= 0.8) {
      this.holdFrames += 1;
      if (this.holdFrames >= 90) {
        this.tier = "medium";
        this.holdFrames = 0;
      }
    } else if (this.tier === "medium" && this.emaMs < 9 && resolutionScale >= 0.95) {
      this.holdFrames += 1;
      if (this.holdFrames >= 90) {
        this.tier = "high";
        this.holdFrames = 0;
      }
    } else {
      this.holdFrames = 0;
    }
    return this.tier;
  }
}

/** Shared GLSL ES 3.00 camera projection + cover-fit UV helpers. */
export const CAMERA_GLSL = /* glsl */ `
vec4 tsProject(vec3 p, float eyeY, float lens, float horizonShift, float aspect) {
  return vec4(
    p.x * lens / aspect,
    (p.y - eyeY) * lens + horizonShift * p.z,
    p.z * 1.0042 - 0.6013,
    p.z
  );
}

vec2 tsCoverUv(vec2 uv, vec2 fit) {
  return (uv - 0.5) * fit + 0.5;
}
`;

/** Shared GLSL ES 3.00 soft-shoulder filmic tonemap, sRGB encode, and dithering. */
export const TONEMAP_GLSL = /* glsl */ `
float tsPostHash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec3 tsSoftShoulder(vec3 c, float shoulder) {
  return c * (1.0 + c * 0.12) / (1.0 + c * shoulder);
}

vec3 tsLinearToSrgb(vec3 c) {
  vec3 clamped = max(c, vec3(0.0));
  return mix(
    clamped * 12.92,
    1.055 * pow(max(clamped, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055,
    step(vec3(0.0031308), clamped)
  );
}

vec3 tsDither(vec3 srgb, vec2 fragCoord, float time) {
  return srgb + (tsPostHash(fragCoord + fract(time)) - 0.5) / 128.0;
}
`;

const DOF_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uRes;
uniform float uFocus;
uniform float uNearScale;
uniform float uFarScale;
uniform float uSamples;
in vec2 uv;
out vec4 o;

float coc(float z) {
  float d = 1.0 / max(uFocus, 0.2) - 1.0 / max(z, 0.3);
  return min(uRes.y / 1080.0 * (d > 0.0 ? d * uFarScale : -d * uNearScale), 18.0);
}

// Runs at half size: at least a little blur is wanted wherever its result is used.
void main() {
  vec4 c = texture(uTex, uv);
  float cc = coc(c.a);
  float total = 1.0, spill = 0.0;
  vec3 sum = c.rgb;
  float R = max(cc, 8.0 * uRes.y / 1080.0);
  int count = int(uSamples);
  // Each sample turns by the golden angle (cos, sin of 2.39996).
  const mat2 turn = mat2(-0.737368, 0.675491, -0.675491, -0.737368);
  vec2 dir = vec2(1.0, 0.0);
  for (int i = 1; i < 36; i++) {
    if (i >= count) break;
    float r = sqrt(float(i) / max(uSamples, 1.0)) * R;
    dir = turn * dir;
    vec4 s = texture(uTex, uv + dir * r / uRes);
    float sc = coc(s.a);
    // Background pixels never bleed across sharp foreground edges.
    if (s.a > c.a) sc = min(sc, cc);
    float w = smoothstep(r - 0.8, r + 0.8, sc);
    sum += s.rgb * w;
    total += w;
    if (s.a < c.a) spill += w * sc;
  }
  o = vec4(sum / total, 2.0 * spill / total);
}
`;

/**
 * Joins a sharp picture (distance in alpha) with the half-size blur from
 * `PostPipeline.lensBlur`: what is in focus stays sharp, the rest is blurred.
 */
export const DEFOCUS_GLSL = /* glsl */ `
vec3 tsDefocus(vec4 sharp, sampler2D blur, vec2 uv, vec2 res, float focus, float nearScale, float farScale) {
  // Four taps between the half-size pixels smooth out the pattern of the lens samples.
  vec2 e = 1.5 / res;
  vec4 b = 0.25 * (texture(blur, uv + e) + texture(blur, uv - e)
    + texture(blur, uv + vec2(e.x, -e.y)) + texture(blur, uv + vec2(-e.x, e.y)));
  float d = 1.0 / max(focus, 0.2) - 1.0 / max(sharp.a, 0.3);
  float own = res.y / 1080.0 * (d > 0.0 ? d * farScale : -d * nearScale);
  // b.a: how far blurred neighbours in front spill over this pixel.
  return mix(sharp.rgb, b.rgb, smoothstep(0.6, 1.9, max(own, b.a)));
}
`;

const COPY_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uTex;
in vec2 uv;
out vec4 o;
void main() {
  o = texture(uTex, uv);
}
`;

const DOF_MIX_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uTex, uBlur;
uniform vec2 uRes;
uniform float uFocus, uNearScale, uFarScale;
in vec2 uv;
out vec4 o;
${DEFOCUS_GLSL}
void main() {
  o = vec4(tsDefocus(texture(uTex, uv), uBlur, uv, uRes, uFocus, uNearScale, uFarScale), 1.0);
}
`;

const BRIGHT_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform float uThreshold;
in vec2 uv;
out vec4 o;
void main() {
  vec3 c = min(texture(uTex, uv).rgb, vec3(6.0));
  float l = max(c.r, max(c.g, c.b));
  o = vec4(c * smoothstep(uThreshold, uThreshold + 0.65, l), 1.0);
}
`;

const BLUR_FS = /* glsl */ `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uStep;
in vec2 uv;
out vec4 o;
void main() {
  vec3 s = vec3(0.0);
  float t = 0.0;
  for (int i = -6; i <= 6; i++) {
    float w = exp(-float(i * i) / 14.0);
    s += texture(uTex, uv + uStep * float(i)).rgb * w;
    t += w;
  }
  o = vec4(s / t, 1.0);
}
`;

export interface PostOptions {
  focus?: number;
  nearScale?: number;
  farScale?: number;
  bloomThreshold?: number;
  enableDof?: boolean;
  /** Most lens samples per pixel; lower tiers may use fewer. */
  dofSamples?: number;
  /** Optional override target to extract bloom from (e.g. custom lens pass). */
  sourceOverride?: Target;
}

/**
 * Reusable MSAA -> Resolve -> Depth-of-Field -> Quarter-res Bloom pipeline.
 */
export class PostPipeline {
  private readonly gl: WebGL2RenderingContext;
  private readonly dofProg: Program;
  private readonly dofMixProg: Program;
  private readonly copyProg: Program;
  private readonly brightProg: Program;
  private readonly blurProg: Program;

  private readonly samples: number;
  ms: MultisampledTarget;
  scene: Target;
  private dofTarget: Target | undefined;
  /** Made on first use; themes with their own lens never need it. */
  private dofHalf: Target | undefined;
  private halfScene?: Target;
  b1: Target;
  b2: Target;

  /** `samples`: 4 for hair-thin shapes, 2 where edges are few and large; memory grows with it. */
  constructor(gl: WebGL2RenderingContext, w: number, h: number, samples: 2 | 4 = 4) {
    this.gl = gl;
    this.samples = samples;
    this.dofProg = createProgram(gl, DOF_FS);
    this.copyProg = createProgram(gl, COPY_FS);
    this.dofMixProg = createProgram(gl, DOF_MIX_FS);
    this.brightProg = createProgram(gl, BRIGHT_FS);
    this.blurProg = createProgram(gl, BLUR_FS);

    const qw = Math.max(1, w >> 2);
    const qh = Math.max(1, h >> 2);
    this.ms = createMultisampledTarget(gl, w, h, samples);
    this.scene = createTarget(gl, w, h, false);
    this.b1 = createTarget(gl, qw, qh, false);
    this.b2 = createTarget(gl, qw, qh, false);
  }

  resize(w: number, h: number): void {
    if (this.scene.w === w && this.scene.h === h) return;
    this.disposeTargets();
    const qw = Math.max(1, w >> 2);
    const qh = Math.max(1, h >> 2);
    this.ms = createMultisampledTarget(this.gl, w, h, this.samples);
    this.scene = createTarget(this.gl, w, h, false);
    this.b1 = createTarget(this.gl, qw, qh, false);
    this.b2 = createTarget(this.gl, qw, qh, false);
  }

  /** Full-size picture after the lens. Made on first use: it is large and not every theme needs it. */
  get dof(): Target {
    return (this.dofTarget ??= createTarget(this.gl, this.scene.w, this.scene.h, false));
  }

  private disposeTargets(): void {
    deleteMultisampledTarget(this.gl, this.ms);
    deleteTarget(this.gl, this.scene);
    if (this.dofTarget) deleteTarget(this.gl, this.dofTarget);
    this.dofTarget = undefined;
    if (this.dofHalf) deleteTarget(this.gl, this.dofHalf);
    this.dofHalf = undefined;
    if (this.halfScene) deleteTarget(this.gl, this.halfScene);
    this.halfScene = undefined;
    deleteTarget(this.gl, this.b1);
    deleteTarget(this.gl, this.b2);
  }

  dispose(): void {
    this.disposeTargets();
  }

  private lens(options: PostOptions) {
    return {
      uTex: this.scene,
      uRes: [this.scene.w, this.scene.h],
      uFocus: options.focus ?? 2.7,
      uNearScale: options.nearScale ?? 17.0,
      uFarScale: options.farScale ?? 9.5,
    };
  }

  /**
   * Blurs the resolved scene at half size, for a theme that joins it to the
   * sharp picture in its own lens pass with `DEFOCUS_GLSL`.
   */
  lensBlur(tier: QualityTier, options: PostOptions = {}): Target {
    const { gl } = this;
    const { w, h } = this.scene;
    this.dofHalf ??= createTarget(gl, Math.max(1, w >> 1), Math.max(1, h >> 1), false);
    const samples = Math.min(
      options.dofSamples ?? 36,
      tier === "high" ? 36 : tier === "medium" ? 20 : 12,
    );
    // Sampling a half-size copy keeps the scattered reads close together in memory.
    this.halfScene ??= createTarget(gl, this.dofHalf.w, this.dofHalf.h, false);
    use(gl, this.copyProg, this.halfScene, { uTex: this.scene });
    fill(gl);
    use(gl, this.dofProg, this.dofHalf, {
      ...this.lens(options),
      uTex: this.halfScene,
      uSamples: samples,
    });
    fill(gl);
    return this.dofHalf;
  }

  /**
   * Resolves the MSAA scene target, runs optional Depth-of-Field, and computes
   * multi-pass quarter-res bloom scaled by `tier`.
   */
  run(tier: QualityTier, options: PostOptions = {}): { color: Target; bloom: Target } {
    const { gl } = this;
    let colorTarget = options.sourceOverride ?? this.scene;
    if (!options.sourceOverride) {
      resolveMultisampled(gl, this.ms, this.scene);
      if (options.enableDof !== false) {
        const blur = this.lensBlur(tier, options);
        use(gl, this.dofMixProg, this.dof, { ...this.lens(options), uBlur: blur });
        fill(gl);
        colorTarget = this.dof;
      }
    }

    use(gl, this.brightProg, this.b1, {
      uTex: colorTarget,
      uThreshold: options.bloomThreshold ?? 0.45,
    });
    fill(gl);

    const blurPasses = tier === "high" ? [1, 2.5, 5] : tier === "medium" ? [1.2, 3.2] : [2.0];
    for (const s of blurPasses) {
      use(gl, this.blurProg, this.b2, { uTex: this.b1, uStep: [s / this.b1.w, 0] });
      fill(gl);
      use(gl, this.blurProg, this.b1, { uTex: this.b2, uStep: [0, s / this.b1.h] });
      fill(gl);
    }

    return { color: colorTarget, bloom: this.b1 };
  }
}

// Thin WebGL2 helpers for full-screen passes and instanced quads.

/** One triangle that covers the screen; `uv` runs 0..1 from the bottom left. */
const QUAD_VS = `#version 300 es
out vec2 uv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export interface Program {
  handle: WebGLProgram;
  uniforms: Map<string, WebGLUniformLocation>;
}

export interface Texture {
  tex: WebGLTexture;
}

export interface Target extends Texture {
  fb: WebGLFramebuffer;
  w: number;
  h: number;
}

export interface MultisampledTarget {
  fb: WebGLFramebuffer;
  colorRb: WebGLRenderbuffer;
  depthRb: WebGLRenderbuffer;
  w: number;
  h: number;
}

/**
 * Numbers are floats, arrays are vectors, textures bind to the next free unit.
 * A name that ends with `[0]` sets a whole `vec4` array.
 */
export type UniformValue = number | readonly number[] | Texture;

export function createProgram(
  gl: WebGL2RenderingContext,
  fragment: string,
  vertex = QUAD_VS,
): Program {
  const handle = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("WebGL context lost");
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(handle, shader);
  }
  gl.linkProgram(handle);
  if (!gl.getProgramParameter(handle, gl.LINK_STATUS)) {
    const logs = (gl.getAttachedShaders(handle) ?? []).map((s) => gl.getShaderInfoLog(s));
    throw new Error([gl.getProgramInfoLog(handle), ...logs].filter(Boolean).join("\n"));
  }
  const uniforms = new Map<string, WebGLUniformLocation>();
  const count = gl.getProgramParameter(handle, gl.ACTIVE_UNIFORMS) as number;
  for (let i = 0; i < count; i += 1) {
    const name = gl.getActiveUniform(handle, i)?.name;
    const location = name ? gl.getUniformLocation(handle, name) : null;
    if (name && location) uniforms.set(name, location);
  }
  return { handle, uniforms };
}

export function createTarget(
  gl: WebGL2RenderingContext,
  w: number,
  h: number,
  mipmaps = false,
): Target {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  const levels = mipmaps ? Math.floor(Math.log2(Math.max(w, h))) + 1 : 1;
  gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA16F, w, h);
  const shrink = mipmaps ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR;
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, shrink);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fb = gl.createFramebuffer();
  const target = { tex, fb, w, h };
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  clear(gl, target);
  return target;
}

/** Uploads a picture with mipmaps; `srgb` decodes colours to linear light. */
export function createImageTexture(
  gl: WebGL2RenderingContext,
  image: HTMLImageElement,
  srgb: boolean,
): Texture {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  const format = srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8;
  gl.texImage2D(gl.TEXTURE_2D, 0, format, gl.RGBA, gl.UNSIGNED_BYTE, image);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return { tex };
}

export function deleteTarget(gl: WebGL2RenderingContext, target: Target): void {
  gl.deleteFramebuffer(target.fb);
  gl.deleteTexture(target.tex);
}

/**
 * Creates an RGBA16F + DEPTH24 multisampled render target (up to 4x MSAA). It is the largest
 * buffer a theme has: 12 bytes for every sample of every pixel.
 */
export function createMultisampledTarget(
  gl: WebGL2RenderingContext,
  w: number,
  h: number,
  maxSamples = 4,
): MultisampledTarget {
  const samples = Math.min(maxSamples, gl.getParameter(gl.MAX_SAMPLES) as number);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);

  const colorRb = gl.createRenderbuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, colorRb);
  gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA16F, w, h);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, colorRb);

  const depthRb = gl.createRenderbuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb);
  gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, w, h);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRb);

  return { fb, colorRb, depthRb, w, h };
}

export function deleteMultisampledTarget(
  gl: WebGL2RenderingContext,
  target: MultisampledTarget,
): void {
  gl.deleteFramebuffer(target.fb);
  gl.deleteRenderbuffer(target.colorRb);
  gl.deleteRenderbuffer(target.depthRb);
}

/** Resolves a multisampled framebuffer into a regular float texture target. */
export function resolveMultisampled(
  gl: WebGL2RenderingContext,
  src: MultisampledTarget,
  dst: Target,
): void {
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, src.fb);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dst.fb);
  gl.blitFramebuffer(0, 0, src.w, src.h, 0, 0, dst.w, dst.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
}

export function clear(gl: WebGL2RenderingContext, target: Target): void {
  gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
}

export function buildMipmaps(gl: WebGL2RenderingContext, target: Target): void {
  gl.bindTexture(gl.TEXTURE_2D, target.tex);
  gl.generateMipmap(gl.TEXTURE_2D);
}

/** Selects the output (null is the canvas), the program and its uniforms. */
export function use(
  gl: WebGL2RenderingContext,
  program: Program,
  out: { fb: WebGLFramebuffer; w: number; h: number } | null,
  values: Record<string, UniformValue>,
): void {
  gl.bindFramebuffer(gl.FRAMEBUFFER, out?.fb ?? null);
  gl.viewport(0, 0, out?.w ?? gl.drawingBufferWidth, out?.h ?? gl.drawingBufferHeight);
  gl.useProgram(program.handle);
  let unit = 0;
  for (const [name, value] of Object.entries(values)) {
    const location = program.uniforms.get(name);
    if (!location) continue;
    if (typeof value === "number") {
      gl.uniform1f(location, value);
    } else if ("tex" in value) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, value.tex);
      gl.uniform1i(location, unit);
      unit += 1;
    } else if (value.length === 4 || name.endsWith("[0]")) {
      gl.uniform4fv(location, value);
    } else if (value.length === 2) {
      gl.uniform2fv(location, value);
    } else {
      gl.uniform3fv(location, value);
    }
  }
}

/** Draws one full-screen triangle. */
export function fill(gl: WebGL2RenderingContext): void {
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}

/** A reusable list of instanced quads; `layout` is the float count of each attribute. */
export class QuadBatch {
  private readonly gl: WebGL2RenderingContext;
  private readonly data: Float32Array;
  private readonly stride: number;
  private readonly buffer: WebGLBuffer;
  private readonly vao: WebGLVertexArrayObject;
  private count = 0;

  constructor(gl: WebGL2RenderingContext, capacity: number, layout: readonly number[]) {
    this.gl = gl;
    this.stride = layout.reduce((a, b) => a + b, 0);
    this.data = new Float32Array(capacity * this.stride);
    this.buffer = gl.createBuffer();
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    let offset = 0;
    layout.forEach((size, i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, this.stride * 4, offset * 4);
      gl.vertexAttribDivisor(i, 1);
      offset += size;
    });
    gl.bindVertexArray(null);
  }

  reset(): void {
    this.count = 0;
  }

  /** Quads beyond the capacity are dropped. */
  push(...values: number[]): void {
    const at = this.count * this.stride;
    if (at + this.stride > this.data.length) return;
    this.data.set(values, at);
    this.count += 1;
  }

  upload(): void {
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, this.count * this.stride);
  }

  /** The caller sets the blend function first. */
  draw(): void {
    const { gl } = this;
    gl.bindVertexArray(this.vao);
    gl.enable(gl.BLEND);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.count);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);
  }
}

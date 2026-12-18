// Reusable Live2D-style deformable 2D triangle mesh layer for transparent RGBA cutouts.
// Supports pinned-root wind bend, traveling cloth/hair waves, pivot rotation, breathing,
// and cutout rim-lighting without ever warping or smearing the background plate.

/**
 * Shared GLSL helpers for vertex-level deformation of subdivided 2D sprite meshes
 * in 1600x900 picture coordinates (y down).
 */
export const DEFORM_GLSL = /* glsl */ `
vec2 tsMeshPoint(vec2 localUv, vec4 rect) {
  return rect.xy + localUv * rect.zw;
}

vec2 tsPinPivotRotate(vec2 q, vec2 pivot, float angle, float weight) {
  float a = angle * weight;
  vec2 d = q - pivot;
  float c = cos(a), s = sin(a);
  return pivot + vec2(d.x * c - d.y * s, d.x * s + d.y * c);
}

/**
 * Traveling cloth / hair / foliage wave anchored at \`anchor\`.
 * \`dir\` is the unit vector pointing from the pinned root toward the free hem/tip.
 * Returns vec3(dx, dy, foldSlope) so fragment shaders can shade moving fabric folds.
 */
vec3 tsPinClothWave(
  vec2 q,
  vec2 anchor,
  vec2 dir,
  float span,
  float phase,
  float freq,
  float amp,
  float swayBias
) {
  vec2 rel = q - anchor;
  float along = max(0.0, dot(rel, dir));
  float t = clamp(along / max(span, 1.0), 0.0, 1.25);
  // Zero displacement & zero slope at anchor (t = 0), growing smoothly toward the free tip.
  float env = t * t * (1.5 - 0.5 * min(t, 1.0));
  vec2 perp = vec2(-dir.y, dir.x);
  float w1 = sin(along * freq - phase);
  float w2 = sin(along * freq * 1.9 - phase * 1.45 + dot(rel, perp) * 0.015);
  float wave = w1 * 0.68 + w2 * 0.32;
  float fold = cos(along * freq - phase) * 0.68 + cos(along * freq * 1.9 - phase * 1.45) * 0.32;
  vec2 disp = perp * (wave * amp * env) + dir * (swayBias * env);
  return vec3(disp, fold * env);
}

vec2 tsPinBreath(vec2 q, vec2 center, vec2 radius, float amount) {
  vec2 d = (q - center) / max(radius, vec2(1.0));
  float w = exp(-dot(d, d));
  return (q - center) * amount * w;
}
`;

/**
 * A static subdivided [0..1]^2 triangle grid VAO drawn with one indexed draw call.
 * Vertex shaders map \`layout(location = 0) in vec2 aLocal\` to picture coordinates
 * and apply smooth per-vertex Live2D-style deformation.
 */
export class MeshGrid {
  private readonly gl: WebGL2RenderingContext;
  private readonly vao: WebGLVertexArrayObject;
  private readonly vbo: WebGLBuffer;
  private readonly ebo: WebGLBuffer;
  readonly indexCount: number;

  constructor(gl: WebGL2RenderingContext, cols = 20, rows = 20) {
    this.gl = gl;
    const verts = new Float32Array((cols + 1) * (rows + 1) * 2);
    let vi = 0;
    for (let r = 0; r <= rows; r += 1) {
      const v = r / rows;
      for (let c = 0; c <= cols; c += 1) {
        verts[vi++] = c / cols;
        verts[vi++] = v;
      }
    }

    const indices = new Uint16Array(cols * rows * 6);
    let ii = 0;
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const i0 = r * (cols + 1) + c;
        const i1 = i0 + 1;
        const i2 = i0 + (cols + 1);
        const i3 = i2 + 1;
        indices[ii++] = i0;
        indices[ii++] = i2;
        indices[ii++] = i1;
        indices[ii++] = i1;
        indices[ii++] = i2;
        indices[ii++] = i3;
      }
    }
    this.indexCount = indices.length;

    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    const ebo = gl.createBuffer();
    if (!vao || !vbo || !ebo) {
      throw new Error("Failed to allocate WebGL2 MeshGrid buffers");
    }
    this.vao = vao;
    this.vbo = vbo;
    this.ebo = ebo;

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
  }

  draw(): void {
    const { gl } = this;
    gl.bindVertexArray(this.vao);
    gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
  }

  dispose(): void {
    const { gl } = this;
    gl.deleteVertexArray(this.vao);
    gl.deleteBuffer(this.vbo);
    gl.deleteBuffer(this.ebo);
  }
}

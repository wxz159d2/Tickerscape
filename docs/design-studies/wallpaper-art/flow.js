// Study B: glowing ink in dark water. A standard grid fluid solver (advect,
// vorticity, pressure projection) written for this project.
const FLOW_HEAD = `#version 300 es
precision highp float; in vec2 uv; out vec4 o;`;
const NEAR = `vec2 px = 1.0 / vec2(textureSize(vel, 0));
  vec4 L = texture(vel, uv - vec2(px.x, 0)), R = texture(vel, uv + vec2(px.x, 0));
  vec4 B = texture(vel, uv - vec2(0, px.y)), T = texture(vel, uv + vec2(0, px.y));`;
const FLOW_FS = {
  advect: `uniform sampler2D vel, src; uniform float dt, aspect, keep;
  void main() { o = texture(src, uv - dt * texture(vel, uv).xy / vec2(aspect, 1.0)) * keep; }`,
  splat: `uniform sampler2D src; uniform vec2 at; uniform vec3 add; uniform float rad, aspect;
  void main() { vec2 d = (uv - at) * vec2(aspect, 1.0); o = texture(src, uv) + vec4(add * exp(-dot(d, d) / (rad * rad)), 0.0); }`,
  curl: `uniform sampler2D vel; void main() { ${NEAR} o = vec4((R.y - L.y - T.x + B.x) * 0.5, 0, 0, 1); }`,
  force: `uniform sampler2D vel, curl, dye; uniform float dt, amount, lift;
  void main() {
    vec2 px = 1.0 / vec2(textureSize(curl, 0));
    float l = abs(texture(curl, uv - vec2(px.x, 0)).x), r = abs(texture(curl, uv + vec2(px.x, 0)).x);
    float b = abs(texture(curl, uv - vec2(0, px.y)).x), t = abs(texture(curl, uv + vec2(0, px.y)).x);
    vec2 g = vec2(t - b, l - r); g /= length(g) + 1e-4;
    vec2 v = texture(vel, uv).xy + g * texture(curl, uv).x * amount * dt;
    v.y += lift * min(dot(texture(dye, uv).rgb, vec3(0.33)), 1.5) * dt;
    v *= 1.0 - 0.22 * dt;
    vec2 edge = smoothstep(vec2(0.0), vec2(0.03), uv) * smoothstep(vec2(0.0), vec2(0.03), 1.0 - uv);
    o = vec4(v * edge.x * edge.y, 0, 1);
  }`,
  div: `uniform sampler2D vel; void main() { ${NEAR} o = vec4((R.x - L.x + T.y - B.y) * 0.5, 0, 0, 1); }`,
  jacobi: `uniform sampler2D vel, div; void main() { ${NEAR} o = vec4((L.x + R.x + B.x + T.x - texture(div, uv).x) * 0.25, 0, 0, 1); }`,
  project: `uniform sampler2D vel, velocity; void main() { ${NEAR} o = vec4(texture(velocity, uv).xy - 0.5 * vec2(R.x - L.x, T.x - B.x), 0, 1); }`,
  copy: `uniform sampler2D src; void main() { o = texture(src, uv); }`,
  show: `uniform sampler2D dye; uniform vec3 deep; uniform float aspect, time;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  vec3 film(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
  float lum(vec2 p) { vec3 c = texture(dye, p).rgb; return max(c.r, max(c.g, c.b)); }
  void main() {
    vec2 at = (uv - 0.5) * 0.84 + 0.5;  // keep the walls of the tank off screen
    vec2 px = 1.6 / vec2(textureSize(dye, 0));
    vec3 c = texture(dye, at).rgb;
    float l = max(c.r, max(c.g, c.b));
    c *= smoothstep(0.01, 0.3, l) * (0.9 + 1.7 * l);  // thin ink sinks into the dark, dense ink glows
    float gx = lum(at + vec2(px.x, 0)) - lum(at - vec2(px.x, 0)), gy = lum(at + vec2(0, px.y)) - lum(at - vec2(0, px.y));
    vec3 n = normalize(vec3(-gx, -gy, 0.22));
    c *= 0.35 + 1.5 * pow(max(dot(n, normalize(vec3(-0.5, 0.65, 0.75))), 0.0), 3.0);  // silk sheen
    vec3 bloom = textureLod(dye, at, 4.0).rgb * 0.12 + textureLod(dye, at, 6.5).rgb * 0.12;
    vec2 v = (uv - 0.5) * vec2(aspect * 0.6, 1.0);
    c = deep * (1.15 - 1.3 * dot(v, v)) + c + bloom;
    c = pow(film(c), vec3(1.0 / 2.2)) + (hash(gl_FragCoord.xy + fract(time)) - 0.5) * 0.014;
    o = vec4(c, 1.0);
  }`,
};

function createFlow(gl) {
  const W = gl.canvas.width, H = gl.canvas.height, A = W / H;
  const sh = 200, sw = Math.round(sh * A), dh = Math.min(H, 900), dw = Math.round(dh * A);
  const fs = Object.fromEntries(Object.entries(FLOW_FS).map(([k, body]) => [k, program(gl, QUAD_VS, FLOW_HEAD + body)]));
  const vel = pair(gl, sw, sh), pres = pair(gl, sw, sh), dye = pair(gl, dw, dh);
  const curl = target(gl, sw, sh), div = target(gl, sw, sh), view = target(gl, dw, dh, { mips: true });
  const run = (name, out, u) => { use(gl, fs[name], out, u); quad(gl); };
  const into = (name, buf, u) => { run(name, buf.write, u); buf.swap(); };

  const params = { change: 0.5, energy: 0.4, breadth: 0.55 };
  let t = 0;
  return {
    step(dtRaw, want) {
      const dt = Math.min(dtRaw, 1 / 30);
      t += dt;
      for (const k in params) params[k] += (want[k] - params[k]) * (1 - Math.exp(-dt / 1.2));
      const { change, energy, breadth } = params;
      run("curl", curl, { vel: vel.read });
      into("force", vel, { vel: vel.read, curl, dye: dye.read, dt, amount: mix(0.8, 4.5, energy), lift: mix(-0.3, 0.3, change) });

      const main = ramp([[0.02, 0.22, 0.95], [0.14, 0.2, 0.75], [1.0, 0.26, 0.05]], change);
      const side = ramp([[0.0, 0.62, 0.66], [0.55, 0.1, 0.55], [0.95, 0.06, 0.3]], change);
      const spark = ramp([[0.3, 0.55, 0.8], [0.6, 0.55, 0.75], [1.0, 0.72, 0.36]], change);
      const count = 3 + Math.round(breadth * 2);
      for (let i = 0; i < count; i++) {
        const w = t * mix(0.16, 0.5, energy), ph = i * 2.4;
        const at = [0.5 + 0.33 * Math.sin(w * (1 + i * 0.17) + ph), mix(0.56, 0.44, change) + 0.27 * Math.sin(w * (1.31 + i * 0.11) + ph * 1.7)];
        const ang = w * 2.1 + ph + Math.sin(t * 0.7 + i * 5), f = mix(2.4, 8.5, energy) * dt;
        into("splat", vel, { src: vel.read, at, add: [Math.cos(ang) * f, Math.sin(ang) * f, 0], rad: 0.055, aspect: A });
        const c = mix3(i % 2 ? side : main, spark, Math.sin(t * 0.43 + i * 1.9) > 0.6 ? 0.75 : 0.08);
        into("splat", dye, { src: dye.read, at, add: c.map((v) => v * dt * mix(6.5, 4.6, change)), rad: 0.032, aspect: A });
      }

      run("div", div, { vel: vel.read });
      for (let i = 0; i < 22; i++) into("jacobi", pres, { vel: pres.read, div });
      into("project", vel, { vel: pres.read, velocity: vel.read });
      into("advect", vel, { vel: vel.read, src: vel.read, dt, aspect: A, keep: 1 });
      into("advect", dye, { vel: vel.read, src: dye.read, dt, aspect: A, keep: Math.exp(-dt * 0.22) });
      run("copy", view, { src: dye.read });
      mipmap(gl, view);
      run("show", null, { dye: view, deep: ramp([[0.002, 0.006, 0.014], [0.003, 0.004, 0.011], [0.009, 0.003, 0.006]], change), aspect: A, time: t });
    },
  };
}

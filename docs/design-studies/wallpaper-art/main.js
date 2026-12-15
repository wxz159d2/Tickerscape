const SCENES = { rain: ["雨窗夜城", createRainWindow], flow: ["流光", createFlow] };
// change, energy, breadth: the same 0..1 signals the app already computes.
const MOODS = { 大跌: [0.06, 0.85, 0.15], 平盤: [0.5, 0.3, 0.55], 大漲: [0.95, 0.6, 0.95] };
const query = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);
const want = { change: 0.5, energy: 0.3, breadth: 0.55 };
let scene, canvas, plate;

function button(box, label, on) {
  const b = document.createElement("button");
  b.textContent = label;
  b.onclick = () => {
    for (const other of box.children) other.setAttribute("aria-pressed", other === b);
    on();
  };
  box.append(b);
  return b;
}

function open(id) {
  canvas?.remove();
  canvas = document.createElement("canvas");
  const scale = Math.min(devicePixelRatio, 2560 / innerWidth);
  canvas.width = Math.round(innerWidth * scale);
  canvas.height = Math.round(innerHeight * scale);
  document.body.prepend(canvas);
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, preserveDrawingBuffer: true });
  if (!gl?.getExtension("EXT_color_buffer_float")) {
    document.body.textContent = "這台電腦不支援樣張需要的 WebGL2 功能。";
    return;
  }
  scene = SCENES[id][1](gl, plate);
}

for (const [label, values] of Object.entries(MOODS)) {
  const b = button($("moods"), label, () => Object.keys(want).forEach((k, i) => { $(k).value = want[k] = values[i]; }));
  if (label === (query.get("mood") ?? "平盤")) b.click();
}
for (const [id, [label]] of Object.entries(SCENES)) {
  const b = button($("scenes"), label, () => open(id));
  if (id === (query.get("scene") ?? "rain")) b.click();
}
for (const k in want) $(k).oninput = () => (want[k] = Number($(k).value));
addEventListener("keydown", (e) => {
  if (e.key.toLowerCase() === "h") $("ui").hidden = !$("ui").hidden;
});
if (query.has("bare")) $("ui").hidden = true;

/** Puts a generated or painted picture behind the rainy glass. */
window.setPlate = async (source) => {
  const blob = source instanceof Blob ? source : await (await fetch(source)).blob();
  // WebGL ignores UNPACK_FLIP_Y for ImageBitmap, so flip here.
  plate = await createImageBitmap(blob, { imageOrientation: "flipY" });
  $("scenes").children[0].click();
};
$("plate").onchange = (e) => e.target.files[0] && setPlate(e.target.files[0]);
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => {
  e.preventDefault();
  if (e.dataTransfer.files[0]) setPlate(e.dataTransfer.files[0]);
});
addEventListener("dblclick", (e) => {
  if (e.target === canvas) scene.setVanishingPoint?.(e.clientX / innerWidth, 1 - e.clientY / innerHeight);
});

let last = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (now - last < 1000 / 31 || !scene) return; // 30 fps, like a real wallpaper
  const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 30;
  last = now;
  scene.step(dt, want);
}
requestAnimationFrame(frame);

/** For screenshots: runs `seconds` of simulation at once. Returns ms per frame. */
window.fastForward = (seconds) => {
  const n = Math.round(seconds * 30), t0 = performance.now();
  for (let i = 0; i < n; i++) scene.step(1 / 30, want);
  const gl = canvas.getContext("webgl2");
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  return (performance.now() - t0) / n;
};

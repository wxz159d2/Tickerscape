// Measures how long the GPU works on a frame. Timing the draw calls on the CPU only shows
// how fast commands were queued, which stays low however overloaded the GPU is.

interface TimerExtension {
  readonly TIME_ELAPSED_EXT: number;
  readonly GPU_DISJOINT_EXT: number;
}

/** Reading a result makes the browser wait for its GPU process, so only a few frames are timed. */
const MEASURE_EVERY = 8;

/** Times one frame in every few, one at a time. */
export class GpuTimer {
  private readonly gl: WebGL2RenderingContext;
  private readonly ext: TimerExtension | null;
  private pending: WebGLQuery | null = null;
  private running = false;
  private frames = 0;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    // Not available everywhere, for example in Safari's engine.
    this.ext = gl.getExtension("EXT_disjoint_timer_query_webgl2") as TimerExtension | null;
  }

  begin(): void {
    this.frames += 1;
    if (!this.ext || this.pending || this.frames < MEASURE_EVERY) return;
    this.frames = 0;
    const query = this.gl.createQuery();
    if (!query) return;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, query);
    this.pending = query;
    this.running = true;
  }

  end(): void {
    if (!this.ext || !this.running) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.running = false;
  }

  /** Milliseconds of a finished measurement, once; null while there is none. */
  take(): number | null {
    const { gl, ext, pending } = this;
    if (!ext || !pending || this.running) return null;
    if (!gl.getQueryParameter(pending, gl.QUERY_RESULT_AVAILABLE)) return null;
    const nanoseconds = gl.getQueryParameter(pending, gl.QUERY_RESULT) as number;
    const interrupted = gl.getParameter(ext.GPU_DISJOINT_EXT) as boolean;
    gl.deleteQuery(pending);
    this.pending = null;
    return interrupted ? null : nanoseconds / 1e6;
  }
}

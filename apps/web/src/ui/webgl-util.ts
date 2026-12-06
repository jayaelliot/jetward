/*
 * Plumbing shared by the two small WebGL effects (glass-shader.ts, rim-shader.ts): compile and
 * link, a full-screen quad, context-loss listeners and giving the context back. Each effect
 * keeps its own shaders, uniforms and drawing.
 */

/**
 * Compiles both shaders, links them and makes the program current. Null if a shader or the
 * program cannot be created, or a compile or link fails.
 */
export function compileProgram(
  gl: WebGLRenderingContext,
  vertexSource: string,
  fragmentSource: string,
): WebGLProgram | null {
  const compile = (type: number, src: string) => {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  };
  const vs = compile(gl.VERTEX_SHADER, vertexSource);
  const fs = compile(gl.FRAGMENT_SHADER, fragmentSource);
  const program = gl.createProgram();
  if (!vs || !fs || !program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  return program;
}

/** A full-screen triangle-strip quad bound to the program's `p` attribute (clip-space xy). */
export function makeQuad(gl: WebGLRenderingContext, program: WebGLProgram): WebGLBuffer | null {
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(program, "p");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  return buffer;
}

/**
 * Listens for the context being lost and restored. On loss it cancels the event (so the browser
 * gives the context back) and then calls `onLost`. Returns the function that removes both.
 */
export function attachContextLoss(
  canvas: HTMLCanvasElement,
  onLost: () => void,
  onRestored: () => void,
): () => void {
  const lost = (e: Event) => {
    e.preventDefault();
    onLost();
  };
  canvas.addEventListener("webglcontextlost", lost);
  canvas.addEventListener("webglcontextrestored", onRestored);
  return () => {
    canvas.removeEventListener("webglcontextlost", lost);
    canvas.removeEventListener("webglcontextrestored", onRestored);
  };
}

/** Frees the GL objects, then hands the context itself back. */
export function disposeContext(
  gl: WebGLRenderingContext,
  res: { texture?: WebGLTexture | null; buffer: WebGLBuffer | null; program: WebGLProgram },
): void {
  if (res.texture !== undefined) gl.deleteTexture(res.texture);
  gl.deleteBuffer(res.buffer);
  gl.deleteProgram(res.program);
  // iOS allows only a handful of live contexts and the map has one: give ours back now.
  gl.getExtension("WEBGL_lose_context")?.loseContext();
}

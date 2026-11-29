/*
 * The WebGL side of a liquid-glass map button: one small canvas, one fragment shader that bends a
 * texture (a copy of the map under the button) near the edge of a circle. WebKit cannot refract in
 * CSS (`backdrop-filter: url()` does nothing there), so this is the only way to get real refraction.
 * Look decided on an iPhone with the test page: refraction 15 px, colour fringe 0.29.
 */

import { attachContextLoss, compileProgram, disposeContext, makeQuad } from "./webgl-util.ts";

const STRENGTH = 15;
const FRINGE = 0.29;

const VERT = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";

// `pos` is css px inside the button, y down. The texture is the map under the button plus `pad`
// px on each side, so sample at (pos + pad + offset) / (size + 2 pad).
const FRAG = `precision highp float;
uniform sampler2D tex;
uniform vec2 canvasPx, size;
uniform float radius, pad, dpr, strength, fringe, tintAmt;
uniform vec3 tint;
float sdf(vec2 p){ vec2 q=abs(p)-(size*.5-radius); return length(max(q,0.))+min(max(q.x,q.y),0.)-radius; }
vec3 sampleAt(vec2 pos, vec2 off){ return texture2D(tex, (pos+pad+off)/(size+2.*pad)).rgb; }
void main(){
  vec2 pos = vec2(gl_FragCoord.x, canvasPx.y-gl_FragCoord.y)/dpr;
  vec2 c = pos - size*.5;
  float d = sdf(c);
  float cov = 1.-smoothstep(-.5,.5,d);
  if(cov<=0.){ gl_FragColor=vec4(0.); return; }
  vec2 e=vec2(.75,0.);
  vec2 n = normalize(vec2(sdf(c+e.xy)-sdf(c-e.xy), sdf(c+e.yx)-sdf(c-e.yx))+1e-5);
  float depth=-d, bezel=min(26.,min(size.x,size.y)*.4);
  float t=clamp(depth/bezel,0.,1.), mag=pow(1.-t,2.2);
  vec2 off = n*mag*strength;
  vec3 col = vec3(sampleAt(pos,off*(1.+fringe)).r, sampleAt(pos,off).g, sampleAt(pos,off*(1.-fringe)).b);
  float l=dot(col,vec3(.299,.587,.114)); col=mix(vec3(l),col,1.25);
  col=mix(col,tint,tintAmt);
  vec2 light=normalize(vec2(-.6,-.8));
  float edge=1.-smoothstep(0.,5.,depth);
  float sp=edge*(pow(max(dot(n,light),0.),3.)*.85+pow(max(dot(n,-light),0.),3.)*.35);
  col+=sp; col+=(1.-smoothstep(0.,1.6,depth))*.25;
  gl_FragColor=vec4(col*cov,cov);
}`;

export interface GlassGl {
  /** The context was lost and has not come back yet. */
  readonly lost: boolean;
  /** Match the canvas to the button: css size and device pixel ratio. */
  resize(w: number, h: number, dpr: number): void;
  /** Draw one frame from the padded copy of the map. `tint` is 0-1 RGB. */
  draw(
    copy: HTMLCanvasElement,
    pad: number,
    tint: readonly [number, number, number],
    amt: number,
  ): void;
  dispose(): void;
}

interface Hooks {
  onLost(): void;
  onRestored(): void;
}

interface Built {
  gl: WebGLRenderingContext;
  program: WebGLProgram;
  buffer: WebGLBuffer | null;
  texture: WebGLTexture | null;
  u: (name: string) => WebGLUniformLocation | null;
}

function build(canvas: HTMLCanvasElement): Built | null {
  const gl = canvas.getContext("webgl", {
    premultipliedAlpha: true,
    alpha: true,
    antialias: false,
  });
  if (!gl) return null;
  const program = compileProgram(gl, VERT, FRAG);
  if (!program) return null;
  const buffer = makeQuad(gl, program);
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const u = (name: string) => gl.getUniformLocation(program, name);
  gl.uniform1f(u("strength"), STRENGTH);
  gl.uniform1f(u("fringe"), FRINGE);
  return { gl, program, buffer, texture, u };
}

/** Set up the shader on `canvas`. Null when WebGL or the shader is unavailable. */
export function createGlassGl(canvas: HTMLCanvasElement, hooks: Hooks): GlassGl | null {
  let b = build(canvas);
  if (!b) return null;
  let lost = false;
  let w = 0;
  let h = 0;
  let dpr = 1;

  const applySize = () => {
    if (!b || !w) return;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    b.gl.viewport(0, 0, canvas.width, canvas.height);
    b.gl.uniform2f(b.u("canvasPx"), canvas.width, canvas.height);
    b.gl.uniform2f(b.u("size"), w, h);
    b.gl.uniform1f(b.u("radius"), Math.min(w, h) / 2);
    b.gl.uniform1f(b.u("dpr"), dpr);
  };

  const onRestored = () => {
    b = build(canvas);
    lost = b == null;
    applySize();
    if (b) hooks.onRestored();
  };
  const detachContextLoss = attachContextLoss(
    canvas,
    () => {
      lost = true;
      hooks.onLost();
    },
    onRestored,
  );

  return {
    get lost() {
      return lost;
    },
    resize(nw, nh, ndpr) {
      if (nw === w && nh === h && ndpr === dpr) return;
      w = nw;
      h = nh;
      dpr = ndpr;
      applySize();
    },
    draw(copy, pad, tint, amt) {
      if (!b || lost || !w) return;
      const { gl, u } = b;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, copy);
      gl.uniform1f(u("pad"), pad);
      gl.uniform3f(u("tint"), tint[0], tint[1], tint[2]);
      gl.uniform1f(u("tintAmt"), amt);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    dispose() {
      detachContextLoss();
      if (!b) return;
      disposeContext(b.gl, { texture: b.texture, buffer: b.buffer, program: b.program });
      b = null;
    },
  };
}

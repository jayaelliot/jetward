/*
 * The WebGL side of the glass rim on the tab bar and the add button. These two always float over
 * the flights sheet (DOM), never over the map canvas, so there is nothing for a shader to refract.
 * Instead one fragment shader draws only the edge light on top of the CSS glass (fill, backdrop
 * blur and shadow stay in CSS): it is transparent everywhere except at the rim and the soft top
 * glow. Same rounded-rect/circle distance maths as glass-shader.ts. All output is premultiplied.
 */

import { attachContextLoss, compileProgram, disposeContext, makeQuad } from "./webgl-util.ts";

const VERT = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";

// `pos` is css px inside the element, y down, so a light at the top left is (-.6,-.8).
const FRAG = `precision highp float;
uniform vec2 canvasPx, size;
uniform float radius, dpr, glintX, press, dark;
float sdf(vec2 p){ vec2 q=abs(p)-(size*.5-radius); return length(max(q,0.))+min(max(q.x,q.y),0.)-radius; }
// A soft bump of the given centre, 0.8 px either side, measured from the edge inwards.
float bump(float depth, float centre){ return 1.-smoothstep(0.,.8,abs(depth-centre)); }
void main(){
  vec2 pos = vec2(gl_FragCoord.x, canvasPx.y-gl_FragCoord.y)/dpr;
  vec2 c = pos - size*.5;
  float d = sdf(c);
  float cov = 1.-smoothstep(-.5,.5,d);
  if(cov<=0.){ gl_FragColor=vec4(0.); return; }
  vec2 e=vec2(.75,0.);
  vec2 n = normalize(vec2(sdf(c+e.xy)-sdf(c-e.xy), sdf(c+e.yx)-sdf(c-e.yx))+1e-5);
  float depth=-d;
  float k = 1.+.5*press;

  // Specular rim: bright where the edge faces the light, weaker on the far side.
  vec2 light=normalize(vec2(-.6,-.8));
  float lit = pow(max(dot(n,light),0.),3.)*.85 + pow(max(dot(n,-light),0.),3.)*.35 + .12;
  // Prismatic fringe: red sits further in than blue, so the edge splits faintly into colour.
  vec3 band = vec3(bump(depth,1.2), bump(depth,.8), bump(depth,.4));
  vec3 rim = lit*mix(vec3(band.g), band, .6);

  // Travelling glint: follows the selection lens along the top and bottom edges.
  float g = 0.;
  if(glintX>=0.){
    float dx=(pos.x-glintX)/60.;
    g = exp(-.5*dx*dx)*n.y*n.y*(1.-smoothstep(0.,2.4,depth))*.7;
  }

  // Inner top glow: a weak white wash over the top 14 px.
  float glow = (1.-smoothstep(0.,14.,pos.y))*.12;

  vec3 w = clamp((rim + g + glow)*k, 0., 1.);
  vec4 col = vec4(w, max(max(w.r,w.g),w.b));

  // Light theme: the white rim vanishes on a near-white bar, so add a faint dark edge on the side
  // facing away from the light. Composited under the white (premultiplied "over").
  if(dark<.5){
    float away = pow(max(dot(n,-light),0.),2.);
    float da = away*(1.-smoothstep(0.,1.6,depth))*.10*k;
    col = col + vec4(0.,0.,0.,da)*(1.-col.a);
  }
  gl_FragColor = col*cov;
}`;

interface RimParams {
  /** Css px along the element for the travelling glint, or -1 for none. */
  glintX: number;
  /** 0..1: raises every intensity by up to 50 %. */
  press: number;
  dark: boolean;
}

export interface RimGl {
  /** The context was lost and has not come back yet. */
  readonly lost: boolean;
  /** Match the canvas to the element: css size and device pixel ratio. */
  resize(w: number, h: number, dpr: number): void;
  draw(p: RimParams): void;
  /** Wipe the canvas (used when the rim is switched off but the canvas stays mounted). */
  clear(): void;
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
  return { gl, program, buffer, u: (name: string) => gl.getUniformLocation(program, name) };
}

/** Set up the rim shader on `canvas`. Null when WebGL or the shader is unavailable. */
export function createRimGl(canvas: HTMLCanvasElement, hooks: Hooks): RimGl | null {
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
    draw(p) {
      if (!b || lost || !w) return;
      const { gl, u } = b;
      gl.uniform1f(u("glintX"), p.glintX);
      gl.uniform1f(u("press"), p.press);
      gl.uniform1f(u("dark"), p.dark ? 1 : 0);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    clear() {
      if (!b || lost) return;
      b.gl.clearColor(0, 0, 0, 0);
      b.gl.clear(b.gl.COLOR_BUFFER_BIT);
    },
    dispose() {
      detachContextLoss();
      if (!b) return;
      disposeContext(b.gl, { buffer: b.buffer, program: b.program });
      b = null;
    },
  };
}

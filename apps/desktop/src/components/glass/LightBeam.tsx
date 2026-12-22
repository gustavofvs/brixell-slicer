import { useReducedMotion } from "motion/react";
import { useEffect, useRef } from "react";
import { useEffects } from "@/lib/effects";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

const VERTEX = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";

/*
 * A print head made of light: the shaft comes down from above, lands on the plate and
 * spreads along the layer it is laying. `u_x` is where it lands, `u_floor` the plate.
 */
const FRAGMENT = `
precision mediump float;
uniform vec2 u_size;uniform float u_time,u_x,u_floor,u_dark,u_on;
uniform vec4 u_lens;uniform float u_radius;
float hash(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float light(vec2 frag){
  vec2 uv=frag/u_size;float a=u_size.x/u_size.y;
  float x=(uv.x-u_x)*a;float y=uv.y-u_floor;
  float sway=(noise(vec2(uv.y*3.,u_time*.35))-.5)*.05;
  float breath=.9+.1*sin(u_time*.9);
  float above=smoothstep(-.02,.02,y);
  float d=abs(x+sway*y);
  float shaft=above*(.0045/(d+.004)+.055/(d*2.6+.14)*(.55+.45*noise(vec2(x*5.,uv.y*2.-u_time*.25))));
  float line=abs(y);
  float reach=exp(-abs(x)*.85);
  float layer=reach*(.006/(line+.006)+.05/(line*3.+.1));
  float ripples=.75+.25*sin(y*150.)*smoothstep(0.,-.12,y);
  float floorGlow=(1.-above)*reach*exp(y*6.)*.42*ripples;
  return (shaft*.62*exp(-uv.y*.35)+layer*.8+floorGlow)*breath*u_on;
}
vec4 shade(float g){
  vec3 blue=vec3(.16,.40,1.);vec3 ice=vec3(.62,.80,1.);
  vec3 c=mix(blue,ice,smoothstep(.25,.9,g));c=mix(c,vec3(1.),smoothstep(.8,1.6,g));
  float alpha=clamp(g,0.,1.);
  if(u_dark<.5){c=mix(blue,vec3(.45,.68,1.),smoothstep(.1,.9,g));c=mix(c,vec3(1.),smoothstep(1.1,1.9,g));alpha=clamp(g*.8,0.,1.);}
  return vec4(c*alpha,alpha);
}
void main(){
  vec2 frag=gl_FragCoord.xy;
  // The glass panel standing in the light bends it: the engine cannot do this to a
  // backdrop on WebKit, so the light is bent where it is drawn.
  vec2 half_=(u_lens.zw-u_lens.xy)*.5;vec2 p=frag-(u_lens.xy+half_);
  vec2 q=abs(p)-half_+u_radius;
  float sd=length(max(q,0.))+min(max(q.x,q.y),0.)-u_radius;
  float band=u_radius*2.4;
  vec4 col;
  if(u_lens.z>u_lens.x&&sd<0.&&sd>-band){
    float e=1.+sd/band;float pull=e*e*band*.55;
    // Outwards from the middle, so a line crossing any side visibly bends.
    vec2 n=normalize(p/half_);
    vec4 r=shade(light(frag-n*pull*1.035)),g=shade(light(frag-n*pull)),b=shade(light(frag-n*pull*.965));
    col=vec4(r.r,g.g,b.b,max(g.a,max(r.a,b.a)));
    col+=vec4(vec3(1.),1.)*pow(e,6.)*.12;
  }else{col=shade(light(frag));}
  col+=(hash(gl_FragCoord.xy)-.5)/160.*col.a;
  gl_FragColor=col;
}`;

function program(gl: WebGLRenderingContext): WebGLProgram | null {
  const p = gl.createProgram();
  if (!p) return null;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, source);
    gl.compileShader(s);
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  return gl.getProgramParameter(p, gl.LINK_STATUS) ? p : null;
}

/**
 * Decorative light behind a hero. Drawn at half size and 30 frames per second, and it
 * stops when it is off screen, the window is hidden, or motion is unwanted.
 */
export function LightBeam({ x = 0.5, floor = 0.16, className }: { x?: number; floor?: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { level } = useEffects();
  const { resolved } = useTheme();
  const reduced = useReducedMotion();
  const still = Boolean(reduced) || level === "light";

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || typeof WebGLRenderingContext === "undefined") return;
    const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, powerPreference: "low-power" });
    const p = gl && program(gl);
    if (!gl || !p) return;
    gl.useProgram(p);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(p, "p");
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    const u = (name: string) => gl.getUniformLocation(p, name);
    const [size, time, on] = [u("u_size"), u("u_time"), u("u_on")];
    gl.uniform1f(u("u_x"), x);
    gl.uniform1f(u("u_floor"), floor);
    gl.uniform1f(u("u_dark"), resolved === "dark" ? 1 : 0);

    const start = performance.now();
    let frame = 0;
    let last = 0;
    let seen = true;
    const [lens, radius] = [u("u_lens"), u("u_radius")];
    // Where the glass stands, in the canvas' own pixels (measured from the bottom, as GL counts).
    const panel = canvas.parentElement?.querySelector<HTMLElement>("[data-lens]");
    const place = () => {
      if (!panel || panel.offsetWidth === 0) return gl.uniform4f(lens, 0, 0, 0, 0);
      const k = canvas.width / Math.max(1, canvas.clientWidth);
      const bottom = canvas.clientHeight - panel.offsetTop - panel.offsetHeight;
      gl.uniform4f(lens, panel.offsetLeft * k, bottom * k, (panel.offsetLeft + panel.offsetWidth) * k, (bottom + panel.offsetHeight) * k);
      gl.uniform1f(radius, 24 * k);
    };
    const paint = (now: number) => {
      place();
      const s = (now - start) / 1000;
      gl.uniform2f(size, canvas.width, canvas.height);
      gl.uniform1f(time, still ? 2 : s);
      // The light switches on over the first second.
      gl.uniform1f(on, still ? 1 : 1 - Math.pow(1 - Math.min(1, s / 1.1), 3));
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (now - last < 32) return;
      last = now;
      paint(now);
    };
    const run = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      if (!still && seen && !document.hidden) frame = requestAnimationFrame(tick);
    };
    const resize = new ResizeObserver(() => {
      canvas.width = Math.max(1, Math.round(canvas.clientWidth / 2));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight / 2));
      gl.viewport(0, 0, canvas.width, canvas.height);
      paint(performance.now());
    });
    resize.observe(canvas);
    const sight = new IntersectionObserver(([entry]) => {
      seen = entry?.isIntersecting ?? true;
      run();
    });
    sight.observe(canvas);
    document.addEventListener("visibilitychange", run);
    run();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      sight.disconnect();
      document.removeEventListener("visibilitychange", run);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(p);
    };
  }, [x, floor, resolved, still]);

  return <canvas ref={ref} aria-hidden="true" className={cn("pointer-events-none absolute inset-0 size-full", className)} />;
}

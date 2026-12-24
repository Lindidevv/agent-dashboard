"use client";

import { useEffect, useRef } from "react";
import { CanopyReticle } from "@/components/calm-motion";
import { cn } from "@/lib/utils";

// The Living Botanical Core: a calm glass dewdrop of sunlit forest jade, eucalyptus veins and warm
// golden-hour amber rendered by one fragment shader. It breathes softly at rest, brightens when
// listening, deepens in focus while thinking, and pulses gently with speech. Transparent edge so it
// rests naturally inside Canopy cards. No WebGL / reduced motion -> a still CSS jade sphere.

export type OrbState = "idle" | "listening" | "thinking" | "speaking";
const STATE: Record<OrbState, number> = { idle: 0, listening: 1, thinking: 2, speaking: 3 };

const VERT = `attribute vec2 p; varying vec2 uv; void main(){ uv = p; gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `precision highp float;
varying vec2 uv;
uniform float t, level, state, aspect, hue;

vec3 hash3(vec3 p){ p = vec3(dot(p,vec3(127.1,311.7,74.7)), dot(p,vec3(269.5,183.3,246.1)), dot(p,vec3(113.5,271.9,124.6))); return -1.0 + 2.0*fract(sin(p)*43758.5453); }
float noise(vec3 p){
  vec3 i = floor(p), f = fract(p), u = f*f*(3.0-2.0*f);
  return mix(mix(mix(dot(hash3(i),f), dot(hash3(i+vec3(1,0,0)),f-vec3(1,0,0)),u.x),
                 mix(dot(hash3(i+vec3(0,1,0)),f-vec3(0,1,0)), dot(hash3(i+vec3(1,1,0)),f-vec3(1,1,0)),u.x),u.y),
             mix(mix(dot(hash3(i+vec3(0,0,1)),f-vec3(0,0,1)), dot(hash3(i+vec3(1,0,1)),f-vec3(1,0,1)),u.x),
                 mix(dot(hash3(i+vec3(0,1,1)),f-vec3(0,1,1)), dot(hash3(i+vec3(1,1,1)),f-vec3(1,1,1)),u.x),u.y),u.z);
}
float fbm(vec3 p){ float a = 0.5, s = 0.0; for(int i=0;i<5;i++){ s += a*noise(p); p = p*2.02 + 1.7; a *= 0.5; } return s; }
mat3 rotY(float a){ float c = cos(a), s = sin(a); return mat3(c,0,-s, 0,1,0, s,0,c); }
mat3 rotX(float a){ float c = cos(a), s = sin(a); return mat3(1,0,0, 0,c,s, 0,-s,c); }
vec3 hueShift(vec3 c, float h){ const vec3 k = vec3(0.57735); float ca = cos(h); return c*ca + cross(k,c)*sin(h) + k*dot(k,c)*(1.0-ca); }

void main(){
  vec2 q = uv; q.x *= aspect;
  float listening = step(0.5, state) * (1.0 - step(1.5, state));
  float thinking  = step(1.5, state) * (1.0 - step(2.5, state));
  float speaking  = step(2.5, state);
  float pulse = level * (0.55*listening + 0.95*speaking);
  float R = 0.61 + 0.026*sin(t*0.95) + 0.065*pulse + 0.016*thinking*sin(t*3.8);
  float d = length(q);
  vec3 col = vec3(0.0); float alpha = 0.0;

  // Soft sunlit canopy halo around the dewdrop sphere
  float halo = exp(-max(d - R, 0.0) * (7.2 - 2.2*pulse)) * (0.24 + 0.42*pulse + 0.14*thinking);
  vec3 haloCol = hueShift(mix(vec3(0.42, 0.62, 0.40), vec3(0.88, 0.60, 0.36), 0.28 + 0.35*pulse), hue);
  col += haloCol * halo; alpha += halo * 0.85;

  if (d < R) {
    vec2 s = q / R;
    float z = sqrt(max(1.0 - dot(s,s), 0.0));
    vec3 n = vec3(s, z);
    float speed = 0.075 + 0.22*thinking + 0.18*pulse;
    vec3 pos = rotY(t*speed) * rotX(0.32 + 0.08*sin(t*0.16)) * n;

    // Gentle organic current inside: deep forest moss -> sunlit sage -> warm morning amber
    vec3 w = pos*1.5 + vec3(0.0, 0.0, t*0.055);
    float warp = fbm(w + fbm(w*1.25 + t*speed*0.5));
    float swirl = fbm(pos*2.2 + warp*1.65 + vec3(t*0.04));

    vec3 deep  = vec3(0.07, 0.14, 0.09);
    vec3 moss  = vec3(0.29, 0.44, 0.27);
    vec3 sage  = vec3(0.58, 0.74, 0.53);
    vec3 amber = vec3(0.92, 0.72, 0.48);

    vec3 inner = mix(deep, moss, smoothstep(-0.28, 0.32, warp));
    inner = mix(inner, sage, smoothstep(0.05, 0.48, swirl) * 0.78);
    inner = mix(inner, amber, smoothstep(0.24, 0.62, swirl) * (0.48 + 0.45*pulse + 0.22*thinking));

    // Delicate golden sunlight veins
    float vein = smoothstep(0.022, 0.0, abs(fbm(pos*2.9 - t*0.05) - 0.04));
    inner += vec3(0.95, 0.86, 0.68) * vein * 0.26;
    inner = hueShift(inner, hue);

    // Dewdrop glass lighting: grounded base, soft sage-cream fresnel rim, crisp morning specular
    float fres = pow(1.0 - z, 2.35);
    float light = 0.56 + 0.44*dot(n, normalize(vec3(-0.48, 0.62, 0.62)));
    vec3 c = inner * light;
    c += hueShift(vec3(0.76, 0.86, 0.68), hue) * fres * (0.78 + 0.65*pulse);
    float spec = pow(max(dot(reflect(vec3(0,0,-1), n), normalize(vec3(-0.42, 0.56, 0.72))), 0.0), 30.0);
    c += vec3(1.0, 0.96, 0.88) * spec * 0.7;
    float edge = smoothstep(R, R - 0.014, d);
    col = mix(col, c, edge);
    alpha = mix(alpha, 1.0, edge);
  }
  gl_FragColor = vec4(col * alpha, alpha);
}`;

function makeGL(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl", { premultipliedAlpha: true, alpha: true, antialias: true });
  if (!gl) return null;
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  };
  const v = sh(gl.VERTEX_SHADER, VERT);
  const f = sh(gl.FRAGMENT_SHADER, FRAG);
  if (!v || !f) return null;
  const prog = gl.createProgram()!;
  gl.attachShader(prog, v);
  gl.attachShader(prog, f);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, "p");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const u = (n: string) => gl.getUniformLocation(prog, n);
  return { gl, t: u("t"), level: u("level"), state: u("state"), aspect: u("aspect"), hue: u("hue") };
}

export function Orb({ state = "idle", level = 0, hue = 0, className, label }: { state?: OrbState; level?: number; hue?: number; className?: string; label?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const fallback = useRef<HTMLSpanElement>(null);
  const live = useRef({ state, level, hue });
  live.current = { state, level, hue };
  const redraw = useRef<() => void>(() => {});
  useEffect(() => redraw.current(), [state, level, hue]);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ctx = makeGL(el);
    if (!ctx) {
      el.style.display = "none";
      if (fallback.current) fallback.current.style.display = "block";
      return;
    }
    const { gl } = ctx;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    let raf = 0;
    let visible = true;
    let smooth = 0;
    const start = performance.now();
    const size = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(el.clientWidth * dpr));
      const h = Math.max(1, Math.round(el.clientHeight * dpr));
      if (el.width !== w || el.height !== h) {
        el.width = w;
        el.height = h;
        gl.viewport(0, 0, w, h);
      }
    };
    const draw = (now: number) => {
      size();
      smooth += (live.current.level - smooth) * 0.2;
      gl.uniform1f(ctx.t, reduce.matches ? 4 : (now - start) / 1000);
      gl.uniform1f(ctx.level, Math.min(1, Math.max(0, smooth)));
      gl.uniform1f(ctx.state, STATE[live.current.state] ?? 0);
      gl.uniform1f(ctx.aspect, el.width / el.height);
      gl.uniform1f(ctx.hue, live.current.hue);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    const loop = (now: number) => {
      draw(now);
      raf = visible && !document.hidden && !reduce.matches ? requestAnimationFrame(loop) : 0;
    };
    const wake = () => {
      if (!raf && visible && !document.hidden) raf = requestAnimationFrame(loop);
    };
    redraw.current = () => {
      if (reduce.matches && visible && !document.hidden) draw(performance.now());
    };
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      wake();
    });
    io.observe(el);
    document.addEventListener("visibilitychange", wake);
    reduce.addEventListener("change", wake);
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      redraw.current = () => {};
      io.disconnect();
      document.removeEventListener("visibilitychange", wake);
      reduce.removeEventListener("change", wake);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, []);

  return (
    <span className={cn("relative block", className)} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" />
      <span
        ref={fallback}
        className="absolute inset-[19%] hidden rounded-full"
        style={{
          background: "radial-gradient(circle at 34% 28%, #f3e0bc 0%, #86ab78 30%, #3a5233 64%, #142115 100%)",
          boxShadow: "0 0 38px 6px rgb(126 168 118 / 0.34)",
        }}
      />
    </span>
  );
}

// Canopy Sanctuary Card (keeps NebulaCard export name so all callers stay wired cleanly):
// dappled morning sunlight, Oryzo-inspired dashed botanical compass reticle, and the breathing jade Orb.
export function NebulaCard({ state = "idle", level = 0, hue = 0, className, children }: { state?: OrbState; level?: number; hue?: number; className?: string; children?: React.ReactNode }) {
  return (
    <div className={cn("nebula-card relative isolate overflow-hidden", className)} data-state={state}>
      <span
        className="canopy-breathe pointer-events-none absolute -inset-6 -z-10 bg-[radial-gradient(circle_at_30%_26%,rgb(150_184_133/0.22),transparent_56%),radial-gradient(circle_at_76%_74%,rgb(223_146_92/0.16),transparent_54%)]"
        aria-hidden
      />
      <CanopyReticle className="absolute inset-0 m-auto h-[92%] w-[92%] max-h-[340px] max-w-[340px] text-hud" />
      <Orb state={state} level={level} hue={hue} className="orb-float absolute inset-0 m-auto aspect-square h-[72%] max-h-[250px]" />
      {children}
    </div>
  );
}

import { useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cn } from "./cn";
import { usePrefersReducedMotion } from "./use-prefers-reduced-motion";

const BLEED = 64;

const VERT_SRC = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }
`;

const FRAG_SRC = `
precision highp float;
uniform vec2 uRes;
uniform float uDpr;
uniform vec2 uCenter;
uniform vec2 uHalfSize;
uniform vec2 uBlobPos;
uniform float uBlobR;
uniform float uSmoothK;
uniform vec2 uDropPos;
uniform float uDropR;
uniform vec2 uLightPos;
uniform float uHover;
uniform float uPress;
uniform float uTime;

float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + vec2(r);
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

float smin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / max(k, 0.0001), 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

void main() {
  vec2 frag = gl_FragCoord.xy / max(uDpr, 1.0);
  vec2 p = vec2(frag.x, uRes.y - frag.y) - uCenter;
  vec2 b = uHalfSize * uPress;
  float dPill = sdRoundBox(p, b, b.y);
  float dBlob = uBlobR > 0.25 ? (length(p - uBlobPos) - uBlobR) : 1e5;
  float d = uBlobR > 0.25 ? smin(dPill, dBlob, uSmoothK) : dPill;
  if (uDropR > 0.25) {
    float dDrop = length(p - uDropPos) - uDropR;
    d = smin(d, dDrop, 5.5);
  }

  float alpha = 1.0 - smoothstep(-0.6, 0.85, d);
  vec3 idleCol = vec3(0.105, 0.135, 0.215);
  float nx = clamp((p.x + b.x) / max(2.0 * b.x, 1.0), 0.0, 1.0);
  float drift = sin(uTime * 0.65) * 0.04;
  vec3 c0 = vec3(0.05, 0.44, 0.91);
  vec3 c1 = vec3(0.36, 0.34, 0.88);
  vec3 c2 = vec3(0.64, 0.32, 0.78);
  vec3 c3 = vec3(0.16, 0.58, 0.95);
  vec3 mesh = mix(c0, c1, smoothstep(0.0, 0.42, nx + drift));
  mesh = mix(mesh, c2, smoothstep(0.38, 0.78, nx - drift));
  mesh = mix(mesh, c3, smoothstep(0.72, 1.0, nx + drift));

  float spotD = length(p - uLightPos);
  mesh += vec3(0.36, 0.42, 0.52) * exp(-(spotD * spotD) / (44.0 * 44.0)) * 0.55;
  float rim = smoothstep(3.5, 0.0, abs(d + 1.2)) * smoothstep(b.y, -b.y, p.y);
  mesh += vec3(0.18, 0.22, 0.28) * rim;

  vec3 bodyCol = mix(idleCol, mesh, uHover);
  float outerD = max(d, 0.0);
  float glow = (exp(-(outerD * outerD) / (22.0 * 22.0)) * 0.42 +
                exp(-(outerD * outerD) / (50.0 * 50.0)) * 0.18) * uHover;
  vec3 auraCol = mix(vec3(0.38, 0.66, 1.0), vec3(0.78, 0.56, 0.98), nx);

  float outAlpha = clamp(alpha + glow * (1.0 - alpha), 0.0, 1.0);
  gl_FragColor = vec4(mix(auraCol * glow, bodyCol, alpha), outAlpha);
}
`;

export interface LiquidCallButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  size?: "sm" | "md";
  children: ReactNode;
}

/**
 * Zero-dependency WebGL1 2D SDF Liquid Metaball CTA button with spring-driven
 * edge pull, droplet breakaway, iridescent cursor spotlight, and zero-idle RAF.
 */
export function LiquidCallButton({
  size = "sm",
  className,
  children,
  disabled,
  ...rest
}: LiquidCallButtonProps) {
  const reducedMotion = usePrefersReducedMotion();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const btn = btnRef.current;
    if (!canvas || !btn || reducedMotion) return;

    const gl = canvas.getContext("webgl", {
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
    });
    if (!gl) return;

    const compile = (type: number, src: string) => {
      const shader = gl.createShader(type);
      if (!shader) return null;
      gl.shaderSource(shader, src);
      gl.compileShader(shader);
      return shader;
    };
    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return;
    const prog = gl.createProgram();
    if (!prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.useProgram(prog);

    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "aPos");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    const u = (name: string) => gl.getUniformLocation(prog, name);
    const uniforms = {
      res: u("uRes"),
      dpr: u("uDpr"),
      center: u("uCenter"),
      half: u("uHalfSize"),
      blobPos: u("uBlobPos"),
      blobR: u("uBlobR"),
      smoothK: u("uSmoothK"),
      dropPos: u("uDropPos"),
      dropR: u("uDropR"),
      lightPos: u("uLightPos"),
      hover: u("uHover"),
      press: u("uPress"),
      time: u("uTime"),
    };

    let w = 0;
    let h = 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const s = {
      engaged: false,
      pressed: false,
      hovered: false,
      px: 0,
      py: 0,
      vx: 0,
      vy: 0,
      bx: 0,
      by: 0,
      bvx: 0,
      bvy: 0,
      br: 0,
      brv: 0,
      k: 26,
      dx: 0,
      dy: 0,
      dvx: 0,
      dvy: 0,
      dr: 0,
      lx: -16,
      ly: 6,
      hoverMix: 0,
      pressScale: 1,
      raf: 0,
      lastT: 0,
    };

    const sdPill = (px: number, py: number) => {
      const bx = w * 0.5;
      const by = h * 0.5;
      const qx = Math.abs(px) - bx + by;
      const qy = Math.abs(py) - by + by;
      return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - by;
    };

    const resize = () => {
      const rect = btn.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return false;
      w = rect.width;
      h = rect.height;
      const cw = Math.round(w + BLEED * 2);
      const ch = Math.round(h + BLEED * 2);
      canvas.style.width = `${cw}px`;
      canvas.style.height = `${ch}px`;
      canvas.style.left = `${-BLEED}px`;
      canvas.style.top = `${-BLEED}px`;
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(ch * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
      return true;
    };

    const draw = (now: number) => {
      s.raf = 0;
      if (!w && !resize()) return;
      const dt = Math.min(Math.max((now - (s.lastT || now)) / 1000, 0.001), 0.04);
      s.lastT = now;

      const dist = sdPill(s.px, s.py);
      let tx = 0;
      let ty = 0;
      let tr = 0;
      let tk = 26;
      if (s.engaged) {
        const pull = Math.max(0, Math.min(dist, 52)) / 52;
        tx = s.px;
        ty = s.py;
        tr = 21 - 10 * pull;
        tk = 28 - 10 * pull;
      }

      const kp = s.engaged ? 240 : 280;
      const cp = s.engaged ? 22 : 17;
      s.bvx += ((tx - s.bx) * kp - s.bvx * cp) * dt;
      s.bvy += ((ty - s.by) * kp - s.bvy * cp) * dt;
      s.bx += s.bvx * dt;
      s.by += s.bvy * dt;

      const kr = s.engaged ? 210 : 260;
      const cr = s.engaged ? 23 : 20;
      s.brv += ((tr - s.br) * kr - s.brv * cr) * dt;
      s.br = Math.max(0, s.br + s.brv * dt);
      s.k += (tk - s.k) * (1 - Math.exp(-12 * dt));

      if (s.dr > 0.1) {
        s.dx += s.dvx * dt;
        s.dy += s.dvy * dt;
        s.dr *= Math.exp(-14 * dt);
        if (s.dr < 0.15) s.dr = 0;
      }

      s.lx += ((s.engaged ? s.bx : -16) - s.lx) * (1 - Math.exp(-9.5 * dt));
      s.ly += ((s.engaged ? s.by : 6) - s.ly) * (1 - Math.exp(-9.5 * dt));

      const hoverTarget = s.engaged || s.hovered ? 1 : 0;
      s.hoverMix += (hoverTarget - s.hoverMix) * (1 - Math.exp(-(hoverTarget ? 4.8 : 6.4) * dt));
      const pressTarget = s.pressed ? 0.962 : 1;
      s.pressScale += (pressTarget - s.pressScale) * (1 - Math.exp(-24 * dt));

      gl.useProgram(prog);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(uniforms.res, canvas.width / dpr, canvas.height / dpr);
      gl.uniform1f(uniforms.dpr, dpr);
      gl.uniform2f(uniforms.center, w * 0.5 + BLEED, h * 0.5 + BLEED);
      gl.uniform2f(uniforms.half, w * 0.5, h * 0.5);
      gl.uniform2f(uniforms.blobPos, s.bx, s.by);
      gl.uniform1f(uniforms.blobR, s.br);
      gl.uniform1f(uniforms.smoothK, s.k);
      gl.uniform2f(uniforms.dropPos, s.dx, s.dy);
      gl.uniform1f(uniforms.dropR, s.dr);
      gl.uniform2f(uniforms.lightPos, s.lx, s.ly);
      gl.uniform1f(uniforms.hover, s.hoverMix);
      gl.uniform1f(uniforms.press, s.pressScale);
      gl.uniform1f(uniforms.time, now * 0.001);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      const active =
        s.engaged ||
        s.pressed ||
        s.hovered ||
        s.dr > 0.1 ||
        s.br > 0.15 ||
        Math.abs(s.hoverMix - hoverTarget) > 0.005 ||
        Math.abs(s.pressScale - pressTarget) > 0.002 ||
        Math.hypot(s.bvx, s.bvy) > 0.5;
      if (active) s.raf = requestAnimationFrame(draw);
    };

    const wake = () => {
      if (!s.raf) {
        s.lastT = performance.now();
        s.raf = requestAnimationFrame(draw);
      }
    };

    const onMove = (e: PointerEvent) => {
      const rect = btn.getBoundingClientRect();
      if (rect.width < 1) return;
      if (Math.abs(rect.width - w) > 1 || Math.abs(rect.height - h) > 1) resize();
      const nx = e.clientX - (rect.left + rect.width * 0.5);
      const ny = e.clientY - (rect.top + rect.height * 0.5);
      const d = sdPill(nx, ny);
      s.vx = (nx - s.px) * 10;
      s.vy = (ny - s.py) * 10;
      s.px = nx;
      s.py = ny;
      if (!s.engaged && d < 18) {
        s.engaged = true;
        wake();
      } else if (s.engaged && d > 54) {
        s.engaged = false;
        s.dx = s.bx;
        s.dy = s.by;
        s.dvx = s.vx * 0.15;
        s.dvy = s.vy * 0.15;
        s.dr = Math.max(5.5, Math.min(9.5, s.br * 0.62));
        wake();
      } else if (s.engaged) {
        wake();
      }
    };

    const onEnter = () => {
      s.hovered = true;
      wake();
    };
    const onLeave = () => {
      s.hovered = false;
      wake();
    };
    const onDown = () => {
      s.pressed = true;
      wake();
    };
    const onUp = () => {
      if (s.pressed) {
        s.pressed = false;
        wake();
      }
    };
    const onResize = () => {
      if (resize()) wake();
    };

    const ro = new ResizeObserver(onResize);
    ro.observe(btn);
    window.addEventListener("pointermove", onMove, { passive: true });
    btn.addEventListener("pointerenter", onEnter);
    btn.addEventListener("pointerleave", onLeave);
    btn.addEventListener("pointerdown", onDown);
    window.addEventListener("pointerup", onUp);
    if (resize()) wake();

    return () => {
      if (s.raf) cancelAnimationFrame(s.raf);
      ro.disconnect();
      window.removeEventListener("pointermove", onMove);
      btn.removeEventListener("pointerenter", onEnter);
      btn.removeEventListener("pointerleave", onLeave);
      btn.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, [reducedMotion]);

  return (
    <span className="relative isolate inline-flex shrink-0 items-center justify-center">
      {!reducedMotion ? (
        <canvas ref={canvasRef} className="pointer-events-none absolute z-0" aria-hidden="true" />
      ) : null}
      <button
        ref={btnRef}
        type="button"
        disabled={disabled}
        className={cn(
          "relative z-[1] inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-full border-0 font-semibold whitespace-nowrap text-white transition-transform duration-200 select-none active:scale-[0.968] disabled:cursor-not-allowed disabled:opacity-55",
          reducedMotion
            ? "bg-gradient-to-b from-brand/90 to-brand shadow-[0_8px_20px_-6px_var(--ad-brand-glow)]"
            : "bg-transparent",
          size === "md" ? "h-9 px-4 text-[13px]" : "h-8 px-3.5 text-[12px]",
          className,
        )}
        {...rest}
      >
        {children}
      </button>
    </span>
  );
}

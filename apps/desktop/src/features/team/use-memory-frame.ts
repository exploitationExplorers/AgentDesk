import { type RefObject, useContext, useEffect, useRef, useState } from "react";
import { MemoryFinish } from "./memory-finish";
import { memoryRenderer, type Scene } from "./memory-star-dust";

export function useMemorySurface() {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ width: 700, height: 360 });
  const [reducedMotion, setReducedMotion] = useState(
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const [docVisible, setDocVisible] = useState(() => !document.hidden);
  const [inView, setInView] = useState(true);
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const motion = () => setReducedMotion(media.matches);
    const visibility = () => setDocVisible(!document.hidden);
    const resize = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (width && height) setSize({ width: Math.round(width), height: Math.round(height) });
    });
    const observer = new IntersectionObserver((entries) =>
      setInView(entries.some((e) => e.isIntersecting)),
    );
    resize.observe(el);
    observer.observe(el);
    media.addEventListener("change", motion);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      resize.disconnect();
      observer.disconnect();
      media.removeEventListener("change", motion);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);
  return { containerRef, canvasRef, size, reducedMotion, visible: docVisible && inView };
}

export function useMemoryFrame(
  { canvasRef, size, visible, reducedMotion }: ReturnType<typeof useMemorySurface>,
  scene: Omit<Scene, "width" | "height" | "finish">,
  pulse?: { current?: { until: number; ids: Set<string> } | undefined },
  paused = false,
) {
  const finish = useContext(MemoryFinish);
  const renderer = useRef<ReturnType<typeof memoryRenderer> | null>(null);
  const elapsed = useRef(0);
  useEffect(
    () => () => {
      renderer.current?.dispose();
      renderer.current = null;
    },
    [],
  );
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const tw = Math.max(1, Math.floor(size.width * dpr));
    const th = Math.max(1, Math.floor(size.height * dpr));
    if (canvas.width !== tw) canvas.width = tw;
    if (canvas.height !== th) canvas.height = th;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const current = (renderer.current ??= memoryRenderer(ctx));
    const { paint } = current;
    const frame = { ...scene, ...size, finish };
    const draw = (now: number) =>
      paint(
        frame,
        elapsed.current / 1000,
        pulse?.current && pulse.current.until > now && !reducedMotion
          ? pulse.current.ids
          : undefined,
        reducedMotion || paused,
      );
    let prev = performance.now();
    current.redraw = () => draw(performance.now());
    current.play(
      finish === "silver",
      visible && !paused && !reducedMotion,
      scene.groups.length > 0,
    );
    draw(prev);
    if (!visible || reducedMotion || paused) return;
    let raf = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      elapsed.current += Math.min(64, Math.max(0, now - prev));
      prev = now;
      draw(now);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [canvasRef, size, visible, reducedMotion, pulse, finish, scene, paused]);
}

export function useMemoryEscape(
  ref: RefObject<HTMLDivElement | null>,
  active: boolean,
  back: () => void,
) {
  useEffect(() => {
    const surface = ref.current?.closest(".memory-flux");
    if (!active || !surface) return;
    const listener = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      const target = event.target;
      if (
        target instanceof Element &&
        target.closest("input,textarea,select,[contenteditable=true]")
      )
        return;
      const modal = document.querySelector(":modal");
      if (modal && modal !== surface && !modal.contains(surface)) return;
      // History and header controls retain the native dialog Escape behavior.
      if (
        target instanceof Element &&
        target !== document.body &&
        (!surface.contains(target) || !target.closest(".memory-atlas, .flux-proof"))
      )
        return;
      event.preventDefault();
      back();
    };
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, [ref, active, back]);
}

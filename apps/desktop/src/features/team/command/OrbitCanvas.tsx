import { useEffect, useRef } from "react";
import { draw } from "./orbit-painter";
export function OrbitCanvas({
  status = "",
  paused = false,
  scale = 1,
}: {
  status?: string;
  paused?: boolean;
  scale?: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const elapsed = useRef(0);
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0,
      visible = false,
      last = 0;
    const paint = (now: number) => {
      if (now - last >= 1000 / (scale === 1 ? 65 : 30) || !last) {
        if (last) elapsed.current += (now - last) / 1000;
        draw(context, element.clientWidth, element.clientHeight, status, elapsed.current, scale);
        last = now;
      }
      if (!paused && visible && !document.hidden && !reduced.matches)
        frame = requestAnimationFrame(paint);
    };
    const restart = () => {
      cancelAnimationFrame(frame);
      const ratio = Math.min(2, devicePixelRatio);
      element.width = element.clientWidth * ratio;
      element.height = element.clientHeight * ratio;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      last = 0;
      paint(performance.now());
    };
    const resize = new ResizeObserver(restart);
    const intersection = new IntersectionObserver((entries) => {
      visible = !!entries[0]?.isIntersecting;
      restart();
    });
    resize.observe(element);
    intersection.observe(element);
    document.addEventListener("visibilitychange", restart);
    reduced.addEventListener("change", restart);
    return () => {
      cancelAnimationFrame(frame);
      intersection.disconnect();
      resize.disconnect();
      document.removeEventListener("visibilitychange", restart);
      reduced.removeEventListener("change", restart);
    };
  }, [paused, status, scale]);

  return <canvas className="orb-canvas" ref={canvas} aria-hidden="true" />;
}

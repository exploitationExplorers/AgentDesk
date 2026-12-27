import { memoryLayout } from "./team-memory-hit-layout";
import { useMemoryFrame, useMemorySurface } from "./use-memory-frame";

// Keep an empty map visually recognizable without inventing any memory nodes.
export function MemoryOrbits() {
  const surface = useMemorySurface();
  const { width, height } = surface.size;
  const layout = memoryLayout(width, height, 0, false, 1);
  layout.cy = height * 0.42;
  layout.radius = Math.max(36, Math.min(width * 0.13, height * 0.18, 136));
  useMemoryFrame(surface, {
    layout,
    projected: [],
    edges: [],
    groups: [],
    zoom: 1,
    hub: false,
    rotX: 0.14,
    rotY: 0.24,
  });
  return (
    <div
      ref={surface.containerRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0"
    >
      <canvas ref={surface.canvasRef} className="block size-full" />
    </div>
  );
}

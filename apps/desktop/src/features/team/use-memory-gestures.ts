import {
  useEffect,
  type Dispatch,
  type SetStateAction,
  type RefObject,
  type HTMLAttributes,
} from "react";
import type { MemoryCamera } from "./TeamMemoryGraphCanvas";
export function useMemoryGestures(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  dragRef: RefObject<{ active: boolean; x: number; y: number }>,
  setOrbit: Dispatch<SetStateAction<MemoryCamera["orbit"]>>,
  clearHover: () => void,
): HTMLAttributes<HTMLDivElement> {
  useEffect(() => {
    const surface = canvasRef.current;
    if (!surface) return;
    function zoomMap(event: WheelEvent) {
      if (event.ctrlKey || event.metaKey || !event.deltaY) return;
      event.preventDefault();
      const factor = event.deltaY > 0 ? 0.92 : 1.08;
      setOrbit((prev) => ({
        ...prev,
        zoom: Math.max(0.65, Math.min(1.85, +(prev.zoom * factor).toFixed(3))),
      }));
    }
    surface.addEventListener("wheel", zoomMap, { passive: false });
    return () => surface.removeEventListener("wheel", zoomMap);
  }, [canvasRef, setOrbit]);
  const stopDrag = () => {
    if (!dragRef.current.active) return;
    dragRef.current.active = false;
    clearHover();
  };

  return {
    onPointerDown: (event) => {
      if (event.target !== canvasRef.current || !event.isPrimary || event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      dragRef.current = { active: true, x: event.clientX, y: event.clientY };
      clearHover();
    },
    onPointerMove: (event) => {
      if (!dragRef.current.active) return;
      const dx = event.clientX - dragRef.current.x;
      const dy = event.clientY - dragRef.current.y;
      dragRef.current = { active: true, x: event.clientX, y: event.clientY };
      setOrbit((prev) => ({
        ...prev,
        rotY: prev.rotY + dx * 0.006,
        rotX: Math.max(-1.05, Math.min(1.05, prev.rotX + dy * 0.005)),
      }));
    },
    onPointerUp: stopDrag,
    onPointerCancel: stopDrag,
    onPointerLeave: () => {
      dragRef.current.active = false;
      clearHover();
    },
    onLostPointerCapture: stopDrag,
  };
}

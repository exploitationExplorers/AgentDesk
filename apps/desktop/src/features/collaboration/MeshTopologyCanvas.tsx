import type { MeshSessionInfo } from "@agentdesk/shared";
import { useEffect, useRef } from "react";

interface MeshNode {
  x: number;
  y: number;
  label: string;
  color: string;
}

interface Packet {
  from: number;
  to: number;
  t: number;
  speed: number;
  color: string;
}

/**
 * HiDPI Canvas visualizer rendering the local host and connected cross-device
 * Mesh peers as luminous Bezier neural arcs with live traveling data packets.
 */
export function MeshTopologyCanvas({
  mesh,
  pulseKey = 0,
}: {
  mesh?: MeshSessionInfo;
  pulseKey?: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const packetsRef = useRef<Packet[]>([
    { from: 0, to: 1, t: 0.15, speed: 0.008, color: "#0071e3" },
    { from: 1, to: 0, t: 0.6, speed: 0.007, color: "#10b981" },
  ]);

  useEffect(() => {
    if (pulseKey > 0) {
      packetsRef.current.push({ from: 0, to: 1, t: 0, speed: 0.022, color: "#0071e3" });
      if (packetsRef.current.length > 8) packetsRef.current.shift();
    }
  }, [pulseKey]);

  const connectedPeers = (mesh?.peers ?? []).filter((p) => p.status === "connected");
  const peerNamesKey = connectedPeers
    .slice(0, 2)
    .map((p) => p.name.slice(0, 10))
    .join("|");
  const isPublic = Boolean(mesh?.publicUrl);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    const peerNames = peerNamesKey ? peerNamesKey.split("|") : [];

    const render = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth || 210;
      const h = canvas.clientHeight || 68;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const isDark = document.documentElement.classList.contains("dark");
      const nodes: MeshNode[] = [
        { x: w * 0.18, y: h * 0.56, label: "本机", color: "#0071e3" },
        {
          x: w * 0.82,
          y: h * 0.36,
          label: peerNames[0] ?? (isPublic ? "公网节点" : "待接入"),
          color: peerNames[0] ? "#10b981" : "#64748b",
        },
      ];
      if (peerNames[1]) {
        nodes.push({ x: w * 0.52, y: h * 0.24, label: peerNames[1], color: "#8b5cf6" });
      }

      ctx.lineWidth = 1.25;
      for (let i = 1; i < nodes.length; i++) {
        const a = nodes[0]!;
        const b = nodes[i]!;
        const mx = (a.x + b.x) * 0.5;
        const my = (a.y + b.y) * 0.5 - 10;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.quadraticCurveTo(mx, my, b.x, b.y);
        ctx.strokeStyle = isDark ? "rgba(148,163,184,0.22)" : "rgba(15,23,42,0.13)";
        ctx.stroke();
      }

      for (const p of packetsRef.current) {
        p.t = (p.t + p.speed) % 1;
        const a = nodes[p.from % nodes.length]!;
        const b = nodes[p.to % nodes.length]!;
        const mx = (a.x + b.x) * 0.5;
        const my = (a.y + b.y) * 0.5 - 10;
        const u = 1 - p.t;
        const x = u * u * a.x + 2 * u * p.t * mx + p.t * p.t * b.x;
        const y = u * u * a.y + 2 * u * p.t * my + p.t * p.t * b.y;
        ctx.beginPath();
        ctx.arc(x, y, 2.3, 0, Math.PI * 2);
        ctx.fillStyle = p.color;
        ctx.shadowColor = p.color;
        ctx.shadowBlur = 7;
        ctx.fill();
        ctx.shadowBlur = 0;
      }

      ctx.font = "600 10px -apple-system, PingFang SC, sans-serif";
      ctx.textAlign = "center";
      for (const n of nodes) {
        ctx.beginPath();
        ctx.arc(n.x, n.y, 4, 0, Math.PI * 2);
        ctx.fillStyle = n.color;
        ctx.fill();
        ctx.beginPath();
        ctx.arc(n.x, n.y, 8, 0, Math.PI * 2);
        ctx.fillStyle = `${n.color}26`;
        ctx.fill();
        ctx.fillStyle = isDark ? "#cbd5e1" : "#334155";
        ctx.fillText(n.label, n.x, n.y + 16);
      }

      raf = requestAnimationFrame(render);
    };

    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [peerNamesKey, isPublic, mesh?.hostName]);

  return (
    <div className="mx-2.5 mb-2 rounded-2xl border border-border bg-surface/75 px-2.5 pt-2 pb-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.45)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]">
      <div className="mb-1 flex items-center justify-between text-[10.5px] font-semibold">
        <span className="text-fg">实时 Mesh 拓扑</span>
        <span className={connectedPeers.length > 0 || isPublic ? "text-emerald-500" : "text-muted"}>
          {isPublic
            ? "跨城市公网"
            : connectedPeers.length > 0
              ? `${connectedPeers.length + 1} 台直连`
              : "局域网就绪"}
        </span>
      </div>
      <canvas ref={canvasRef} className="block h-[66px] w-full" />
    </div>
  );
}

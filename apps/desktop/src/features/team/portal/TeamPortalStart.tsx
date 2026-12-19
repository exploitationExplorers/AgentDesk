import { useEffect, useRef, type MouseEventHandler } from "react";
import { useTranslation } from "react-i18next";
import type { AgentBaseId, TeamSession } from "@agentdesk/shared";
import { AgentBaseIcon } from "../../../components/AgentBaseIcon";
import { GeminiStarIcon } from "../command/TeamAgentIcon";
import { TeamAccountAuthForm } from "./TeamAccountAuthForm";
import "./portal.css";

const PORTAL_AGENTS: ReadonlyArray<{ id: AgentBaseId | "gemini"; label: string }> = [
  { id: "workbuddy", label: "WorkBuddy" },
  { id: "codex", label: "Codex" },
  { id: "gemini", label: "Gemini" },
  { id: "claude-code", label: "Claude Code" },
  { id: "cursor", label: "Cursor" },
];

export function TeamPortalStart({
  invite,
  onCreate,
  onJoin,
  onAuthenticated,
}: {
  invite?: string;
  onCreate: MouseEventHandler<HTMLButtonElement>;
  onJoin: () => void;
  onAuthenticated?: (sessions: TeamSession[]) => void;
}) {
  const { t } = useTranslation("team");
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let raf = 0;
    let last = 0;

    const paint = (ts: number) => {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w < 10 || h < 10) return;
      if (!last || ts - last > 34) {
        last = ts;
        const time = ts / 1000;
        ctx.clearRect(0, 0, w, h);
        const blobs = [
          {
            x: w * (0.2 + 0.08 * Math.sin(time * 0.3)),
            y: h * (0.28 + 0.07 * Math.cos(time * 0.24)),
            r: Math.max(w, h) * 0.42,
            color: "rgba(38, 196, 178, 0.22)",
          },
          {
            x: w * (0.78 + 0.07 * Math.cos(time * 0.26)),
            y: h * (0.24 + 0.08 * Math.sin(time * 0.32)),
            r: Math.max(w, h) * 0.4,
            color: "rgba(62, 130, 255, 0.2)",
          },
          {
            x: w * (0.52 + 0.08 * Math.sin(time * 0.2)),
            y: h * (0.82 + 0.06 * Math.cos(time * 0.34)),
            r: Math.max(w, h) * 0.34,
            color: "rgba(136, 98, 255, 0.16)",
          },
        ];
        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        for (const blob of blobs) {
          const gradient = ctx.createRadialGradient(blob.x, blob.y, 0, blob.x, blob.y, blob.r);
          gradient.addColorStop(0, blob.color);
          gradient.addColorStop(1, "transparent");
          ctx.fillStyle = gradient;
          ctx.beginPath();
          ctx.arc(blob.x, blob.y, blob.r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
      if (!document.hidden && !reduced.matches) {
        raf = requestAnimationFrame(paint);
      }
    };

    const resize = () => {
      cancelAnimationFrame(raf);
      const dpr = Math.min(2, devicePixelRatio || 1);
      canvas.width = canvas.clientWidth * dpr;
      canvas.height = canvas.clientHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      last = 0;
      paint(performance.now());
    };

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    reduced.addEventListener("change", resize);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      reduced.removeEventListener("change", resize);
    };
  }, []);

  return (
    <section className="team-portal">
      <canvas ref={canvasRef} className="team-portal-aurora" aria-hidden="true" />
      <div className="team-portal-inner">
        <div className="team-portal-hero">
          <span className="team-portal-kicker">{t("portal.kicker")}</span>
          <h1>{t("page.emptyTitle")}</h1>
          <p className="team-portal-lead">{t("page.emptyDescription")}</p>
          <div className="team-portal-dock" aria-label={t("portal.supportedAgents")}>
            {PORTAL_AGENTS.map((agent) => (
              <span key={agent.id} className="team-portal-chip">
                {agent.id === "gemini" ? (
                  <GeminiStarIcon size={18} />
                ) : (
                  <AgentBaseIcon id={agent.id} size={18} />
                )}
                <span>{agent.label}</span>
              </span>
            ))}
          </div>
          <div className="team-portal-trust">
            <div className="team-portal-trust-card">
              <strong>{t("portal.trust1Title")}</strong>
              <small>{t("portal.trust1Desc")}</small>
            </div>
            <div className="team-portal-trust-card">
              <strong>{t("portal.trust2Title")}</strong>
              <small>{t("portal.trust2Desc")}</small>
            </div>
            <div className="team-portal-trust-card">
              <strong>{t("portal.trust3Title")}</strong>
              <small>{t("portal.trust3Desc")}</small>
            </div>
          </div>
        </div>

        <div className="team-portal-card">
          <span className="team-portal-kicker">{t("portal.accessEyebrow")}</span>
          <h2>{t("page.emptyHeading")}</h2>
          <p>{t("portal.cardNote")}</p>
          <div className="team-portal-actions">
            <button type="button" className="team-portal-primary" onClick={onCreate}>
              {t("page.createRoom")}
            </button>
            <button type="button" className="team-portal-secondary" onClick={onJoin}>
              {t("page.haveInvite")}
            </button>
          </div>
          {onAuthenticated && (
            <TeamAccountAuthForm key={invite} invite={invite} onAuthenticated={onAuthenticated} />
          )}
        </div>
      </div>
    </section>
  );
}

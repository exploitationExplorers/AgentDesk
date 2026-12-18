import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { draw, seat, nodeColor } from "./command/orbit-painter";
import { TeamAgentIcon } from "./command/TeamAgentIcon";
import type { TeamMember, TeamTask, TeamSurfaceCheck } from "@agentdesk/shared";
import { teamRole } from "@agentdesk/shared";
import { isTeamWorkerOnline } from "./team-task-display";

export function TeamCommandOrbit({
  members,
  paused,
  checks,
  phase,
  tasks,
  onOpen,
}: {
  members: TeamMember[];
  paused: boolean;
  checks: TeamSurfaceCheck[];
  phase: string;
  tasks: TeamTask[];
  onOpen: (memberId?: string) => void;
}) {
  const { t } = useTranslation("team");
  const canvas = useRef<HTMLCanvasElement>(null);
  const elapsed = useRef(0);
  const [page, setPage] = useState(0);
  const paired = members.filter((member) => member.connectedAt);
  const pages = Math.ceil(paired.length / 6);
  const current = Math.min(page, Math.max(0, pages - 1));
  const seats = paired.slice(current * 6, current * 6 + 6);
  const status = seats
    .map((member) => {
      const task = tasks.find((item) => item.assigneeId === member.id && item.status === "running");
      const check = checks.find(
        (item) =>
          item.memberId === member.id &&
          item.connectedAt === member.connectedAt &&
          !item.superseded,
      );
      if (check?.result) return check.result.matches ? "4" : "3";
      if (!isTeamWorkerOnline(member)) return "0";
      return task || (check && Date.parse(check.expiresAt) > Date.now()) ? "2" : "1";
    })
    .join("");
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0,
      visible = false,
      last = 0;
    const paint = (now: number) => {
      if (now - last >= 1000 / 65 || !last) {
        if (last) elapsed.current += (now - last) / 1000;
        draw(context, element.clientWidth, element.clientHeight, status, elapsed.current);
        last = now;
      }
      if (!paused && visible && !document.hidden && !reduced.matches)
        frame = requestAnimationFrame(paint);
    };
    const restart = () => {
      cancelAnimationFrame(frame);
      const scale = Math.min(2, devicePixelRatio);
      element.width = element.clientWidth * scale;
      element.height = element.clientHeight * scale;
      context.setTransform(scale, 0, 0, scale, 0, 0);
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
  }, [paused, status]);
  return (
    <div className={`board ${seats.length > 4 ? "dense" : ""}`}>
      {pages > 1 && (
        <button
          className="absolute top-0 left-3 z-20 text-xs"
          onClick={() => setPage((current + 1) % pages)}
        >
          {t("access.page", { page: current + 1, count: pages })}
        </button>
      )}
      <canvas className="orb-canvas" ref={canvas} aria-hidden="true" />
      <button aria-label={t("access.orbit")} onClick={() => onOpen()} className="core-hit" />
      <div className="core-label">
        <strong>{t("console.brain")}</strong>
        <small>{phase}</small>
      </div>
      {seats.map((member, index) => {
        const position = seat(index, seats.length),
          state = status[index];
        const executor = member.executor ?? member.name;
        const surface = member.mount?.surface ?? "code";
        const skill = member.mount?.skill;
        const active = state === "2",
          blocked = state === "3";
        return (
          <button
            type="button"
            key={member.id}
            className={`agent-node ${active ? "active" : blocked ? "blocked" : ""}`}
            style={{ left: `${position.x}%`, top: `${position.y}%` }}
            onMouseMove={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              event.currentTarget.style.setProperty("--mx", `${event.clientX - rect.left}px`);
              event.currentTarget.style.setProperty("--my", `${event.clientY - rect.top}px`);
            }}
            onClick={() => onOpen(member.id)}
          >
            <div className="node-top">
              <div className="node-icon">
                <TeamAgentIcon
                  executor={member.executor}
                  fallback={member.name}
                  size={20}
                  color={nodeColor(index)}
                />
              </div>
              <div className="node-title">
                <b>{executor}</b>
                <span>
                  {member.name} · {t(`access.roles.${teamRole(member)}`)} ·{" "}
                  {t(`console.surface.${surface}`)}
                </span>
              </div>
              <i
                className={`dot ${active ? "violet" : blocked ? "rose" : ""}`}
                style={{ opacity: state === "0" ? 0.22 : 1 }}
              />
            </div>
            <div className="node-meta">
              <span className={`surface-badge surface-${surface}`}>
                {t(`console.surface.${surface}`)}
              </span>
              <span
                style={{
                  color: blocked
                    ? "var(--rose)"
                    : active
                      ? "var(--violet)"
                      : state === "4"
                        ? "var(--mint)"
                        : "var(--soft)",
                }}
              >
                {active && (
                  <span className="bars">
                    <i />
                    <i />
                    <i />
                  </span>
                )}{" "}
                {t(
                  state === "4"
                    ? "console.checked"
                    : blocked
                      ? "access.mismatch"
                      : active
                        ? "taskCard.status.running"
                        : state === "0"
                          ? "member.offline"
                          : "console.ready",
                )}
              </span>
            </div>
            <div className="skill-row">
              <span className="skill-code">
                {skill ? `SKILL.md · v${skill.version}` : t("access.noSkill")}
              </span>
              <span className="skill-action">{t("console.view")} ↗</span>
            </div>
          </button>
        );
      })}
    </div>
  );
}

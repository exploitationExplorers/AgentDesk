import { useMemo, useState } from "react";
import { Bot, GitBranch, UserRound } from "lucide-react";
import type { TeamDetail, TeamMember, TeamTask } from "@agentdesk/shared";
import claude from "../session-hub/assets/claude-desktop.png";
import codex from "../session-hub/assets/codex.png";
import cursor from "../session-hub/assets/cursor.png";
import { isTeamWorkerOnline, teamTaskStatus } from "./team-task-display";
import { TeamExecutionPanel } from "./TeamExecutionPanel";
import "./team-collaboration-map.css";

const priority: Record<TeamTask["status"], number> = {
  running: 0,
  blocked: 1,
  submitted: 2,
  queued: 3,
  approved: 4,
  cancelled: 5,
};

function status(task: TeamTask) {
  return task.status === "queued" && task.executionRequestedAt
    ? "等待本机"
    : teamTaskStatus[task.status];
}

function MemberIcon({ member }: { member: TeamMember }) {
  const label = member.executor?.toLowerCase() ?? "";
  const source = Object.entries({ codex, claude, cursor }).find(([name]) =>
    label.includes(name),
  )?.[1];
  if (source) return <img src={source} alt="" width={30} height={30} />;
  return member.connectedAt ? <Bot size={26} /> : <UserRound size={26} />;
}

function presence(member: TeamMember) {
  if (member.revoked) return "权限已撤销";
  if (!member.connectedAt) return "尚未配对";
  return isTeamWorkerOnline(member) ? "在线" : "离线";
}

export function TeamCollaborationMap({ detail, token }: { detail: TeamDetail; token: string }) {
  const [selectedId, setSelectedId] = useState(detail.me.id);
  const selected = detail.members.find((member) => member.id === selectedId) ?? detail.members[0];
  const { byMember, byId } = useMemo(() => {
    const byMember = new Map<string, TeamTask[]>();
    const byId = new Map<string, TeamTask>();
    for (const task of detail.tasks) {
      const group = byMember.get(task.assigneeId) ?? [];
      group.push(task);
      byMember.set(task.assigneeId, group);
      byId.set(task.id, task);
    }
    for (const group of byMember.values())
      group.sort(
        (a, b) => priority[a.status] - priority[b.status] || b.updatedAt.localeCompare(a.updatedAt),
      );
    return { byMember, byId };
  }, [detail.tasks]);
  const tasks = selected ? (byMember.get(selected.id) ?? []) : [];
  return (
    <section className="team-map" aria-label="成员协作图">
      <header>
        <GitBranch size={19} aria-hidden="true" />
        <h2>项目协作图</h2>
        <small>
          {detail.members.length} 位成员 · {detail.tasks.length} 项任务
        </small>
      </header>
      <div className="team-map-seats">
        {detail.members.map((member) => {
          const current = byMember.get(member.id)?.[0];
          return (
            <button
              type="button"
              className="team-map-seat"
              key={member.id}
              aria-pressed={member.id === selected?.id}
              onClick={() => setSelectedId(member.id)}
            >
              <span className="team-map-identity">
                <span className="team-map-icon" aria-hidden="true">
                  <MemberIcon member={member} />
                </span>
                <span>
                  <strong>{member.name}</strong>
                  <small>
                    {member.role === "owner" ? "负责人" : "成员"} ·{" "}
                    {member.executor || "未指定执行器"}
                  </small>
                </span>
              </span>
              <span className="team-map-assignment">
                <small>
                  {presence(member)}
                  {current && ` · ${status(current)}`}
                </small>
                <b>{current?.title ?? "暂无分配任务"}</b>
              </span>
            </button>
          );
        })}
      </div>
      {selected && (
        <section aria-label={`${selected.name}的任务`} className="team-map-detail">
          <header>
            <h3>{selected.name}的任务</h3>
            <small>{tasks.length} 项</small>
          </header>
          {tasks.length === 0 && <p className="team-muted">尚无分配给该成员的任务。</p>}
          {tasks.map((task) => (
            <article key={task.id}>
              <small>{status(task)}</small>
              <h4>{task.title}</h4>
              <p>{task.progress || task.instructions}</p>
              {task.dependsOn.map((id) => {
                const upstream = byId.get(id);
                const owner =
                  upstream && detail.members.find((member) => member.id === upstream.assigneeId);
                return (
                  <button
                    type="button"
                    key={id}
                    disabled={!owner}
                    onClick={() => owner && setSelectedId(owner.id)}
                  >
                    <GitBranch size={13} /> 前置任务：{upstream?.title ?? "不可用"}
                    {owner && ` · ${owner.name}`} {upstream && `（${status(upstream)}）`}
                  </button>
                );
              })}
              <TeamExecutionPanel
                task={task}
                token={token}
                online={isTeamWorkerOnline(selected)}
                initiallyOpen={false}
              />
            </article>
          ))}
        </section>
      )}
    </section>
  );
}

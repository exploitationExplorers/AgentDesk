import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  approvedTeamSkills,
  ProjectKnowledgeEntry,
  TeamSurface,
  teamCan,
  teamRole,
  type TeamMount,
} from "@agentdesk/shared";
import { TeamModal } from "./TeamModal";
import { useAccessChange, type TeamAccessProps } from "./TeamAccessPanel";
import { teamRequest } from "./team-api";
import { isTeamWorkerOnline } from "./team-task-display";

export function TeamAgentMounts(
  props: TeamAccessProps & { selected: string; close: () => void; connect: () => void },
) {
  const { t } = useTranslation("team");
  const { team, token, selected, close, connect } = props;
  const { save, busy, error } = useAccessChange(props);
  const owner = team.me.role === "owner";
  const entries = useQuery({
    queryKey: ["team", team.room.id, team.me.id, "knowledge"],
    enabled: owner,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) =>
      ProjectKnowledgeEntry.array()
        .parse(await teamRequest<unknown>("/knowledge", token, undefined, signal))
        .filter((entry) => entry.projectId === team.room.id),
  });
  const skills = approvedTeamSkills(entries.data ?? []);
  const paired = team.members
    .filter((member) => !member.revoked && member.connectedAt)
    .sort((left, right) => Number(right.id === selected) - Number(left.id === selected));
  return (
    <TeamModal title={t("access.manage")} close={close}>
      <div className="space-y-3 text-sm">
        <p className="text-xs leading-5 text-muted">
          {t(owner ? "access.mountHelp" : "access.readOnly")}
        </p>
        {(error || entries.isError) && (
          <p className="text-danger" role="alert">
            {error ?? t("access.failed")}
          </p>
        )}
        <div className="max-h-[52vh] space-y-2 overflow-y-auto">
          {paired.map((member) => {
            const connectedAt = member.connectedAt!;
            const mount: TeamMount = member.mount ?? { active: true, surface: "code" };
            const update = (next: TeamMount) =>
              save({
                kind: "mount",
                memberId: member.id,
                connectedAt,
                revision: team.room.access?.revision ?? 0,
                mount: next,
              });
            const capability = mount.surface === "code" ? "runner" : mount.surface;
            const needsGrant = !teamCan(team.room, member, capability);
            const pin = mount.skill;
            const current = skills.find(
              (skill) => skill.entryId === pin?.entryId && skill.version === pin.version,
            );
            return (
              <section
                key={member.id}
                className="space-y-2 rounded-xl border border-border bg-surface-2 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <b className="block truncate">
                      {member.executor} · {member.name}
                    </b>
                    <span className="text-xs text-muted">
                      {t(`access.roles.${teamRole(member)}`)} ·{" "}
                      {t(isTeamWorkerOnline(member) ? "member.online" : "member.offline")}
                    </span>
                  </div>
                  <button
                    className="cc-outline-button"
                    disabled={!owner || busy}
                    onClick={() => update({ ...mount, active: !mount.active })}
                  >
                    {t(mount.active ? "access.detach" : "access.attach")}
                  </button>
                </div>
                <div className="flex gap-2">
                  <select
                    className="rounded-md border border-border bg-surface p-2 text-xs"
                    aria-label={t("access.surface", { name: member.name })}
                    disabled={!owner || busy}
                    value={mount.surface}
                    onChange={(event) =>
                      update({ ...mount, surface: TeamSurface.parse(event.currentTarget.value) })
                    }
                  >
                    {TeamSurface.options.map((surface) => (
                      <option value={surface} key={surface}>
                        {t(`access.surfaces.${surface}`)}
                      </option>
                    ))}
                  </select>
                  <select
                    className="min-w-0 flex-1 rounded-md border border-border bg-surface p-2 text-xs"
                    aria-label={t("access.skill", { name: member.name })}
                    disabled={!owner || busy || entries.isPending}
                    value={current?.entryId ?? (pin ? "expired" : "")}
                    onChange={(event) => {
                      const skill = skills.find(
                        (item) => item.entryId === event.currentTarget.value,
                      );
                      update({
                        ...mount,
                        skill: skill
                          ? { entryId: skill.entryId, version: skill.version }
                          : undefined,
                      });
                    }}
                  >
                    <option value="">{t("access.noSkill")}</option>
                    {pin && !current && (
                      <option disabled value="expired">
                        {owner ? t("access.expired") : "SKILL.md"} ·{" "}
                        {t("knowledge.version", { version: pin.version })}
                      </option>
                    )}
                    {skills.map((skill) => (
                      <option key={skill.entryId} value={skill.entryId}>
                        {skill.title} · {t("knowledge.version", { version: skill.version })}
                      </option>
                    ))}
                  </select>
                </div>
                {mount.active && needsGrant && (
                  <p className="text-xs text-danger">{t("access.surfaceDenied")}</p>
                )}
                {mount.active && !needsGrant && mount.surface !== "code" && !pin && (
                  <p className="text-xs text-muted">{t("access.observerSkill")}</p>
                )}
                {member.workerCapabilities && (
                  <p className="truncate text-xs text-muted">
                    {[
                      member.workerCapabilities.executorKind,
                      ...member.workerCapabilities.tools,
                    ].join(" · ")}
                  </p>
                )}
              </section>
            );
          })}
          {!paired.length && (
            <p className="rounded-lg border border-dashed border-border p-4 text-muted">
              {t("access.empty")}
            </p>
          )}
        </div>
        <button className="cc-primary" onClick={connect}>
          {t("page.connectAgent")}
        </button>
      </div>
    </TeamModal>
  );
}

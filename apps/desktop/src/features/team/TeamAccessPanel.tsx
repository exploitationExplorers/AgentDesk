import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ShieldCheck, Orbit } from "lucide-react";
import {
  TeamBusinessRole,
  TeamCapability,
  positiveTeamGrant,
  teamGrant,
  teamRole,
  type TeamAccessChange,
  type TeamDetail,
} from "@agentdesk/shared";
import { teamRequest, TeamHttpError } from "./team-api";
import { TeamMemberProvisionPanel } from "./access/TeamMemberProvisionPanel";
import { TeamPlannerSetupCard } from "./onboarding/TeamPlannerSetupCard";

export interface TeamAccessProps {
  team: TeamDetail;
  token: string;
  refreshed: () => Promise<unknown>;
}
export function useAccessChange({ token, refreshed }: TeamAccessProps) {
  const { t } = useTranslation("team");
  const change = useMutation({
    mutationFn: (input: TeamAccessChange) => teamRequest("/access", token, input),
    onSettled: async () => {
      await refreshed();
    },
  });
  const error =
    change.error instanceof TeamHttpError && change.error.status === 409
      ? t("access.conflict")
      : t("access.failed");
  return { save: change.mutate, busy: change.isPending, error: change.isError ? error : undefined };
}
const tones = {
  allow: "border-emerald-300/20 bg-emerald-300/10 text-emerald-300",
  review: "border-amber-300/20 bg-amber-300/10 text-amber-200",
  deny: "border-white/10 bg-white/5 text-slate-400",
};
export function TeamAccessPanel(
  props: TeamAccessProps & { openAgents: () => void; openKnowledge: () => void },
) {
  const { team, openAgents, openKnowledge } = props;
  const { t } = useTranslation("team");
  const { save, busy, error } = useAccessChange(props);
  const owner = team.me.role === "owner";
  const revision = team.room.access?.revision ?? 0;
  return (
    <section
      className="min-h-[320px] flex-1 overflow-auto p-5 text-slate-100"
      aria-label={t("page.tabs.access")}
    >
      <div className="mx-auto max-w-6xl space-y-5 rounded-2xl border border-white/10 bg-[#12131e]/90 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-xl font-semibold">
              <ShieldCheck className="text-violet-300" />
              {t("page.tabs.access")}
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              {team.room.name} · {team.me.name} · {t(`access.roles.${teamRole(team.me)}`)} ·{" "}
              {t("knowledge.version", { version: revision })}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            {owner && (
              <button
                onClick={openKnowledge}
                className="rounded-lg border border-white/15 px-3 py-2 hover:bg-white/5"
              >
                {t("access.reviewSkills")}
              </button>
            )}
            <button
              onClick={openAgents}
              className="flex items-center gap-2 rounded-lg bg-violet-200 px-3 py-2 font-semibold text-violet-950"
            >
              <Orbit size={15} />
              {t("access.manage")}
            </button>
          </div>
        </div>
        {error && (
          <p role="alert" className="text-sm text-rose-300">
            {error}
          </p>
        )}
        {owner && (
          <div className="space-y-4">
            <TeamPlannerSetupCard token={props.token} compact />
            <TeamMemberProvisionPanel team={team} token={props.token} refreshed={props.refreshed} />
          </div>
        )}
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(220px,100%),1fr))] gap-2">
          {team.members
            .filter((member) => !member.revoked)
            .map((member) => (
              <div
                key={member.id}
                className="flex min-w-0 items-center gap-3 rounded-xl border border-white/10 bg-white/4 p-3"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-violet-300/15 font-semibold text-violet-200">
                  {member.name.slice(0, 1)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{member.name}</p>
                  <p className="truncate text-xs text-slate-400">
                    {member.executor || t("member.offline")}
                  </p>
                </div>
                {member.role === "owner" || !owner ? (
                  <span className="text-xs text-violet-200">
                    {t(`access.roles.${teamRole(member)}`)}
                  </span>
                ) : (
                  <select
                    className="rounded-lg border border-white/15 bg-[#191a25] p-2 text-xs"
                    aria-label={t("access.assign", { name: member.name })}
                    value={teamRole(member)}
                    disabled={busy}
                    onChange={(event) =>
                      save({
                        kind: "role",
                        revision,
                        memberId: member.id,
                        role: TeamBusinessRole.parse(event.currentTarget.value),
                      })
                    }
                  >
                    {TeamBusinessRole.options.map((role) => (
                      <option key={role} value={role}>
                        {t(`access.roles.${role}`)}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            ))}
        </div>
        <div className="overflow-x-auto rounded-2xl border border-white/10 bg-[#12131e]">
          <table className="w-full whitespace-nowrap text-center text-xs">
            <thead className="bg-white/4 text-slate-300">
              <tr>
                <th className="p-4 text-left">{t("access.scope")}</th>
                {TeamBusinessRole.options.map((role) => (
                  <th className="px-3" key={role}>
                    {t(`access.roles.${role}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {TeamCapability.options.map((capability) => (
                <tr className="border-t border-white/8" key={capability}>
                  <th scope="row" className="p-4 text-left font-medium">
                    {t(`access.actions.${capability}`)}
                  </th>
                  {TeamBusinessRole.options.map((role) => {
                    const grant = teamGrant(team.room, role, capability);
                    return (
                      <td key={role} className="px-3 py-2">
                        <button
                          disabled={!owner || busy}
                          className={`min-w-20 rounded-lg border px-3 py-1.5 transition enabled:hover:brightness-150 ${tones[grant]}`}
                          aria-label={`${t(`access.roles.${role}`)} · ${t(`access.actions.${capability}`)} · ${t(`access.grants.${grant}`)}`}
                          onClick={() =>
                            save({
                              kind: "grant",
                              revision,
                              capability,
                              role,
                              grant: grant === "deny" ? positiveTeamGrant(capability) : "deny",
                            })
                          }
                        >
                          {t(`access.grants.${grant}`)}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs leading-5 text-slate-400">
          {t(owner ? "access.help" : "access.readOnly")}
        </p>
      </div>
    </section>
  );
}

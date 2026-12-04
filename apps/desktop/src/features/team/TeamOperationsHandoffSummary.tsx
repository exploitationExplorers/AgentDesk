import type { TeamOperationsHandoff } from "@agentdesk/shared";
import { useTranslation } from "react-i18next";

export function TeamOperationsHandoffSummary({ handoff }: { handoff: TeamOperationsHandoff }) {
  const { t } = useTranslation("team");
  return (
    <dl className="grid gap-2 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap gap-x-2">
        <dt className="text-muted">{t("handoff.interfaceVersion")}</dt>
        <dd>{handoff.interfaceVersion}</dd>
      </div>
      <div className="flex flex-wrap gap-x-2">
        <dt className="text-muted">{t("handoff.environment")}</dt>
        <dd>{t("handoff.test")}</dd>
      </div>
      <div>
        <dt className="text-muted">{t("handoff.requirements")}</dt>
        <dd className="whitespace-pre-wrap">{handoff.instructions}</dd>
      </div>
    </dl>
  );
}

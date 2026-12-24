import { useId, useState } from "react";
import { Terminal } from "lucide-react";
import { useTranslation } from "react-i18next";
import { isTeamHost } from "./team-api";
import { CopyValue } from "./TeamCopyValue";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type LocalDiffProvider = "codex-local" | "antigravity";

export type TeamDiffReviewCommandProps = {
  requestId: string;
};

export function TeamDiffReviewCommand({ requestId }: TeamDiffReviewCommandProps) {
  const { t } = useTranslation("team");
  const providerSelectId = useId();
  const [provider, setProvider] = useState<LocalDiffProvider>("codex-local");

  const validUuid = UUID_PATTERN.test(requestId);
  // Only interpolate a validated UUID and allowlisted provider token.
  const providerToken: LocalDiffProvider =
    provider === "antigravity" ? "antigravity" : "codex-local";
  const commandPrefix = isTeamHost() ? "agentdesk-team" : "agentdesk team";
  const command = validUuid
    ? `${commandPrefix} review-diff ${requestId} ${providerToken} --repo "/path/to/repo" --data-dir "/path/to/connection"`
    : null;

  return (
    <details
      className="mt-2 rounded-lg border border-border/70 bg-muted/5 px-2.5 py-1.5 text-xs"
      data-testid="team-diff-review-command"
    >
      <summary className="flex cursor-pointer select-none items-center gap-1.5 text-[11px] font-medium text-brand">
        <Terminal size={12} className="shrink-0" aria-hidden="true" />
        <span>{t("opinion.diffCommandSummary")}</span>
      </summary>
      <div className="mt-2 space-y-2">
        <p className="text-[11px] leading-relaxed text-muted">
          {t("opinion.diffCommandInstructions")}
        </p>
        {command ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor={providerSelectId} className="text-[11px] font-medium text-muted">
                {t("opinion.diffProviderLabel")}
              </label>
              <select
                id={providerSelectId}
                className="rounded-full border border-border bg-transparent px-2.5 py-1 text-[11px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                value={providerToken}
                onChange={(event) => {
                  const next = event.currentTarget.value;
                  setProvider(next === "antigravity" ? "antigravity" : "codex-local");
                }}
              >
                <option value="codex-local">{t("opinion.diffProviders.codexLocal")}</option>
                <option value="antigravity">{t("opinion.diffProviders.antigravity")}</option>
              </select>
            </div>
            <pre className="overflow-x-auto rounded-lg border border-border/70 bg-muted/10 px-2.5 py-2 font-mono text-[11px] leading-relaxed select-all">
              <code>{command}</code>
            </pre>
            <div className="flex justify-end">
              <CopyValue key={command} value={command} label={t("opinion.diffCommandCopy")} />
            </div>
          </>
        ) : (
          <p role="alert" className="text-[11px] text-danger">
            {t("opinion.diffCommandInvalidId")}
          </p>
        )}
      </div>
    </details>
  );
}

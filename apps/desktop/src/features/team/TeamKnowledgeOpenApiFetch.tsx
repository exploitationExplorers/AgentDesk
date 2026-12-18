import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Globe, Loader2 } from "lucide-react";
import {
  TeamOpenApiFetchInput,
  TeamOpenApiFetchResult,
  type TeamOpenApiFetchResult as OpenApiFetchResult,
} from "@agentdesk/shared";
import { teamRequest, teamErrorMessage } from "./team-api";

interface Props {
  token: string;
  disabled: boolean;
  onFetched: (result: OpenApiFetchResult) => void;
}

export function TeamKnowledgeOpenApiFetch({ token, disabled, onFetched }: Props) {
  const { t } = useTranslation("team");
  const [url, setUrl] = useState("");
  const fetchMutation = useMutation({
    mutationFn: async (targetUrl: string) =>
      TeamOpenApiFetchResult.parse(
        await teamRequest<unknown>("/knowledge/fetch-openapi", token, { url: targetUrl }),
      ),
    onSuccess: (result) => {
      onFetched(result);
    },
  });

  const parsed = TeamOpenApiFetchInput.safeParse({ url });
  const busy = disabled || fetchMutation.isPending;

  return (
    <div className="space-y-2 rounded-xl border border-border bg-surface-2/60 p-3">
      <div className="flex items-center gap-2 text-xs font-medium text-fg">
        <Globe size={14} className="text-accent" />
        <span>{t("knowledge.openApiUrlTitle")}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <input
          type="url"
          aria-label={t("knowledge.openApiUrlTitle")}
          placeholder={t("knowledge.openApiUrlPlaceholder")}
          disabled={busy}
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs text-fg"
        />
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-medium text-fg hover:bg-surface-2 disabled:opacity-50"
          disabled={busy || !parsed.success}
          onClick={() => {
            if (parsed.success) fetchMutation.mutate(parsed.data.url);
          }}
        >
          {fetchMutation.isPending && <Loader2 size={13} className="animate-spin" />}
          {t("knowledge.openApiUrlFetch")}
        </button>
      </div>
      <p className="text-[11px] text-muted">{t("knowledge.openApiUrlHint")}</p>
      {fetchMutation.error && (
        <p role="alert" className="text-xs text-danger">
          {teamErrorMessage(fetchMutation.error, t("knowledge.openApiUrlError"))}
        </p>
      )}
    </div>
  );
}

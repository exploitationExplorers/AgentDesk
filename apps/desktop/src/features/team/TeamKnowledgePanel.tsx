import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  teamExperienceSourcePrefix,
  ProjectKnowledgeEntry,
  ProjectKnowledgeInput,
  summarizeOpenApiDocument,
  type OpenApiSummaryResult,
} from "@agentdesk/shared";
import { BookOpen, CheckCircle2 } from "lucide-react";
import { teamRequest, teamErrorMessage } from "./team-api";
import { TeamExperienceReview } from "./TeamExperienceReview";
import { TeamMemoryGraph } from "./TeamMemoryGraph";
import { TeamMemoryLookup } from "./TeamMemoryLookup";
import { TeamKnowledgeOpenApiFetch } from "./TeamKnowledgeOpenApiFetch";

interface KnowledgeProps {
  initialDraft?: ProjectKnowledgeInput;
  experienceTaskId?: string;
  canApprove: boolean;
  roomId: string;
  memberId: string;
  token: string;
}
const blank = { title: "", source: "", content: "" };

export function TeamKnowledgePanel({
  canApprove,
  roomId,
  memberId,
  token,
  initialDraft,
  experienceTaskId,
}: KnowledgeProps) {
  const { t } = useTranslation("team");
  const client = useQueryClient();
  const queryKey = ["team", roomId, memberId, "knowledge"];
  const [draft, setDraft] = useState<ProjectKnowledgeInput>(initialDraft ?? blank);
  const [editing, setEditing] = useState<{ id: string; version: number; fixedSource: boolean }>();
  const [reading, setReading] = useState(false);
  const [fileError, setFileError] = useState(false);
  const [openApiSummary, setOpenApiSummary] = useState<OpenApiSummaryResult>();
  const input = useRef<HTMLInputElement>(null);
  const list = useQuery({
    queryKey,
    retry: false,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      const entries = ProjectKnowledgeEntry.array().parse(
        await teamRequest<unknown>("/knowledge", token, undefined, signal),
      );
      return entries.filter((entry) => entry.projectId === roomId);
    },
  });
  function reset() {
    setDraft(blank);
    setEditing(undefined);
    setFileError(false);
    setOpenApiSummary(undefined);
  }
  const change = useMutation({
    mutationFn: async ({ path, body }: { path: string; body: object }) =>
      ProjectKnowledgeEntry.parse(await teamRequest<unknown>(path, token, body)),
    onSuccess: (_, request) => {
      if (!request.path.endsWith("/approve")) reset();
    },
    onSettled: () => client.invalidateQueries({ queryKey }),
  });
  async function importFile(file: File) {
    setReading(true);
    setFileError(false);
    setOpenApiSummary(undefined);
    try {
      const isJson = /\.json$/i.test(file.name);
      const maxBytes = isJson ? 10_000_000 : 240_000;
      if (file.size > maxBytes || !/\.(md|txt|json)$/i.test(file.name)) throw new Error();
      const rawText = await file.text();
      if (!rawText.trim() || rawText.includes("\0")) throw new Error();
      let content = rawText;
      let parsedTitle: string | undefined;
      if (isJson) {
        const parsedJson: unknown = JSON.parse(rawText);
        const summary = summarizeOpenApiDocument(parsedJson);
        if (summary) {
          setOpenApiSummary(summary);
          content = summary.markdown;
          parsedTitle = `${summary.apiTitle} (${summary.apiVersion})`;
        }
      }
      if (content.length > 60000) throw new Error();
      setDraft((previous) => ({
        title: previous.title || (parsedTitle ?? file.name).slice(0, 200),
        source: previous.source || file.name,
        content,
      }));
    } catch {
      setFileError(true);
    } finally {
      setReading(false);
    }
  }
  const busy = reading || change.isPending;
  const error = list.error ?? change.error;
  return (
    <section
      className="grid min-h-0 flex-1 content-start gap-5 overflow-auto p-4 text-fg lg:grid-cols-2"
      aria-label={t("knowledge.title")}
    >
      <TeamMemoryLookup key={`${roomId}:${memberId}`} roomId={roomId} token={token} />
      <TeamMemoryGraph
        key={`memory-graph:${roomId}:${memberId}`}
        roomId={roomId}
        memberId={memberId}
        token={token}
      />
      {canApprove && (
        <TeamExperienceReview
          initialTaskId={experienceTaskId}
          key={`experience:${roomId}:${memberId}`}
          roomId={roomId}
          memberId={memberId}
          token={token}
        />
      )}
      <form
        className="cc-modal-form"
        onSubmit={(event) => {
          event.preventDefault();
          const result = ProjectKnowledgeInput.safeParse(draft);
          if (!result.success || busy) return;
          change.mutate(
            editing
              ? {
                  path: `/knowledge/${editing.id}/revisions`,
                  body: { ...result.data, expectedVersion: editing.version },
                }
              : { path: "/knowledge", body: result.data },
          );
        }}
      >
        <h2 className="flex items-center gap-2 font-semibold">
          <BookOpen size={18} />
          {t("knowledge.title")}
        </h2>
        <p className="text-xs leading-5 text-muted">{t("knowledge.note")}</p>
        {initialDraft && draft.source === initialDraft.source && !editing && (
          <p role="status" className="text-xs text-brand">
            {t("conversation.reviewDraft")}
          </p>
        )}
        <label className="cc-field">
          {t("knowledge.import")}
          <input
            disabled={busy}
            type="file"
            accept=".txt,.md,.json"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void importFile(file);
            }}
          />
        </label>
        <TeamKnowledgeOpenApiFetch
          token={token}
          disabled={busy}
          onFetched={(result) => {
            setFileError(false);
            setOpenApiSummary(result);
            setDraft((previous) => ({
              title: previous.title || `${result.apiTitle} (${result.apiVersion})`.slice(0, 200),
              source: result.resolvedUrl,
              content: result.markdown,
            }));
          }}
        />
        {fileError && (
          <p role="alert" className="text-danger">
            {t("knowledge.invalid")}
          </p>
        )}
        {openApiSummary && (
          <div
            role="status"
            className="space-y-1 rounded-lg border border-border bg-surface-2 p-3 text-xs"
          >
            <p className="font-medium text-fg">
              {t("knowledge.openApiParsed", {
                spec: openApiSummary.specVersion,
                title: openApiSummary.apiTitle,
                version: openApiSummary.apiVersion,
                count: openApiSummary.endpointCount,
              })}
            </p>
            <p className="text-muted">{t("knowledge.openApiReadOnlyNote")}</p>
          </div>
        )}
        <label className="cc-field">
          {t("knowledge.name")}
          <input
            ref={input}
            required
            disabled={busy}
            maxLength={200}
            value={draft.title}
            onChange={(event) => setDraft({ ...draft, title: event.target.value })}
          />
        </label>
        <label className="cc-field">
          {t("knowledge.source")}
          <input
            disabled={busy}
            required
            readOnly={editing?.fixedSource}
            maxLength={1000}
            value={draft.source}
            onChange={(event) => setDraft({ ...draft, source: event.target.value })}
          />
        </label>
        <label className="cc-field">
          {t("knowledge.content")}
          <textarea
            rows={6}
            disabled={busy}
            required
            maxLength={60000}
            value={draft.content}
            onChange={(event) => setDraft({ ...draft, content: event.target.value })}
          />
        </label>
        <button
          className="cc-primary"
          disabled={busy || !ProjectKnowledgeInput.safeParse(draft).success}
        >
          {editing ? t("knowledge.revise") : t("knowledge.save")}
        </button>
        {(editing || (initialDraft && draft.source === initialDraft.source)) && (
          <button disabled={busy} type="button" onClick={reset}>
            {t("knowledge.discard")}
          </button>
        )}
        {error && (
          <p className="text-danger" role="alert">
            {teamErrorMessage(error, t("error"))}
          </p>
        )}
      </form>
      <div className="min-w-0 space-y-3">
        {list.isPending && <p role="status">{t("knowledge.loading")}</p>}
        {list.data?.length === 0 && <p className="text-sm text-muted">{t("knowledge.empty")}</p>}
        {list.data?.map((entry) => {
          const latest = entry.revisions.at(-1)!;
          const approved = entry.approvedVersion === latest.version;
          return (
            <details
              key={`${entry.id}:${latest.version}`}
              className="rounded-xl border border-border bg-surface p-4 text-sm [overflow-wrap:anywhere]"
            >
              <summary className="cursor-pointer font-medium">
                {latest.title} · {t("knowledge.version", { version: latest.version })} ·{" "}
                {approved ? t("knowledge.approved") : t("knowledge.pending")}
              </summary>
              <p className="my-2 text-xs text-muted">{latest.source}</p>
              <p className="max-h-72 overflow-auto whitespace-pre-wrap">{latest.content}</p>
              <div className="mt-4 flex flex-wrap gap-3">
                {canApprove && !approved && (
                  <button
                    className="cc-primary"
                    disabled={busy}
                    onClick={() =>
                      change.mutate({
                        path: `/knowledge/${entry.id}/approve`,
                        body: {
                          version: latest.version,
                          expectedLatestVersion: latest.version,
                          expectedReviewCount: entry.reviews.length,
                        },
                      })
                    }
                  >
                    <CheckCircle2 size={15} />
                    {t("knowledge.approve")}
                  </button>
                )}
                <button
                  className="cc-outline-button"
                  disabled={busy || !!draft.content || !!draft.title || !!draft.source}
                  onClick={() => {
                    setEditing({
                      id: entry.id,
                      version: latest.version,
                      fixedSource: latest.source.startsWith(teamExperienceSourcePrefix),
                    });
                    setDraft({
                      title: latest.title,
                      source: latest.source,
                      content: latest.content,
                    });
                    input.current?.focus();
                  }}
                >
                  {t("knowledge.edit")}
                </button>
              </div>
            </details>
          );
        })}
      </div>
    </section>
  );
}

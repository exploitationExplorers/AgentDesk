import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { RadarTopic, type RadarCommit } from "@agentdesk/shared";
import { Button, Dialog, Input, Label, Select, Textarea } from "@agentdesk/ui";
import { useUi } from "../../stores/ui";
import { conversationDraftScope, useChatDrafts } from "../chat/drafts";

export interface StudySource {
  repo: string;
  commit?: RadarCommit;
  topic?: RadarTopic | null;
}

export function StudyDraft({ source, close }: { source: StudySource; close: () => void }) {
  const { t } = useTranslation("radar");
  const navigate = useNavigate();
  const [topic, choose] = useState<RadarTopic>(source.topic ?? "worktree");
  const [focus, setFocus] = useState("");
  const occupied = useChatDrafts((state) => Boolean(state.drafts[conversationDraftScope()]?.text));
  // Never copy upstream prose or model output into a tool-capable conversation.
  const url =
    "https://github.com/" + source.repo + (source.commit ? "/commit/" + source.commit.sha : "");
  const message = [
    t("study.goal", { topic: t(`topic.${topic}`) }),
    t("study.source", { url }),
    focus.trim() && t("study.focusLine", { focus: focus.trim() }),
    t(`outline.${topic}`),
    t("study.constraints"),
  ]
    .filter(Boolean)
    .join("\n\n");
  function prefill() {
    if (occupied) return;
    useUi.getState().setChatPrefill({ agent: "research", message });
    void navigate({ to: "/", search: {} });
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={t("study.title")}
      description={t("study.description")}
      closeLabel={t("close")}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            {t("close")}
          </Button>
          <Button variant="primary" disabled={occupied} onClick={prefill}>
            {t("study.prefill")}
          </Button>
        </>
      }
    >
      <Label htmlFor="radar-topic">{t("study.topic")}</Label>
      <Select
        id="radar-topic"
        value={topic}
        onChange={(e) => choose(RadarTopic.parse(e.target.value))}
      >
        {RadarTopic.options.map((key) => (
          <option key={key} value={key}>
            {t(`topic.${key}`)}
          </option>
        ))}
      </Select>
      <Label className="mt-4" htmlFor="radar-focus">
        {t("study.focus")}
      </Label>
      <Input
        id="radar-focus"
        value={focus}
        maxLength={300}
        onChange={(e) => setFocus(e.target.value)}
        placeholder={t("study.example")}
      />
      <Label className="mt-4" htmlFor="radar-preview">
        {t("study.preview")}
      </Label>
      <Textarea readOnly id="radar-preview" rows={9} value={message} />
      {occupied && (
        <p role="alert" className="mt-2 text-sm text-warning">
          {t("study.occupied")}
        </p>
      )}
    </Dialog>
  );
}

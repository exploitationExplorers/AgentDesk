import { useMutation } from "@tanstack/react-query";
import { TeamSession } from "@agentdesk/shared";
import { useState } from "react";
import { teamErrorMessage, teamRequest } from "./team-api";
import { useTranslation } from "react-i18next";

export function TeamJoinForm({
  invite,
  onJoined,
}: {
  invite?: string;
  onJoined: (session: TeamSession) => Promise<void>;
}) {
  const [code, setCode] = useState(invite ?? "");
  const [name, setName] = useState("");
  const join = useMutation({
    mutationFn: async () =>
      TeamSession.parse(await teamRequest<unknown>("/join", undefined, { code, name })),
    onSuccess: onJoined,
  });
  const { t } = useTranslation("team", { keyPrefix: "joinForm" });

  return (
    <form
      className="cc-modal-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (!join.isPending) join.mutate();
      }}
    >
      <label className="cc-field">
        {t("name")}
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          required
          maxLength={80}
        />
      </label>
      <label className="cc-field">
        {t("code")}
        <input
          value={code}
          onChange={(event) => setCode(event.target.value)}
          required
          autoComplete="off"
        />
      </label>
      <p className="cc-modal-note">{t("note")}</p>
      {join.error ? <p role="alert">{teamErrorMessage(join.error, t("error"))}</p> : null}
      <button className="cc-primary" disabled={join.isPending}>
        {t("submit")}
      </button>
    </form>
  );
}

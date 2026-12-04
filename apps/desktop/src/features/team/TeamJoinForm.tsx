import { teamErrorMessage } from "./team-api";
import { useTranslation } from "react-i18next";

type TeamJoinFormProps = {
  name: string;
  code: string;
  busy: boolean;
  error: unknown;
  onNameChange: (value: string) => void;
  onCodeChange: (value: string) => void;
  onSubmit: () => void;
};

export function TeamJoinForm({
  name,
  code,
  busy,
  error,
  onNameChange,
  onCodeChange,
  onSubmit,
}: TeamJoinFormProps) {
  const { t } = useTranslation("team", { keyPrefix: "joinForm" });

  return (
    <form
      className="cc-modal-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <label className="cc-field">
        {t("name")}
        <input
          value={name}
          onChange={(event) => onNameChange(event.target.value)}
          required
          maxLength={80}
        />
      </label>
      <label className="cc-field">
        {t("code")}
        <input
          value={code}
          onChange={(event) => onCodeChange(event.target.value)}
          required
          autoComplete="off"
        />
      </label>
      <p className="cc-modal-note">{t("note")}</p>
      {error ? <p role="alert">{teamErrorMessage(error, t("error"))}</p> : null}
      <button className="cc-primary" disabled={busy}>
        {t("submit")}
      </button>
    </form>
  );
}

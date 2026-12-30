import { useState, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  prepareTeamWork,
  type TeamWorkInput,
  type TeamWorkKind,
  type TeamWorkBoard,
} from "@agentdesk/shared";
import { ListOrdered, Image, FileArchive, Clapperboard, CalendarRange } from "lucide-react";

import { WorkConnectionCheck } from "./WorkDispatch";
import { CueBrandPicker } from "./CueBrandPicker";

const icons = {
  rank: ListOrdered,
  image: Image,
  inspection: FileArchive,
  script: Clapperboard,
  campaign: CalendarRange,
};

export function WorkHint({ kind, board }: { kind: TeamWorkKind; board: TeamWorkBoard }) {
  const { t } = useTranslation("team", { keyPrefix: "work" });
  const note =
    kind === "rank" && board.rank !== "ready"
      ? t(board.rank === "preview" ? "preview" : "rankMissing")
      : kind === "image" && !board.image
        ? t("imageMissing")
        : kind === "inspection" && !board.playbooks.length
          ? t("bookMissing")
          : t(`note.${kind}`);
  return <p className="ops-hint">{note}</p>;
}
export function WorkForm({
  token,
  policy,
  board,
  busy,
  submit,
}: {
  token: string;
  policy: number;
  board: TeamWorkBoard;
  busy: boolean;
  submit: (v: TeamWorkInput) => void;
}) {
  const { t } = useTranslation("team", { keyPrefix: "work" });
  const [kind, setKind] = useState<TeamWorkKind>(board.allowed[0] ?? "script");
  const [browse, setBrowse] = useState(false);
  const [text, edit] = useState("");
  const [extra, change] = useState("");
  const [target, assign] = useState("");
  const [failed, warn] = useState(false);
  const attempt = useRef<TeamWorkInput | undefined>(undefined);
  const content = kind === "script" || kind === "campaign";
  const image = kind === "image";
  const missingTarget = !!target && !board.connections.some((c) => c.id === target);
  function save() {
    const input = prepareTeamWork(kind, text, extra, target, attempt.current, () =>
      crypto.randomUUID(),
    );
    warn(!input);
    if (!input) return;
    attempt.current = input;
    submit(input);
  }
  return (
    <fieldset disabled={busy} className="ops-fields">
      <h3>{t("fresh")}</h3>
      <div role="group" aria-label={t("type")} className="ops-options">
        {board.allowed.map((k) => {
          const Icon = icons[k];
          return (
            <button
              key={k}
              aria-pressed={kind === k}
              onClick={() => {
                if (k === kind) return;
                setBrowse(false);
                setKind(k);
                edit("");
                change("");
                assign("");
                warn(false);
              }}
            >
              <Icon size={16} aria-hidden />
              {t(`kind.${k}`)}
            </button>
          );
        })}
      </div>
      {board.allowed.length < 5 && <p>{t("missing")}</p>}
      <WorkHint kind={kind} board={board} />
      {browse && kind === "rank" && board.rank === "preview" ? (
        <CueBrandPicker
          key={policy}
          board={board}
          token={token}
          hasDraft={!!text}
          close={(instruction) => {
            setBrowse(false);
            if (instruction && !text) {
              edit(instruction);
              warn(false);
            }
          }}
        />
      ) : (
        <>
          {kind === "rank" && board.rank === "preview" && (
            <button type="button" onClick={() => setBrowse(true)}>
              {t("directory.open")}
            </button>
          )}
          <label>
            {t(image ? "id" : kind === "rank" ? "instruction" : "field")}
            <textarea
              value={text}
              rows={image || kind === "rank" ? 2 : 3}
              maxLength={image ? 128 : kind === "rank" ? 200 : 800}
              placeholder={t(`placeholder.${kind}`)}
              onChange={(e) => edit(e.target.value)}
            />
          </label>
          {image && (
            <label>
              {t("url")}
              <input
                type="url"
                maxLength={2000}
                value={extra}
                onChange={(e) => change(e.target.value)}
              />
            </label>
          )}
          {content && (
            <>
              {!!board.connections.length && (
                <label>
                  {t("assign")}
                  <select value={target} onChange={(e) => assign(e.target.value)}>
                    <option value="">{t("manual")}</option>
                    {missingTarget && (
                      <option value={target} disabled>
                        {t("dispatch.expired")}
                      </option>
                    )}
                    {board.connections.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} · {c.id.slice(0, 6)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <WorkConnectionCheck board={board} target={target} reset={() => assign("")} />
              <label>
                {t("draft")}
                <textarea
                  rows={4}
                  value={extra}
                  placeholder={t("optional")}
                  maxLength={3600}
                  onChange={(e) => change(e.target.value)}
                />
              </label>
            </>
          )}
          {failed && (
            <p role="alert" className="ops-failure">
              {t("invalid")}
            </p>
          )}
          <button
            type="button"
            className="ops-solid"
            disabled={missingTarget || !text.trim() || (image && !extra.trim())}
            onClick={save}
          >
            {t("create")}
          </button>
        </>
      )}
    </fieldset>
  );
}

import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ArrowRight, RefreshCw } from "lucide-react";
import { TeamCueBrandCatalog, TeamCueBrandQuery, type TeamWorkBoard } from "@agentdesk/shared";
import { teamRequest } from "../team-api";
import { brandRankError } from "../command/brand-rank-error";
import "./cue-brand-picker.css";

type Props = {
  board: TeamWorkBoard;
  token: string;
  hasDraft: boolean;
  close: (instruction?: string) => void;
};

export function CueBrandPicker({ board, token, hasDraft, close }: Props) {
  const { t, i18n } = useTranslation("team");
  const { roomId, memberId } = board;
  const id = useId();
  const [move, tryMove] = useState<TeamCueBrandQuery["move"]>();
  const [from, choose] = useState<number>();
  const [to, setTo] = useState("");
  const [keyword, filter] = useState("");
  const [attempt, refresh] = useState(0);
  const query = useQuery({
    queryKey: ["team", roomId, memberId, "work-cue-brands", id, move, attempt],
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      const input = TeamCueBrandQuery.parse({ roomId, memberId, move });
      const result = TeamCueBrandCatalog.parse(
        await teamRequest<unknown>("/operations/work/cue-brands", token, input, signal),
      );
      if (
        result.roomId !== roomId ||
        result.memberId !== memberId ||
        result.preview?.from !== move?.from ||
        result.preview?.to !== move?.to ||
        (move && move.snapshot !== result.snapshot)
      )
        throw Error();
      return result;
    },
  });
  const busy = query.isPending || query.isFetching;
  const catalog = !busy && !query.isError ? query.data : undefined;
  const selection = from && catalog ? catalog.items[from - 1] : undefined;
  const target = Number(to);
  const preview = catalog?.preview;
  const current = preview?.from === from && preview?.to === target ? preview : undefined;
  const instruction =
    selection && current
      ? t("work.directory.instruction", { name: selection.name, position: target })
      : "";
  const visible = catalog?.items.filter((row) =>
    row.name
      .normalize("NFKC")
      .toLowerCase()
      .includes(keyword.trim().normalize("NFKC").toLowerCase()),
  );
  const invalid =
    !Number.isInteger(target) ||
    target < 1 ||
    target > (catalog?.items.length ?? 0) ||
    target === from;
  function reload() {
    choose(undefined);
    setTo("");
    filter("");
    tryMove(undefined);
    refresh((n) => n + 1);
  }
  return (
    <div className="ops-directory">
      <div className="ops-toolbar">
        <button type="button" onClick={() => close()}>
          <ArrowLeft size={14} aria-hidden />
          {t("work.directory.back")}
        </button>
        <button type="button" onClick={reload} disabled={busy}>
          <RefreshCw size={14} aria-hidden />
          {t("work.directory.reload")}
        </button>
      </div>
      {busy && <p role="status">{t("work.directory.loading")}</p>}
      {query.isError && (
        <p className="ops-failure" role="alert">
          {t(brandRankError(query.error))}
        </p>
      )}
      {catalog && (
        <>
          <div className="ops-toolbar">
            <strong>{t("work.directory.title", { total: catalog.items.length })}</strong>
            <small>
              {t("work.directory.updated", {
                time: new Date(catalog.readAt).toLocaleTimeString(i18n.language),
              })}
            </small>
          </div>
          {catalog.items.length > 6 && (
            <input
              type="search"
              value={keyword}
              aria-label={t("work.directory.search")}
              placeholder={t("work.directory.search")}
              maxLength={200}
              onChange={(e) => {
                filter(e.target.value);
                choose(undefined);
                setTo("");
              }}
            />
          )}
          <div role="group" aria-label={t("work.directory.pick")} className="ops-cue-list">
            {visible?.map((row) => (
              <button
                type="button"
                key={row.position}
                aria-pressed={row.position === from}
                onClick={() => {
                  if (from !== row.position) {
                    choose(row.position);
                    setTo("");
                  }
                }}
              >
                <span>#{row.position}</span>
                <bdi>{row.name}</bdi>
                <small>{t("work.directory.value", { value: row.sortOrder })}</small>
              </button>
            ))}
            {!visible?.length && <p role="status">{t("work.directory.none")}</p>}
          </div>
          {selection ? (
            <>
              <div className="ops-cue-action">
                <label>
                  {t("work.directory.target", { name: selection.name })}
                  <input
                    type="number"
                    min={1}
                    max={catalog.items.length}
                    step={1}
                    value={to}
                    aria-invalid={!!to && invalid}
                    onChange={(e) => setTo(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="ops-solid"
                  disabled={invalid}
                  onClick={() => {
                    tryMove({ snapshot: catalog.snapshot, from: selection.position, to: target });
                    refresh((n) => n + 1);
                  }}
                >
                  {t("work.directory.calculate")}
                </button>
              </div>
              {to && invalid && (
                <p role="alert" className="ops-failure">
                  {t("brand.position")}
                </p>
              )}
              {current && (
                <div role="status" className="ops-cue-result">
                  <strong>
                    {selection.name} · #{current.from} → #{current.to}
                  </strong>
                  <p>
                    {t("operations.order.valueChange", {
                      field: "sortOrder",
                      before: selection.sortOrder,
                      after: current.afterValue,
                    })}
                  </p>
                  {hasDraft ? (
                    <small>{t("work.directory.preserve")}</small>
                  ) : (
                    <button
                      type="button"
                      disabled={instruction.length > 200}
                      onClick={() => close(instruction)}
                    >
                      {t("work.directory.fill")}
                      <ArrowRight size={14} aria-hidden />
                    </button>
                  )}
                </div>
              )}
            </>
          ) : (
            <p>{t("work.directory.pick")}</p>
          )}
        </>
      )}
    </div>
  );
}

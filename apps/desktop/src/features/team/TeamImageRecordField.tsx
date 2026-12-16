import { TeamImageRecordSearchName, TeamImageRecordSearchResult } from "@agentdesk/shared";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { teamErrorMessage, teamRequest } from "./team-api";

export function TeamImageRecordField({
  roomId,
  memberId,
  token,
  searchByName,
  value,
  disabled,
  onChange,
}: {
  roomId: string;
  memberId: string;
  token: string;
  searchByName: boolean;
  value: string;
  disabled: boolean;
  onChange: (id: string) => void;
}) {
  const { t } = useTranslation("team");
  const [mode, setMode] = useState(value ? "id" : "name");
  const [draft, setDraft] = useState("");
  const [submitted, setSubmitted] = useState("");
  const byName = searchByName && mode === "name";
  const lookup = useQuery({
    queryKey: ["team", roomId, memberId, "image-records", submitted],
    enabled: byName && Boolean(submitted),
    queryFn: async ({ signal }) => {
      const query = new URLSearchParams({ name: submitted });
      const raw = await teamRequest<unknown>(
        `/operations/image-records?${query}`,
        token,
        undefined,
        signal,
      );
      return TeamImageRecordSearchResult.parse(raw);
    },
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const name = TeamImageRecordSearchName.safeParse(draft);
  const items = submitted && lookup.isSuccess && !lookup.isFetching ? lookup.data.items : [];

  function search() {
    if (disabled || lookup.isFetching || !name.success) return;
    onChange("");
    if (submitted === name.data) void lookup.refetch();
    else setSubmitted(name.data);
  }

  return (
    <>
      {searchByName ? (
        <label className="cc-field">
          {t("imageRecords.lookupMethod")}
          <select
            value={mode}
            disabled={disabled}
            onChange={(event) => {
              setMode(event.currentTarget.value);
              setSubmitted("");
              onChange("");
            }}
          >
            <option value="name">{t("imageRecords.searchByName")}</option>
            <option value="id">{t("imageRecords.enterId")}</option>
          </select>
        </label>
      ) : null}
      {byName ? (
        <>
          <label className="cc-field">
            {t("imageRecords.recordName")}
            <input
              type="search"
              maxLength={100}
              value={draft}
              disabled={disabled}
              onChange={(event) => {
                setDraft(event.currentTarget.value);
                setSubmitted("");
                onChange("");
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                search();
              }}
            />
          </label>
          <button
            type="button"
            disabled={disabled || lookup.isFetching || !name.success}
            onClick={search}
          >
            {t("imageRecords.search")}
          </button>
          {lookup.isFetching ? <p role="status">{t("imageRecords.searching")}</p> : null}
          {submitted && lookup.isError && !lookup.isFetching ? (
            <p role="alert">{teamErrorMessage(lookup.error, t("error"))}</p>
          ) : null}
          {submitted && lookup.isSuccess && !lookup.isFetching && !items.length ? (
            <p role="status">{t("imageRecords.notFound")}</p>
          ) : null}
          {items.length ? (
            <label className="cc-field">
              {t("imageRecords.select")}
              <select
                required
                value={value}
                disabled={disabled}
                onChange={(event) => onChange(event.currentTarget.value)}
              >
                <option value="" disabled>
                  {t("imageRecords.selectPlaceholder")}
                </option>
                {items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}（{item.id}）
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </>
      ) : (
        <label className="cc-field">
          {t("imageRecords.recordId")}
          <input
            required
            maxLength={128}
            value={value}
            disabled={disabled}
            onChange={(event) => onChange(event.currentTarget.value)}
          />
        </label>
      )}
    </>
  );
}

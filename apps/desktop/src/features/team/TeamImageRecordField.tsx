import { TeamImageRecordSearchName, TeamImageRecordSearchResult } from "@agentdesk/shared";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { teamRequest } from "./team-api";
import { errorText } from "./team-task-display";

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
  const [mode, setMode] = useState("name");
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
          查找方式
          <select
            value={mode}
            disabled={disabled}
            onChange={(event) => {
              setMode(event.currentTarget.value);
              setSubmitted("");
              onChange("");
            }}
          >
            <option value="name">按名称查询</option>
            <option value="id">输入记录 ID</option>
          </select>
        </label>
      ) : null}
      {byName ? (
        <>
          <label className="cc-field">
            记录名称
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
            查询记录
          </button>
          {lookup.isFetching ? <p role="status">正在查询记录…</p> : null}
          {submitted && lookup.isError && !lookup.isFetching ? (
            <p role="alert">{errorText(lookup.error)}</p>
          ) : null}
          {submitted && lookup.isSuccess && !lookup.isFetching && !items.length ? (
            <p role="status">未找到符合名称的授权记录。</p>
          ) : null}
          {items.length ? (
            <label className="cc-field">
              选择记录（名称和 ID）
              <select
                required
                value={value}
                disabled={disabled}
                onChange={(event) => onChange(event.currentTarget.value)}
              >
                <option value="" disabled>
                  请选择一条记录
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
          记录 ID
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

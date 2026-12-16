import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type {
  AgentBaseId,
  AgentCatalogResponse,
  AgentName,
  CollaborationMember,
  CollaborationSources,
} from "@agentdesk/shared";
import { Button, Dialog, Field, Input, cn } from "@agentdesk/ui";
import { Plus, Settings2 } from "lucide-react";
import { useMemo, useState } from "react";
import { AgentBaseIcon } from "../../components/AgentBaseIcon";
import { http } from "../../lib/http";
import { collaborationApi } from "./collaboration-api";

const SELECT_CLASS =
  "h-9 w-full rounded-xl border border-border bg-surface-2/80 px-3 text-[13px] text-fg outline-none transition-colors focus:border-brand";

const ROLE_PRESET_BY_BASE: Partial<Record<AgentBaseId, { suffix: string; agent: AgentName }>> = {
  codex: { suffix: "核验官", agent: "reviewer" },
  cursor: { suffix: "编码专家", agent: "code" },
  "gemini-cli": { suffix: "调研架构师", agent: "research" },
  antigravity: { suffix: "全栈协同", agent: "orchestrator" },
  "claude-code": { suffix: "架构师", agent: "orchestrator" },
  "deepseek-harness": { suffix: "推理专家", agent: "research" },
  "kimi-code": { suffix: "长文分析", agent: "research" },
};

const POPULAR_BASE_IDS = new Set<AgentBaseId>([
  "codex",
  "cursor",
  "gemini-cli",
  "antigravity",
  "claude-code",
  "deepseek-harness",
  "kimi-code",
]);

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : "操作未完成，请重试。";
}

export function AddCollaborationMember({
  sources,
  onClose,
  onAdded,
}: {
  sources: CollaborationSources;
  onClose: () => void;
  onAdded: (member: CollaborationMember) => void;
}) {
  const client = useQueryClient();
  const available = sources.providers.filter((provider) => provider.available);
  const unavailable = sources.providers.filter((provider) => !provider.available);

  const catalog = useQuery({
    queryKey: ["agents", "catalog"],
    queryFn: () => http.get<AgentCatalogResponse>("/agents/catalog"),
    staleTime: 60_000,
  });

  // Show detected local Agent Bases first, followed by popular presets.
  const baseChoices = useMemo(() => {
    const all = catalog.data?.agents ?? [];
    const installed = all.filter((item) => item.installed);
    const popular = all.filter((item) => !item.installed && POPULAR_BASE_IDS.has(item.id));
    return [...installed, ...popular].slice(0, 8);
  }, [catalog.data]);

  const [selectedBase, setSelectedBase] = useState<AgentBaseId | null>(null);
  const [name, setName] = useState("");
  const [autoNamed, setAutoNamed] = useState(true);
  const [agent, setAgent] = useState<AgentName>(sources.agents[0]?.id ?? "research");
  const [providerId, setProviderId] = useState(available[0]?.id ?? "");
  const provider = available.find((item) => item.id === providerId);
  const [model, setModel] = useState(provider?.defaultModel ?? provider?.models[0] ?? "");

  function pickBase(baseId: AgentBaseId, baseName: string) {
    setSelectedBase(baseId);
    const preset = ROLE_PRESET_BY_BASE[baseId];
    if (preset) {
      setAgent(preset.agent);
    }
    if (autoNamed || !name.trim()) {
      setName(preset ? `${baseName} ${preset.suffix}` : baseName);
      setAutoNamed(true);
    }
    // Auto-select a matching available provider when one is configured.
    const hint = baseId.split("-")[0] ?? baseId;
    const matched = available.find((item) =>
      `${item.id} ${item.name} ${item.defaultModel ?? ""}`.toLowerCase().includes(hint),
    );
    if (matched) {
      setProviderId(matched.id);
      setModel(matched.defaultModel ?? matched.models[0] ?? "");
    }
  }

  const add = useMutation({
    mutationFn: () =>
      collaborationApi.addMember({
        name: name.trim(),
        agent,
        modelSelection: { providerId, model: model.trim() },
      }),
    onSuccess: (member) => {
      void client.invalidateQueries({ queryKey: ["collaboration", "members"] });
      onAdded(member);
      onClose();
    },
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="添加智能体成员"
      description="选择本机已检测的 Agent 底座或常用智能体身份，并绑定底层模型服务，即可拉入任意多 Agent 群聊。"
    >
      {!available.length ? (
        <div className="grid gap-3 rounded-2xl border border-border bg-surface-2/60 p-4">
          <div className="text-[14px] font-semibold text-fg">先连接一个模型 Provider</div>
          <p className="text-[12.5px] leading-5 text-muted">
            群聊成员使用你在 AgentDesk 中配置的模型服务。配置完成后即可协同调研、编码和核验。
          </p>
          {sources.providers.map((item) => (
            <p key={item.id} className="text-[12px] text-subtle">
              {item.name}：{item.unavailableReason ?? "当前不可用"}
            </p>
          ))}
          <div>
            <Button variant="primary" size="sm" asChild onClick={onClose}>
              <Link to="/settings" search={{ tab: "providers" }}>
                前往配置模型
              </Link>
            </Button>
          </div>
        </div>
      ) : (
        <form
          className="grid gap-3.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!add.isPending) add.mutate();
          }}
        >
          {baseChoices.length > 0 ? (
            <div className="grid gap-1.5">
              <div className="flex items-center justify-between text-[12px] font-medium text-fg">
                <span>智能体底座（点选自动填充身份与图标）</span>
                <span className="text-[11px] font-normal text-muted">
                  已检测 {baseChoices.filter((item) => item.installed).length} 个本机 Agent
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {baseChoices.map((item) => {
                  const active = selectedBase === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => pickBase(item.id, item.name)}
                      className={cn(
                        "flex items-center gap-2 rounded-xl border px-2.5 py-2 text-left text-[12px] transition-all",
                        active
                          ? "border-brand bg-brand/12 text-fg shadow-[0_0_0_1px_var(--ad-brand)]"
                          : "border-border bg-surface-2/70 text-fg hover:border-brand/45 hover:bg-surface",
                      )}
                    >
                      <AgentBaseIcon id={item.id} size={18} />
                      <span className="min-w-0 flex-1 truncate font-medium">{item.name}</span>
                      {item.installed ? (
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500"
                          title="本机已安装"
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          <Field label="成员名称" htmlFor="cc-member-name">
            <Input
              id="cc-member-name"
              autoFocus
              maxLength={80}
              required
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setAutoNamed(false);
              }}
              placeholder="例如：Cursor 编码专家 / Gemini 架构师 / Codex 核验官"
            />
          </Field>

          <Field label="Agent 能力" htmlFor="cc-agent-role">
            <select
              id="cc-agent-role"
              className={SELECT_CLASS}
              value={agent}
              onChange={(event) => setAgent(event.target.value as AgentName)}
            >
              {sources.agents.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </Field>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="cc-add-provider" className="text-[12.5px] font-medium text-fg">
                  模型服务
                </label>
                <Link
                  to="/settings"
                  search={{ tab: "providers" }}
                  onClick={onClose}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-brand no-underline hover:underline"
                >
                  <Settings2 className="h-3 w-3" />
                  添加更多 Provider
                </Link>
              </div>
              <select
                id="cc-add-provider"
                className={SELECT_CLASS}
                value={providerId}
                onChange={(event) => {
                  setProviderId(event.target.value);
                  const next = available.find((item) => item.id === event.target.value);
                  setModel(next?.defaultModel ?? next?.models[0] ?? "");
                }}
              >
                {available.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
                {unavailable.map((item) => (
                  <option key={item.id} value={item.id} disabled>
                    {item.name}（{item.unavailableReason ?? "未启用"}）
                  </option>
                ))}
              </select>
            </div>

            <Field label="模型">
              <select
                aria-label="模型"
                required
                className={SELECT_CLASS}
                value={model}
                onChange={(event) => setModel(event.target.value)}
              >
                {provider?.models.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          {available.length === 1 ? (
            <p className="text-[11.5px] leading-4 text-muted">
              当前仅启用了 1 个模型服务（{available[0]?.name}）；如需让 Gemini / Claude / DeepSeek
              使用各自独立的 API，点击上方「添加更多 Provider」即可接入。
            </p>
          ) : null}

          {add.error ? (
            <p className="text-[12px] text-danger" role="alert">
              {formatError(add.error)}
            </p>
          ) : null}

          <div className="mt-1 flex items-center justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              取消
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={add.isPending}
              disabled={!name.trim() || !model.trim() || !providerId}
            >
              <Plus className="h-3.5 w-3.5" />
              添加成员
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

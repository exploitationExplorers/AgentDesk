import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type {
  AgentName,
  CollaborationMember,
  CollaborationRole,
  CollaborationRoom,
  CollaborationSources,
} from "@agentdesk/shared";
import { Badge, Button, Dialog, Field, Input, Textarea, cn } from "@agentdesk/ui";
import { Check, Plus } from "lucide-react";
import { useState } from "react";
import { collaborationApi } from "./collaboration-api";
import { CollaborationAvatar } from "./CollaborationAvatar";

export const collaborationRoleLabels: Record<CollaborationRole, string> = {
  research: "调研资料",
  verify: "核对来源",
  summarize: "形成总结",
};

export function collaborationError(error: unknown): string {
  return error instanceof Error ? error.message : "操作未完成，请重试。";
}

const SELECT_CLASS =
  "h-9 w-full rounded-xl border border-border bg-surface-2/80 px-3 text-[13px] text-fg outline-none transition-colors focus:border-brand";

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
  const [name, setName] = useState("");
  const [agent, setAgent] = useState<AgentName>(sources.agents[0]?.id ?? "research");
  const [providerId, setProviderId] = useState(available[0]?.id ?? "");
  const provider = available.find((item) => item.id === providerId);
  const [model, setModel] = useState(provider?.defaultModel ?? provider?.models[0] ?? "");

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
      description="给它起个名字并选择擅长的 Agent 能力与底层模型，即可拉入任意多 Agent 群聊。"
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
          <Field label="成员名称">
            <Input
              autoFocus
              maxLength={80}
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="例如：Claude Code 架构师 / Codex 测试专员"
            />
          </Field>

          <Field label="Agent 能力">
            <select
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
            <Field label="模型服务">
              <select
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
              </select>
            </Field>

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

          {add.error ? (
            <p className="text-[12px] text-danger" role="alert">
              {collaborationError(add.error)}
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

export function CreateCollaborationRoom({
  members,
  onClose,
  onCreated,
}: {
  members: CollaborationMember[];
  onClose: () => void;
  onCreated: (room: CollaborationRoom) => void;
}) {
  const client = useQueryClient();
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [maxRounds, setMaxRounds] = useState(2);
  const [selected, setSelected] = useState<Record<string, CollaborationRole>>(() =>
    Object.fromEntries(
      members
        .filter((item) => item.available)
        .slice(0, 3)
        .map((item, index) => [
          item.id,
          index === 0 ? "research" : index === 1 ? "verify" : "summarize",
        ]),
    ),
  );
  const count = Object.keys(selected).length;
  const roles = Object.values(selected);
  const validRoles = roles.includes("research") && roles.includes("verify");

  const create = useMutation({
    mutationFn: () =>
      collaborationApi.createRoom({
        name: name.trim(),
        topic: topic.trim(),
        maxRounds,
        participants: Object.entries(selected).map(([memberId, role]) => ({ memberId, role })),
      }),
    onSuccess: (room) => {
      void client.invalidateQueries({ queryKey: ["collaboration", "rooms"] });
      onCreated(room);
      onClose();
    },
  });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="建个多 Agent 讨论群"
      description="选择至少 2 名成员并分配「调研资料」与「核对来源」角色，讨论结束后由你拍板。"
    >
      <form
        className="grid gap-3.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!create.isPending) create.mutate();
        }}
      >
        <Field label="群名称">
          <Input
            autoFocus
            required
            maxLength={100}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="例如：登录态并发锁架构评审"
          />
        </Field>

        <Field label="这次一起讨论什么？">
          <Textarea
            required
            maxLength={12000}
            rows={3}
            value={topic}
            onChange={(event) => setTopic(event.target.value)}
            placeholder="给出目标、需要核对的问题，以及你期望得到的结论。"
          />
        </Field>

        <div>
          <div className="mb-2 flex items-center justify-between text-[12px] font-semibold text-fg">
            <span>选择成员与分工</span>
            <Badge tone={count >= 2 ? "brand" : "neutral"}>{count} / 6</Badge>
          </div>
          {members.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border bg-surface-2/50 p-3.5 text-center text-[12px] text-muted">
              当前还没有已添加的 Agent 成员，请先点击左侧栏底部的「+ 添加 Agent」添加至少 2 名成员。
            </div>
          ) : (
            <div className="grid max-h-48 gap-2 overflow-y-auto pr-0.5">
              {members.map((member) => {
                const active = Object.hasOwn(selected, member.id);
                return (
                  <div
                    key={member.id}
                    className={cn(
                      "flex items-center gap-2 rounded-xl border p-2 transition-colors",
                      active
                        ? "border-brand bg-brand/8"
                        : "border-border bg-surface-2/55 hover:border-border",
                    )}
                  >
                    <button
                      type="button"
                      aria-pressed={active}
                      disabled={!member.available || (!active && count >= 6)}
                      onClick={() =>
                        setSelected((previous) => {
                          const next = { ...previous };
                          if (active) delete next[member.id];
                          else
                            next[member.id] =
                              count === 0 ? "research" : count === 1 ? "verify" : "summarize";
                          return next;
                        })
                      }
                      className="flex min-w-0 flex-1 items-center gap-2.5 text-left disabled:opacity-50"
                    >
                      <span
                        className={cn(
                          "grid h-4 w-4 shrink-0 place-items-center rounded border",
                          active ? "border-brand bg-brand text-white" : "border-border bg-surface",
                        )}
                      >
                        {active ? <Check className="h-3 w-3" /> : null}
                      </span>
                      <CollaborationAvatar
                        agent={member.agent}
                        name={member.name}
                        className="h-7 w-7 rounded-lg p-0.5"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12.5px] font-semibold text-fg">
                          {member.name}
                        </span>
                        <span className="block truncate font-mono text-[11px] text-muted">
                          {member.available
                            ? member.modelSelection.model
                            : (member.unavailableReason ?? "模型不可用")}
                        </span>
                      </span>
                    </button>
                    {active ? (
                      <select
                        aria-label={`${member.name}的分工`}
                        className="h-7 rounded-lg border border-border bg-surface px-2 text-[11.5px] text-fg outline-none focus:border-brand"
                        value={selected[member.id]}
                        onChange={(event) =>
                          setSelected((previous) => ({
                            ...previous,
                            [member.id]: event.target.value as CollaborationRole,
                          }))
                        }
                      >
                        {Object.entries(collaborationRoleLabels).map(([role, label]) => (
                          <option key={role} value={role}>
                            {label}
                          </option>
                        ))}
                      </select>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <Field label="最多讨论轮数">
          <select
            className={SELECT_CLASS}
            value={maxRounds}
            onChange={(event) => setMaxRounds(Number(event.target.value))}
          >
            {[1, 2, 3].map((round) => (
              <option key={round} value={round}>
                {round} 轮
              </option>
            ))}
          </select>
        </Field>

        {count >= 2 && !validRoles ? (
          <p className="text-[12px] text-danger" role="alert">
            请同时安排“调研资料”和“核对来源”。
          </p>
        ) : null}
        {create.error ? (
          <p className="text-[12px] text-danger" role="alert">
            {collaborationError(create.error)}
          </p>
        ) : null}

        <div className="mt-1 flex items-center justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            取消
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={create.isPending}
            disabled={count < 2 || !validRoles || !name.trim() || !topic.trim()}
          >
            建群并准备讨论
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function CollaborationMembers({
  members,
  roles,
  onClose,
}: {
  members: CollaborationMember[];
  roles: Map<string, CollaborationRole>;
  onClose: () => void;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="全部智能体成员"
      description="已注册到本地群聊池的智能体列表，可随时拉入不同讨论群。"
    >
      {members.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-6 text-center text-[12.5px] text-muted">
          还没有添加成员，点击左侧栏底部的「+ 添加 Agent」即可创建。
        </div>
      ) : (
        <div className="grid max-h-72 gap-2 overflow-y-auto">
          {members.map((member) => {
            const role = roles.get(member.id);
            return (
              <div
                key={member.id}
                className="flex items-center gap-3 rounded-xl border border-border bg-surface-2/60 p-2.5"
              >
                <CollaborationAvatar agent={member.agent} name={member.name} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[13px] font-semibold text-fg">
                      {member.name}
                    </span>
                    {role ? <Badge tone="brand">{collaborationRoleLabels[role]}</Badge> : null}
                  </div>
                  <div className="truncate font-mono text-[11px] text-muted">
                    {member.available
                      ? member.modelSelection.model
                      : (member.unavailableReason ?? "当前不可用")}
                  </div>
                </div>
                <Badge tone={member.available ? "success" : "warning"}>
                  {member.available ? "就绪" : "不可用"}
                </Badge>
              </div>
            );
          })}
        </div>
      )}
    </Dialog>
  );
}

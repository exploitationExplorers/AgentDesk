import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import type { Conversation, ConversationGroup, ConversationPatch } from "@agentdesk/shared";
import { Button, Dialog, Field, Input, Select } from "@agentdesk/ui";
import { conversationsApi } from "./conversations-api";

export function ConversationEditor({
  conversation,
  groups,
  projects,
  onClose,
  onSave,
  onDelete,
  pending,
  error,
}: {
  conversation: Conversation;
  groups: ConversationGroup[];
  projects: Array<{ id: string; name: string }>;
  onClose: () => void;
  onSave: (patch: ConversationPatch) => void;
  onDelete: () => void;
  pending: boolean;
  error: Error | null;
}) {
  const [title, setTitle] = useState(conversation.title);
  const [groupId, setGroupId] = useState(conversation.groupId ?? "");
  const [projectId, setProjectId] = useState(conversation.projectId ?? "");
  const [pinned, setPinned] = useState(conversation.pinned ?? false);
  const [archived, setArchived] = useState(conversation.archived ?? false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const save = () => {
    const patch: ConversationPatch = {
      title: title.trim(),
      pinned,
      archived,
      groupId: groupId || null,
    };
    if (projectId !== (conversation.projectId ?? "")) patch.projectId = projectId || null;
    onSave(patch);
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
      title="管理会话"
      description="整理会话并选择后续对话使用的项目。"
      footer={
        <>
          <Button variant="ghost" disabled={pending} onClick={onClose}>
            取消
          </Button>
          <Button disabled={pending || !title.trim()} loading={pending} onClick={save}>
            保存
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Field label="会话名称">
          <Input
            aria-label="会话名称"
            value={title}
            maxLength={200}
            onChange={(event) => setTitle(event.target.value)}
          />
        </Field>
        <Field label="所属分组">
          <Select
            aria-label="所属分组"
            value={groupId}
            onChange={(event) => setGroupId(event.target.value)}
          >
            <option value="">未分组</option>
            {groups.map((group) => (
              <option key={group.id} value={group.id}>
                {group.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="关联项目">
          <Select
            aria-label="关联项目"
            value={projectId}
            onChange={(event) => setProjectId(event.target.value)}
          >
            <option value="">不关联项目</option>
            {projectId && !projects.some((project) => project.id === projectId) ? (
              <option value={projectId}>原项目已移除</option>
            ) : null}
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </Select>
        </Field>
        <div className="flex gap-6 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={pinned}
              onChange={(event) => setPinned(event.target.checked)}
            />
            置顶会话
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={archived}
              onChange={(event) => setArchived(event.target.checked)}
            />
            归档会话
          </label>
        </div>
        {error ? (
          <p role="alert" className="text-xs text-danger">
            {error.message}
          </p>
        ) : null}
        <div className="border-t pt-3">
          {confirmDelete ? (
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-danger">会话和消息将永久删除。</p>
              <Button variant="danger" size="sm" disabled={pending} onClick={onDelete}>
                确认删除
              </Button>
            </div>
          ) : (
            <button
              type="button"
              disabled={pending}
              onClick={() => setConfirmDelete(true)}
              className="text-xs text-danger"
            >
              删除会话…
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
}

export function GroupEditor({
  group,
  onClose,
  onSaved,
}: {
  group: ConversationGroup | "new";
  onClose: () => void;
  onSaved: (removedId?: string) => Promise<void>;
}) {
  const [name, setName] = useState(group === "new" ? "" : group.name);
  const save = useMutation({
    mutationFn: () =>
      group === "new"
        ? conversationsApi.createGroup(name.trim())
        : conversationsApi.renameGroup(group.id, name.trim()),
    onSuccess: () => onSaved(),
  });
  const remove = useMutation({
    mutationFn: () =>
      group === "new" ? Promise.resolve() : conversationsApi.removeGroup(group.id),
    onSuccess: () => onSaved(group === "new" ? undefined : group.id),
  });
  const pending = save.isPending || remove.isPending;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
      title={group === "new" ? "新建会话分组" : "管理会话分组"}
      description="按项目、客户或主题整理，会话各自保留上下文。"
      footer={
        <Button disabled={pending || !name.trim()} loading={pending} onClick={() => save.mutate()}>
          保存分组
        </Button>
      }
    >
      <div className="grid gap-4">
        <Field label="分组名称">
          <Input
            aria-label="分组名称"
            value={name}
            autoFocus
            maxLength={80}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && name.trim() && !pending) save.mutate();
            }}
          />
        </Field>
        {save.error || remove.error ? (
          <p role="alert" className="text-xs text-danger">
            {(save.error ?? remove.error)?.message}
          </p>
        ) : null}
        {group !== "new" ? (
          <div className="flex items-center justify-between gap-3 border-t pt-3">
            <p className="text-xs text-subtle">删除分组后，会话移至“未分组”。</p>
            <Button variant="ghost" size="sm" disabled={pending} onClick={() => remove.mutate()}>
              删除分组
            </Button>
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}

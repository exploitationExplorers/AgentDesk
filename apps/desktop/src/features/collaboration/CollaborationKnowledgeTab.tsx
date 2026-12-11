import { Badge, LiquidCallButton } from "@agentdesk/ui";
import { FileText, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export interface RoomKnowledgeDoc {
  id: string;
  name: string;
  sizeBytes: number;
  uploadedBy: string;
  updatedAt: string;
  preview: string;
}

const STORAGE_PREFIX = "agentdesk.collab.knowledge.v1:";

function loadRoomDocs(roomId: string): RoomKnowledgeDoc[] {
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${roomId}`);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) return parsed as RoomKnowledgeDoc[];
    }
  } catch {
    // ignore storage errors
  }
  return [];
}

function saveRoomDocs(roomId: string, docs: RoomKnowledgeDoc[]) {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${roomId}`, JSON.stringify(docs));
  } catch {
    // ignore quota errors
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function CollaborationKnowledgeTab({
  roomId,
  onCiteInChat,
}: {
  roomId: string;
  onCiteInChat?: (docName: string) => void;
}) {
  const [docs, setDocs] = useState<RoomKnowledgeDoc[]>(() => loadRoomDocs(roomId));
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDocs(loadRoomDocs(roomId));
  }, [roomId]);

  const totalBytes = docs.reduce((sum, item) => sum + item.sizeBytes, 0);

  async function handleFiles(fileList: FileList | null) {
    if (!fileList?.length) return;
    const next = [...docs];
    for (const file of Array.from(fileList)) {
      let preview = "";
      try {
        preview = (await file.text()).slice(0, 220);
      } catch {
        preview = "二进制附件";
      }
      const doc: RoomKnowledgeDoc = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: file.name,
        sizeBytes: file.size,
        uploadedBy: "你",
        updatedAt: new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }),
        preview,
      };
      const existingIdx = next.findIndex((d) => d.name === file.name);
      if (existingIdx >= 0) next[existingIdx] = doc;
      else next.unshift(doc);
    }
    setDocs(next);
    saveRoomDocs(roomId, next);
  }

  function removeDoc(id: string) {
    const next = docs.filter((item) => item.id !== id);
    setDocs(next);
    saveRoomDocs(roomId, next);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-y-auto p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface-2/60 p-3.5">
        <div>
          <div className="text-[13px] font-semibold text-fg">
            群共享知识库（本机与跨设备 Agent 共同可见）
          </div>
          <div className="mt-0.5 text-[11.5px] text-muted">
            已存 {docs.length} 份资料 · 共 {formatBytes(totalBytes)} / 200 MB · 支持同名覆盖
          </div>
        </div>
        <div>
          <input
            ref={inputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              void handleFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <LiquidCallButton size="sm" onClick={() => inputRef.current?.click()}>
            <Upload className="h-3.5 w-3.5" />
            上传资料
          </LiquidCallButton>
        </div>
      </div>

      {docs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border p-8 text-center">
          <div className="text-[13px] font-semibold text-fg">还没有群共享文档</div>
          <p className="mt-1 text-[12px] text-muted">
            把 PRD、接口契约（OpenAPI / YAML）、架构设计或压测日志上传到这里，群内所有真人和跨设备
            Agent 都能随时引用。
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          {docs.map((doc) => (
            <div
              key={doc.id}
              className="group flex flex-col justify-between gap-2 rounded-2xl border border-border bg-surface/85 p-3.5 transition-all hover:border-brand/45"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <FileText className="h-4 w-4 shrink-0 text-brand" />
                  <span className="truncate text-[13px] font-semibold text-fg">{doc.name}</span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Badge tone="neutral" className="px-1.5 py-0 text-[10px]">
                    {formatBytes(doc.sizeBytes)}
                  </Badge>
                  <button
                    type="button"
                    onClick={() => removeDoc(doc.id)}
                    className="rounded-md p-1 text-subtle hover:bg-danger/10 hover:text-danger"
                    title="移除资料"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              {doc.preview ? (
                <p className="line-clamp-2 font-mono text-[11px] leading-4 text-muted">
                  {doc.preview}
                </p>
              ) : null}
              <div className="flex items-center justify-between text-[11px] text-subtle">
                <span>
                  {doc.uploadedBy} 上传 · {doc.updatedAt}
                </span>
                {onCiteInChat ? (
                  <button
                    type="button"
                    onClick={() => onCiteInChat(doc.name)}
                    className="font-medium text-brand hover:underline"
                  >
                    在群聊中引用
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

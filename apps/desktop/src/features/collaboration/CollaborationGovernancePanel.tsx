import { LiquidSwitch, cn } from "@agentdesk/ui";
import { useEffect, useState } from "react";

export type CollaborationModeId = "manager" | "mention" | "maker_checker" | "autonomous" | "custom";

export interface RoomGovernanceState {
  mode: CollaborationModeId;
  pinned: boolean;
  muted: boolean;
  isPublic: boolean;
}

export const COLLAB_MODES: readonly { id: CollaborationModeId; title: string; desc: string }[] = [
  { id: "manager", title: "管家派活", desc: "主 Agent 拆解任务并自动分派给群内成员" },
  { id: "mention", title: "我来点名", desc: "Agent 仅在被 @ 提及时才回复，零打扰" },
  {
    id: "maker_checker",
    title: "一个做、一个审",
    desc: "编码 Agent 交付后自动触发审查 Agent 核验",
  },
  { id: "autonomous", title: "自主协作", desc: "全员可见消息，根据专长自主判断是否接力" },
  { id: "custom", title: "自定义规则", desc: "用自然语言编写专属团队协作规范" },
];

const STORAGE_KEY = "agentdesk.collab.governance.v1:";

export function loadRoomGovernance(roomId: string): RoomGovernanceState {
  try {
    const raw = localStorage.getItem(`${STORAGE_KEY}${roomId}`);
    if (raw) return JSON.parse(raw) as RoomGovernanceState;
  } catch {
    // ignore storage errors
  }
  return { mode: "maker_checker", pinned: false, muted: false, isPublic: false };
}

export function CollaborationGovernancePanel({
  roomId,
  onModeChange,
}: {
  roomId: string;
  onModeChange?: (mode: CollaborationModeId) => void;
}) {
  const [state, setState] = useState<RoomGovernanceState>(() => loadRoomGovernance(roomId));

  useEffect(() => {
    setState(loadRoomGovernance(roomId));
  }, [roomId]);

  function update(patch: Partial<RoomGovernanceState>) {
    const next = { ...state, ...patch };
    setState(next);
    try {
      localStorage.setItem(`${STORAGE_KEY}${roomId}`, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
    if (patch.mode) onModeChange?.(patch.mode);
  }

  return (
    <div className="space-y-3">
      <div>
        <div className="mb-1.5 flex items-center justify-between text-[11px] font-bold tracking-wider text-subtle uppercase">
          <span>协作方式（5 种模式）</span>
          <span className="text-brand">实时生效</span>
        </div>
        <div className="space-y-1.5">
          {COLLAB_MODES.map((item) => {
            const active = state.mode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => update({ mode: item.id })}
                className={cn(
                  "w-full rounded-xl border px-2.5 py-2 text-left transition-all",
                  active
                    ? "border-brand bg-surface shadow-[0_0_0_2px_color-mix(in_srgb,var(--ad-brand)_18%,transparent)]"
                    : "border-border bg-surface-2/55 hover:border-brand/40",
                )}
              >
                <div className="text-[12px] font-semibold text-fg">{item.title}</div>
                <div className="mt-0.5 text-[10.5px] leading-4 text-muted">{item.desc}</div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="text-[11px] font-bold tracking-wider text-subtle uppercase">
          群治理与安全护栏
        </div>
        <div className="flex items-center justify-between rounded-xl border border-border bg-surface-2/55 px-2.5 py-2 text-[12px]">
          <span className="text-fg">置顶此群聊</span>
          <LiquidSwitch checked={state.pinned} onCheckedChange={(pinned) => update({ pinned })} />
        </div>
        <div className="flex items-center justify-between rounded-xl border border-border bg-surface-2/55 px-2.5 py-2 text-[12px]">
          <span className="text-fg">新消息免打扰（@ 仍提醒）</span>
          <LiquidSwitch checked={state.muted} onCheckedChange={(muted) => update({ muted })} />
        </div>
        <div
          className="flex items-center justify-between rounded-xl border border-border bg-surface-2/55 px-2.5 py-2 text-[12px]"
          title="仅人类群主可修改，AI 无权把私密群设为公开"
        >
          <span className="text-fg">公开群（AI 无权修改）</span>
          <LiquidSwitch
            checked={state.isPublic}
            onCheckedChange={(isPublic) => update({ isPublic })}
          />
        </div>
      </div>
    </div>
  );
}

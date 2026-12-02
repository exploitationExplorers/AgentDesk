import { Command } from "cmdk";
import type { LucideIcon } from "lucide-react";

export function PaletteItem({
  value,
  label,
  icon: Icon,
  hint,
  onSelect,
}: {
  value: string;
  label: string;
  icon: LucideIcon;
  hint?: string;
  onSelect: () => void;
}) {
  return (
    <Command.Item
      value={value}
      keywords={[label]}
      onSelect={onSelect}
      className="flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-[13px] text-muted data-[selected=true]:bg-surface-2 data-[selected=true]:text-fg"
    >
      <Icon aria-hidden="true" className="size-4 shrink-0 text-subtle" />
      <span className="flex-1 truncate">{label}</span>
      {hint ? <span className="text-[11px] text-subtle">{hint}</span> : null}
    </Command.Item>
  );
}

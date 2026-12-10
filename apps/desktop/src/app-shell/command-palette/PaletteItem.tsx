import { CommandItem } from "@agentdesk/ui";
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
    <CommandItem value={value} keywords={[label]} onSelect={onSelect}>
      <Icon aria-hidden="true" className="size-4 shrink-0 text-subtle" />
      <span className="flex-1 truncate">{label}</span>
      {hint ? <span className="text-[11px] text-subtle">{hint}</span> : null}
    </CommandItem>
  );
}

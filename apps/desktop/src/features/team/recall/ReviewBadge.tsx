import { Check, Clock, History, Lock, XCircle } from "lucide-react";

const ICONS = {
  pending: Clock,
  resolved: Check,
  unresolved: XCircle,
  history: History,
  locked: Lock,
};

export function ReviewBadge(p: {
  state: "pending" | "resolved" | "unresolved" | "history" | "locked";
  label: string;
}) {
  const Icon = ICONS[p.state] ?? Clock;
  return (
    <span className="review-badge" data-state={p.state}>
      <Icon size={13} aria-hidden />
      <span>{p.label}</span>
    </span>
  );
}

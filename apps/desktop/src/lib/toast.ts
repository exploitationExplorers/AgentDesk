export type ToastTone = "success" | "danger" | "info" | "warning";

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  tone: ToastTone;
  createdAt: number;
}

type Listener = () => void;

let toasts: ToastItem[] = [];
const listeners = new Set<Listener>();

function emit() {
  for (const listener of listeners) listener();
}

export function getToasts(): ToastItem[] {
  return toasts;
}

export function subscribeToasts(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function dismissToast(id: string): void {
  toasts = toasts.filter((item) => item.id !== id);
  emit();
}

/** Show a transient notification. By default it expires after 3.5 seconds. */
export function toast(
  title: string,
  opts?: { description?: string; tone?: ToastTone; durationMs?: number },
): string {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const item: ToastItem = {
    id,
    title,
    description: opts?.description,
    tone: opts?.tone ?? "info",
    createdAt: Date.now(),
  };
  toasts = [...toasts, item].slice(-5);
  emit();
  const duration = opts?.durationMs ?? 3_500;
  if (duration > 0) {
    window.setTimeout(() => dismissToast(id), duration);
  }
  return id;
}

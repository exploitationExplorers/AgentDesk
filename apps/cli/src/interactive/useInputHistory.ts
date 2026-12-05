import { useRef, useState } from "react";

export function useInputHistory() {
  const [entries, setEntries] = useState<string[]>([]);
  const [position, setPosition] = useState<number | null>(null);
  const draft = useRef("");

  function record(message: string) {
    setPosition(null);
    setEntries((previous) =>
      previous.at(-1) === message ? previous : [...previous.slice(-199), message],
    );
  }

  function recall(direction: -1 | 1, input: string): string | null {
    if (entries.length === 0) return null;
    if (position === null) draft.current = input;
    const next = Math.max(0, Math.min(entries.length, (position ?? entries.length) + direction));
    if (next === entries.length) {
      setPosition(null);
      return draft.current;
    }
    setPosition(next);
    return entries[next] ?? "";
  }

  return { record, recall, reset: () => setPosition(null) };
}

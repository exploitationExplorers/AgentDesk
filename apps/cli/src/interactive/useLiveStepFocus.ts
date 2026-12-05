import { useEffect, useState } from "react";
import type { Key } from "ink";
import type { Turn } from "./types.js";

export function useLiveStepFocus(live: Turn | null) {
  const [active, setActive] = useState(false);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [overrides, setOverrides] = useState(() => new Set<string>());
  const toolSteps = live?.steps.filter((step) => step.kind === "tool") ?? [];
  const focusedStepId = toolSteps[focusedIndex]?.id ?? null;
  const hasLiveTurn = live !== null;

  useEffect(() => {
    if (hasLiveTurn) return;
    setActive(false);
    setFocusedIndex(0);
    setOverrides(new Set());
  }, [hasLiveTurn]);

  function toggle() {
    if (active) setActive(false);
    else if (toolSteps.length > 0) {
      setActive(true);
      setFocusedIndex(0);
    }
  }

  function handleInput(character: string, key: Key) {
    if (!active) return;
    if (key.escape) setActive(false);
    else if (key.upArrow || character === "k") {
      setFocusedIndex((index) => Math.max(0, index - 1));
    } else if (key.downArrow || character === "j") {
      setFocusedIndex((index) => Math.min(toolSteps.length - 1, index + 1));
    } else if ((key.return || character === " ") && focusedStepId !== null) {
      setOverrides((previous) => {
        const next = new Set(previous);
        if (next.has(focusedStepId)) next.delete(focusedStepId);
        else next.add(focusedStepId);
        return next;
      });
    }
  }

  return {
    active,
    focusedStepId,
    overrides,
    toggle,
    handleInput,
    resetOverrides: () => setOverrides(new Set()),
  };
}

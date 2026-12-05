import { useEffect, useState } from "react";
import type { Key } from "ink";
import { approvalOptionsFor } from "./approval/payload.js";
import type { ApprovalStep, Turn } from "./types.js";

function findPendingApproval(live: Turn | null): ApprovalStep | null {
  if (!live) return null;
  return (
    live.steps.find((step): step is ApprovalStep => step.kind === "approval" && !step.resolved) ??
    null
  );
}

export function useApprovalInput(
  live: Turn | null,
  answer: (approved: boolean, remember?: boolean) => void,
  abortTurn: () => void,
) {
  const pendingApproval = findPendingApproval(live);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [debugExpanded, setDebugExpanded] = useState(false);

  useEffect(() => {
    setFocusedIndex(0);
    setDebugExpanded(false);
  }, [pendingApproval?.approvalId]);

  function handleInput(character: string, key: Key): boolean {
    if (!pendingApproval) return false;
    if (key.ctrl && character === "c") abortTurn();
    else if (key.ctrl && character === "d") setDebugExpanded((value) => !value);
    else if (key.upArrow) setFocusedIndex((index) => Math.max(0, index - 1));
    else if (key.downArrow) {
      const optionCount = approvalOptionsFor(pendingApproval.payload).length;
      setFocusedIndex((index) => Math.min(optionCount - 1, index + 1));
    } else if (key.return) {
      const options = approvalOptionsFor(pendingApproval.payload);
      const choice = options[focusedIndex] ?? options[0];
      const approved = choice?.id === "yes" || choice?.id === "yes_remember";
      const remember = choice?.id === "yes_remember" || choice?.id === "no_remember";
      answer(approved, remember);
    } else if (/^y$/i.test(character)) answer(true);
    else if (/^n$/i.test(character) || key.escape) answer(false);
    return true;
  }

  return { focusedIndex, debugExpanded, handleInput };
}

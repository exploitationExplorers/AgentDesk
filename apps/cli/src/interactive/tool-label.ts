import { cliTranslation } from "../i18n/i18n.js";
import type { Step } from "./types.js";

function stringArgument(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function toolTarget(name: string, args: unknown): string {
  if (typeof args !== "object" || args === null) return "";
  const fields = args as Record<string, unknown>;
  switch (name) {
    case "fs.glob":
      return stringArgument(fields.pattern);
    case "shell.run":
      return stringArgument(fields.command).replace(/\s+/g, " ");
    case "fs.search":
      return stringArgument(fields.query);
    case "agents.delegate":
      return stringArgument(fields.agent);
    case "skills.load":
      return stringArgument(fields.name);
    default:
      if (name.startsWith("fs.") || name.startsWith("projects."))
        return stringArgument(fields.path);
      if (name.startsWith("browser."))
        return stringArgument(fields.url) || stringArgument(fields.sessionId);
      return "";
  }
}

/** Render a localized action label while keeping internal tool IDs out of the UI. */
export function toolLabel(
  name: string,
  args: unknown,
  locale?: Parameters<typeof cliTranslation>[1],
) {
  const { catalog } = cliTranslation("terminal-ui", locale);
  const actions: Readonly<Partial<Record<string, string>>> = catalog.toolActions;
  const fallback = name.includes(".") ? catalog.toolActionFallback : name;
  const action = Object.hasOwn(actions, name) ? (actions[name] ?? fallback) : fallback;
  return { action, target: toolTarget(name, args) };
}

const VISIBLE_TAIL = 4;

function sticky(step: Step) {
  return (
    (step.kind === "tool" && !step.done) ||
    (step.kind === "approval" && !step.resolved) ||
    step.kind === "delegate"
  );
}

/** Keep active steps in the live region so completed output can scroll without redraws. */
export function splitLiveSteps(steps: Step[]) {
  const stickyFrom = steps.findIndex(sticky);
  const cut =
    stickyFrom === -1
      ? Math.max(0, steps.length - VISIBLE_TAIL)
      : Math.max(0, stickyFrom - VISIBLE_TAIL);
  return { archived: steps.slice(0, cut), visible: steps.slice(cut) };
}

import type { AgenticBlueprint, WorkflowInput } from "@agentdesk/workflow/dsl";
import { http } from "../../lib/http";

export function architectWorkflow(goal: string) {
  return http.post<{
    workflow: WorkflowInput;
    blueprint: AgenticBlueprint;
    source: "llm" | "heuristic";
  }>("/workflows/architect", { goal });
}

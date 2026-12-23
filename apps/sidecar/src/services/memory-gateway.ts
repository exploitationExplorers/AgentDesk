import { z } from "zod";
import {
  AppError,
  ErrorCode,
  MemoryGraphNodeInput,
  MemoryGraphNodeStatus,
} from "@agentdesk/shared";
import type { MemoryOsService } from "./memory-os";
import { readNodeHistory } from "./memory-os-history";
import { requireMemory } from "./memory-os-policy";

const localScope = z.object({
  scope: z.literal("personal").optional(),
  namespace: z.literal("default").optional(),
  nowIso: z.never().optional(),
});
const NodePatch = z.strictObject({
  pinned: z.boolean().optional(),
  status: MemoryGraphNodeStatus.optional(),
  content: z.string().trim().min(1).max(2000).optional(),
});

// The desktop bearer authenticates the local user, not a team member or an arbitrary agent.
export class PersonalMemoryGateway {
  constructor(private readonly memory: MemoryOsService) {}

  snapshot(input: unknown) {
    localScope.parse(input);
    requireMemory(this.memory.store.raw);
    return this.memory.snapshot();
  }

  analyze(input: unknown, signal?: AbortSignal) {
    return this.memory.analysis.analyze(input, signal);
  }

  review(input: unknown) {
    return this.memory.reviews.decide(input);
  }

  documents(query: unknown, id?: string) {
    z.strictObject({}).parse(query);
    return id === undefined
      ? this.memory.documents.list()
      : this.memory.documents.get(z.uuid().parse(id));
  }

  importDocument(input: unknown) {
    return this.memory.documents.importDocument(input);
  }

  decideDocument(input: unknown) {
    return this.memory.documents.decide(input);
  }

  versions(id: string, query: unknown) {
    z.strictObject({}).parse(query);
    return readNodeHistory(this.memory.store.raw, z.uuid().parse(id));
  }

  graph(query: unknown) {
    return this.memory.graph(query);
  }

  invoke(tool: string, input: unknown, signal?: AbortSignal) {
    localScope.parse(input);
    signal?.throwIfAborted();
    return this.memory.invokeMcpTool(tool, input, signal);
  }

  anchor(raw: unknown) {
    localScope.parse(raw);
    const input = MemoryGraphNodeInput.omit({ sourceEpisodeId: true }).strict().parse(raw);
    return this.memory.store.raw
      .transaction(() => {
        const source = this.memory.recordEpisode({
          content: `${input.title}: ${input.content}`,
          sourceAgent: "agentdesk-ui",
        });
        return this.memory.store.upsertNode({ ...input, sourceEpisodeId: source.id });
      })
      .immediate();
  }

  patch(id: string, raw: unknown) {
    const node = this.memory.store.getNode(id);
    if (node.scope !== "personal" || node.namespace !== "default")
      throw new AppError(ErrorCode.NotFound, "MEMORY_NODE_NOT_FOUND");
    return this.memory.patchNode(id, NodePatch.parse(raw));
  }

  revert(id: string) {
    if (
      !this.memory.store.raw
        .prepare(
          "SELECT 1 FROM memory_os_adrs WHERE id=? AND scope='personal' AND namespace='default'",
        )
        .get(id)
    )
      throw new AppError(ErrorCode.NotFound, "MEMORY_ADR_NOT_FOUND");
    return this.memory.revertAdr(id);
  }
}

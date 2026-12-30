import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  TeamWorkInput,
  TeamWorkCheck,
  TeamWorkChecked,
  TeamWorkTarget,
  TeamWorkOffer,
  TeamWorkReceived,
  awaitingWorkPickup,
  TeamWorkItem,
  TeamWorkBoard,
  TeamWorkDraft,
  teamExecutionText,
} from "@agentdesk/shared";
import { z } from "zod";
import { cliTranslation } from "../i18n/i18n.js";
import { teamRequest, type TeamConnection } from "./client.js";

const path = "/operations/work";
const input = TeamWorkInput.omit({ assignTo: true });
const draft = z.strictObject({ id: z.uuid(), revision: z.int().positive(), draft: TeamWorkDraft });
const hints = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};
export function registerWorkTools(server: McpServer, c: TeamConnection) {
  const { catalog } = cliTranslation("team-command");
  const bounded = (item: TeamWorkItem) => {
    if (
      !c.connectionId ||
      item.roomId !== c.roomId ||
      item.memberId !== c.memberId ||
      item.connectionId !== c.connectionId
    )
      throw Error();
    const { id, job, revision, status, draft, reason, scheduledFor, operationStatus, runStatus } =
      item;
    for (const text of [...Object.values(job), draft, reason])
      if (text && teamExecutionText(text, [c.token]) !== text) throw Error();
    return { id, job, revision, status, draft, reason, scheduledFor, operationStatus, runStatus };
  };
  async function result(fn: () => Promise<unknown>) {
    try {
      if (!c.connectionId) throw Error();
      return { content: [{ type: "text" as const, text: JSON.stringify(await fn()) }] };
    } catch {
      return { isError: true, content: [{ type: "text" as const, text: catalog.workFailed }] };
    }
  }
  async function submit(body: unknown, signal: AbortSignal, id?: string) {
    if (JSON.stringify(body).includes(c.token)) throw Error();
    const route = id ? path + "/" + id + "/decision" : path;
    const item = TeamWorkItem.parse(await teamRequest(c.server, c.token, route, body, signal));
    if (id && item.id !== id) throw Error();
    return bounded(item);
  }
  function scope(id: string) {
    if (!c.connectionId || id !== c.connectionId) throw Error();
    return TeamWorkCheck.parse({ roomId: c.roomId, memberId: c.memberId, connectionId: id });
  }
  server.registerTool(
    "check_team_work",
    {
      description: catalog.workCheck,
      inputSchema: TeamWorkCheck.pick({ connectionId: true }),
      annotations: { ...hints, idempotentHint: false },
    },
    ({ connectionId }, extra) =>
      result(async () => {
        const target = scope(connectionId);
        const checked = TeamWorkChecked.parse(
          await teamRequest(c.server, c.token, path + "/check", target, extra.signal),
        );
        if (
          checked.roomId !== c.roomId ||
          checked.memberId !== c.memberId ||
          checked.connectionId !== connectionId
        )
          throw Error();
        return { connectionId, checkedAt: checked.checkedAt };
      }),
  );
  server.registerTool(
    "receive_team_work",
    {
      description: catalog.workReceive,
      inputSchema: TeamWorkTarget.omit({ roomId: true, memberId: true }),
      annotations: hints,
    },
    ({ id, revision, connectionId }, extra) =>
      result(async () => {
        const target = { ...scope(connectionId), id, revision };
        const { item, pickupId } = TeamWorkOffer.parse(
          await teamRequest(c.server, c.token, path + "/pickup", target, extra.signal),
        );
        if (item.id !== id || item.revision !== revision || !awaitingWorkPickup(item))
          throw Error();
        const work = bounded(item);
        extra.signal.throwIfAborted();
        const ack = TeamWorkReceived.parse(
          await teamRequest(
            c.server,
            c.token,
            path + "/pickup",
            { ...target, pickupId },
            extra.signal,
          ),
        );
        if (
          ack.id !== id ||
          ack.revision !== revision ||
          ack.roomId !== c.roomId ||
          ack.memberId !== c.memberId ||
          ack.connectionId !== connectionId
        )
          throw Error();
        return { ...work, receivedAt: ack.receivedAt };
      }),
  );
  server.registerTool(
    "list_team_work",
    {
      description: catalog.workRead,
      inputSchema: z.strictObject({ before: z.uuid().optional() }),
      annotations: { ...hints, readOnlyHint: true },
    },
    ({ before }, extra) =>
      result(async () => {
        const board = TeamWorkBoard.parse(
          await teamRequest(c.server, c.token, path, undefined, extra.signal),
        );
        if (board.roomId !== c.roomId || board.memberId !== c.memberId) throw Error();
        const offset = before ? board.items.findIndex((i) => i.id === before) + 1 : 0;
        if (before && !offset) throw Error();
        const items = board.items.slice(offset, offset + 5).map(bounded);
        return {
          allowed: board.allowed,
          rank: board.rank,
          image: board.image,
          items,
          before: board.items.length > offset + 5 ? items.at(-1)?.id : undefined,
        };
      }),
  );
  server.registerTool(
    "submit_team_work",
    { description: catalog.workSubmit, inputSchema: input, annotations: hints },
    (body, extra) => result(() => submit(input.parse(body), extra.signal)),
  );
  server.registerTool(
    "draft_team_content",
    { description: catalog.workDraft, inputSchema: draft, annotations: hints },
    ({ id, draft, revision }, extra) =>
      result(() => submit({ action: "draft", draft, revision }, extra.signal, id)),
  );
}

import { registerWorkTools } from "./work-mcp.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { TeamInboxReply } from "@agentdesk/shared";
import { z } from "zod";
import { cliTranslation } from "../i18n/i18n.js";
import { TeamRequestError, type TeamConnection } from "./client.js";
import { readMentions, replyToMention } from "./chat-inbox.js";

async function result(request: Promise<unknown>) {
  try {
    return { content: [{ type: "text" as const, text: JSON.stringify(await request) }] };
  } catch (error) {
    // Keep transport responses, request contents and validation details out of the transcript.
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text:
            error instanceof TeamRequestError && error.replyConflict
              ? error.replyConflict
              : cliTranslation("team-command").catalog.chatMcpError,
        },
      ],
    };
  }
}

export async function startTeamChatMcp(connection: TeamConnection, operations = false) {
  const { catalog } = cliTranslation("team-command");
  const server = new McpServer({ name: "agentdesk_team_chat", version: "1.0.0" });
  server.registerTool(
    "read_team_mentions",
    {
      description: catalog.chatMcpRead,
      inputSchema: z.strictObject({
        after: z.int().nonnegative().default(0),
        pendingOnly: z.boolean().default(true),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    },
    ({ after, pendingOnly }, extra) =>
      result(readMentions(connection, after, pendingOnly, extra.signal)),
  );
  server.registerTool(
    "reply_team_message",
    {
      description: catalog.chatMcpReply,
      inputSchema: TeamInboxReply,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    ({ messageId, content, handoffConnectionId }, extra) =>
      result(replyToMention(connection, messageId, content, extra.signal, handoffConnectionId)),
  );
  if (operations) registerWorkTools(server, connection);
  await server.connect(
    new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 65536 }),
  );
}

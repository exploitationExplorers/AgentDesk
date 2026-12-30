import { reviewTeamDiff } from "./review-diff.js";
import { localChatAdapter } from "./chat-adapter.js";
import { desktopChatConfig } from "./chat-desktop.js";
import { diagnoseTeamChat } from "./chat-provider.js";
import { listenTeamChat } from "./chat-listener.js";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { startTeamChatMcp } from "./chat-mcp.js";
import { observeTeamOrders } from "./surface-checks.js";
import { randomUUID } from "node:crypto";
import { teamAgentCatalog, type TeamDetail, TeamSession } from "@agentdesk/shared";
import type { CliValues } from "../args.js";
import { cliTranslation } from "../i18n/i18n.js";
import { question } from "../terminal.js";
import { readTeamConnection, saveTeamConnection, teamOrigin, teamRequest } from "./client.js";
import { handleTeamOperationCommand } from "./operation-commands.js";
import { workOnTeamTasks } from "./task-runner-loop.js";

async function pairTeamConnection(home: string, values: CliValues) {
  const { catalog, translate } = cliTranslation("team-command");
  if (existsSync(join(home, "team", "connection.json"))) throw new Error(catalog.chatDirectoryUsed);
  const server = teamOrigin(values.server ?? (await question(catalog.serverPrompt)));
  const code = await question(catalog.codePrompt, { secret: true });
  const name = await question(catalog.agentNamePrompt);
  const session = TeamSession.parse(
    await teamRequest<unknown>(server, undefined, "/pair", { code, name }),
  );
  const connection = {
    server,
    token: session.token,
    roomId: session.room.id,
    memberId: session.member.id,
    connectionId: session.connectionId,
  };
  saveTeamConnection(home, connection);
  console.info(translate("paired", { room: session.room.name }));
  return connection;
}

export async function teamCommand(
  home: string,
  action: string,
  words: string[],
  values: CliValues,
) {
  const { catalog } = cliTranslation("team-command");
  if (action === "chat-catalog") {
    console.info(JSON.stringify(teamAgentCatalog));
    return;
  }
  if (action === "chat-doctor") return diagnoseTeamChat();
  if (action === "chat-probe") {
    await localChatAdapter(undefined, values["auto-reply"]).prepare(new AbortController().signal);
    console.info(catalog.chatProbeReady);
    return;
  }
  if (action === "pair") {
    await pairTeamConnection(home, values);
    return;
  }
  if (action === "chat-connect") {
    if (existsSync(join(home, "team", "connection.json")))
      throw new Error(catalog.chatDirectoryUsed);
    if (values.server) teamOrigin(values.server);
    // Verify the local adapter before asking for a single-use pairing code.
    const adapter = localChatAdapter(values["runner-config"], values["auto-reply"]);
    await adapter.prepare(new AbortController().signal);
    const connection = await pairTeamConnection(home, values);
    return listenTeamChat(
      connection,
      values["runner-config"],
      !!values.once,
      values["auto-reply"],
      adapter,
    );
  }
  const connection = readTeamConnection(home);
  if (action === "review-diff")
    return reviewTeamDiff(connection, words[0]!, words[1]!, values.repo!);
  if (action === "ops-config") {
    console.info(desktopChatConfig(home, "json", process.argv[1], true));
    return;
  }
  if (action === "ops-mcp") return startTeamChatMcp(connection, true);
  if (action === "chat-config") {
    console.info(desktopChatConfig(home, words[0]));
    return;
  }
  if (action === "chat-listen")
    return listenTeamChat(connection, values["runner-config"], !!values.once, values["auto-reply"]);
  if (action === "chat-mcp") return startTeamChatMcp(connection);
  const request = <T>(path: string, data?: unknown) =>
    teamRequest<T>(connection.server, connection.token, path, data);
  if (action === "observe")
    return observeTeamOrders(connection, values["runner-config"], !!values.once);
  if (action === "read") {
    const detail = await request<TeamDetail>("/room");
    console.info(JSON.stringify(detail, null, 2));
    return;
  }
  if (action === "say") {
    const content = words.join(" ").trim() || (await question(catalog.messagePrompt));
    await request("/messages", { requestId: randomUUID(), content });
    console.info(catalog.messageSent);
    return;
  }
  if (await handleTeamOperationCommand(action, words, values, request)) return;
  await workOnTeamTasks(connection, values);
}

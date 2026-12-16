import { observeTeamOrders } from "./surface-checks.js";
import { randomUUID } from "node:crypto";
import type { TeamDetail, TeamSession } from "@agentdesk/shared";
import type { CliValues } from "../args.js";
import { cliTranslation } from "../i18n/i18n.js";
import { question } from "../terminal.js";
import { readTeamConnection, saveTeamConnection, teamOrigin, teamRequest } from "./client.js";
import { handleTeamOperationCommand } from "./operation-commands.js";
import { workOnTeamTasks } from "./task-runner-loop.js";

export async function teamCommand(
  home: string,
  action: string,
  words: string[],
  values: CliValues,
) {
  const { catalog, translate } = cliTranslation("team-command");
  if (action === "pair") {
    const server = teamOrigin(values.server ?? (await question(catalog.serverPrompt)));
    const code = await question(catalog.codePrompt, { secret: true });
    const name = await question(catalog.agentNamePrompt);
    const session = await teamRequest<TeamSession>(server, undefined, "/pair", { code, name });
    saveTeamConnection(home, {
      server,
      token: session.token,
      roomId: session.room.id,
      memberId: session.member.id,
    });
    console.info(translate("paired", { room: session.room.name }));
    return;
  }
  const connection = readTeamConnection(home);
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

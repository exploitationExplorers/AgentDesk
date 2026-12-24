import { createServer } from "node:http";
import { once } from "node:events";
import type { APIRequestContext } from "@playwright/test";
import { Provider } from "@agentdesk/shared";

export async function startTeamPlannerFixture(
  request: APIRequestContext,
  respond: (body: string) => unknown,
  localServer = "http://127.0.0.1:17950",
) {
  const api = `${localServer}/api`;
  const server = createServer(async (incoming, response) => {
    let body = "";
    for await (const part of incoming) body += String(part);
    const proposal = respond(body);
    const envelope = {
      id: "proposal-test",
      object: "chat.completion.chunk",
      created: 1,
      model: "planner",
    };
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    for (const chunk of [
      { delta: { role: "assistant", content: JSON.stringify(proposal) }, finish_reason: null },
      { delta: {}, finish_reason: "stop" },
    ])
      response.write(
        `data: ${JSON.stringify({ ...envelope, choices: [{ index: 0, ...chunk }] })}\n\n`,
      );
    response.end("data: [DONE]\n\n");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing planner address");
  const provider = await request.post(`${api}/providers`, {
    data: {
      name: "Planner fixture",
      api: "openai-completions",
      baseUrl: `http://127.0.0.1:${address.port}/v1`,
      models: ["planner"],
      defaultModel: "planner",
      source: "manual",
      enabled: true,
      apiKey: "local-test-only",
    },
  });
  const providerId = Provider.parse(await provider.json()).id;
  return async () => {
    await request.delete(`${api}/providers/${providerId}`);
    server.closeAllConnections();
    server.close();
  };
}

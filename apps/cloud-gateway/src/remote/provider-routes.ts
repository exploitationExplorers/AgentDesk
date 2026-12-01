import { requireRecentAuthentication } from "../auth/access";
import type { Context } from "hono";
import {
  AppError,
  ErrorCode,
  CloudProviderInput,
  RemoteId,
  type RemoteActor,
} from "@agentdesk/shared";
import type { GatewayConfig } from "../config";
import type { RunnerClient } from "./client";
import type { RemoteGatewayService } from "./service";

export async function handleHostProviderRequest(
  c: Context,
  actor: RemoteActor,
  runner: RunnerClient,
  remote: RemoteGatewayService,
  config: GatewayConfig,
  providerAllowed: ReadonlySet<string>,
  hostId: string,
  id: string | undefined,
  tail = "",
) {
  remote.requireCloud(hostId);
  if (!id && c.req.method === "GET") {
    const result = await runner.json<{
      providers: unknown[];
      bindings: unknown[];
      credentialPolicy?: {
        allowServerCredentials?: boolean;
      };
    }>("/host/providers");
    return c.json({
      ...result,
      credentialPolicy: {
        allowServerCredentials:
          config.allowServerProviderCredentials === true &&
          result.credentialPolicy?.allowServerCredentials === true,
        personalKeys: "local-only",
        storage: "server",
      },
    });
  }
  if (tail === "test" && id && c.req.method === "POST") {
    const providerId = RemoteId.parse(id);
    const p = await runner.json<{
      providers: Array<{
        id: string;
      }>;
    }>("/host/providers");
    if (!p.providers.some((value) => value.id === providerId))
      throw new AppError(ErrorCode.NotFound, "Provider 不存在");
    requireRecentAuthentication(actor.recentAuthAt, "测试模型配置需要重新登录");
    return c.json(await runner.json(`/host/providers/${providerId}/test`, { actor }, "POST"), 202);
  }
  if (id && c.req.method === "PUT") {
    requireRecentAuthentication(actor.recentAuthAt, "修改模型配置需要重新登录");
    RemoteId.parse(id);
    const raw = await c.req.json();
    if (raw && typeof raw === "object" && "apiKey" in raw && !config.allowServerProviderCredentials)
      throw new AppError(
        ErrorCode.Forbidden,
        "个人 API Key 请在本地配置。服务器凭证写入默认关闭。",
      );
    const input = CloudProviderInput.parse(raw);
    const endpoint = new URL(input.baseUrl);
    if (
      endpoint.protocol !== "https:" ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash ||
      !providerAllowed.has(endpoint.hostname.toLowerCase())
    )
      throw new AppError(
        ErrorCode.Forbidden,
        "模型地址必须使用 HTTPS，且主机名需精确列入服务器白名单",
      );
    return c.json(await runner.json(`/host/providers/${id}`, { actor, input }, "PUT"));
  }
  throw new AppError(ErrorCode.NotFound, "接口不存在");
}

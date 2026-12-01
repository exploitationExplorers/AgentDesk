import { requireRecentAuthentication } from "../auth/access";
import { z } from "zod";
import type { Context, Hono } from "hono";
import {
  AgentModelBinding,
  AppError,
  ErrorCode,
  RemoteApprovalDecision,
  type RemoteActor,
} from "@agentdesk/shared";
import type { GatewayConfig } from "../config";
import type { DeviceRelay } from "../devices/relay";
import type { RunnerClient } from "./client";
import type { GatewayEvents } from "./events";
import type { RemoteGatewayService } from "./service";
import { handleHostProjectRequest } from "./project-routes";
import { handleHostTaskRequest } from "./task-routes";
import { handleHostProviderRequest } from "./provider-routes";

export function registerHostRoutes(
  app: Hono<{ Variables: { clientIp: string } }>,
  deps: {
    config: GatewayConfig;
    devices?: DeviceRelay;
    runner: RunnerClient;
    events: GatewayEvents;
    remote: RemoteGatewayService;
    loggedIn: (context: Context) => Promise<{ actor: RemoteActor }>;
  },
) {
  const { config, events, loggedIn } = deps;
  const projectRoute = /^\/api\/v1\/hosts\/([^/]+)\/projects\/([^/]+)(?:\/(.*))?$/;
  const taskRoute = /^\/api\/v1\/hosts\/([^/]+)\/tasks(?:\/([^/]+))?(?:\/(.*))?$/;
  const approvalRoute = /^\/api\/v1\/hosts\/([^/]+)\/approvals\/([^/]+)\/resolve$/;
  const hostRoute = /^\/api\/v1\/hosts\/([^/]+)(?:\/(.*))?$/;
  const providerRoute = /^\/api\/v1\/hosts\/([^/]+)\/providers(?:\/([^/]+))?(?:\/(.*))?$/;
  const providerAllowed = new Set(config.providerHostAllowlist);
  app.all("/api/v1/hosts", async (c) => {
    if (c.req.method !== "GET") throw new AppError(ErrorCode.NotFound, "接口不存在");
    const { actor } = await loggedIn(c);
    const cloud = await deps.runner
      .json<{
        hostId: string;
        mode: string;
        capabilities: string[];
        executors?: Array<{
          id: string;
          available: boolean;
          reason?: string;
        }>;
      }>("/health")
      .catch((error: unknown) => {
        if (error instanceof AppError && error.code === ErrorCode.HostOffline) return null;
        throw error;
      });
    if (cloud && (cloud.hostId !== "cloud" || cloud.mode !== "cloud"))
      throw new AppError(ErrorCode.ServiceUnavailable, "云端宿主身份不匹配");
    const projects = cloud ? await deps.remote.projects(actor) : [];
    return c.json({
      hosts: [
        ...(((await deps.devices?.store.list(actor.userId)) ?? [])
          .filter((d) => d.state === "active")
          .map((d) => ({
            id: d.id,
            name: d.identity.name,
            kind: "office",
            status: deps.devices!.online(d.id) ? "online" : "offline",
            lastSeen: d.lastSeen ? new Date(d.lastSeen).toISOString() : null,
            projects: d.projects.length,
            capabilities: [],
            executors: [
              { id: "native-bot", available: true },
              { id: "codex", available: false, reason: "尚未配置 Codex 执行器" },
            ],
          })) ?? []),
        {
          id: "cloud",
          name: config.cloudHostName,
          kind: "cloud",
          status: cloud ? "online" : "offline",
          lastSeen: cloud ? new Date().toISOString() : null,
          capabilities: cloud?.capabilities ?? [],
          executors: cloud?.executors ?? [],
          projects: projects.length,
        },
      ],
    });
  });
  app.all("/api/v1/hosts/*", async (c) => {
    const { actor } = await loggedIn(c);
    const path = new URL(c.req.url).pathname;
    const hostMatch = path.match(hostRoute);
    const projectMatch = path.match(projectRoute);
    const taskMatch = path.match(taskRoute);
    const approvalMatch = path.match(approvalRoute);
    const providerMatch = path.match(providerRoute);
    if (!hostMatch) throw new AppError(ErrorCode.NotFound, "接口不存在");
    if (hostMatch[1] !== "cloud") await deps.devices?.store.get(hostMatch[1]!, actor.userId);
    const runner = deps.runner.forHost(hostMatch[1]!);
    if (hostMatch[1] !== "cloud" && hostMatch[2] === undefined && c.req.method === "GET") {
      const d = await deps.devices!.store.get(hostMatch[1]!, actor.userId);
      return c.json({
        id: d.id,
        name: d.identity.name,
        kind: "office",
        status: deps.devices!.online(d.id) ? "online" : "offline",
        lastSeen: d.lastSeen,
        projects: d.projects.length,
      });
    }
    if (hostMatch && hostMatch[2] === "executors" && c.req.method === "GET") {
      const host = await runner.json<{
        executors: Array<{
          id: string;
          available: boolean;
          reason?: string;
        }>;
      }>("/host");
      return c.json({ executors: host.executors });
    }
    if (
      hostMatch &&
      /^(repository-imports(?:\/[A-Za-z0-9_-]+)?|repository-fetch|git-credentials(?:\/test)?)$/.test(
        hostMatch[2] ?? "",
      )
    ) {
      if (hostMatch[1] !== "cloud") throw new AppError(ErrorCode.Forbidden, "请在云端宿主添加仓库");
      if (c.req.method === "GET" && hostMatch[2]!.startsWith("repository-imports"))
        return c.json(await runner.json(`/host/${hostMatch[2]}`));
      if (c.req.method !== "POST") throw new AppError(ErrorCode.NotFound, "接口不存在");
      requireRecentAuthentication(actor.recentAuthAt, "配置 Git 需要重新验证邮箱");
      const input = await c.req.json();
      if (hostMatch[2] === "repository-fetch")
        return c.json(
          await runner.json("/host/repository-fetch", {
            actor,
            projectId: input.projectId,
            ref: input.ref,
          }),
        );
      return c.json(
        await runner.json(
          `/host/${hostMatch[2]}`,
          hostMatch[2] === "git-credentials/test" ? { actor, url: input.url } : { actor, input },
        ),
        hostMatch[2] === "repository-imports" ? 202 : 200,
      );
    }
    if (
      hostMatch &&
      /^executors\/codex\/(login|login-status)$/.test(hostMatch[2] ?? "") &&
      c.req.method === "POST"
    ) {
      requireRecentAuthentication(actor.recentAuthAt, "Codex 登录需要重新验证邮箱");
      return c.json(await runner.json(`/host/${hostMatch[2]}`, { actor }));
    }
    if (hostMatch && hostMatch[2] === "provider-bindings" && c.req.method === "PUT") {
      requireRecentAuthentication(actor.recentAuthAt, "修改模型绑定需要重新验证邮箱");
      const { bindings } = z
        .strictObject({ bindings: z.array(AgentModelBinding).max(6) })
        .parse(await c.req.json());
      return c.json(await runner.json("/host/provider-bindings", { actor, bindings }, "PUT"));
    }
    if (
      hostMatch &&
      /^operations\/[A-Za-z0-9_.:-]+$/.test(hostMatch[2] ?? "") &&
      c.req.method === "GET"
    )
      return c.json(
        await deps.remote.operation(
          actor,
          hostMatch[1]!,
          hostMatch[2]!.slice("operations/".length),
        ),
      );
    if (hostMatch && hostMatch[2] === "projects" && c.req.method === "GET")
      return c.json({ projects: await deps.remote.projects(actor, hostMatch[1]!) });
    if (hostMatch && hostMatch[2] === undefined && c.req.method === "GET") {
      const cloud = await runner.json<{
        hostId: string;
        mode: string;
        capabilities: string[];
        executors?: Array<{
          id: string;
          available: boolean;
          reason?: string;
        }>;
      }>("/health");
      if (hostMatch[1] !== "cloud" || cloud.hostId !== "cloud")
        throw new AppError(ErrorCode.NotFound, "执行宿主不存在");
      return c.json({
        id: "cloud",
        name: config.cloudHostName,
        kind: "cloud",
        status: "online",
        capabilities: cloud.capabilities,
        executors: cloud.executors,
      });
    }
    if (projectMatch) {
      const [, hostId, projectId, tail = ""] = projectMatch;
      return handleHostProjectRequest(c, actor, runner, deps.remote, hostId!, projectId!, tail);
    }
    if (taskMatch) {
      const [, hostId, id, tail = ""] = taskMatch;
      return handleHostTaskRequest(c, actor, runner, deps.remote, events, hostId!, id, tail);
    }
    if (approvalMatch && c.req.method === "POST") {
      const [, hostId, id] = approvalMatch;
      const scope = await deps.remote.approvalScope(actor, hostId!, id!);
      const decision = RemoteApprovalDecision.parse(await c.req.json());
      return c.json(
        await runner.execute(
          scope,
          actor,
          "approval.resolve",
          { approvalId: id, ...decision },
          decision.clientRequestId,
        ),
      );
    }
    if (providerMatch) {
      const [, hostId, id, tail = ""] = providerMatch;
      return handleHostProviderRequest(
        c,
        actor,
        runner,
        deps.remote,
        config,
        providerAllowed,
        hostId!,
        id,
        tail,
      );
    }
    throw new AppError(ErrorCode.NotFound, "接口不存在");
  });
  app.get("/api/v1/approvals", async (c) => {
    const { actor } = await loggedIn(c);
    const approvals = await deps.remote.approvals(actor);
    for (const d of (await deps.devices?.store.list(actor.userId)) ?? []) {
      if (d.state === "active" && deps.devices!.online(d.id))
        approvals.push(...(await deps.remote.approvals(actor, d.id)));
    }
    return c.json({ approvals });
  });
}

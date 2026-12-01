import { requireRecentAuthentication } from "../auth/access";
import type { Context } from "hono";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  AppError,
  ErrorCode,
  RemoteId,
  RemoteTaskInput,
  type RemoteActor,
} from "@agentdesk/shared";
import type { RunnerClient } from "./client";
import type { RemoteGatewayService } from "./service";

export async function handleHostProjectRequest(
  c: Context,
  actor: RemoteActor,
  runner: RunnerClient,
  remote: RemoteGatewayService,
  hostId: string,
  projectId: string,
  tail = "",
) {
  if (!tail && c.req.method === "GET") {
    const projects = await remote.projects(actor, hostId);
    const p = projects.find((item) => item.id === projectId);
    if (!p) throw new AppError(ErrorCode.NotFound, "项目不存在");
    return c.json(p);
  }
  if (tail === "status" && c.req.method === "GET") {
    const scope = await remote.scope(actor, hostId, projectId);
    const status = await runner.execute<Record<string, unknown>>(scope, actor, "project.read", {
      kind: "status",
    });
    return c.json(status);
  }
  if (tail === "git/status" && c.req.method === "GET") {
    const scope = await remote.scope(actor, hostId, projectId);
    const payload = { kind: "git-status", clientRequestId: randomUUID() };
    return c.json(
      await runner.execute(scope, actor, "project.read", payload, payload.clientRequestId),
    );
  }
  if (tail === "snapshots" && c.req.method === "POST") {
    const scope = await remote.scope(actor, hostId, projectId);
    const body = z
      .strictObject({ clientRequestId: RemoteId, files: z.array(z.string()).min(1).max(2000) })
      .parse(await c.req.json());
    return c.json(
      await runner.execute(scope, actor, "snapshot.create", body, body.clientRequestId),
      201,
    );
  }
  if (tail === "tasks" && c.req.method === "POST") {
    const input = RemoteTaskInput.parse(await c.req.json());
    return c.json(await remote.submit(actor, hostId, projectId, input), 202);
  }
  if (tail === "git/preview" && c.req.method === "POST") {
    const scope = await remote.scope(actor, hostId, projectId);
    const body = await c.req.json<{
      clientRequestId?: string;
      kind: string;
      files?: string[];
      message?: string;
      remote?: string;
      ref?: string;
    }>();
    if (body.kind !== "commit" && body.kind !== "push")
      throw new AppError(ErrorCode.BadRequest, "无效的 Git 操作类型");
    if (body.kind === "push")
      requireRecentAuthentication(actor.recentAuthAt, "推送前需要重新验证邮箱");
    const clientRequestId = RemoteId.parse(
      body.clientRequestId ?? c.req.header("x-request-id") ?? randomUUID(),
    );
    const result = await runner.execute(
      scope,
      actor,
      "git.preview",
      { ...body, clientRequestId },
      clientRequestId,
    );
    return c.json(result, 201);
  }
  if (tail === "git/commit" && c.req.method === "POST")
    return c.json(await executeGit("git.commit"));
  if (tail === "git/push" && c.req.method === "POST") return c.json(await executeGit("git.push"));
  throw new AppError(ErrorCode.NotFound, "接口不存在");
  async function executeGit(action: "git.commit" | "git.push") {
    const scope = await remote.scope(actor, hostId, projectId);
    const body = await c.req.json<{
      clientRequestId: string;
    }>();
    const clientRequestId = RemoteId.parse(body.clientRequestId);
    if (action === "git.push")
      requireRecentAuthentication(actor.recentAuthAt, "推送前需要重新验证邮箱");
    return await runner.execute(scope, actor, action, body, clientRequestId);
  }
}

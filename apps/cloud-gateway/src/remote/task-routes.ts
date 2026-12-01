import type { Context } from "hono";
import { randomUUID } from "node:crypto";
import { AppError, ErrorCode, type RemoteActor } from "@agentdesk/shared";
import type { GatewayEvents } from "./events";
import type { RunnerClient } from "./client";
import type { RemoteGatewayService } from "./service";

export async function handleHostTaskRequest(
  c: Context,
  actor: RemoteActor,
  runner: RunnerClient,
  remote: RemoteGatewayService,
  events: GatewayEvents,
  hostId: string,
  id: string | undefined,
  tail = "",
) {
  if (!id && c.req.method === "GET")
    return c.json({
      tasks: await remote.tasks(
        actor,
        hostId,
        new URL(c.req.url).searchParams.get("projectId") ?? undefined,
      ),
    });
  if (!id) throw new AppError(ErrorCode.BadRequest, "缺少任务标识");
  const scope = await remote.taskScope(actor, hostId, id);
  if (!tail && c.req.method === "GET") {
    const result = await runner.execute<Record<string, unknown>>(scope, actor, "task.read", {
      taskId: id,
    });
    const runs = result.runs as
      | Array<{
          id: string;
        }>
      | undefined;
    const task = result.task as {
      currentRunId?: string;
    };
    return c.json({
      ...result,
      run: runs?.find((run) => run.id === task.currentRunId) ?? runs?.at(-1),
    });
  }
  if (tail === "cancel" && c.req.method === "POST") {
    const body = await c.req.json<{
      clientRequestId?: string;
    }>();
    const payload = {
      taskId: id,
      clientRequestId: body.clientRequestId ?? c.req.header("x-request-id") ?? randomUUID(),
    };
    return c.json(
      await runner.execute(scope, actor, "task.cancel", payload, payload.clientRequestId),
      202,
    );
  }
  if (tail === "followup" && c.req.method === "POST") {
    const body = await c.req.json<{
      message?: string;
      clientRequestId?: string;
    }>();
    if (!body.message?.trim()) throw new AppError(ErrorCode.BadRequest, "请输入继续说明");
    const payload = {
      taskId: id,
      message: body.message,
      clientRequestId: body.clientRequestId ?? c.req.header("x-request-id") ?? randomUUID(),
    };
    const result = await remote.followup(
      actor,
      scope,
      id,
      payload.message,
      payload.clientRequestId,
    );
    return c.json(result, 202);
  }
  if (tail === "events" && c.req.method === "GET") {
    const after =
      c.req.header("last-event-id") ?? new URL(c.req.url).searchParams.get("after") ?? "0";
    if (!/^\d{1,16}$/.test(after)) throw new AppError(ErrorCode.BadRequest, "无效的事件游标");
    const body = await events.open(actor, scope, id, Number(after), c.req.raw.signal);
    c.header("Content-Type", "text/event-stream; charset=utf-8");
    c.header("Cache-Control", "no-store");
    c.header("X-Accel-Buffering", "no");
    return new Response(body, { status: 200, headers: c.res.headers });
  }
  throw new AppError(ErrorCode.NotFound, "接口不存在");
}

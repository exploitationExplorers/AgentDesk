import { beforeEach, afterEach, expect, it, vi } from "vite-plus/test";
import { openDatabase, type DbHandle } from "../src/db/client";
import { TeamService } from "../src/services/team";
import { createTeamApp } from "../src/team-app";
import {
  PrimaryTeamRepositoryId,
  TeamExecutionPage,
  type TeamSession,
  type TeamTask,
  type TeamClaim,
  type TeamDetail,
  type TeamMessage,
} from "@agentdesk/shared";
import { Collection } from "../src/db/collection";
import { randomUUID } from "node:crypto";

let db: DbHandle, service: TeamService;
const base = "a".repeat(40),
  revision = "b".repeat(40),
  admin = "test-admin-" + "x".repeat(40);
const project = {
  name: "IM 项目",
  ownerName: "负责人",
  goal: "共同开发 IM",
  repository: "https://github.com/team/im.git",
  baseRevision: base,
};
beforeEach(() => {
  db = openDatabase(":memory:");
  service = new TeamService(db.db);
});
afterEach(() => {
  vi.useRealTimers();
  db.close();
});
const actor = (session: TeamSession) => service.authenticate(session.token);
async function fixture() {
  const owner = await service.create(project),
    root = await actor(owner);
  const ticket = await service.invite(root);
  const friend = await service.join({ code: ticket.code, name: "朋友" });
  const human = await actor(friend);
  const pair = await service.pairCode(human);
  const agent = await service.pair({ code: pair.code, name: "Claude Code" });
  return { owner, root, friend, human, agent, bot: await actor(agent) };
}
async function task(root: Awaited<ReturnType<typeof actor>>, member: string, extra = {}) {
  return service.createTask(root, {
    title: "账号系统",
    instructions: "实现登录接口并增加测试",
    assigneeId: member,
    acceptance: ["接口测试通过"],
    ...extra,
  });
}
const delivery = { revision, summary: "已实现接口", checks: [{ name: "API 单测", exitCode: 0 }] };

it("整份任务计划经负责人确认后原子分配，重试复用回执并保留计划内依赖", async () => {
  const { root, human, friend } = await fixture();
  const source = await service.message(human, {
    requestId: randomUUID(),
    content: "更新接口和客户端",
  });
  const assignment = {
    title: "更新接口",
    instructions: "更新接口契约",
    assigneeId: friend.member.id,
    acceptance: ["契约测试通过"],
  };
  const plan = {
    requestId: randomUUID(),
    sourceMessageId: source.id,
    assignments: [assignment, { ...assignment, title: "更新客户端", prerequisitePositions: [0] }],
  };
  await expect(service.confirmTaskPlan(human, plan)).rejects.toThrow("项目负责人");
  await expect(
    service.confirmTaskPlan(root, {
      ...plan,
      assignments: [assignment, { ...assignment, prerequisitePositions: [1] }],
    }),
  ).rejects.toThrow("前面列出的任务");
  expect((await service.detail(root)).tasks).toHaveLength(0);
  const [first, repeated] = await Promise.all([
    service.confirmTaskPlan(root, plan),
    service.confirmTaskPlan(root, plan),
  ]);
  expect(repeated).toEqual(first);
  expect(first[1]?.dependsOn).toEqual([first[0]?.id]);
  await expect(
    service.confirmTaskPlan(root, { ...plan, assignments: [assignment] }),
  ).rejects.toThrow("首次提交不一致");
  const room = await service.detail(root);
  expect(room.tasks).toHaveLength(2);
  expect(
    room.messages.filter((message) => message.content.includes("已确认任务计划")),
  ).toHaveLength(1);
});

it("需求消息只可关联本项目讨论，旧任务无需来源", async () => {
  const { root, human, friend } = await fixture();
  const source = await service.message(human, { content: "统一错误码", requestId: randomUUID() });
  const otherProject = await service.create(project);
  await expect(
    task(await actor(otherProject), otherProject.member.id, { sourceMessageId: source.id }),
  ).rejects.toThrow("需求来源");
  const linkedTask = await task(root, friend.member.id, { sourceMessageId: source.id });
  await task(root, friend.member.id);
  const { tasks } = await service.detail(human);
  expect(tasks.find((candidate) => candidate.id === linkedTask.id)?.sourceMessageId).toBe(
    source.id,
  );
  expect(tasks.filter((candidate) => !candidate.sourceMessageId)).toHaveLength(1);
});

it("执行记录按房间与租约授权，去重、脱敏、分页、限量并保留重试历史", async () => {
  const { root, human, friend, bot } = await fixture();
  const work = await task(root, friend.member.id);
  await service.control(human, work.id, { action: "accept" });
  const claim = (await service.claim(bot))!;
  const secret = "sk-" + "t".repeat(32);
  const entry = { id: randomUUID(), kind: "output", text: "API_KEY=" + secret };
  await expect(
    service.appendExecution(human, work.id, { lease: claim.lease, entries: [entry] }),
  ).rejects.toThrow("租约");
  await service.appendExecution(bot, work.id, { lease: claim.lease, entries: [entry] });
  await service.appendExecution(bot, work.id, { lease: claim.lease, entries: [entry] });
  const first = await service.executionPage(root, work.id);
  expect(first.entries).toHaveLength(1);
  expect(first.entries[0]?.text).not.toContain(secret);
  const foreign = await actor(await service.create(project));
  await expect(service.executionPage(foreign, work.id)).rejects.toThrow("不存在");
  for (let i = 0; i < 16; i++)
    await service.appendExecution(bot, work.id, {
      lease: claim.lease,
      entries: Array.from({ length: 16 }, (_, j) => ({
        id: randomUUID(),
        kind: "stage",
        text: `步骤 ${i}-${j}`,
      })),
    });
  const bounded = await service.executionPage(human, work.id);
  expect(bounded.truncated).toBe(true);
  expect(bounded.entries).toHaveLength(100);
  expect((await service.executionPage(human, work.id, bounded.cursor)).entries[0]?.seq).toBe(
    bounded.cursor + 1,
  );
  await service.control(root, work.id, { action: "stop" });
  await expect(
    service.appendExecution(bot, work.id, {
      lease: claim.lease,
      entries: [{ ...entry, id: randomUUID() }],
    }),
  ).rejects.toThrow("租约");
  await service.control(human, work.id, { action: "retry" });
  const retry = (await service.claim(bot))!;
  await service.appendExecution(bot, work.id, {
    lease: retry.lease,
    entries: [{ id: randomUUID(), kind: "stage", text: "重新执行" }],
  });
  const stored = new Collection<{ id: string; entries: unknown[] }>(db.db, "team_execution").get(
    work.id,
  )!;
  expect(stored.entries).toHaveLength(240);
  expect(JSON.stringify((await service.executionPage(root, work.id, 257)).entries)).toContain(
    '"attempt":2',
  );
});

it("执行记录 HTTP 接口可断点续读，并拒绝已撤销成员和执行器", async () => {
  const { owner, root, friend, human, agent, bot } = await fixture();
  const work = await task(root, friend.member.id);
  await service.control(human, work.id, { action: "accept" });
  const claim = await service.claim(bot);
  if (!claim) throw new Error("Expected a worker lease");

  const app = createTeamApp(service, { adminKey: admin });
  const path = `/team-api/v1/tasks/${work.id}/events`;
  const read = (token: string, after: number) =>
    app.request(`${path}?after=${after}`, { headers: { Authorization: `Bearer ${token}` } });
  const append = (id: string, text: string) =>
    app.request(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${agent.token}` },
      body: JSON.stringify({ lease: claim.lease, entries: [{ id, kind: "stage", text }] }),
    });

  const firstId = randomUUID();
  const retries = await Promise.all([append(firstId, "开始执行"), append(firstId, "开始执行")]);
  for (const response of retries) {
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ cursor: 1 });
  }
  const firstResponse = await read(friend.token, 0);
  expect(firstResponse.status).toBe(200);
  const first = TeamExecutionPage.parse(await firstResponse.json());
  expect(first.entries.map(({ id, seq }) => [id, seq])).toEqual([[firstId, 1]]);

  const secondId = randomUUID();
  expect((await append(secondId, "完成检查")).status).toBe(200);
  const resumedResponse = await read(friend.token, first.cursor);
  expect(resumedResponse.status).toBe(200);
  const resumed = TeamExecutionPage.parse(await resumedResponse.json());
  expect(resumed.entries.map(({ id, seq }) => [id, seq])).toEqual([[secondId, 2]]);

  const restoredResponse = await read(friend.token, resumed.cursor + 1);
  expect(restoredResponse.status).toBe(200);
  const restored = TeamExecutionPage.parse(await restoredResponse.json());
  expect(restored.cursor).toBe(resumed.cursor);
  expect(restored.entries.map(({ id }) => id)).toEqual([firstId, secondId]);

  await service.revoke(root, friend.member.id);
  expect((await read(friend.token, resumed.cursor)).status).toBe(401);
  expect((await append(randomUUID(), "旧租约上报")).status).toBe(401);
  const finalResponse = await read(owner.token, resumed.cursor);
  expect(finalResponse.status).toBe(200);
  expect(TeamExecutionPage.parse(await finalResponse.json())).toEqual({
    entries: [],
    cursor: 2,
    truncated: false,
  });
});

it("streams committed task history, resumes by cursor, and closes after revocation", async () => {
  const { owner, root, friend, human, agent, bot } = await fixture();
  const work = await task(root, friend.member.id);
  const other = await task(root, owner.member.id);
  await service.control(human, work.id, { action: "accept" });
  const claim = await service.claim(bot);
  if (!claim) throw new Error("Expected a worker lease");

  const app = createTeamApp(service, { adminKey: admin });
  const path = `/team-api/v1/tasks/${work.id}/events`;
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
  const stream = (token: string, after = 0, signal?: AbortSignal) =>
    app.request(`${path}/stream?after=${after}`, { headers: auth(token), signal });
  const append = async (text: string) => {
    const response = await app.request(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...auth(agent.token) },
      body: JSON.stringify({
        lease: claim.lease,
        entries: [{ id: randomUUID(), kind: "stage", text }],
      }),
    });
    expect(response.status).toBe(200);
  };
  const readerFor = (response: Response) => {
    if (!response.body) throw new Error("Expected a response body");
    return response.body.pipeThrough(new TextDecoderStream()).getReader();
  };
  const readPage = async (reader: ReadableStreamDefaultReader<string>) => {
    const { value } = await reader.read();
    if (!value?.startsWith("data: ")) throw new Error("Expected an execution frame");
    const data: unknown = JSON.parse(value.slice(6));
    return TeamExecutionPage.parse(data);
  };

  const foreign = await service.create(project);
  expect((await stream(foreign.token)).status).toBe(404);
  expect((await stream(owner.token, -1)).status).toBe(400);
  const controller = new AbortController();
  const readers: ReadableStreamDefaultReader<string>[] = [];
  try {
    await append("history");
    const response = await stream(friend.token, 0, controller.signal);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const first = readerFor(response);
    readers.push(first);
    expect((await readPage(first)).entries.map(({ seq }) => seq)).toEqual([1]);
    await append("live");
    const live = await readPage(first);
    expect(live.entries.map(({ seq }) => seq)).toEqual([2]);
    controller.abort();
    expect((await first.read()).done).toBe(true);

    await append("while disconnected");
    const resumed = readerFor(await stream(friend.token, live.cursor));
    readers.push(resumed);
    expect((await readPage(resumed)).entries.map(({ seq }) => seq)).toEqual([3]);
    const restored = readerFor(await stream(friend.token, 10));
    readers.push(restored);
    const replay = await readPage(restored);
    expect(replay.cursor).toBe(3);
    expect(replay.entries.map(({ seq }) => seq)).toEqual([1, 2, 3]);
    const otherReader = readerFor(
      await app.request(`/team-api/v1/tasks/${other.id}/events/stream`, {
        headers: auth(owner.token),
      }),
    );
    readers.push(otherReader);
    expect((await readPage(otherReader)).entries).toEqual([]);
    const otherRead = otherReader.read();
    await append("next live event");
    expect((await readPage(resumed)).entries.map(({ seq }) => seq)).toEqual([4]);
    expect((await readPage(restored)).entries.map(({ seq }) => seq)).toEqual([4]);
    await otherReader.cancel();
    expect((await otherRead).done).toBe(true);

    await service.revoke(root, friend.member.id);
    expect((await resumed.read()).done).toBe(true);
    expect((await stream(friend.token, 4)).status).toBe(401);
  } finally {
    controller.abort();
    await Promise.all(readers.map((reader) => reader.cancel()));
  }
});

it("网页领取只允许执行成员本人，配对不假装执行器在线，停止后旧租约不能交付", async () => {
  const { root, human, friend, bot } = await fixture();
  const work = await task(root, friend.member.id);
  expect((await service.detail(human)).me.workerSeenAt).toBeUndefined();
  expect(await service.claim(bot)).toBeNull();
  expect((await service.detail(human)).me.workerSeenAt).toBeTruthy();
  await expect(service.control(root, work.id, { action: "accept" })).rejects.toThrow("本人");
  await expect(service.control(bot, work.id, { action: "accept" })).rejects.toThrow("本人");
  const foreign = await service.authenticate((await service.create(project)).token);
  await expect(service.control(foreign, work.id, { action: "accept" })).rejects.toThrow("不存在");
  const results = await Promise.all([
    service.control(human, work.id, { action: "accept" }),
    service.control(human, work.id, { action: "accept" }),
  ]);
  expect(results[0]?.executionRequestedAt).toBeTruthy();
  expect(
    (await service.detail(human)).messages.filter((m) => m.content.includes("领取了任务")),
  ).toHaveLength(1);
  const first = (await service.claim(bot))!;
  await service.control(human, work.id, { action: "stop" });
  await expect(
    service.progress(bot, work.id, { lease: first.lease, progress: "继续执行" }),
  ).rejects.toThrow("租约");
  await expect(service.submit(bot, work.id, { lease: first.lease, delivery })).rejects.toThrow(
    "租约",
  );
  expect(await service.claim(bot)).toBeNull();
  await service.control(human, work.id, { action: "retry" });
  const retry = (await service.claim(bot))!;
  expect(retry.task.attempt).toBe(2);
  expect(retry.task.branch).not.toBe(first.task.branch);
  await service.control(root, work.id, { action: "stop" });
  expect((await service.detail(human)).tasks[0]?.status).toBe("blocked");
  await expect(
    service.review(human, work.id, { action: "approve", note: "自己验收" }),
  ).rejects.toThrow("负责人本人");
});

it("未配对成员不能领取，网页请求不能伪造执行结果，撤回后不再自动接单", async () => {
  const owner = await service.create(project),
    root = await actor(owner);
  const work = await task(root, owner.member.id);
  await expect(service.control(root, work.id, { action: "accept" })).rejects.toThrow("先连接");
  const code = await service.pairCode(root);
  const bot = await actor(await service.pair({ code: code.code, name: "Codex" }));
  await expect(service.control(root, work.id, { action: "accept", delivery })).rejects.toThrow();
  await service.control(root, work.id, { action: "accept" });
  await service.control(root, work.id, { action: "stop" });
  expect(await service.claim(bot)).toBeNull();
  await service.control(root, work.id, { action: "retry" });
  expect((await service.claim(bot))?.task.id).toBe(work.id);
});

it("真实 HTTP 完成邀请、配对、任务、进度、交付与负责人验收", async () => {
  const app = createTeamApp(service, { adminKey: admin });
  async function post<T>(path: string, body: unknown, token?: string) {
    const res = await app.request(`/team-api/v1${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
    expect(res.status, await res.clone().text()).toBeLessThan(300);
    return (await res.json()) as T;
  }
  const owner = await post<TeamSession>("/create", project, admin);
  const invite = await post<{ code: string }>("/invites", {}, owner.token);
  const friend = await post<TeamSession>("/join", { code: invite.code, name: "Codex 成员" });
  const pair = await post<{ code: string }>("/pairing-code", {}, friend.token);
  const agent = await post<TeamSession>("/pair", { code: pair.code, name: "Codex" });
  const work = await post<TeamTask>(
    "/tasks",
    {
      title: "登录功能",
      instructions: "实现登录",
      assigneeId: friend.member.id,
      acceptance: ["单测通过"],
    },
    owner.token,
  );
  expect(await post("/claim", {}, agent.token)).toBeNull();
  await post(`/tasks/${work.id}/control`, { action: "accept" }, friend.token);
  const claim = await post<TeamClaim>("/claim", {}, agent.token);
  expect(claim.task.id).toBe(work.id);
  await post(
    `/tasks/${work.id}/progress`,
    { lease: claim.lease, progress: "正在开发登录接口" },
    agent.token,
  );
  await post(`/tasks/${work.id}/submit`, { lease: claim.lease, delivery }, agent.token);
  await post(
    `/tasks/${work.id}/review`,
    { action: "approve", note: "已复核接口和测试结果" },
    owner.token,
  );
  const response = await app.request("/team-api/v1/room", {
    headers: { Authorization: `Bearer ${friend.token}` },
  });
  const detail = (await response.json()) as TeamDetail;
  expect(detail.tasks[0]?.status).toBe("approved");
  expect(JSON.stringify(detail)).not.toContain(claim.lease);
  expect(JSON.stringify(detail)).not.toContain(owner.token);
  expect(JSON.stringify(detail)).not.toContain("leaseHash");
  for (const path of [
    "/api/providers",
    "/api/projects",
    "/api/approvals",
    "/remote-api/v1",
    "/team-api/v1/admin",
  ]) {
    expect((await app.request(path)).status).toBeGreaterThanOrEqual(400);
  }
});
it("单次邀请并发只允许一位成员加入，配对凭证不能代替人的身份", async () => {
  const owner = await service.create(project),
    root = await actor(owner);
  const invite = await service.invite(root);
  const results = await Promise.allSettled([
    service.join({ code: invite.code, name: "A" }),
    service.join({ code: invite.code, name: "B" }),
  ]);
  expect(results.filter((value) => value.status === "fulfilled")).toHaveLength(1);
  const { bot } = await fixture();
  await expect(service.invite(bot)).rejects.toThrow("负责人本人");
  await expect(service.pairCode(bot)).rejects.toThrow("本人配对");
  await expect(service.review(bot, "any", { action: "approve", note: "已授权" })).rejects.toThrow(
    "负责人本人",
  );
});
it("人和 Agent 的身份由凭证确定，防止伪造作者与跨项目引用/点名", async () => {
  const { root, bot, friend } = await fixture();
  const foreign = await service.create(project),
    other = await actor(foreign);
  const msg = await service.message(other, { requestId: "foreign", content: "外部消息" });
  await expect(
    service.message(bot, { requestId: "fake", content: "我代表负责人", authorKind: "human" }),
  ).rejects.toThrow();
  await expect(
    service.message(root, { requestId: "reply", content: "引用", replyToId: msg.id }),
  ).rejects.toThrow("引用不属于");
  await expect(
    service.message(root, {
      requestId: "mention",
      content: "点名",
      mentionIds: [foreign.member.id],
    }),
  ).rejects.toThrow("点名成员");
  const reply = await service.message(bot, { requestId: "own", content: "请讨论接口" });
  expect(reply.authorId).toBe(friend.member.id);
  expect(reply.authorKind).toBe("agent");
});
it("并发冻结时钟消息严格排序、发送幂等，重复 ID 不可换内容", async () => {
  const { root } = await fixture();
  vi.useFakeTimers({ toFake: ["Date"] });
  await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      service.message(root, { requestId: `${i}`, content: `内容${i}` }),
    ),
  );
  await service.message(root, { requestId: "0", content: "内容0" });
  await expect(service.message(root, { requestId: "0", content: "替换" })).rejects.toThrow(
    "请求 ID",
  );
  const detail = await service.detail(root);
  expect(detail.messages.map((message) => message.seq)).toEqual(
    Array.from({ length: detail.messages.length }, (_, i) => i + 1),
  );
});
it("只领取自己的任务且并发不重复派发；租约从不出现在群详情", async () => {
  const { root, friend, bot, human } = await fixture();
  const first = await task(root, friend.member.id);
  await service.control(human, first.id, { action: "accept" });
  const [a, b] = await Promise.all([service.claim(bot), service.claim(bot)]);
  expect([a, b].filter(Boolean)).toHaveLength(1);
  await expect(service.claim(human)).rejects.toThrow("已配对 Agent");
  const ownerPair = await service.pairCode(root);
  const ownerAgent = await service.pair({ code: ownerPair.code, name: "owner codex" });
  expect(await service.claim(await actor(ownerAgent))).toBeNull();
  expect((a ?? b)?.task.id).toBe(first.id);
});
it("断线租约过期后不自动重跑，旧进度与旧交付不能污染重试", async () => {
  const { root, friend, bot, human } = await fixture();
  vi.useFakeTimers({ toFake: ["Date"] });
  const work = await task(root, friend.member.id);
  await service.control(human, work.id, { action: "accept" });
  const first = (await service.claim(bot))!;
  vi.setSystemTime(Date.now() + 46_000);
  expect((await service.detail(root)).tasks[0]?.status).toBe("blocked");
  expect(await service.claim(bot)).toBeNull();
  await service.review(root, work.id, { action: "retry", note: "确认本机旧进程已退出，请重试" });
  expect(await service.claim(bot)).toBeNull();
  await service.control(human, work.id, { action: "accept" });
  const retry = (await service.claim(bot))!;
  expect(retry.task.attempt).toBe(2);
  expect(retry.task.branch).not.toBe(first.task.branch);
  await expect(
    service.progress(bot, work.id, { lease: first.lease, progress: "旧回报" }),
  ).rejects.toThrow("租约");
  await expect(service.submit(bot, work.id, { lease: first.lease, delivery })).rejects.toThrow(
    "租约",
  );
  await service.submit(bot, work.id, { lease: retry.lease, delivery });
});
it("撤销/重新配对立即使旧凭证失效，已经认证的在途请求也不能再领取", async () => {
  const { root, friend, human, bot, agent } = await fixture();
  await task(root, friend.member.id);
  const code = await service.pairCode(human, { replaceConnectionId: bot.connectionId });
  await service.pair({ code: code.code, name: "新 Agent" });
  await expect(service.authenticate(agent.token)).rejects.toThrow("失效");
  await expect(service.claim(bot)).rejects.toThrow("撤销或过期");
  await service.revoke(root, friend.member.id);
  await expect(service.authenticate(friend.token)).rejects.toThrow();
  await expect(service.pair({ code: code.code, name: "再用" })).rejects.toThrow();
});
it("失败检查不能验收，Agent 不能拍板；集成等所有依赖通过后才领取", async () => {
  const { root, friend, bot, human } = await fixture();
  const dev = await task(root, friend.member.id);
  const integration = await task(root, friend.member.id, {
    kind: "integrate",
    title: "IM 整体回归",
    dependsOn: [dev.id],
  });
  await service.control(human, dev.id, { action: "accept" });
  await service.control(human, integration.id, { action: "accept" });
  const claim = (await service.claim(bot))!;
  await service.submit(bot, dev.id, {
    lease: claim.lease,
    delivery: { ...delivery, checks: [{ name: "单测", exitCode: 1 }] },
  });
  await expect(
    service.review(root, dev.id, { action: "approve", note: "忽略失败" }),
  ).rejects.toThrow("测试通过");
  expect(await service.claim(bot)).toBeNull();
  await service.review(root, dev.id, { action: "revise", note: "修正失败测试" });
  await service.control(human, dev.id, { action: "accept" });
  const retry = (await service.claim(bot))!;
  await service.submit(bot, dev.id, { lease: retry.lease, delivery });
  await service.review(root, dev.id, { action: "approve", note: "已复核" });
  const history = await new TeamService(db.db).executionPage(root, dev.id);
  expect(history.entries.map(({ attempt, kind, text }) => ({ attempt, kind, text }))).toEqual([
    { attempt: 1, kind: "stage", text: `执行器交付：${claim.task.branch} @ ${revision}` },
    { attempt: 1, kind: "check", text: "执行器上报检查：单测（退出码 1）" },
    { attempt: 2, kind: "stage", text: `执行器交付：${retry.task.branch} @ ${revision}` },
    { attempt: 2, kind: "check", text: "执行器上报检查：API 单测（退出码 0）" },
  ]);
  const aggregate = (await service.claim(bot))!;
  expect(aggregate.task.id).toBe(integration.id);
  expect(aggregate.dependencies[0]?.delivery?.revision).toBe(revision);
  await expect(
    service.review(root, dev.id, { action: "revise", note: "修改已验收版本" }),
  ).rejects.toThrow("已结束");
});

it("拒绝针对旧执行次数或不同提交的验收，即使更新后的交付已通过检查", async () => {
  const { owner, root, friend, human, bot } = await fixture();
  const assignedTask = await task(root, friend.member.id);
  const submit = async () => {
    await service.control(human, assignedTask.id, { action: "accept" });
    const claim = await service.claim(bot);
    if (!claim) throw new Error("Missing task lease");
    return service.submit(bot, claim.task.id, { lease: claim.lease, delivery });
  };
  const first = await submit();
  await service.review(root, first.id, { action: "revise", note: "重新核对交付" });
  const second = await submit();
  const app = createTeamApp(service, { adminKey: admin });
  const path = `/team-api/v1/tasks/${assignedTask.id}/review`;
  const approve = (expectedDelivery: { attempt: number; revision: string }) =>
    app.request(path, {
      method: "POST",
      headers: { Authorization: `Bearer ${owner.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "approve", note: "检查已通过", expectedDelivery }),
    });

  expect((await approve({ attempt: first.attempt, revision })).status).toBe(409);
  expect((await approve({ attempt: second.attempt, revision: "c".repeat(40) })).status).toBe(409);
  expect((await service.detail(root)).tasks.find((item) => item.id === assignedTask.id)).toEqual({
    ...second,
    runnerConnectionId: bot.connectionId,
  });
  expect((await approve({ attempt: second.attempt, revision })).status).toBe(200);
  expect(
    (await service.detail(root)).tasks.find((item) => item.id === assignedTask.id)?.status,
  ).toBe("approved");
});

it("仓库绑定只允许负责人在本项目登记，存量项目保留主仓配置", async () => {
  const { root, human, bot, friend } = await fixture();
  const input = {
    name: "Web 客户端",
    repository: "https://github.com/team/web.git",
    baseRevision: "c".repeat(40),
  };
  await expect(service.addRepository(human, input)).rejects.toThrow();
  await expect(service.addRepository(bot, input)).rejects.toThrow();
  await expect(
    service.addRepository(root, {
      ...input,
      repository: project.repository.replace(/\.git$/, "/"),
    }),
  ).rejects.toThrow("已属于项目");
  const binding = await service.addRepository(root, input);
  await expect(service.addRepository(root, input)).rejects.toThrow("已属于项目");
  const { room } = await service.detail(human);
  expect(room.repository).toBe(project.repository);
  expect(room.baseRevision).toBe(project.baseRevision);
  expect(room.additionalRepositories).toEqual([binding]);

  const otherOwner = await actor(await service.create(project));
  const otherBinding = await service.addRepository(otherOwner, input);
  await expect(task(root, friend.member.id, { repositoryId: otherBinding.id })).rejects.toThrow(
    "仓库不属于此项目",
  );
});

it("第二仓任务等待跨仓依赖验收，只由匹配仓库的 Runner 领取", async () => {
  const { root, friend, bot, human } = await fixture();
  const binding = await service.addRepository(root, {
    name: "Web 客户端",
    repository: "https://github.com/team/web.git",
    baseRevision: "c".repeat(40),
  });
  const upstream = await task(root, friend.member.id);
  const assignment = { repositoryId: binding.id, dependsOn: [upstream.id] };
  const web = await task(root, friend.member.id, assignment);
  expect(web.baseRevision).toBe(binding.baseRevision);
  await expect(task(root, friend.member.id, { ...assignment, kind: "integrate" })).rejects.toThrow(
    "集成任务只能合并同一仓库的交付",
  );
  await service.control(human, web.id, { action: "accept" });
  const checkout = { repository: "https://github.com/team/web/" };
  expect(await service.claim(bot, checkout)).toBeNull();
  await service.control(human, upstream.id, { action: "accept" });
  const oldRunner = await service.claim(bot);
  expect(oldRunner?.task.id).toBe(upstream.id);
  if (!oldRunner) throw new Error("旧版 Runner 未领取主仓任务");
  await service.submit(bot, upstream.id, { lease: oldRunner.lease, delivery });
  expect(await service.claim(bot, checkout)).toBeNull();
  await service.review(root, upstream.id, { action: "approve", note: "已复核" });
  expect(await service.claim(bot)).toBeNull();
  expect(await service.claim(bot, { repository: project.repository })).toBeNull();
  expect(await service.claim(bot, { repository: "https://github.com/team/other" })).toBeNull();
  const claim = await service.claim(bot, checkout);
  expect(claim?.task.id).toBe(web.id);
  expect(claim?.dependencies).toMatchObject([{ id: upstream.id, status: "approved", delivery }]);
});

it("只刷新匹配仓库的执行器心跳，重新配对或撤权后清除仓库记录", async () => {
  const { root, bot, human, friend } = await fixture();
  const binding = await service.addRepository(root, {
    name: "Web",
    repository: "https://github.com/team/web.git",
    baseRevision: base,
  });
  const assigned = await task(root, friend.member.id, { repositoryId: binding.id });
  const readMember = async () => (await service.detail(human)).me;
  vi.useFakeTimers({ toFake: ["Date"] });
  const advance = () => vi.setSystemTime(Date.now() + 1000);
  const now = () => new Date().toISOString();

  expect(
    await service.claim(bot, { repository: "https://github.com/team/unknown.git" }),
  ).toBeNull();
  expect((await readMember()).workerSeenAt).toBeUndefined();
  expect(await service.claim(bot)).toBeNull();
  const primaryHeartbeat = now();
  advance();
  const checkout = { repository: binding.repository.replace(/\.git$/, "/") };
  expect(await service.claim(bot, checkout)).toBeNull();
  expect((await readMember()).workerRepositorySeenAt).toEqual({
    [PrimaryTeamRepositoryId]: primaryHeartbeat,
    [binding.id]: now(),
  });

  advance();
  await service.control(human, assigned.id, { action: "accept" });
  const claim = await service.claim(bot, checkout);
  if (!claim) throw new Error("Matching runner did not claim the task");
  advance();
  await service.progress(bot, assigned.id, { lease: claim.lease, progress: "正在开发" });
  expect((await readMember()).workerRepositorySeenAt).toEqual({
    [PrimaryTeamRepositoryId]: primaryHeartbeat,
    [binding.id]: now(),
  });
  advance();
  await service.appendExecution(bot, assigned.id, {
    lease: claim.lease,
    entries: [{ id: randomUUID(), kind: "stage", text: "开始测试" }],
  });
  expect((await readMember()).workerRepositorySeenAt).toEqual({
    [PrimaryTeamRepositoryId]: primaryHeartbeat,
    [binding.id]: now(),
  });

  const ticket = await service.pairCode(human, { replaceConnectionId: bot.connectionId });
  const replacement = await service.pair({ code: ticket.code, name: "新执行器" });
  await expect(service.claim(bot, checkout)).rejects.toThrow("撤销");
  expect((await readMember()).workerRepositorySeenAt).toBeUndefined();
  expect(await service.claim(await actor(replacement), checkout)).toBeNull();
  expect((await readMember()).workerRepositorySeenAt).toEqual({ [binding.id]: now() });
  await service.revoke(root, friend.member.id, true);
  expect((await readMember()).workerRepositorySeenAt).toBeUndefined();
});

it("持久化中只保存凭证摘要；重建服务不重放正在执行的任务", async () => {
  const { root, friend, bot, agent, human } = await fixture();
  const work = await task(root, friend.member.id);
  await service.control(human, work.id, { action: "accept" });
  const claim = await service.claim(bot);
  const stored = new Collection<{ id: string }>(db.db, "team_credentials").list();
  expect(JSON.stringify(stored)).not.toContain(agent.token);
  const restored = new TeamService(db.db);
  expect(await restored.claim(await restored.authenticate(agent.token))).toBeNull();
  expect((await restored.detail(root)).tasks[0]?.status).toBe("running");
  expect(claim).not.toBeNull();
});
it("邀请和配对过期、无密钥创建、跨站请求和未知字段均拒绝", async () => {
  const { root } = await fixture();
  const invite = await service.invite(root),
    pair = await service.pairCode(root);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + 86400_001);
  await expect(service.join({ code: invite.code, name: "迟到" })).rejects.toThrow("过期");
  await expect(service.pair({ code: pair.code, name: "迟到" })).rejects.toThrow("过期");
  const app = createTeamApp(service, { adminKey: admin });
  expect(
    (
      await app.request("/team-api/v1/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(project),
      })
    ).status,
  ).toBe(401);
  expect(
    (
      await app.request("/team-api/v1/create", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example",
          Authorization: `Bearer ${admin}`,
        },
        body: JSON.stringify(project),
      })
    ).status,
  ).toBe(403);
  await expect(service.create({ ...project, apiKey: "not-accepted" })).rejects.toThrow();
  await expect(
    service.create({ ...project, repository: "https://user:secret@github.com/team/im.git" }),
  ).rejects.toThrow();
});

it("宝塔 HTTPS 反代使用固定公开域名，撤销未使用邀请后不能加入", async () => {
  const { root } = await fixture();
  const invite = await service.invite(root);
  await service.revokeInvites(root);
  await expect(service.join({ code: invite.code, name: "已撤销" })).rejects.toThrow();
  const app = createTeamApp(service, { adminKey: admin, publicOrigin: "https://team.example.com" });
  const response = await app.request("http://team.example.com/team-api/v1/create", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "https://team.example.com",
      Authorization: `Bearer ${admin}`,
    },
    body: JSON.stringify(project),
  });
  expect(response.status).toBe(201);
});

it("群消息达到上限时仍能撤销连接并阻塞在途任务", async () => {
  const { root, friend, bot, human } = await fixture();
  const work = await task(root, friend.member.id);
  await service.control(human, work.id, { action: "accept" });
  await service.claim(bot);
  const records = new Collection<{ id: string; messages: TeamMessage[] }>(db.db, "team_rooms");
  const record = records.get(root.roomId)!;
  const first = record.messages[0]!;
  record.messages = Array.from({ length: 2000 }, (_, index) => ({
    ...first,
    id: `history-${index}`,
    seq: index + 1,
  }));
  records.put(record);
  await expect(service.message(root, { requestId: "full", content: "超额消息" })).rejects.toThrow(
    "上限",
  );
  await service.revoke(root, friend.member.id, true);
  await expect(service.detail(bot)).rejects.toThrow("撤销");
  const detail = await service.detail(root);
  expect(detail.tasks[0]?.status).toBe("blocked");
  expect(detail.messages.at(-1)?.seq).toBe(2001);
  expect(detail.messages.at(-1)?.content).toContain("已撤销");
});

import { createHash } from "node:crypto";
import { expect, test, type Page, type APIRequestContext } from "@playwright/test";
import {
  ProjectKnowledgeEntry,
  TeamChatKnowledgeHeader,
  TeamChatListenerResult,
  TeamChatReaskReceipt,
  TeamChatReaskReviewReceipt,
  TeamInboxPage,
  TeamMemoryGraph,
  TeamMessage,
  TeamRecallSettings,
  TeamSession,
  TeamSopLesson,
  TeamSopPlaybook,
  TeamSopRun,
} from "@agentdesk/shared";
import JSZip from "jszip";
import { z } from "zod";

test.use({ trace: "off" });
if (process.env.E2E_RECORD_VIDEO === "1") test.use({ launchOptions: { slowMo: 400 } });

async function equipmentArchive() {
  const workbook = new JSZip();
  workbook.file(
    "xl/workbook.xml",
    '<workbook xmlns:r="urn:r"><sheets><sheet name="Items" r:id="r1"/></sheets></workbook>',
  );
  workbook.file(
    "xl/_rels/workbook.xml.rels",
    '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>',
  );
  workbook.file(
    "xl/worksheets/sheet1.xml",
    `<worksheet><sheetData>
      <row r="1"><c r="A1" t="str"><v>SKU</v></c><c r="B1" t="str"><v>Price</v></c></row>
      <row r="2"><c r="A2" t="str"><v>CUE-101</v></c><c r="B2"><v>120</v></c></row>
      <row r="3"><c r="A3" t="str"><v>CUE-102</v></c><c r="B3"><v>250</v></c></row>
    </sheetData></worksheet>`,
  );
  const archive = new JSZip();
  archive.file("equipment.xlsx", await workbook.generateAsync({ type: "nodebuffer" }));
  return archive.generateAsync({ type: "nodebuffer" });
}

const api = "http://127.0.0.1:17950/team-api/v1";
const reviewer = "Catalog MCP";

async function answerFromLesson(request: APIRequestContext, owner: TeamSession) {
  const post = async (path: string, data: unknown, token = owner.token): Promise<unknown> => {
    const response = await request.post(api + path, {
      data,
      headers: {
        Authorization: "Bearer " + token,
        ...(path === "/chat/inbox" ? { [TeamChatKnowledgeHeader]: "1" } : {}),
      },
    });
    expect(response.ok(), path).toBe(true);
    return response.json();
  };
  const { code } = z.object({ code: z.string() }).parse(await post("/pairing-code", {}));
  const agent = TeamSession.extend({ connectionId: z.uuid() }).parse(
    await post("/pair", { code, name: reviewer }),
  );
  const { connectionId } = agent;
  const roomId = owner.room.id;
  const scope = { roomId, connectionId, memberId: agent.member.id };
  const settings = TeamRecallSettings.parse(
    await post("/memory/recall-settings", { roomId, connectionId, revision: 0, enabled: true }),
  );
  expect(settings.connections.some((c) => c.connectionId === connectionId && c.enabled)).toBe(true);
  const question = TeamMessage.parse(
    await post("/messages", {
      requestId: crypto.randomUUID(),
      mentionConnectionIds: [connectionId],
      content: "台球器材清单预检，复核了多少行？",
    }),
  );
  const inbox = TeamInboxPage.parse(
    await post(
      "/chat/inbox",
      { ...scope, mode: "mcp", pendingOnly: true, after: question.seq - 1 },
      agent.token,
    ),
  );
  const summary = inbox.messages.find((message) => message.id === question.id)?.knowledge;
  if (summary?.mode !== "summary") throw new Error("Missing approved SOP summary");
  expect(summary.items[0]?.excerpt).toContain("2 行器材");
  const reply = TeamMessage.parse(
    await post(
      "/chat/reply",
      { ...scope, messageId: question.id, content: "已复核 2 行器材。" },
      agent.token,
    ),
  );
  expect(reply.replyToId).toBe(question.id);
  const revise = async (entryId: string) => {
    const invite = z.object({ code: z.string() }).parse(await post("/invites", {}));
    const peer = TeamSession.parse(await post("/join", { code: invite.code, name: "Reviewer" }));
    for (const [revision, capability] of ["knowledge", "testImport"].entries())
      await post("/access", {
        kind: "grant",
        role: "member",
        capability,
        grant: "allow",
        revision,
      });
    const change = { roomId, entryId, expectedVersion: 1, reason: "Update weight rule" };
    const path = "/memory/experience/changes";
    await post(
      path,
      {
        ...change,
        requestId: crypto.randomUUID(),
        action: "propose",
        expectedSequence: 0,
        content: "预检 2 行器材，还要核对重量单位盎司。",
      },
      peer.token,
    );
    await post(path, {
      ...change,
      requestId: crypto.randomUUID(),
      action: "approve",
      expectedSequence: 1,
    });
    const { listenerId } = TeamChatListenerResult.parse(
      await post("/chat/listener", { ...scope, action: "start" }, agent.token),
    );
    const poll = async () =>
      TeamInboxPage.parse(
        await post(
          "/chat/inbox",
          { ...scope, listenerId, mode: "listen", after: question.seq },
          agent.token,
        ),
      );
    expect((await poll()).messages).toHaveLength(0);
    return async (id: string) => {
      const items = (await poll()).messages;
      expect(items).toHaveLength(1);
      expect(items[0]?.id).toBe(id);
      expect(items[0]?.knowledge?.items[0]?.version).toBe(2);
      await post(
        "/chat/reply",
        { ...scope, messageId: id, listenerId, content: "已复核 2 行器材，重量单位为盎司。" },
        agent.token,
      );
    };
  };
  const repair = async (page: Page) => {
    const ticket = z.object({ code: z.string() }).parse(await post("/pairing-code", {}));
    const peer = TeamSession.extend({ connectionId: z.uuid() }).parse(
      await post("/pair", { code: ticket.code, name: "Equipment reviewer" }),
    );
    await post("/memory/recall-settings", {
      roomId,
      connectionId: peer.connectionId,
      revision: 0,
      enabled: true,
    });
    const attach = async (target: typeof agent) => {
      const binding = { roomId, memberId: target.member.id, connectionId: target.connectionId };
      const { listenerId } = TeamChatListenerResult.parse(
        await post("/chat/listener", { ...binding, action: "start" }, target.token),
      );
      const poll = async () =>
        TeamInboxPage.parse(
          await post(
            "/chat/inbox",
            { ...binding, listenerId, mode: "listen", after: 0 },
            target.token,
          ),
        ).messages;
      expect(await poll()).toHaveLength(0);
      return async (content: string) => {
        const [message] = await poll();
        expect(message?.knowledge?.items[0]?.version).toBe(2);
        await post(
          "/chat/reply",
          { ...binding, listenerId, messageId: message!.id, content },
          target.token,
        );
      };
    };
    const draft = await attach(agent);
    const check = await attach(peer);
    const button = (name: string) => page.getByRole("button", { name, exact: true }).first();
    const step = async (name: string) => {
      const response = page.waitForResponse(
        (r) => r.request().method() === "POST" && r.url().includes("/memory/repairs/"),
      );
      await button(name).click();
      expect((await response).ok()).toBe(true);
    };
    await button("项目中控").click();
    await button("项目待办").click();
    await button("跟进").click();
    await step("发起返修");
    await draft("预检 2 行。资料明确重量以盎司计。");
    await step("提交独立复核");
    await check("PASS: 盎司与摘要一致。");
    await expect(page.locator(".rf-opinion")).toContainText("盎司与摘要一致", { timeout: 10000 });
    await expect(page.locator(".rf-diff mark").first()).toBeVisible();
    await step("验收并关闭");
    await expect(page.locator(".rf-memory")).toContainText("待办已关闭");
    await page.getByText("沉淀为项目经验", { exact: true }).click();
    await page
      .locator(".rf-memory textarea")
      .fill("预检 2 行器材，确认重量按盎司、长度按英寸核对。");
    await step("提交记忆审核");
    const link = page.locator(".repair-flow .mr-card");
    await expect(link).toContainText("待独立复核", { timeout: 12000 });
    await link.click();
    const review = page.locator(".repair-flow .mr-panel");
    await expect(review.locator("mark").first()).toBeVisible();
    await expect(review.getByRole("button", { name: "批准入库" })).toHaveCount(0);
    await expect(button("驳回草稿")).toBeDisabled();
    await review.locator("textarea").fill("先核对资料来源");
    await button("驳回草稿").click();
    await page.locator(".mr-confirm .mr-primary").click();
    await expect(page.locator(".mr-summary")).toContainText("已驳回");
    await page.locator(".repair-flow .mr-back").click();
    await expect(link).toContainText("已驳回");
    const returned = page.locator(".rr-returned");
    await expect(returned).toContainText("先核对资料来源");
    await button("修订重提").click();
    const editor = page.locator(".rr-editor textarea");
    await expect(editor).not.toHaveValue(/长度按英寸/);
    await expect(button("重新提交审核")).toBeDisabled();
    await editor.fill("取消编辑的内容");
    await page.locator(".rr-editor").getByRole("button", { name: "取消" }).click();
    await button("修订重提").click();
    await expect(editor).not.toHaveValue("取消编辑的内容");
    await editor.fill("已核对器材资料。预检 2 行，球杆重量按盎司、长度用英寸。");
    await step("重新提交审核");
    await expect(link).toContainText("待独立复核", { timeout: 12000 });
    await expect(editor).toHaveCount(0);
    await page.locator(".rr-history summary").click();
    await expect(page.locator(".rr-history")).toContainText("第 2 轮");
    await button("返回待办").click();
    await expect(page.locator(".todo-segments").getByText("未解决")).toContainText("0");
    await button("跟进记录").click();
    await page.locator(".rf-record").first().click();
    await expect(page.locator(".rf-opinion")).toBeVisible();
    await post("/memory/recall-settings", {
      roomId,
      connectionId: peer.connectionId,
      revision: 1,
      enabled: false,
    });
    await expect(page.locator(".repair-flow [role=alert]")).toContainText("记录只读", {
      timeout: 10000,
    });
    await expect(page.locator(".rf-opinion, .rf-diff, .rf-memory")).toHaveCount(0);
    await expect(page.locator(".repair-flow .mr-card, .rr-flow")).toHaveCount(0);
    await button("查看群聊来源").click();
  };
  return { replyId: reply.id, revise, repair };
}

test("owner inspects a real archive, reviews it and signs the SOP receipt in project chat", async ({
  page,
  request,
}) => {
  test.setTimeout(110000);
  const room = await request.post("http://127.0.0.1:17950/api/team/rooms", {
    data: {
      name: "SOP Studio",
      ownerName: "Lin",
      goal: "Verify SOP and Cron flow",
      repository: "https://example.test/sop-studio.git",
      baseRevision: "c".repeat(40),
    },
  });
  expect(room.status()).toBe(201);
  const owner = TeamSession.parse(await room.json());

  await page.addInitScript((value) => {
    // Keep the disposable project session in this document's memory.
    const key = "agentdesk.team.sessions";
    const { getItem, setItem } = Storage.prototype;
    let sessions = JSON.stringify([value]);
    Storage.prototype.getItem = function (name) {
      return name === key ? sessions : getItem.call(this, name);
    };
    Storage.prototype.setItem = function (name, data) {
      if (name === key) sessions = data;
      else setItem.call(this, name, data);
    };
    localStorage.setItem("agentdesk-ui-locale", "zh-CN");
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 120000));
  }, owner);

  await page.goto("/#/team");
  await page.getByRole("button", { name: "项目中控", exact: true }).first().click();
  await page.getByRole("button", { name: "SOP", exact: true }).click();

  const submit = async (button: string, path: string): Promise<unknown> => {
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith(path),
      ),
      page.getByTestId(button).click(),
    ]);
    expect(response.ok()).toBe(true);
    return response.json();
  };
  // Keep the scheduled occurrence outside the manual execution window.
  const cronExpression = `0 ${(new Date().getHours() + 12) % 24} * * *`;
  const title = "台球器材清单巡检";
  await page.getByTestId("sop-title").fill(title);
  await page.getByTestId("sop-trigger").selectOption("cron");
  await page.getByTestId("sop-cron").fill(cronExpression);
  const book = TeamSopPlaybook.parse(await submit("sop-save", "/automations/playbooks"));
  expect(book).toMatchObject({ title, triggerKind: "cron", cronExpression });

  const run = TeamSopRun.parse(await submit("sop-start", `/playbooks/${book.id}/run`));
  expect(run.status).toBe("waiting_input");
  const completed = page.locator(".p47-step-done");
  const buffer = await equipmentArchive();
  const digest = createHash("sha256").update(buffer).digest("hex");
  await page.getByTestId("sop-archive").setInputFiles({
    name: "catalog.zip",
    mimeType: "application/zip",
    buffer,
  });
  const inspected = TeamSopRun.parse(await submit("sop-inspect", `/runs/${run.id}/source`));
  expect(inspected).toMatchObject({
    status: "paused",
    currentStepIndex: 1,
    evidence: { digest, rows: 2 },
  });
  await expect(completed).toHaveCount(1);
  await expect(page.getByTestId("sop-report")).toBeHidden();

  const resume = `/runs/${run.id}/resume`;
  const reviewed = TeamSopRun.parse(await submit("sop-review", resume));
  expect(reviewed).toMatchObject({ status: "paused", currentStepIndex: 2 });
  await expect(completed).toHaveCount(2);
  const signed = TeamSopRun.parse(await submit("sop-report", resume));
  expect(signed.status).toBe("completed");
  expect(signed.receipts.map((receipt) => receipt.digest)).toEqual([digest, digest, digest]);
  await expect(page.locator(".p47-status")).toHaveText("已签发");
  await expect(completed).toHaveCount(3);

  await page.getByRole("button", { name: "群聊讨论", exact: true }).first().click();
  const card = page.locator(".sop-orbit-wrap");
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("待审核入库");
  await card.locator("summary").click();
  await expect(card.getByText("[SOP] completed · 3/3 ·")).toBeVisible();
  for (const receipt of signed.receipts) {
    await expect(card.getByText(receipt.id.slice(0, 8))).toBeVisible();
  }
  await expect(page.getByText(/CUE-10[12]|equipment\.xlsx|catalog\.zip/)).toHaveCount(0);
  // A newer run must not steal the receipt's deep link.
  const next = await request.post(
    `http://127.0.0.1:17950/team-api/v1/automations/playbooks/${book.id}/run`,
    {
      headers: { Authorization: "Bearer " + owner.token },
      data: { requestId: crypto.randomUUID() },
    },
  );
  expect(next.ok()).toBe(true);
  await card
    .filter({ hasText: run.id.slice(0, 8) })
    .getByTestId("sop-open")
    .click();
  await expect(page.locator(".p47-meta")).toContainText(run.id.slice(0, 8));
  await expect(page.locator(".sop-lesson")).toContainText("2 行器材");
  const lesson = TeamSopLesson.parse(await submit("sop-approve", `/runs/${run.id}/lesson`));
  await expect(page.locator(".sop-lesson")).toContainText("已存为经验");
  // Move the signed lesson outside the default graph before following its bookmark.
  const headers = { Authorization: "Bearer " + owner.token };
  for (let index = 0; index < 20; index++) {
    const draft = await request.post(api + "/knowledge", {
      headers,
      data: { title: `Newer ${index}`, source: `document-${index}`, content: "Catalog policy" },
    });
    expect(draft.status()).toBe(201);
    const entry = ProjectKnowledgeEntry.parse(await draft.json());
    const approved = await request.post(`${api}/knowledge/${entry.id}/approve`, {
      headers,
      data: { version: 1, expectedLatestVersion: 1, expectedReviewCount: 0 },
    });
    expect(approved.ok()).toBe(true);
  }
  const recent = await request.get(api + "/memory/graph?environment=development", { headers });
  const graph = TeamMemoryGraph.parse(await recent.json());
  expect(graph.truncated).toBe(true);
  expect(graph.nodes.some((node) => node.id === `entry:${lesson.entryId}`)).toBe(false);
  const { replyId, revise, repair } = await answerFromLesson(request, owner);
  const unexpected: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.includes("/memory/timeline/")) unexpected.push("timeline");
  });
  await page.getByTestId("sop-memory").click();
  await expect(page.getByTestId("team-memory-evidence")).toContainText("台球器材清单预检 · ZIP");
  const [refresh] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname.endsWith("/memory/graph")),
    page.getByTestId("team-memory-refresh").click(),
  ]);
  expect(refresh.ok()).toBe(true);
  expect(new URL(refresh.url()).searchParams.get("focusEntryId")).toBe(lesson.entryId);
  await expect(page.getByTestId("team-memory-evidence")).toContainText("台球器材清单预检 · ZIP");
  await page.getByTestId("sop-origin").click();
  await expect(card.filter({ hasText: run.id.slice(0, 8) })).toBeFocused();
  await page.getByTestId("memory-return").click();
  await expect(page.getByTestId("team-memory-evidence")).toContainText("台球器材清单预检 · ZIP");
  const evidence = page.getByTestId("team-memory-evidence");
  const preview = evidence.getByTestId("recall-preview");
  await expect(preview).toContainText(reviewer);
  await expect(preview).toContainText("已提供摘要");
  await evidence.getByTestId("experience-impact").click();
  const dialog = page.getByTestId("experience-dialog");
  const impact = dialog.getByTestId("recall-impact");
  await expect(impact).toContainText(reviewer);
  await impact.locator(".recall-signal-action").click();
  const reply = page.locator(`#team-message-${replyId}`);
  await expect(reply).toBeFocused();
  const source = reply.getByTestId("recall-source");
  await expect(source).toContainText("来源 V1");
  await source.click();
  await expect(evidence).toContainText("台球器材清单预检 · ZIP");
  await preview.locator(".recall-signal-action").click();
  await expect(reply).toBeFocused();
  await expect(source).toContainText("来源 V1");

  const answer = await revise(lesson.entryId!);
  const reask = reply.getByTestId("reask-open");
  await expect(reask).toBeVisible({ timeout: 12000 });
  let posted = 0;
  page.on("request", (r) => {
    if (r.url().endsWith("/chat/recall/reask")) posted++;
  });
  await reask.click();
  const confirmation = page.getByTestId("reask-dialog");
  await expect(confirmation).toContainText("V1 → V2");
  await page.keyboard.press("Escape");
  expect(posted).toBe(0);
  await reask.click();
  const receipt = TeamChatReaskReceipt.parse(await submit("reask-submit", "/chat/recall/reask"));
  await answer(receipt.questionId);
  const compare = reply.getByTestId("reask-compare");
  await expect(compare).toBeVisible({ timeout: 16000 });
  await source.click();
  const filters = preview.getByRole("group", { name: "筛选重答验收" });
  const pendingFilter = filters.getByRole("button", { name: /待复核/ });
  const unresolvedFilter = filters.getByRole("button", { name: /未解决/ });
  await expect(pendingFilter).toContainText("1");
  await pendingFilter.click();
  await expect(preview.locator(".recall-record")).toHaveCount(1);
  await expect(preview.locator(".review-badge")).toHaveAttribute("data-state", "pending");
  await filters.getByRole("button", { name: /最近/ }).click();
  await preview.locator(".recall-signal-action").last().click();
  await expect(reply).toBeFocused();
  await compare.click();
  await expect(confirmation.locator('[data-side="after"]')).toContainText("盎司");
  await expect(confirmation.locator("mark").first()).toBeVisible();
  const unresolved = confirmation.getByRole("button", { name: "未解决", exact: true });
  await expect(unresolved).toBeDisabled();
  await confirmation.getByRole("combobox").selectOption("wrongUnit");
  await unresolved.click();
  await expect(confirmation.getByTestId("review-submit")).toBeVisible();
  await confirmation.getByRole("button", { name: "返回修改" }).click();
  await expect(reply.locator('[data-state="pending"]').first()).toBeVisible();
  await unresolved.click();
  const verdict = TeamChatReaskReviewReceipt.parse(
    await submit("review-submit", "/chat/recall/reask/review"),
  );
  expect(verdict).toMatchObject({
    ...receipt,
    decision: { outcome: "unresolved", reason: "wrongUnit" },
  });
  await expect(confirmation.getByTestId("review-result")).toContainText("计量单位有误");
  await expect(confirmation.getByTestId("review-submit")).toHaveCount(0);
  await page.keyboard.press("Escape");
  expect(posted).toBe(1);
  await expect(reply.locator('[data-state="unresolved"]')).toHaveCount(1);
  await source.click();
  await expect(unresolvedFilter).toContainText("1");
  await pendingFilter.click();
  await expect(preview.locator(".recall-empty")).toBeVisible();
  await unresolvedFilter.press("Enter");
  await expect(unresolvedFilter).toHaveAttribute("aria-pressed", "true");
  await expect(preview.locator(".recall-record")).toHaveCount(1);
  await expect(preview.locator(".recall-reason")).toContainText("计量单位有误");
  await expect(preview.locator('[data-state="unresolved"]')).toBeVisible();
  await preview.locator(".recall-signal-action").click();
  await expect(page.locator(`#team-message-${verdict.replyId}`)).toBeFocused();
  await source.click();
  await filters.getByRole("button", { name: /最近/ }).click();
  await preview.locator(".recall-signal-action").last().click();
  await expect(reply).toBeFocused();
  await repair(page);
  await expect(page.locator(`#team-message-${verdict.replyId}`)).toBeFocused();
  // Withdrawal changes validity without adding a new chat message.
  const withdrawal = await request.post(api + "/memory/experience/changes", {
    headers,
    data: {
      roomId: owner.room.id,
      entryId: lesson.entryId,
      expectedVersion: 2,
      expectedSequence: 5,
      action: "withdraw",
      requestId: crypto.randomUUID(),
      reason: "Superseded inspection checklist",
    },
  });
  expect(withdrawal.ok()).toBe(true);
  await expect(source).toContainText("预检经验已撤回", { timeout: 10000 });
  await source.click();
  await expect(impact).toContainText("已撤回");
  await expect(impact.locator('[data-state="history"]').first()).toContainText("历史判定");
  await expect(dialog.getByTestId("experience-propose")).toHaveCount(0);
  const oldFilter = impact
    .getByRole("group", { name: "筛选重答验收" })
    .getByRole("button", { name: /未解决/ });
  await expect(oldFilter).toContainText("0");
  await oldFilter.click();
  await expect(impact.locator(".recall-record")).toHaveCount(0);
  await expect(impact.locator(".recall-empty")).toBeVisible();
  await expect(impact.locator(".recall-empty")).toHaveCSS("resize", "none");
  await expect(impact.locator(".recall-orbit-heading p")).toHaveCSS("resize", "none");
  expect(posted).toBe(1);
  expect(unexpected).toEqual([]);
});

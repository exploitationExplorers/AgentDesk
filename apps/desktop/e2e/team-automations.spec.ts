import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import {
  ProjectKnowledgeEntry,
  TeamMemoryGraph,
  TeamSession,
  TeamSopLesson,
  TeamSopPlaybook,
  TeamSopRun,
} from "@agentdesk/shared";
import JSZip from "jszip";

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

test("owner inspects a real archive, reviews it and signs the SOP receipt in project chat", async ({
  page,
  request,
}) => {
  test.setTimeout(60000);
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
  const api = "http://127.0.0.1:17950/team-api/v1";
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
  expect(unexpected).toEqual([]);
});

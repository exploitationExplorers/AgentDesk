import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TeamOperationSnapshot, TeamSession } from "@agentdesk/shared";
import { expect, test, type Page } from "@playwright/test";
import { z } from "zod";

const Sessions = z.object({ owner: TeamSession, operator: TeamSession });
const Ledger = z.object({
  records: z.array(z.object({ id: z.string(), snapshot: TeamOperationSnapshot })),
  writeAttempts: z.array(z.string()),
  receipts: z.array(
    z.object({
      id: z.string(),
      recordId: z.string(),
      outcome: z.enum(["applied", "conflict"]),
      expectedRevision: z.string(),
      requestedValue: z.string(),
      snapshot: TeamOperationSnapshot,
    }),
  ),
  receiptReads: z.array(z.object({ id: z.string(), available: z.boolean() })),
});

function readFixture(name: string): unknown {
  const directory = process.env.E2E_IMAGE_OPERATIONS_DIR;
  if (!directory) throw new Error("Missing image operations fixture directory");
  return JSON.parse(readFileSync(join(directory, name), "utf8"));
}

function operationsPanel(page: Page) {
  return page.getByRole("region", { name: "运营操作" });
}

async function openTeam(page: Page, session: TeamSession, baseURL: string) {
  await page.addInitScript((value) => {
    localStorage.setItem("agentdesk.team.sessions", JSON.stringify([value]));
  }, session);
  await page.goto(new URL("/#/team", baseURL).href);
}

test("reviews an uncertain image update without replaying it and separately approves its restoration", async ({
  browser,
  page: owner,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Missing team server URL");
  const sessions = Sessions.parse(readFixture("sessions.json"));
  const readLedger = () => Ledger.parse(readFixture("ledger.json"));
  const initialRecords = readLedger().records;
  const source = "请更新样例商品的图片，再核对保存结果。";
  const image = "https://images.example.com/new.webp";
  const operatorContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  try {
    const operator = await operatorContext.newPage();
    await openTeam(operator, sessions.operator, baseURL);
    await operator.getByLabel("发送到项目群").fill(source);
    await operator.getByRole("button", { name: "发送群消息" }).click();
    await operator
      .getByRole("article")
      .filter({ hasText: source })
      .getByRole("button", { name: "关联运营操作" })
      .click();
    const operatorPanel = operationsPanel(operator);
    await operatorPanel.getByLabel("操作类型").selectOption("record.image.update");
    await operatorPanel.getByLabel("新图片 HTTPS 地址").fill(image);
    await operatorPanel.getByLabel("记录名称").fill("样例商品");
    await operatorPanel.getByRole("button", { name: "查询记录" }).click();
    const candidates = operatorPanel.getByLabel("选择记录（名称和 ID）");
    await expect(candidates.getByRole("option")).toHaveText([
      "请选择一条记录",
      "样例商品（product-a）",
      "样例商品（product-b）",
    ]);
    const submit = operatorPanel.getByRole("button", { name: "提交修改预览" });
    await expect(submit).toBeDisabled();
    await candidates.selectOption("product-a");
    await submit.click();
    await expect(operatorPanel.getByRole("article").getByRole("status")).toHaveText("待审批");
    await expect(operatorPanel.getByRole("button", { name: "批准预览" })).toHaveCount(0);
    expect(readLedger().writeAttempts).toEqual([]);

    await openTeam(owner, sessions.owner, baseURL);
    await owner
      .getByRole("article")
      .filter({ hasText: source })
      .getByRole("button", { name: "关联运营操作" })
      .click();
    const ownerPanel = operationsPanel(owner);
    const update = ownerPanel
      .getByRole("article")
      .filter({ has: owner.getByRole("heading", { name: "更新记录图片", exact: true }) });
    await expect(update).toContainText("样例商品（product-a）");
    await expect(update).toContainText(source);
    await update.getByRole("button", { name: "批准预览" }).click();
    await expect(update.getByRole("status")).toHaveText("已批准 · 待执行");
    await expect(operatorPanel.getByRole("article").getByRole("status")).toHaveText(
      "已批准 · 待执行",
    );
    await expect(operatorPanel.getByRole("button", { name: "执行修改" })).toHaveCount(0);
    expect(readLedger().writeAttempts).toEqual([]);

    await update.getByRole("button", { name: "执行修改" }).click();
    await expect(update.getByRole("status")).toHaveText("结果待核对");
    await expect(update.getByRole("button", { name: "执行修改" })).toHaveCount(0);
    const uncertain = readLedger();
    expect(uncertain.writeAttempts).toHaveLength(1);
    expect(uncertain.records.find((record) => record.id === "product-a")?.snapshot.value).toBe(
      image,
    );
    expect(uncertain.receiptReads).toEqual([{ id: uncertain.writeAttempts[0], available: false }]);

    await update.getByRole("button", { name: "重新查询回执" }).click();
    await expect(update.getByRole("status")).toHaveText("已完成 · 读回一致");
    await expect(update.getByText("读回结果", { exact: true }).locator("..")).toContainText(image);
    expect(readLedger().writeAttempts).toEqual(uncertain.writeAttempts);

    await update.getByRole("button", { name: "发起恢复预览" }).click();
    const restore = ownerPanel
      .getByRole("article")
      .filter({ has: owner.getByRole("heading", { name: "恢复记录图片", exact: true }) });
    await expect(restore.getByRole("status")).toHaveText("待审批");
    await expect(restore).toContainText(source);
    await expect(restore.getByText("拟修改为", { exact: true }).locator("..")).toContainText(
      "未设置",
    );
    expect(readLedger().writeAttempts).toEqual(uncertain.writeAttempts);
    await restore.getByRole("button", { name: "批准预览" }).click();
    await expect(restore.getByRole("status")).toHaveText("已批准 · 待执行");
    await restore.getByRole("button", { name: "执行修改" }).click();
    await expect(restore.getByRole("status")).toHaveText("已完成 · 读回一致");
    await expect(restore.getByText("读回结果", { exact: true }).locator("..")).toContainText(
      "未设置",
    );
    await restore.getByRole("button", { name: "查看群聊原消息" }).click();
    await expect(owner.getByRole("article").filter({ hasText: source })).toBeInViewport();

    const final = readLedger();
    expect(final.receipts).toHaveLength(2);
    const [updateReceipt, restoreReceipt] = final.receipts;
    if (!updateReceipt || !restoreReceipt) throw new Error("Missing connector receipts");
    expect(final.writeAttempts).toEqual([updateReceipt.id, restoreReceipt.id]);
    expect(final.receiptReads).toEqual([
      { id: updateReceipt.id, available: false },
      { id: updateReceipt.id, available: true },
      { id: restoreReceipt.id, available: true },
    ]);
    expect(updateReceipt).toMatchObject({
      outcome: "applied",
      recordId: "product-a",
      expectedRevision: "initial-a",
      requestedValue: image,
      snapshot: { value: image },
    });
    expect(restoreReceipt).toMatchObject({
      outcome: "applied",
      recordId: "product-a",
      expectedRevision: updateReceipt.snapshot.revision,
      requestedValue: "",
      snapshot: { value: "" },
    });
    expect(final.records).toEqual(
      initialRecords.map((record) =>
        record.id === "product-a" ? { ...record, snapshot: restoreReceipt.snapshot } : record,
      ),
    );
  } finally {
    await operatorContext.close();
  }
});

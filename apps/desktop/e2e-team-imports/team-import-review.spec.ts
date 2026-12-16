import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import JSZip from "jszip";
import { TeamSession } from "@agentdesk/shared";

interface FixtureSessions {
  owner: TeamSession;
  operator: TeamSession;
  adminOrigin: string;
}

function loadFixture(): FixtureSessions {
  const dir = process.env.E2E_TEAM_IMPORTS_DIR;
  if (!dir) throw new Error("Missing E2E_TEAM_IMPORTS_DIR");
  const raw = JSON.parse(readFileSync(join(dir, "sessions.json"), "utf8")) as {
    owner: unknown;
    operator: unknown;
    adminOrigin: string;
  };
  return {
    owner: TeamSession.parse(raw.owner),
    operator: TeamSession.parse(raw.operator),
    adminOrigin: raw.adminOrigin,
  };
}

/** Build a realistic 24-row + 1-PNG ZIP without any external business repo or ExcelJS dependency. */
async function buildCatalogZip(variant: "primary" | "row_error"): Promise<Buffer> {
  const headers = [
    ["A", "资料编号"],
    ["B", "品类"],
    ["C", "品牌"],
    ["D", "系列"],
    ["E", "型号"],
    ["F", "类型"],
    ["G", "尺寸"],
    ["H", "规格"],
    ["I", "材质"],
    ["J", "厚度"],
    ["K", "颜色"],
    ["L", "包装"],
    ["M", "产地"],
    ["N", "重量"],
    ["O", "说明"],
    ["P", "配件"],
    ["Q", "其他"],
    ["R", "参考价格"],
  ] as const;
  const headerXml = `<row r="1">${headers
    .map(([col, name]) => `<c r="${col}1" t="str"><v>${name}</v></c>`)
    .join("")}</row>`;
  const rowsXml: string[] = [headerXml];
  for (let i = 1; i <= 24; i++) {
    const r = i + 1;
    const model =
      variant === "primary" ? (i === 1 ? "Nova-Pro" : i === 2 ? "nova-pro" : `S${i}`) : `ERR-${i}`;
    const weightCell =
      variant === "primary" && i === 3
        ? `<c r="N${r}"><v>320</v></c>`
        : `<c r="N${r}" t="s"><v>0</v></c>`;
    rowsXml.push(
      `<row r="${r}">` +
        `<c r="A${r}" t="str"><v>P${i}</v></c>` +
        `<c r="B${r}" t="str"><v>样例</v></c>` +
        `<c r="C${r}" t="str"><v>Nova</v></c>` +
        `<c r="E${r}" t="str"><v>${model}</v></c>` +
        `<c r="J${r}" t="inlineStr"><is><t></t></is></c>` +
        weightCell +
        `<c r="R${r}"><v>320</v></c>` +
        `</row>`,
    );
  }
  const workbook = new JSZip();
  workbook.file(
    "xl/workbook.xml",
    '<workbook xmlns:r="urn:r"><sheets><sheet name="商品资料" r:id="r1"/></sheets></workbook>',
  );
  workbook.file(
    "xl/_rels/workbook.xml.rels",
    '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>',
  );
  workbook.file("xl/sharedStrings.xml", "<sst><si><t></t></si></sst>");
  workbook.file(
    "xl/worksheets/sheet1.xml",
    `<worksheet><sheetData>${rowsXml.join("")}</sheetData></worksheet>`,
  );
  const archive = new JSZip();
  archive.file("catalog.xlsx", await workbook.generateAsync({ type: "nodebuffer" }));
  archive.file(
    "images/photo.png",
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4////fwAJ+wP+L8iG2AAAAABJRU5ErkJggg==",
      "base64",
    ),
  );
  return archive.generateAsync({ type: "nodebuffer" });
}

test("operator standalone console: pause/reload/resume single upload, row-error diagnosis, history and sign-out", async ({
  page,
  request,
}) => {
  const { owner, operator, adminOrigin } = loadFixture();
  const primaryZip = await buildCatalogZip("primary");
  const errorZip = await buildCatalogZip("row_error");

  const stats = async () =>
    (await (await request.get(`${adminOrigin}/__e2e/stats`)).json()) as {
      writes: number;
      checked: boolean;
    };

  await page.addInitScript(
    (sessions) => {
      localStorage.setItem("agentdesk.team.sessions", JSON.stringify(sessions));
      localStorage.setItem("agentdesk-ui-locale", "zh-CN");
    },
    [operator, owner],
  );

  await page.goto("/#/team");
  await expect(page.locator(".agent-node")).toHaveCount(4);

  // Verify compact mobile layout has zero horizontal overflow and clear central caption.
  await page.setViewportSize({ width: 390, height: 844 });
  const compactCheck = await page.evaluate(() => {
    const label = document.querySelector(".core-label")?.getBoundingClientRect();
    const nodes = Array.from(document.querySelectorAll(".agent-node")).map((el) =>
      el.getBoundingClientRect(),
    );
    const overlaps =
      label &&
      nodes.some(
        (n) =>
          !(
            n.right <= label.left ||
            n.left >= label.right ||
            n.bottom <= label.top ||
            n.top >= label.bottom
          ),
      );
    return {
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      overlaps: Boolean(overlaps),
    };
  });
  expect(compactCheck.overflow).toBe(false);
  expect(compactCheck.overlaps).toBe(false);
  await page.setViewportSize({ width: 1440, height: 900 });

  // Open import monitor and confirm browser visual mode + reversible state.
  await page.locator(".scenario-chip").last().click();
  await expect(page.getByText("浏览器可视化模式")).toBeVisible();

  await page.locator("input[type=file]").setInputFiles({
    name: "nova-2026.zip",
    mimeType: "application/zip",
    buffer: primaryZip,
  });

  await expect(page.getByText("已将 47 个空字符串修复为真正的空单元格")).toBeVisible();
  await expect(page.getByText(/E2 · E3/)).toBeVisible();
  await expect(page.getByText(/N4 · R4/)).toBeVisible();
  await expect(page.getByText("尚未发出请求 · 可随时暂停或终止")).toBeVisible();
  expect((await stats()).writes).toBe(0);

  // Confirm warnings -> wait for admin capture -> pause -> reload -> verify zero writes.
  await page.getByRole("button", { name: "已核对，保留原值并继续", exact: true }).click();
  await expect(page.getByRole("img", { name: /后台操作画面/ })).toBeVisible({ timeout: 22_000 });
  await page.getByRole("button", { name: "暂停上传", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("已暂停，尚未提交后台");

  await page.reload();
  await page.locator(".scenario-chip").last().click();
  await expect(page.getByRole("button", { name: "恢复自动预检", exact: true })).toBeVisible();
  expect((await stats()).writes).toBe(0);

  // Resume -> verify irreversible notice + single multipart upload + ready receipt.
  await page.getByRole("button", { name: "恢复自动预检", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("预检通过，尚未确认导入", {
    timeout: 35_000,
  });
  await expect(page.getByText("已发出预检请求 · 无法撤回")).toBeVisible();
  const afterPrimary = await stats();
  expect(afterPrimary.writes).toBe(1);
  expect(afterPrimary.checked).toBe(true);

  // Verify synced receipt in group chat.
  await page.getByRole("button", { name: "群聊讨论", exact: true }).click();
  await expect(page.getByText(/修复 47 处 · 提醒 2 处/).last()).toBeVisible();

  // Scenario 2: backend row-level error + read-only diagnosis assist + recent history.
  await request.post(`${adminOrigin}/__e2e/scenario`, { data: { scenario: "row_error" } });
  await page.getByRole("button", { name: "实况", exact: true }).click();
  await expect(page.getByText("最近预检记录")).toBeVisible();
  await page.locator("input[type=file]").setInputFiles({
    name: "row-error.zip",
    mimeType: "application/zip",
    buffer: errorZip,
  });
  await expect(page.getByRole("status")).toContainText("预检存在差异，请核对后台批次", {
    timeout: 40_000,
  });
  await expect(page.getByText("后台行级校验错误（1 项）")).toBeVisible();
  await expect(page.getByText(/FormatException: invalid numeric format/)).toBeVisible();

  await page.getByRole("button", { name: "生成异常诊断建议", exact: true }).click();
  await expect(page.getByText("智能辅助诊断建议（只读，不自动写库）")).toBeVisible();
  await expect(page.getByText(/N2/).first()).toBeVisible();

  // Verify operator sign-out cleanly clears operator session and switches to remaining identity.
  const switcher = page.getByLabel("切换项目身份");
  await switcher.selectOption("signout");
  await expect(switcher.locator("option:checked")).toContainText("Lin");
});

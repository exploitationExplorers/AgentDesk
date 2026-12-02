import { expect, test, type Page } from "@playwright/test";
import type { Approval } from "@agentdesk/shared";
import { projects, responses } from "../scripts/readme-fixtures";

const timestamp = "2026-12-02T00:00:00Z";

async function openEnglishWorkbench(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("agentdesk-ui-locale", "en");
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 86_400_000));
  });
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice(4);
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (path === "/events") {
      return route.fulfill({ contentType: "text/event-stream", body: ": fixture\n\n" });
    }
    return route.fulfill({ json: responses[path] ?? [] });
  });
}

function pendingApproval(id: string, overrides?: Partial<Approval>): Approval {
  return {
    id,
    kind: "tool",
    risk: "confirm",
    title: `Review ${id}`,
    detail: "Fixture",
    payload: { tool: "fs.write" },
    status: "pending",
    createdAt: timestamp,
    resolvedAt: null,
    ...overrides,
  };
}

test("command palette routes by keyboard and localizes a project launch failure", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openEnglishWorkbench(page);
  const project = { ...projects[0]!, id: "duplicate-one", name: "Shared project" };
  const second = { ...project, id: "duplicate-two" };
  await page.route("**/api/projects", (route) => route.fulfill({ json: [project, second] }));
  const launchTargets: unknown[] = [];
  await page.route(`**/api/projects/${second.id}/launch`, (route) => {
    launchTargets.push(route.request().postDataJSON());
    return route.fulfill({ status: 409, json: { error: { message: "Cursor is unavailable" } } });
  });

  await page.goto("/#/settings?tab=general");
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const search = palette.getByRole("combobox");
  await expect(search).toBeFocused();
  await search.fill("zzzzzz");
  await expect(palette.getByText("No matches")).toBeVisible();
  await search.fill("Trending");
  await search.press("Enter");
  await expect(page).toHaveURL(/#\/feed$/);
  await expect(palette).toHaveCount(0);

  const navigation = page.getByRole("button", { name: "Open main navigation" });
  await navigation.click();
  await page.getByRole("button", { name: "Search or go to" }).click();
  await search.fill("Shared project");
  const cursorResults = palette.getByRole("group", { name: "Open in Cursor" });
  await expect(cursorResults.getByRole("option")).toHaveCount(2);
  await cursorResults.getByRole("option").nth(1).click();
  const error = page.getByText("Could not open the project", { exact: true });
  await expect(error).toBeVisible();
  expect(launchTargets).toEqual([{ target: "cursor" }]);
  await page.getByRole("button", { name: "Dismiss notification" }).click();
  await expect(error).toHaveCount(0);
});

test("bulk rejection keeps failed decisions available and never rejects questions", async ({
  page,
}) => {
  await openEnglishWorkbench(page);
  const legacyCommand = pendingApproval("legacy-command", {
    title: "执行命令：node -e 'sample'",
    payload: { args: { purpose: "node -e 'sample'" } },
    risk: "dangerous",
  });
  const fileWrite = pendingApproval("file-write");
  const question = pendingApproval("follow-up", { kind: "question" });
  const pending = new Map(
    [legacyCommand, fileWrite, question].map((approval) => [approval.id, approval]),
  );
  const submitted: { id: string; body: unknown }[] = [];
  let failFileDecision = true;

  await page.route("**/api/approvals?status=pending", (route) =>
    route.fulfill({ json: [...pending.values()] }),
  );
  await page.route("**/api/approvals/*", (route) => {
    const id = new URL(route.request().url()).pathname.split("/").at(-1)!;
    submitted.push({ id, body: route.request().postDataJSON() });
    if (id === fileWrite.id && failFileDecision) {
      return route.fulfill({ status: 409, json: { error: { message: "Please retry" } } });
    }
    const approval = pending.get(id);
    pending.delete(id);
    return route.fulfill({ json: { ...approval, status: "rejected" } });
  });

  await page.goto("/#/settings?tab=general");
  await expect(page.getByText("High risk", { exact: true })).toBeVisible();
  await expect(page.getByText("Continue the current task", { exact: true })).toBeVisible();
  await expect(page.getByText(/node -e/)).toHaveCount(0);
  await page.getByRole("button", { name: "Reject all", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("Could not complete the action. Try again.");
  await expect(page.getByText(fileWrite.title, { exact: true })).toBeVisible();
  expect(submitted).toEqual(
    expect.arrayContaining([
      { id: legacyCommand.id, body: { approved: false } },
      { id: fileWrite.id, body: { approved: false } },
    ]),
  );
  expect(submitted).toHaveLength(2);

  failFileDecision = false;
  await page.getByRole("button", { name: "Reject", exact: true }).click();
  await expect(page.getByText(fileWrite.title, { exact: true })).toHaveCount(0);
  expect(submitted.at(-1)).toEqual({ id: fileWrite.id, body: { approved: false } });
  expect([...pending.keys()]).toEqual([question.id]);
});

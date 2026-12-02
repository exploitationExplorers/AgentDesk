import { expect, test } from "@playwright/test";
import type { AiCommitPreview } from "@agentdesk/shared";
import { projects, responses } from "../scripts/readme-fixtures";

test("project filters, pagination, details and write previews use the selected language", async ({
  page,
}) => {
  const localProjects = Array.from({ length: 13 }, (_, index) => ({
    ...projects[0]!,
    id: `project-${index + 1}`,
    name: `Project ${index + 1}`,
  }));
  const lastProject = localProjects[12]!;
  const preview: AiCommitPreview = {
    projectId: lastProject.id,
    branch: "main",
    status: " M docs.md",
    stagedFiles: [],
    unstagedFiles: ["docs.md"],
    hasStaged: false,
    hasUnstaged: true,
    ahead: 0,
    willStageAll: true,
    suggestedMessage: "docs: update the project guide",
    diffPreview: "+Example content",
  };
  await page.addInitScript(() => {
    localStorage.setItem("agentdesk-ui-locale", "en");
    localStorage.setItem("agentdesk.diskNagUntil", String(Date.now() + 86_400_000));
  });
  let commitsStarted = 0;
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice(4);
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204 });
    if (path === "/events") {
      return route.fulfill({ contentType: "text/event-stream", body: ": fixture\n\n" });
    }
    if (path === "/projects") return route.fulfill({ json: localProjects });
    if (path === `/projects/${lastProject.id}/ai-commit/preview`) {
      return route.fulfill({ json: preview });
    }
    if (path.endsWith("/ai-commit")) commitsStarted++;
    return route.fulfill({ json: responses[path] ?? [] });
  });

  await page.goto("/#/projects");
  await expect(page.getByRole("heading", { name: "Projects", exact: true })).toBeVisible();
  const list = page.getByRole("region", { name: "Project list" });
  await list.getByRole("button", { name: "Next page" }).click();
  const project = list.getByRole("button", { name: `View project ${lastProject.name}` });
  await expect(project).toBeVisible();
  await project.click();
  const drawer = page.getByRole("dialog", { name: lastProject.name, exact: true });
  await expect(drawer.getByRole("heading", { name: "Recent commits" })).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Project knowledge" })).toBeVisible();
  await drawer.getByRole("button", { name: "Close", exact: true }).click();
  await expect(drawer).toHaveCount(0);

  await list.getByRole("button", { name: "AI commit and push", exact: true }).click();
  const commit = page.getByRole("dialog", { name: `AI commit and push · ${lastProject.name}` });
  await expect(commit.getByRole("textbox", { name: "Commit message" })).toHaveValue(
    preview.suggestedMessage,
  );
  await commit.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(commit).toHaveCount(0);
  expect(commitsStarted).toBe(0);

  const search = page.getByRole("textbox", { name: "Search projects", exact: true });
  await search.fill("missing repository");
  await expect(page.getByText("No matching projects", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Reset filters", exact: true }).click();
  await expect(
    list.getByRole("button", { name: "View project Project 1", exact: true }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Add", exact: true }).click();
  const addProject = page.getByRole("dialog", { name: "Add project", exact: true });
  await addProject.getByRole("button", { name: "Local folder", exact: true }).click();
  await expect(
    addProject.getByRole("button", { name: "Choose folder", exact: true }),
  ).toBeVisible();
  await expect(addProject.getByRole("button", { name: "Add", exact: true })).toBeDisabled();
});

import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { AgentModelBinding, Provider } from "@agentdesk/shared";

const sidecarUrl = "http://127.0.0.1:17950/api";

async function createProvider(request: APIRequestContext, name: string) {
  const response = await request.post(`${sidecarUrl}/providers`, {
    data: {
      name,
      api: "openai-completions",
      baseUrl: "https://models.example.test/v1",
      models: ["test-model"],
      defaultModel: "test-model",
      source: "manual",
      enabled: true,
    },
  });
  expect(response.status()).toBe(201);
  return Provider.parse(await response.json());
}

test.beforeEach(async ({ page }) => {
  await page.route("**/api/disk/status*", (route) =>
    route.fulfill({ json: { status: "ok", volumes: [] } }),
  );
  await page.addInitScript(() => localStorage.setItem("agentdesk-ui-locale", "en"));
});

test("validates and persists localized provider limits and preserves existing fallback order", async ({
  page,
  request,
}) => {
  const [firstFallback, secondFallback] = await Promise.all([
    createProvider(request, "First fallback"),
    createProvider(request, "Second fallback"),
  ]);
  await page.goto("/#/settings?tab=providers");
  await page.getByRole("button", { name: "Add provider" }).click();
  const editor = page.getByRole("dialog", { name: "Add model provider" });
  await expect(editor).toHaveAttribute("lang", "en");
  await expect(editor.getByRole("button", { name: "Close" })).toBeVisible();
  await editor.getByRole("textbox", { name: "Name", exact: true }).fill("Example gateway");
  await editor.getByRole("textbox", { name: "Base URL" }).fill("https://gateway.example.test/v1");
  await editor.getByRole("textbox", { name: /^Models/ }).fill("demo-model, demo-model");
  await editor.getByRole("button", { name: "64K" }).click();
  const outputLimit = editor.getByRole("spinbutton", { name: "demo-model maximum output" });
  await outputLimit.fill("32768");
  await expect(editor.getByText(/maximum output must be less than half/)).toBeVisible();
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor.getByRole("alert")).toContainText(
    "demo-model requires an integer context window",
  );
  await outputLimit.fill("2048");
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Edit Example gateway", exact: true }),
  ).toBeVisible();
  const providersResponse = await request.get(`${sidecarUrl}/providers`);
  const providers = Provider.array().parse(await providersResponse.json());
  const gateway = providers.find(({ name }) => name === "Example gateway");
  expect(gateway).toMatchObject({
    models: ["demo-model"],
    defaultModel: "demo-model",
    modelLimits: { "demo-model": { contextWindow: 65536, maxOutputTokens: 2048 } },
  });
  if (!gateway) throw new Error("Expected the saved gateway");

  const fallbackProviderIds = [firstFallback.id, secondFallback.id];
  const setup = await request.put(`${sidecarUrl}/agent-bindings`, {
    data: [{ agent: "code", providerId: gateway.id, model: "demo-model", fallbackProviderIds }],
  });
  expect(setup.ok()).toBe(true);
  await page.getByRole("tab", { name: "Agent models" }).click();
  await page
    .getByRole("combobox", { name: "Research provider", exact: true })
    .selectOption(gateway.id);
  await page.getByRole("button", { name: "Save bindings" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Bindings saved" })).toBeVisible();
  const bindingsResponse = await request.get(`${sidecarUrl}/agent-bindings`);
  const bindings = AgentModelBinding.array().parse(await bindingsResponse.json());
  expect(bindings).toEqual(
    expect.arrayContaining([
      { agent: "code", providerId: gateway.id, model: "demo-model", fallbackProviderIds },
      { agent: "research", providerId: gateway.id, model: "demo-model", fallbackProviderIds: [] },
    ]),
  );
});

test("clears the scanned import selection when the .env path changes", async ({
  page,
}, testInfo) => {
  const file = testInfo.outputPath("provider-fixture.env");
  await mkdir(dirname(file), { recursive: true });
  const fixtureKey = `fixture-${testInfo.testId}`;
  await writeFile(file, `OPENAI_API_KEY=${fixtureKey}\nOPENAI_MODEL=test-model\n`);

  await page.goto("/#/settings?tab=providers");
  await page.getByRole("button", { name: "Import API keys" }).click();
  const importer = page.getByRole("dialog", { name: "Import existing API keys" });
  await importer.getByRole("button", { name: ".env file", exact: true }).click();
  const path = importer.getByRole("textbox", { name: ".env file path" });
  await path.fill(file);
  await importer.getByRole("button", { name: "Scan" }).click();
  await expect(importer.getByRole("checkbox", { name: /OpenAI/ })).toBeChecked();
  await expect(importer.getByRole("button", { name: "Import selected (1)" })).toBeEnabled();
  await path.fill(`${file}.changed`);
  await expect(importer.getByRole("checkbox")).toHaveCount(0);
  await expect(importer.getByRole("button", { name: "Import selected (0)" })).toBeDisabled();
});

import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";
import { buildModel, type ResolvedModel } from "@agentdesk/agent-core";
import type { TeamImportReport } from "@agentdesk/shared";
import { buildRestrictedModelDiagnosis } from "../src/services/team-import-diagnosis";

const syntheticApiKey = ["sk", "1234567890abcdef1234567890"].join("-");

function sampleJob(overrides: Partial<TeamImportReport> = {}): TeamImportReport {
  return {
    id: randomUUID(),
    memberId: randomUUID(),
    revision: 3,
    stage: "needs_attention",
    mode: "api",
    irreversible: true,
    attemptEpoch: 1,
    commitState: "reconciled",
    events: [{ stage: "needs_attention", at: new Date().toISOString(), memberId: randomUUID() }],
    fixes: ["J2"],
    warnings: [{ kind: "duplicate", cells: "E2, E3" }],
    images: 2,
    rows: 10,
    failed: 1,
    rowErrors: [
      {
        row: 4,
        column: "Weight",
        cell: "N4",
        message: `Invalid numeric value with token ${syntheticApiKey} for ops@example.test`,
      },
    ],
    ...overrides,
  };
}

const fakeResolvedModel: ResolvedModel = {
  model: buildModel(
    {
      id: "room-1",
      name: "team-planner",
      api: "openai-completions",
      baseUrl: "https://example.invalid/v1",
    },
    "gpt-5.4-mini",
  ),
  apiKey: "unit-test-only",
  providerId: "room-1",
  providerName: "team-planner",
};

describe("restricted read-only model import diagnosis", () => {
  it("returns model diagnosis with masked evidence when a room model is configured", async () => {
    let seenPrompt = "";
    const diagnosis = await buildRestrictedModelDiagnosis(sampleJob(), {
      roomId: "room-1",
      resolveModel: async () => fakeResolvedModel,
      complete: async (options) => {
        seenPrompt =
          typeof options.prompt === "string" ? options.prompt : JSON.stringify(options.prompt);
        return {
          text: JSON.stringify({
            summary:
              "Row 4 Weight failed numeric validation; verify source workbook before re-export.",
            suggestions: [
              "Inspect cell N4 on row 4 and confirm whether it should be blank or numeric.",
              "Resolve case-only duplicate model keys in E2 and E3 before creating a new ZIP.",
            ],
          }),
          stopReason: "stop",
          usage: { input: 10, output: 10, total: 20, cacheRead: 0, cacheWrite: 0 },
          model: fakeResolvedModel.model.id,
          provider: fakeResolvedModel.providerName,
        } as never;
      },
    });

    expect(diagnosis.source).toBe("model");
    expect(diagnosis.summary).toContain("Row 4 Weight");
    expect(diagnosis.suggestions).toHaveLength(2);
    // Secret-like tokens and emails in upstream error messages must be masked before reaching the model.
    expect(seenPrompt).not.toContain(syntheticApiKey);
    expect(seenPrompt).not.toContain("ops@example.test");
    expect(seenPrompt).toContain("{{MASK_API_KEY_");
  });

  it("degrades gracefully to deterministic rule diagnosis when model is missing or fails", async () => {
    const noModel = await buildRestrictedModelDiagnosis(sampleJob(), {
      roomId: "room-1",
      resolveModel: async () => undefined,
    });
    expect(noModel.source).toBe("rules");
    expect(noModel.suggestions.length).toBeGreaterThan(0);

    const malformed = await buildRestrictedModelDiagnosis(sampleJob(), {
      roomId: "room-1",
      resolveModel: async () => fakeResolvedModel,
      complete: async () => {
        throw new Error("provider down");
      },
    });
    expect(malformed.source).toBe("rules");
    expect(malformed.suggestions.length).toBeGreaterThan(0);
  });
});

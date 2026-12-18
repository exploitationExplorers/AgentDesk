import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vite-plus/test";
import { ProjectKnowledgeConflict, ProjectKnowledgeEntry, type Project } from "@agentdesk/shared";
import { createContainer, type Container } from "../src/container";
import { loadConfig } from "../src/config";
import { createApp } from "../src/http/app";

let container: Container;
let firstProject: Project;
let secondProject: Project;
const input = {
  title: "Order state",
  source: "docs/orders.md",
  content: "Orders begin as drafts.",
};

beforeAll(async () => {
  const root = mkdtempSync(join(tmpdir(), "agentdesk-knowledge-"));
  container = await createContainer(
    { ...loadConfig({ AGENTDESK_DATA_DIR: root }), token: "test" },
    { inMemory: true },
  );
  const createProject = async () => {
    const directory = mkdtempSync(join(tmpdir(), "knowledge-project-"));
    execFileSync("git", ["init", directory], { stdio: "ignore" });
    return container.projects.add(directory);
  };
  firstProject = await createProject();
  secondProject = await createProject();
});

afterAll(async () => {
  await container.dispose();
});

function request(projectId: string, suffix = "", body?: unknown, token = "test") {
  return createApp(container).request(`/api/projects/${projectId}/knowledge${suffix}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", "X-AgentDesk-Token": token },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

it("keeps candidate versions private to their project and preserves approved history", async () => {
  const created = await request(firstProject.id, "", input);
  expect(created.status).toBe(201);
  const entry = ProjectKnowledgeEntry.parse(await created.json());
  expect(entry.approvedVersion).toBeNull();
  expect(await (await request(secondProject.id)).json()).toEqual([]);
  const approvalPath = `/${entry.id}/approval`;
  const revisionPath = `/${entry.id}/revisions`;
  expect(
    (
      await request(secondProject.id, approvalPath, {
        version: 1,
        expectedLatestVersion: 1,
        expectedReviewCount: 0,
      })
    ).status,
  ).toBe(404);
  expect(
    (
      await request(
        firstProject.id,
        approvalPath,
        { version: 1, expectedLatestVersion: 1, expectedReviewCount: 0 },
        "wrong",
      )
    ).status,
  ).toBe(401);
  expect(
    (
      await request(firstProject.id, approvalPath, {
        version: 1,
        expectedLatestVersion: 1,
        expectedReviewCount: 0,
      })
    ).status,
  ).toBe(200);
  const revision = { ...input, content: "Orders may also be archived.", expectedVersion: 1 };
  const revisions = await Promise.all([
    request(firstProject.id, revisionPath, revision),
    request(firstProject.id, revisionPath, revision),
  ]);
  expect(revisions.map((response) => response.status).sort()).toEqual([201, 409]);
  const revised = ProjectKnowledgeEntry.parse(
    await revisions.find((response) => response.status === 201)!.json(),
  );
  expect(revised.revisions.map((item) => item.version)).toEqual([1, 2]);
  expect(revised.approvedVersion).toBe(1);
  expect(
    (
      await request(firstProject.id, approvalPath, {
        version: 2,
        expectedLatestVersion: 1,
        expectedReviewCount: 1,
      })
    ).status,
  ).toBe(409);
  expect(
    (
      await request(firstProject.id, approvalPath, {
        version: 2,
        expectedLatestVersion: 2,
        expectedReviewCount: 1,
      })
    ).status,
  ).toBe(200);
  const rollback = await request(firstProject.id, approvalPath, {
    version: 1,
    expectedLatestVersion: 2,
    expectedReviewCount: 2,
  });
  expect(ProjectKnowledgeEntry.parse(await rollback.json()).approvedVersion).toBe(1);
  const entries = ProjectKnowledgeEntry.array().parse(
    await (await request(firstProject.id)).json(),
  );
  expect(entries).toHaveLength(1);
  expect(entries[0]?.revisions).toHaveLength(2);
  expect(entries[0]?.approvedVersion).toBe(1);
  expect(
    entries[0]?.reviews.map(({ previousVersion, version }) => [previousVersion, version]),
  ).toEqual([
    [null, 1],
    [1, 2],
    [2, 1],
  ]);
  const stale = await request(firstProject.id, approvalPath, {
    version: 2,
    expectedLatestVersion: 2,
    expectedReviewCount: 1,
  });
  expect(stale.status).toBe(409);
});

it("rejects missing projects and empty source material", async () => {
  expect((await request("missing", "", input)).status).toBe(404);
  expect((await request(firstProject.id, "", { ...input, content: " " })).status).toBe(400);
});

it("serializes duplicate imports, preserves historical sources, and isolates projects", async () => {
  const document = { ...input, source: "manuals/returns.md" };
  const responses = await Promise.all([
    request(firstProject.id, "", document),
    request(firstProject.id, "", document),
  ]);
  expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
  const entry = ProjectKnowledgeEntry.parse(
    await responses.find((response) => response.status === 201)!.json(),
  );
  expect(await responses.find((response) => response.status === 409)!.json()).toMatchObject({
    error: { details: { kind: "project_knowledge_source", entryId: entry.id } },
  });
  const renamed = await request(firstProject.id, `/${entry.id}/revisions`, {
    ...document,
    source: "manuals/returns-v2.md",
    expectedVersion: 1,
  });
  expect(renamed.status).toBe(201);
  expect((await request(firstProject.id, "", document)).status).toBe(409);
  expect((await request(secondProject.id, "", document)).status).toBe(201);
});

it("retrieves bounded excerpts from the approved revision and excludes other projects", async () => {
  const entry = await container.knowledge.create(secondProject.id, {
    title: "Inventory policy",
    source: "inventory.md",
    content: `${"unrelated text ".repeat(1200)}\nSKU-123 requires review.`,
  });
  expect(await container.knowledge.contextForQuery(secondProject.id, "SKU-123")).toBeUndefined();
  await container.knowledge.approve(secondProject.id, entry.id, {
    version: 1,
    expectedLatestVersion: 1,
    expectedReviewCount: 0,
  });
  const context = await container.knowledge.contextForQuery(secondProject.id, "SKU-123");
  expect(context?.text).toContain("SKU-123 requires review");
  expect(context?.text).toContain('"partial":true');
  expect(context?.text.length).toBeLessThan(12_300);
  expect(context?.references).toEqual([
    {
      entryId: entry.id,
      projectId: secondProject.id,
      title: "Inventory policy",
      source: "inventory.md",
      version: 1,
    },
  ]);
  expect(await container.knowledge.contextForQuery(firstProject.id, "SKU-123")).toBeUndefined();
  expect(await container.knowledge.contextForQuery(secondProject.id, "unmatched")).toBeUndefined();
});

it("records verifiable evidence, isolates projects, and accepts only one concurrent decision", async () => {
  const projectId = firstProject.id;
  const handbook = {
    title: "Shipping handbook",
    source: "shipping.md",
    content: "RET-815 uses manual checks.",
  };
  const specification = {
    title: "Dispatch API",
    source: "dispatch-api.md",
    content: "Accept immediately after allocation.",
  };
  const first = await container.knowledge.create(projectId, handbook);
  const second = await container.knowledge.create(projectId, specification);
  const approval = { version: 1, expectedLatestVersion: 1, expectedReviewCount: 0 };
  await container.knowledge.approve(projectId, first.id, approval);
  const report = {
    topic: "RET-815 dispatch checks",
    evidence: [
      { entryId: first.id, version: 1, excerpt: handbook.content },
      { entryId: second.id, version: 1, excerpt: specification.content },
    ],
  };
  expect((await request(projectId, "/conflicts", report)).status).toBe(409);
  await container.knowledge.approve(projectId, second.id, approval);
  expect((await request(secondProject.id, "/conflicts", report)).status).toBe(404);
  expect(
    (
      await request(projectId, "/conflicts", {
        ...report,
        evidence: [
          report.evidence[0],
          { ...report.evidence[1], excerpt: "A fabricated requirement" },
        ],
      })
    ).status,
  ).toBe(400);
  const [submission, duplicateSubmission] = await Promise.all([
    request(projectId, "/conflicts", report),
    request(projectId, "/conflicts", { ...report, evidence: [...report.evidence].reverse() }),
  ]);
  expect([submission.status, duplicateSubmission.status]).toEqual([201, 201]);
  const conflict = ProjectKnowledgeConflict.parse(await submission.json());
  const duplicate = ProjectKnowledgeConflict.parse(await duplicateSubmission.json());
  expect(duplicate).toEqual(conflict);
  expect(conflict.status).toBe("pending");
  expect(conflict.evidence).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ source: handbook.source, version: 1 }),
      expect.objectContaining({ source: specification.source, version: 1 }),
    ]),
  );
  expect(await (await request(secondProject.id, "/conflicts")).json()).toEqual([]);
  const decisionPath = `/conflicts/${conflict.id}/decision`;
  const preferred = {
    preferredEntryId: second.id,
    reason: "Matches integration acceptance criteria.",
  };
  expect((await request(projectId, decisionPath, preferred, "wrong")).status).toBe(401);
  expect((await request(secondProject.id, decisionPath, preferred)).status).toBe(404);
  expect(
    (await request(projectId, decisionPath, { ...preferred, preferredEntryId: "missing" })).status,
  ).toBe(400);
  const context = await container.knowledge.contextForQuery(projectId, "RET-815");
  expect(context?.text).toContain('"status":"pending"');
  expect(context?.text).toContain(specification.content);
  expect(context?.references.map(({ entryId }) => entryId)).toEqual([first.id, second.id]);
  const competing = { preferredEntryId: first.id, reason: "Keep the handbook policy." };
  const decisions = await Promise.all([
    request(projectId, decisionPath, preferred),
    request(projectId, decisionPath, competing),
  ]);
  expect(decisions.map((response) => response.status).sort()).toEqual([200, 409]);
  const decided = ProjectKnowledgeConflict.parse(await decisions.find(({ ok }) => ok)!.json());
  const winner =
    decided.decision?.preferredEntryId === preferred.preferredEntryId ? preferred : competing;
  expect(decided.decision).toMatchObject(winner);
  expect(await (await request(projectId, decisionPath, winner)).json()).toEqual(decided);
  expect((await container.knowledge.contextForQuery(projectId, "RET-815"))?.text).toContain(
    `"preferredEntryId":"${winner.preferredEntryId}"`,
  );

  await container.knowledge.revise(projectId, second.id, {
    ...specification,
    content: "Route to inventory when required.",
    expectedVersion: 1,
  });
  await container.knowledge.approve(projectId, second.id, {
    version: 2,
    expectedLatestVersion: 2,
    expectedReviewCount: 1,
  });
  expect((await request(projectId, decisionPath, winner)).status).toBe(409);
  expect((await request(projectId, "/conflicts", report)).status).toBe(409);
  expect(await (await request(projectId, "/conflicts")).json()).toEqual([
    { ...decided, status: "superseded" },
  ]);
  const afterChange = await container.knowledge.contextForQuery(projectId, "RET-815");
  expect(afterChange?.text).toContain('"status":"superseded"');
  expect(afterChange?.text).not.toContain(winner.reason);
  expect(afterChange?.text).not.toContain(specification.content);
  expect(afterChange?.references.map(({ entryId }) => entryId)).toEqual([first.id]);
});

it("marks overdue evidence and records a fresh review without changing the version", async () => {
  const projectId = secondProject.id;
  const entry = await container.knowledge.create(projectId, {
    title: "RF-430 policy",
    source: "review-policy.md",
    content: "RF-430 requires a confirmation.",
  });
  const approvalPath = `/${entry.id}/approval`;
  const approval = {
    version: 1,
    expectedLatestVersion: 1,
    expectedReviewCount: 0,
    reviewAfterDays: 1,
  };
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2026-12-02T01:00:00Z"));
    const approved = await request(projectId, approvalPath, approval);
    expect(approved.status).toBe(200);
    expect(ProjectKnowledgeEntry.parse(await approved.json()).reviews[0]?.reviewDueAt).toBe(
      "2026-12-03T01:00:00.000Z",
    );
    const context = () => container.knowledge.contextForQuery(projectId, "RF-430");
    expect((await context())?.text).not.toContain("reviewOverdue");
    vi.setSystemTime(new Date("2026-12-03T01:00:00Z"));
    expect((await context())?.text).toContain('"reviewOverdue":true');

    const legacy = await request(projectId, approvalPath, {
      version: 1,
      expectedLatestVersion: 1,
      expectedReviewCount: 1,
    });
    expect(ProjectKnowledgeEntry.parse(await legacy.json()).reviews).toHaveLength(1);
    const rereview = await request(projectId, approvalPath, {
      ...approval,
      expectedReviewCount: 1,
    });
    expect(rereview.status).toBe(200);
    const reviewed = ProjectKnowledgeEntry.parse(await rereview.json());
    expect(reviewed.approvedVersion).toBe(1);
    expect(reviewed.revisions).toHaveLength(1);
    expect(reviewed.reviews).toHaveLength(2);
    expect(reviewed.reviews[1]).toMatchObject({
      previousVersion: 1,
      version: 1,
      reviewDueAt: "2026-12-04T01:00:00.000Z",
    });
    expect((await context())?.text).not.toContain("reviewOverdue");
    expect(
      (await request(projectId, approvalPath, { ...approval, expectedReviewCount: 1 })).status,
    ).toBe(409);
  } finally {
    vi.useRealTimers();
  }
});

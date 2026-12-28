import { randomUUID } from "node:crypto";
import { TeamReviewQueue, TeamReviewDetail, type TeamReviewDecision } from "@agentdesk/shared";
import { expect, it } from "vite-plus/test";
import { sopChatFixture, json } from "./fixtures/team-sop-lesson";

async function setup() {
  const f = await sopChatFixture();
  const { entryId } = await f.read(f.approval);
  const scope = { roomId: f.actor.roomId, entryId: entryId!, expectedVersion: 1 };
  const list = async (token?: string) =>
    TeamReviewQueue.parse(await json(await f.request("/memory/reviews", undefined, token)));
  const path = (proposal = 1) => "/memory/reviews/" + entryId + "/" + proposal;
  const detail = async (token?: string, proposal = 1) =>
    TeamReviewDetail.parse(await json(await f.request(path(proposal), undefined, token)));
  const legacy = (action: string, expectedSequence: number, token?: string) =>
    f.request(
      "/memory/experience/changes",
      {
        ...scope,
        requestId: randomUUID(),
        reason: "Update the unit",
        action,
        expectedSequence,
        ...(action === "propose" && { content: "Check weight in ounces." }),
      },
      token,
    );
  await json(await legacy("propose", 0));
  const decision = (
    action: TeamReviewDecision["action"],
    expectedSequence = 1,
    proposal = 1,
    accessRevision = 2,
  ) => ({
    ...scope,
    action,
    expectedSequence,
    memberId: action === "review" ? f.peer.memberId : f.actor.memberId,
    accessRevision,
    proposal,
    reason: "Confirm units",
    requestId: randomUUID(),
  });
  const act = async (d: TeamReviewDecision) =>
    f.request(
      path(d.proposal),
      d,
      d.memberId === f.actor.memberId ? f.owner.token : f.member.token,
    );
  return { ...f, scope, list, path, detail, legacy, decision, act };
}
it("keeps the owner inbox private and advances an independently reviewed proposal once", async () => {
  const f = await setup();
  const member = f.member.token;
  expect((await f.request("/project-todos", undefined, member)).status).toBe(403);
  expect((await f.list()).items[0]).toMatchObject({
    stage: "review",
    action: "wait",
    canReject: true,
  });
  const queue = await f.list(member);
  expect(queue.items[0]).toMatchObject({ stage: "review", action: "review", canReject: false });
  expect(JSON.stringify(queue)).not.toMatch(/ounces|replyId|connectionId|authorId|reviewerId/);
  expect((await f.detail(member)).draft).toContain("ounces");
  expect((await f.act(f.decision("approve"))).status).toBe(403);
  expect((await f.act({ ...f.decision("review"), memberId: f.actor.memberId })).status).toBe(403);
  expect((await f.act({ ...f.decision("reject"), memberId: f.peer.memberId })).status).toBe(403);
  const review = f.decision("review");
  await Promise.all([f.act(review).then((r) => json(r)), f.act(review).then((r) => json(r))]);
  f.restart();
  expect((await f.detail(member)).action).toBe("wait");
  expect(await f.detail()).toMatchObject({ action: "approve", stage: "approval", sequence: 2 });
  expect((await f.act({ ...review, reason: "changed" })).status).toBe(409);
  const approval = f.decision("approve", 2);
  await Promise.all([f.act(approval).then((r) => json(r)), f.act(approval).then((r) => json(r))]);
  expect(await f.detail(member)).toMatchObject({
    stage: "approved",
    action: "none",
    draft: "",
    current: "",
    resultVersion: 2,
    sequence: 3,
  });
});

it("keeps rejected drafts separate from resubmissions on the same version", async () => {
  const f = await setup();
  const approve = f.decision("approve", 2);
  await json(await f.act(f.decision("review")));
  await json(await f.act(f.decision("reject", 2)));
  await json(await f.legacy("propose", 3));
  expect(await f.detail()).toMatchObject({ stage: "rejected", draft: "", reason: "Confirm units" });
  expect((await f.detail(f.member.token, 4)).stage).toBe("review");
  expect((await f.act(approve)).status).toBe(409);
  expect((await f.act(f.decision("reject", 4, 1))).status).toBe(409);
  expect((await f.list()).items).toHaveLength(2);
});
it("rejects stale access and drops review signatures on revocation, even through the original API", async () => {
  const f = await setup();
  const review = f.decision("review");
  await json(await f.act(review));
  await f.grant("testImport", "deny");
  expect((await f.list(f.member.token)).items).toEqual([]);
  expect((await f.request(f.path(), undefined, f.member.token)).status).toBe(409);
  expect((await f.act(f.decision("approve", 2))).status).toBe(403);
  await f.grant("testImport", "allow");
  expect((await f.act(review)).status).toBe(403);
  expect((await f.legacy("approve", 2)).status).toBe(403);
  expect((await f.detail()).stage).toBe("review");
  await json(await f.act(f.decision("review", 2, 1, 4)));
  await json(await f.act(f.decision("approve", 3, 1, 4)));
  expect((await f.detail()).stage).toBe("approved");
});
it("rejects invalid principals, stale bindings and cross-room requests", async () => {
  const f = await setup();
  const a = await f.pair(f.actor);
  const other = await f.team.create({ name: "Other", ownerName: "Owner", goal: "Elsewhere" });
  expect((await f.request("/memory/reviews", undefined, a.token)).status).toBe(403);
  expect((await f.request(f.path(), undefined, other.token)).status).toBe(409);
  const decision = f.decision("review");
  expect((await f.act({ ...decision, roomId: other.room.id })).status).toBe(403);
  expect((await f.act({ ...decision, expectedVersion: 2 })).status).toBe(409);
  expect(
    (await f.request(f.path(), { ...decision, content: "replace" }, f.member.token)).status,
  ).toBe(400);
  await f.grant("knowledge", "deny");
  expect((await f.request("/memory/reviews", undefined, f.member.token)).status).toBe(403);
  expect((await f.detail()).sequence).toBe(1);
});

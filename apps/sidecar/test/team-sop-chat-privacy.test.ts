import { randomUUID } from "node:crypto";
import { teamSopSourcePrefix } from "@agentdesk/shared";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { openDatabase, type DbHandle } from "../src/db/client";
import { TeamService } from "../src/services/team";
import { TeamCommandPlanner } from "../src/services/team-command-planner";

let db: DbHandle;
afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

async function setup() {
  db = openDatabase(":memory:");
  const team = new TeamService(db.db);
  const owner = await team.authenticate(
    (await team.create({ name: "Pool", goal: "Review", ownerName: "Lin" })).token,
  );
  const member = await team.authenticate(
    (await team.join({ name: "Member", code: (await team.invite(owner)).code })).token,
  );
  const phone = await team.authenticate(
    (
      await team.mobileDevices.pair({
        code: (await team.mobileDevices.issueCode(owner)).code,
        name: "Phone",
      })
    ).token,
  );
  const pair = async () => {
    const session = await team.pair({ code: (await team.pairCode(owner)).code, name: "Agent" });
    const actor = await team.authenticate(session.token);
    const id = actor.connectionId!;
    const scope = { roomId: actor.roomId, memberId: actor.memberId, connectionId: id };
    return {
      actor,
      id,
      scope,
      read: () => team.chat.read(actor, { ...scope, mode: "listen", after: 0 }, true, true),
    };
  };
  const first = await pair();
  const second = await pair();
  await team.knowledge.recallSettings(owner, {
    roomId: owner.roomId,
    connectionId: first.id,
    enabled: true,
    revision: 0,
  });
  const now = new Date().toISOString();
  vi.spyOn(team.knowledge, "sopMaterials").mockResolvedValue([
    {
      id: randomUUID(),
      projectId: owner.roomId,
      revisions: [
        {
          version: 1,
          title: "台球器材清单预检 · ZIP",
          source: teamSopSourcePrefix + randomUUID(),
          content: "已检查器材清单的数据共十四行。",
          createdAt: now,
        },
      ],
      reviews: [{ version: 1, previousVersion: null, reviewedAt: now }],
      approvedVersion: 1,
      updatedAt: now,
    },
  ]);
  const question = await team.message(owner, {
    requestId: randomUUID(),
    content: "台球器材清单预检，上次检查了几行？",
    mentionConnectionIds: [first.id],
  });
  expect((await first.read()).messages[0]?.knowledge).toBeDefined();
  return { team, owner, member, phone, first, second, question };
}

it.each(["chat", "messages"])(
  "keeps recalled SOP answers private in snapshots, follow-ups and planning via %s",
  async (route) => {
    const { team, owner, member, phone, first, second, question } = await setup();
    const requestId = randomUUID();
    const submit = (content: string) =>
      route === "chat"
        ? team.chat.reply(first.actor, { ...first.scope, messageId: question.id, content })
        : team.message(first.actor, { requestId, replyToId: question.id, content });
    const privateText = "Private inspection result: 14 verified rows.";
    const answer = await submit(privateText);
    expect(await submit(privateText)).toMatchObject({ id: answer.id, content: privateText });
    await expect(submit("Another answer")).rejects.toThrow();

    const followUp = await team.message(owner, {
      requestId: randomUUID(),
      content: "Can we meet tomorrow?",
      replyToId: answer.id,
      mentionConnectionIds: [first.id, second.id],
    });
    expect((await team.detail(owner)).messages).toContainEqual(answer);
    for (const actor of [member, phone, first.actor, second.actor]) {
      const detail = await team.detail(actor);
      expect(JSON.stringify(detail)).not.toContain(privateText);
      if (actor !== phone)
        expect(detail.messages.find((item) => item.id === followUp.id)?.seq).toBe(followUp.seq);
    }
    for (const connection of [first, second]) {
      const page = await connection.read();
      expect(page.messages.some((item) => item.id === followUp.id)).toBe(true);
      expect(JSON.stringify(page)).not.toContain(privateText);
    }
    const ordinary = await team.chat.reply(second.actor, {
      ...second.scope,
      messageId: followUp.id,
      content: "Yes, tomorrow works.",
    });
    expect((await team.detail(member)).messages).toContainEqual(ordinary);
    const resolve = vi.fn(async () => undefined);
    const planner = new TeamCommandPlanner(team, resolve);
    await expect(
      planner.propose(
        owner,
        { sourceMessageId: answer.id, includeKnowledge: false },
        new AbortController().signal,
      ),
    ).rejects.toThrow("TEAM_MESSAGE_MISSING");
    expect(resolve).not.toHaveBeenCalled();

    const grant = (capability: string, grant: string, revision: number) =>
      team.changeAccess(owner, { kind: "grant", role: "member", capability, grant, revision });
    const visible = async () =>
      (await team.detail(member)).messages.some((item) => item.id === answer.id);
    await grant("knowledge", "allow", 0);
    expect(await visible()).toBe(false);
    await grant("testImport", "allow", 1);
    expect(await visible()).toBe(true);
    await grant("knowledge", "deny", 2);
    expect(await visible()).toBe(false);
    await grant("knowledge", "allow", 3);
    expect(await visible()).toBe(true);
    await grant("testImport", "deny", 4);
    expect(await visible()).toBe(false);
  },
);

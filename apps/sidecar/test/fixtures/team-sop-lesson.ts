import { randomUUID } from "node:crypto";
import {
  ProjectKnowledgeEntry,
  TeamChatCursorHeader,
  TeamChatKnowledgeHeader,
  TeamDetail,
  TeamInboxPage,
  TeamMessage,
  TeamSopLesson,
  TeamSopPlaybook,
  TeamSopReceiptIndex,
  TeamSopRun,
} from "@agentdesk/shared";
import JSZip from "jszip";
import { expect, onTestFinished } from "vite-plus/test";
import { openDatabase } from "../../src/db/client";
import { TeamService, type TeamActor } from "../../src/services/team";
import { createTeamApp } from "../../src/team-app";

const topic = "台球器材清单预检";
export const question = topic + " 应该核对哪些字段？";

async function archive() {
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
      <row r="2"><c r="A2" t="str"><v>CONFIDENTIAL-CUE</v></c><c r="B2"><v>8234.56</v></c></row>
    </sheetData></worksheet>`,
  );
  const zip = new JSZip();
  zip.file("private-catalog.xlsx", await workbook.generateAsync({ type: "nodebuffer" }));
  return zip.generateAsync({ type: "nodebuffer" });
}

export async function json(response: Response, status = 200): Promise<unknown> {
  expect(response.status).toBe(status);
  return response.json();
}

export async function sopLessonFixture() {
  const db = openDatabase(":memory:");
  onTestFinished(() => db.close());
  const host = () => {
    const team = new TeamService(db.db);
    return { team, app: createTeamApp(team, { adminKey: randomUUID() }) };
  };
  let current = host();
  const { team } = current;
  const owner = await team.create({ name: "Pool", goal: topic, ownerName: "Lin" });
  const actor = await team.authenticate(owner.token);
  const member = await team.join({ code: (await team.invite(actor)).code, name: "Reviewer" });
  const peer = await team.authenticate(member.token);
  const request = (
    path: string,
    body?: object,
    token = owner.token,
    knowledge = false,
    cursor = false,
    extraHeaders: Record<string, string> = {},
  ) =>
    current.app.request("/team-api/v1" + path, {
      method: body ? "POST" : "GET",
      headers: {
        ...extraHeaders,
        Authorization: "Bearer " + token,
        "Content-Type": Buffer.isBuffer(body) ? "application/zip" : "application/json",
        ...(knowledge && { [TeamChatKnowledgeHeader]: "1" }),
        ...(cursor && { [TeamChatCursorHeader]: "1" }),
      },
      body: Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body),
    });
  let revision = 0;
  const grant = (capability: "testImport" | "knowledge", grant: "allow" | "deny") =>
    current.team.changeAccess(actor, {
      kind: "grant",
      role: "member",
      capability,
      grant,
      revision: revision++,
    });
  await grant("knowledge", "allow");
  await grant("testImport", "allow");
  const created = await request("/automations/playbooks", {
    title: topic,
    summary: "Inspect the equipment list.",
    requiresApproval: true,
    targetSurface: "web",
    steps: [
      { title: "Check", gate: "auto", tool: "archive.inspect" },
      { title: "Review", gate: "pause_confirm", tool: "archive.review" },
      { title: "Sign", gate: "owner_approval", tool: "archive.report" },
    ],
  });
  const book = TeamSopPlaybook.parse(await json(created, 201));
  const inspectArchive = async () => {
    const start = await request(`/automations/playbooks/${book.id}/run`, {
      requestId: randomUUID(),
    });
    const waiting = TeamSopRun.parse(await json(start, 201));
    const path = `/automations/runs/${waiting.id}`;
    const inspect = await request(
      path + `/source?revision=${waiting.revision}&requestId=${randomUUID()}`,
      await archive(),
    );
    const inspected = TeamSopRun.parse(await json(inspect));
    const resume = async (run: TeamSopRun) =>
      TeamSopRun.parse(
        await json(
          await request(path + "/resume", {
            requestId: randomUUID(),
            revision: run.revision,
          }),
        ),
      );
    const reviewed = await resume(inspected);
    const sign = async () => {
      const run = await resume(reviewed);
      expect(run.status).toBe("completed");
      return {
        revision: run.revision,
        receiptId: run.receipts[2]!.id,
        requestId: randomUUID(),
        action: "approve",
      };
    };
    const lesson = (input?: object, token?: string) => request(path + "/lesson", input, token);
    const read = async (input?: object) => TeamSopLesson.parse(await json(await lesson(input)));
    return { reviewed, sign, lesson, read };
  };
  const { reviewed, sign, lesson, read } = await inspectArchive();
  const entries = async () =>
    ProjectKnowledgeEntry.array().parse(await json(await request("/knowledge")));
  const messages = async (token?: string) =>
    TeamDetail.parse(await json(await request("/room?sopReceipts=1", undefined, token))).messages;
  const receipts = async (token?: string) =>
    TeamSopReceiptIndex.parse(await json(await request("/automations/receipts", undefined, token)))
      .items;
  const withdraw = async (decision: TeamSopLesson) =>
    json(
      await request("/memory/experience/changes", {
        roomId: actor.roomId,
        entryId: decision.entryId,
        expectedVersion: 1,
        expectedSequence: 0,
        requestId: randomUUID(),
        action: "withdraw",
        reason: "The inspection policy changed.",
      }),
    );
  const restart = () => {
    current = host();
  };
  return {
    database: db.db,
    actor,
    peer,
    team,
    owner,
    member,
    request,
    inspectArchive,
    reviewed,
    grant,
    sign,
    lesson,
    read,
    entries,
    messages,
    receipts,
    withdraw,
    restart,
  };
}

export async function sopChatFixture() {
  const f = await sopLessonFixture();
  const approval = await f.sign();
  const pair = async (actor: TeamActor) => {
    const agent = await f.team.pair({
      code: (await f.team.pairCode(actor)).code,
      name: "Assistant",
    });
    const id = agent.connectionId!;
    const scope = { roomId: actor.roomId, memberId: actor.memberId, connectionId: id };
    const inbox = async (after = 0, knowledge = true) => {
      const response = await f.request(
        "/chat/inbox",
        { ...scope, mode: "listen", after },
        agent.token,
        knowledge,
      );
      return TeamInboxPage.parse(await json(response)).messages;
    };
    const enable = async (enabled = true, revision = 0) =>
      json(
        await f.request("/memory/recall-settings", {
          roomId: actor.roomId,
          connectionId: id,
          enabled,
          revision,
        }),
      );
    const progress = async (messageId: string) =>
      json(await f.request("/chat/progress", { ...scope, messageId }, agent.token));
    const reply = (messageId: string) =>
      f.request("/chat/reply", { ...scope, messageId, content: "Late answer" }, agent.token);
    return { id, scope, token: agent.token, inbox, enable, progress, reply };
  };
  const post = async (fields: object, token?: string) =>
    TeamMessage.parse(
      await json(
        await f.request(
          "/messages",
          {
            requestId: randomUUID(),
            content: question,
            ...fields,
          },
          token,
        ),
        201,
      ),
    );
  return { ...f, approval, post, pair };
}

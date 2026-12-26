import { randomUUID } from "node:crypto";
import { expect, it } from "vite-plus/test";
import { openDatabase } from "../src/db/client";
import { TeamService } from "../src/services/team";
import { createTeamApp } from "../src/team-app";

it("closes active chat and task streams on shutdown without waiting for clients", async () => {
  const db = openDatabase(":memory:");
  const service = new TeamService(db.db);
  const shutdown = new AbortController();
  const app = createTeamApp(service, { adminKey: randomUUID(), streamShutdown: shutdown.signal });
  const readers: ReadableStreamDefaultReader<Uint8Array>[] = [];
  try {
    const owner = await service.create({
      name: "Streams",
      ownerName: "Owner",
      goal: "Restart",
      repository: "https://example.test/team.git",
      baseRevision: "a".repeat(40),
    });
    const task = await service.createTask(await service.authenticate(owner.token), {
      title: "Verify shutdown",
      instructions: "Keep both event streams open",
      assigneeId: owner.member.id,
      acceptance: ["Both streams end on shutdown"],
    });
    for (const path of ["/chat/events", "/tasks/" + task.id + "/events/stream"]) {
      const response = await app.request("/team-api/v1" + path, {
        headers: { Authorization: "Bearer " + owner.token, Accept: "text/event-stream" },
      });
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/event-stream");
      const reader = response.body!.getReader();
      readers.push(reader);
      expect((await reader.read()).done).toBe(false);
    }
    shutdown.abort();
    for (const reader of readers) expect((await reader.read()).done).toBe(true);
  } finally {
    shutdown.abort();
    await Promise.all(readers.map((reader) => reader.cancel()));
    db.close();
  }
});

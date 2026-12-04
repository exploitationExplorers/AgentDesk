import { randomUUID } from "node:crypto";
import {
  TeamImageRecordSearchName,
  TeamImageRecordSearchResult,
  TeamImageRestoreInput,
  TeamOperation,
  TeamOperationInput,
  TeamOperationListQuery,
  TeamOperationPage,
} from "@agentdesk/shared";
import { z } from "zod";
import type { CliValues } from "../args.js";

export async function handleTeamOperationCommand(
  action: string,
  words: string[],
  values: CliValues,
  request: (path: string, data?: unknown) => Promise<unknown>,
): Promise<boolean> {
  if (action === "operations") {
    const { sourceMessageId } = TeamOperationListQuery.parse({
      sourceMessageId: values["source-message-id"],
    });
    const query = sourceMessageId ? `?${new URLSearchParams({ sourceMessageId })}` : "";
    const page = TeamOperationPage.parse(await request(`/operations${query}`));
    if (!sourceMessageId) {
      console.info(JSON.stringify(page, null, 2));
      return true;
    }
    const items = page.items.filter((operation) => operation.sourceMessageId === sourceMessageId);
    const restorableImageOperationIds = page.restorableImageOperationIds?.filter((id) =>
      items.some((operation) => operation.id === id),
    );
    console.info(JSON.stringify({ ...page, items, restorableImageOperationIds }, null, 2));
    return true;
  }
  if (action === "find-image") {
    const name = TeamImageRecordSearchName.parse(words[0]);
    const result = TeamImageRecordSearchResult.parse(
      await request(`/operations/image-records?${new URLSearchParams({ name })}`),
    );
    console.info(JSON.stringify(result, null, 2));
    return true;
  }
  if (action === "propose-image-restore") {
    const originalId = z.uuid().parse(words[0]);
    const input = TeamImageRestoreInput.parse({ requestId: values["request-id"] ?? randomUUID() });
    const preview = TeamOperation.parse(await request(`/operations/${originalId}/restore`, input));
    console.info(JSON.stringify(preview, null, 2));
    return true;
  }
  if (action === "propose-goal" || action === "propose-image") {
    const input = buildTeamOperationInput(action, words, values);
    const preview = TeamOperation.parse(await request("/operations", input));
    console.info(JSON.stringify(preview, null, 2));
    return true;
  }
  return false;
}

function buildTeamOperationInput(
  action: "propose-goal" | "propose-image",
  words: string[],
  values: CliValues,
) {
  const hasHandoff = action === "propose-image" && words.length === 3;
  const [targetId, imageUrl] = hasHandoff ? words.slice(1) : words;
  return TeamOperationInput.parse(
    action === "propose-goal"
      ? { requestId: randomUUID(), tool: "project.goal.update", value: words.join(" ") }
      : {
          requestId: values["request-id"] ?? randomUUID(),
          tool: "record.image.update",
          sourceTaskId: hasHandoff ? words[0] : undefined,
          sourceMessageId: values["source-message-id"],
          targetId,
          value: imageUrl,
        },
  );
}

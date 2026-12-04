import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Conversation } from "@agentdesk/shared";
import { cliTranslation } from "../i18n/i18n.js";
import type { CommandPanelData } from "./CommandPanel.js";
import type { HistoryMessage } from "./types.js";

type ConversationCommand = "clear" | "resume" | "rename" | "context" | "export";

interface ConversationCommandOptions {
  conversationId: string | null;
  cwd: string;
  modelLabel: string;
  signal: AbortSignal;
  get<T>(path: string, init?: RequestInit): Promise<T>;
  readHistory(id: string, signal: AbortSignal): Promise<HistoryMessage[]>;
  runAction(action: (signal: AbortSignal) => Promise<void>): Promise<void>;
  info(message: string): void;
  showPanel(panel: CommandPanelData | null): void;
  onNew(): void;
  onResume(id: string, messages: HistoryMessage[]): void;
}

export async function executeConversationCommand(
  command: ConversationCommand,
  args: string,
  options: ConversationCommandOptions,
): Promise<void> {
  const { conversationId, cwd, modelLabel, signal, get, readHistory, info, showPanel } = options;
  const { catalog, translate } = cliTranslation("workbench-command-messages");
  const history = () =>
    conversationId ? readHistory(conversationId, signal) : Promise.resolve([]);
  const show = (title: string, lines: string[]) => showPanel({ title, lines });
  switch (command) {
    case "clear":
      options.onNew();
      info(catalog.conversationStarted);
      break;
    case "resume":
      await resumeConversation(args, options);
      break;
    case "rename":
      if (!conversationId) throw new Error(catalog.renameRequiresConversation);
      if (!args) throw new Error(catalog.renameUsage);
      await get(`/conversations/${encodeURIComponent(conversationId)}`, {
        method: "PATCH",
        body: JSON.stringify({ title: args }),
      });
      info(translate("renameSuccess", { title: args }));
      break;
    case "context": {
      const messages = await history();
      show(catalog.contextTitle, [
        translate("conversationLabel", { id: conversationId ?? catalog.newConversation }),
        translate("messageCount", { count: messages.length }),
        translate("characterCount", {
          count: messages.reduce((count, item) => count + item.content.length, 0),
        }),
        translate("toolCallCount", {
          count: messages.reduce((count, item) => count + (item.toolCalls?.length ?? 0), 0),
        }),
        translate("modelLabel", { model: modelLabel }),
        catalog.contextScope,
        catalog.contextCommands,
      ]);
      break;
    }
    case "export": {
      const messages = await history();
      if (!messages.length) throw new Error(catalog.exportEmpty);
      const file = resolve(
        cwd,
        args.replace(/^(["'])(.*)\1$/, "$2") || `agentdesk-${conversationId}.md`,
      );
      const content = [
        `# ${translate("exportHeading", { id: conversationId ?? catalog.newConversation })}`,
        ...messages.map(
          (message) =>
            `## ${message.role === "user" ? catalog.exportUser : catalog.exportAssistant}\n\n${message.content}${message.toolCalls?.length ? `\n\n${catalog.exportTools}\n\n\`\`\`json\n${JSON.stringify(message.toolCalls, null, 2)}\n\`\`\`` : ""}`,
        ),
      ].join("\n\n");
      await writeFile(file, `${content}\n`, { encoding: "utf8", flag: "wx", signal });
      signal.throwIfAborted();
      info(translate("exportSuccess", { path: file }));
      break;
    }
  }
}

async function resumeConversation(
  args: string,
  options: ConversationCommandOptions,
): Promise<void> {
  const { conversationId, signal, get, readHistory, runAction, info, showPanel } = options;
  const { catalog } = cliTranslation("workbench-command-messages");
  const list = (await get<Conversation[]>("/conversations")).sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt),
  );
  const matches = args
    ? list.filter(
        (item) => item.id === args || item.title.toLowerCase().includes(args.toLowerCase()),
      )
    : list;
  const resume = async (id: string, resumeSignal: AbortSignal) => {
    const messages = await readHistory(id, resumeSignal);
    options.onResume(id, messages);
    showPanel(null);
  };
  if (!matches.length) {
    info(args ? catalog.conversationNoMatch : catalog.conversationEmpty);
    return;
  }
  const exact = args
    ? (matches.find((item) => item.id === args) ?? (matches.length === 1 ? matches[0] : undefined))
    : undefined;
  if (exact) await resume(exact.id, signal);
  else
    showPanel({
      title: catalog.resumeTitle,
      items: matches.map((item) => ({
        id: item.id,
        label: item.title,
        detail: item.id,
        current: item.id === conversationId,
      })),
      onSelect: (id) => runAction((resumeSignal) => resume(id, resumeSignal)),
    });
}

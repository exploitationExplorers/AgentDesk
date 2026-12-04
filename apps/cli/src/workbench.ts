import { spawn } from "node:child_process";
import { apiRequest, type ApiState } from "./client.js";
import { cliTranslation } from "./i18n/i18n.js";
import { runningState } from "./lifecycle.js";
import { select } from "./terminal.js";
import { createUi, nextCommand } from "./ui.js";

export async function openBrowser(url: string): Promise<void> {
  const { catalog } = cliTranslation("browser-workbench");
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" || parsed.hostname !== "127.0.0.1") {
    throw new Error(catalog.localOnly);
  }
  const [command, args] =
    process.platform === "win32"
      ? ["rundll32.exe", ["url.dll,FileProtocolHandler", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { stdio: "ignore", windowsHide: true });
    const timeout = setTimeout(() => {
      child.unref();
      reject(new Error(catalog.browserTimeout));
    }, 5000);
    child.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timeout);
      if (code === 0) resolve();
      else reject(new Error(catalog.browserUnavailable));
    });
  });
}

async function requestWorkbenchLink(home: string, state: ApiState) {
  const { catalog, translate } = cliTranslation("browser-workbench");
  let link: { path: string; expiresAt: number };
  try {
    link = await (
      await apiRequest<{ path: string; expiresAt: number }>(state, "/cli/web-session", {
        method: "POST",
        body: "{}",
      })
    ).json();
  } catch (error) {
    throw new Error(
      translate("connectionFailed", {
        detail: error instanceof Error ? error.message : String(error),
        command: nextCommand("restart", home),
      }),
    );
  }
  const origin = `http://127.0.0.1:${state.port}`;
  const url = new URL(link.path, origin);
  if (
    url.origin !== origin ||
    url.pathname !== "/connect" ||
    !/^#ticket=[a-f0-9]{64}$/.test(url.hash)
  )
    throw new Error(catalog.invalidConnectionAddress);
  return { url, expiresAt: link.expiresAt };
}

export async function openWorkbench(
  home: string,
  workerPath: string,
  { noOpen = false, json = false, launch = openBrowser } = {},
): Promise<void> {
  const state = await runningState(home, workerPath);
  const { url, expiresAt } = await requestWorkbenchLink(home, state);
  // JSON mode provides the connection URL without launching a browser.
  if (json) {
    console.info(JSON.stringify({ url: url.href, expiresAt }));
    return;
  }
  const { catalog, translate } = cliTranslation("browser-workbench");
  const ui = createUi();
  ui.header(catalog.title);
  ui.note(catalog.sharedData);
  let opened = false;
  if (!noOpen) {
    try {
      await launch(url.href);
      opened = true;
    } catch {
      ui.note(catalog.openManually);
    }
  }
  if (opened) ui.success(translate("opened", { origin: url.origin }));
  else {
    console.info(url.href);
    ui.note(catalog.linkExpiry);
  }
  ui.note(translate("openAgain", { command: nextCommand("web", home) }));
  ui.note(translate("stopService", { command: nextCommand("stop", home) }));
}

export async function chooseWorkspace(home: string, workerPath: string): Promise<"chat" | "web"> {
  const { catalog, translate } = cliTranslation("browser-workbench");
  const ui = createUi();
  ui.note(translate("sharedDataHint", { command: nextCommand("web", home) }));
  ui.note(catalog.desktopHint);
  const mode = await select(catalog.chooseWorkspace, [
    { value: "web", label: catalog.openWorkbench, hint: catalog.openWorkbenchHint },
    { value: "chat", label: catalog.openChat, hint: catalog.openChatHint },
  ]);
  if (mode === "web") {
    await openWorkbench(home, workerPath);
    return "web";
  }
  return "chat";
}

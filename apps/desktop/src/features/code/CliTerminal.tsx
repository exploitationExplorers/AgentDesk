import { RefreshCw, Terminal } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@agentdesk/ui";
import { useCliTerminalSession } from "./use-cli-terminal-session";
import "@xterm/xterm/css/xterm.css";

export function CliTerminal() {
  const { t } = useTranslation("code");
  const { container, connection, restarting, retry, restart, focus } = useCliTerminalSession();
  const status =
    connection.phase === "exited"
      ? (connection.restartError ?? t("terminal.exited", { exitCode: connection.exitCode }))
      : connection.phase === "disconnected"
        ? (connection.message ?? t("terminal.disconnected"))
        : t(`terminal.${connection.phase}`);

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label={t("terminal.title")}>
      <div className="flex shrink-0 items-center gap-2 border-b px-5 py-3">
        <Terminal className="h-4 w-4 text-emerald-500" />
        <h2 className="text-sm font-semibold">{t("terminal.title")}</h2>
        <span role="status" className="ml-auto text-xs text-muted">
          {status}
        </span>
        {connection.phase === "exited" && (
          <Button size="sm" variant="ghost" disabled={restarting} onClick={() => void restart()}>
            <RefreshCw className="mr-1 h-3.5 w-3.5" />
            {t("terminal.restart")}
          </Button>
        )}
        {connection.phase === "disconnected" && (
          <Button size="sm" variant="ghost" onClick={retry}>
            <RefreshCw className="mr-1 h-3.5 w-3.5" />
            {t("terminal.retry")}
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 bg-[#111816] p-4" onClick={focus}>
        <div ref={container} className="h-full w-full" />
      </div>
    </section>
  );
}

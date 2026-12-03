import { useEffect, useRef, useState } from "react";
import { Terminal as Xterm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { http } from "../../lib/http";

type ReadResult = {
  generation: number;
  reset: boolean;
  data: string;
  cursor: number;
  exitCode: number | null;
  running: boolean;
};

type TerminalConnection =
  | { phase: "connecting" | "connected" }
  | { phase: "disconnected"; message?: string }
  | { phase: "exited"; exitCode: number; restartError?: string };

const READ_INTERVAL_MS = 120;
const RETRY_INTERVAL_MS = 1500;

export function useCliTerminalSession() {
  const container = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Xterm | null>(null);
  const [connection, setConnection] = useState<TerminalConnection>({ phase: "connecting" });
  const [attempt, setAttempt] = useState(0);
  const [restarting, setRestarting] = useState(false);
  const restartRequest = useRef<AbortController | null>(null);

  useEffect(() => () => restartRequest.current?.abort(), []);

  useEffect(() => {
    if (!container.current) return;
    const terminal = new Xterm({
      cursorBlink: true,
      fontFamily: 'Consolas, "Cascadia Code", monospace',
      fontSize: 14,
      lineHeight: 1.25,
      scrollback: 5000,
      theme: { background: "#111816", foreground: "#e4ece8", cursor: "#8be0b0" },
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(container.current);
    terminalRef.current = terminal;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let generation = -1;
    let cursor = 0;
    let inputQueue = Promise.resolve();
    const fail = (error: unknown) => {
      if (!signal.aborted) {
        setConnection({
          phase: "disconnected",
          message: error instanceof Error ? error.message : undefined,
        });
      }
    };
    const resize = () => {
      if (signal.aborted) return;
      fit.fit();
      if (generation >= 0)
        void http
          .post(
            "/desktop-terminal/resize",
            { generation, cols: terminal.cols, rows: terminal.rows },
            { signal },
          )
          .catch(fail);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container.current);
    const input = terminal.onData((data) => {
      if (generation < 0) return;
      const inputGeneration = generation;
      inputQueue = inputQueue
        .then(async () => {
          if (signal.aborted || inputGeneration !== generation) return;
          await http.post(
            "/desktop-terminal/input",
            { generation: inputGeneration, data },
            { signal },
          );
        })
        .catch(fail);
    });
    const poll = async () => {
      try {
        const result = await http.post<ReadResult>(
          "/desktop-terminal/read",
          { generation, cursor },
          { signal },
        );
        if (signal.aborted) return;
        if (!result.running && result.exitCode === null) {
          const started = await http.post<{ generation: number }>(
            "/desktop-terminal/start",
            undefined,
            { signal },
          );
          if (signal.aborted) return;
          generation = started.generation;
          cursor = 0;
          terminal.reset();
          resize();
          timer = setTimeout(poll, READ_INTERVAL_MS);
          return;
        }
        if (result.reset) terminal.reset();
        generation = result.generation;
        cursor = result.cursor;
        if (result.data) terminal.write(result.data);
        if (result.exitCode !== null) {
          setConnection({ phase: "exited", exitCode: result.exitCode });
          return;
        }
        setConnection((current) =>
          current.phase === "connected" ? current : { phase: "connected" },
        );
        timer = setTimeout(poll, READ_INTERVAL_MS);
      } catch (error) {
        fail(error);
        if (!signal.aborted) timer = setTimeout(poll, RETRY_INTERVAL_MS);
      }
    };
    void (async () => {
      try {
        const result = await http.post<{ generation: number }>(
          "/desktop-terminal/start",
          undefined,
          { signal },
        );
        if (signal.aborted) return;
        generation = result.generation;
        resize();
        terminal.focus();
        await poll();
      } catch (error) {
        fail(error);
      }
    })();
    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
      observer.disconnect();
      input.dispose();
      terminal.dispose();
      terminalRef.current = null;
    };
  }, [attempt]);

  function retry() {
    setConnection({ phase: "connecting" });
    setAttempt((value) => value + 1);
  }

  async function restart() {
    if (connection.phase !== "exited" || restartRequest.current) return;
    const controller = new AbortController();
    restartRequest.current = controller;
    setRestarting(true);
    try {
      await http.post("/desktop-terminal/restart", undefined, { signal: controller.signal });
      if (!controller.signal.aborted) retry();
    } catch (error) {
      if (!controller.signal.aborted) {
        setConnection({
          ...connection,
          restartError: error instanceof Error ? error.message : undefined,
        });
      }
    } finally {
      restartRequest.current = null;
      if (!controller.signal.aborted) setRestarting(false);
    }
  }

  return {
    container,
    connection,
    restarting,
    retry,
    restart,
    focus: () => terminalRef.current?.focus(),
  };
}

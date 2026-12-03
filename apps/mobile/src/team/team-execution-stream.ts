import { TeamExecutionPage } from "@agentdesk/shared";

// A page can hold 100 records with up to 4,000 characters each, including JSON escapes.
const maxFrameLength = 3_000_000;

function readPage(frame: string): TeamExecutionPage | undefined {
  const data = frame
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).replace(/^ /, ""))
    .join("\n");
  if (!data) return;
  const payload: unknown = JSON.parse(data);
  return TeamExecutionPage.parse(payload);
}

export async function readExecutionStream(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  onPage: (page: TeamExecutionPage) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", cancel, { once: true });
  const frameBoundary = /\r?\n\r?\n/g;
  let buffer = "";
  try {
    while (!signal.aborted) {
      const { value, done } = await reader.read();
      if (done || signal.aborted) return;
      // Only the last three buffered characters can start a split delimiter.
      frameBoundary.lastIndex = Math.max(0, buffer.length - 3);
      buffer += decoder.decode(value, { stream: true });
      let frameStart = 0;
      while (!signal.aborted) {
        const boundary = frameBoundary.exec(buffer);
        if (!boundary) break;
        if (boundary.index - frameStart > maxFrameLength) {
          throw new Error("Execution frame exceeds size limit");
        }
        const page = readPage(buffer.slice(frameStart, boundary.index));
        frameStart = frameBoundary.lastIndex;
        if (page) onPage(page);
      }
      if (frameStart > 0) buffer = buffer.slice(frameStart);
      if (buffer.length > maxFrameLength) throw new Error("Execution frame exceeds size limit");
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

import type { MemoryGraphNode } from "@agentdesk/shared";
import { bufferToVector, cosineSimilarity, vectorToBuffer } from "./memory-os-vectors";

const width = 192;
const overlap = 24;
export const passageBudget = 12;

// Split on code points so neither a surrogate pair nor the end of a long note is lost.
export function passageWindows(node: Pick<MemoryGraphNode, "title" | "content">) {
  const points = Array.from(node.content);
  const sections: { text: string; start: number }[] = [];
  let start = 0;
  for (let offset = 0; offset < points.length; offset += width - overlap) {
    const text = points.slice(offset, offset + width).join("");
    sections.push({ text: offset === 0 ? node.title + " " + text : text, start });
    start += points.slice(offset, offset + width - overlap).join("").length;
    if (offset + width >= points.length) break;
  }
  return sections;
}

export function passages(node: Pick<MemoryGraphNode, "title" | "content">) {
  return passageWindows(node).map((section) => section.text);
}

// The fingerprint fixes the passage count and order, so one row can cache the whole revision atomically.
export function packPassages(vectors: Float32Array[]) {
  return Buffer.concat(vectors.map((vector) => vectorToBuffer(vector)));
}

export function readPassages(buffer: Buffer, count: number) {
  if (!count || count > passageBudget) return;
  const bytes = buffer.byteLength / count;
  if (!Number.isInteger(bytes) || bytes % 4 || bytes < 64 * 4 || bytes > 4096 * 4) return;
  const vectors: Float32Array[] = [];
  for (let offset = 0; offset < buffer.length; offset += bytes) {
    const vector = bufferToVector(buffer.subarray(offset, offset + bytes));
    const norm = Math.hypot(...vector);
    if (!Number.isFinite(norm) || Math.abs(norm - 1) >= 0.001) return;
    vectors.push(vector);
  }
  return vectors;
}

export function passageScore(query: Float32Array, vectors: Float32Array[]) {
  return Math.max(...vectors.map((vector) => cosineSimilarity(query, vector)));
}

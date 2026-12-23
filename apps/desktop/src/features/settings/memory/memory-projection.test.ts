import { MemoryGraphNodeKind, type MemoryGraphNode } from "@agentdesk/shared";
import { describe, expect, it } from "vite-plus/test";
import { projectNodes3D } from "./memory-os-schemas";

const timestamp = "2026-12-20T00:00:00.000Z";
const stars = Array.from({ length: 42 }, (_, index): MemoryGraphNode => ({
  id: `anchor-${index}`,
  title: `Anchor ${index}`,
  content: "Observation",
  scope: "personal",
  namespace: "default",
  kind: MemoryGraphNodeKind.options[index % MemoryGraphNodeKind.options.length]!,
  status: "active",
  triggerPhrase: null,
  validFrom: timestamp,
  invalidAt: null,
  strength: 0.8,
  recallCount: 1,
  pinned: false,
  lastRecalledAt: timestamp,
  sourceEpisodeId: null,
  createdAt: timestamp,
  updatedAt: timestamp,
}));

describe("memory observatory projection", () => {
  it.each([
    [340, 360],
    [1320, 760],
    [2400, 1440],
  ])("keeps star centers inside %i × %i through a complete orbit", (width, height) => {
    for (let step = 0; step < 32; step++) {
      const yaw = (step * Math.PI) / 16;
      const points = projectNodes3D(stars, width, height, yaw, Math.sin(yaw), 1);
      expect(points).toHaveLength(stars.length);
      const outside = points.filter(
        ({ sx, sy, scale }) =>
          !(
            scale > 0 &&
            Number.isFinite(scale) &&
            sx >= 0 &&
            sx <= width &&
            sy >= 0 &&
            sy <= height
          ),
      );
      expect(outside).toEqual([]);
    }
  });
});

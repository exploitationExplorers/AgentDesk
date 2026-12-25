import { describe, expect, it } from "vite-plus/test";
import {
  searchTeamAgents,
  teamAgentCatalog,
  TeamLocalChatPreset,
  teamChatPresetNames,
} from "../src/index";

describe("agent setup catalog", () => {
  it("distinguishes the four managed listeners from generic bridges", () => {
    expect(new Set(teamAgentCatalog.map((x) => x.id)).size).toBe(29);
    expect(teamAgentCatalog.filter((x) => x.host === "cloud")).toHaveLength(12);
    const managed = teamAgentCatalog.filter((x) => x.mode === "preset");
    expect(managed.map((x) => x.preset).sort()).toEqual(Object.keys(teamChatPresetNames).sort());
    for (const entry of teamAgentCatalog) {
      if (entry.mode === "preset") {
        expect(entry.host).toBe("local");
        expect(TeamLocalChatPreset.parse(entry.preset)).toBe(entry.id);
      } else {
        expect(entry).not.toHaveProperty("preset");
        expect(TeamLocalChatPreset.safeParse(entry.id).success).toBe(false);
      }
    }
  });
  it("searches aliases without confusing a cloud service with a local executable", () => {
    const ids = (query: string) => searchTeamAgents(query).map((x) => x.id);
    expect(ids("ＧＥＭＩＮＩ")).toEqual(["gemini-cli", "gemini-agent"]);
    expect(ids(" gemini CLI ")).toEqual(["gemini-cli"]);
    expect(ids("豆包")).toEqual(["doubao-work"]);
    expect(ids("千问 Go")).toEqual(["qwen-go"]);
    expect(ids("unknown-app")).toEqual([]);
  });
});

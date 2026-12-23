import { expect, it, vi } from "vite-plus/test";
import { discoverTeamRepositories } from "../src/services/team-repo-discovery";

const sha = "a".repeat(40);
const readToken = "read-token-fixture";
const repository = {
  name: "inventory-app",
  full_name: "fixture-team/inventory-app",
  html_url: "https://gitee.com/fixture-team/inventory-app",
  default_branch: "release/v2",
  description: "Internal inventory app",
};

it("looks up an exact repository and reads the head of its declared default branch", async () => {
  const request = vi.fn<typeof fetch>().mockImplementation(async (input) => {
    const url = new URL(String(input));
    expect(url.host).toBe("gitee.com");
    expect(url.searchParams.get("access_token")).toBe(readToken);
    if (url.pathname === "/api/v5/repos/fixture-team/inventory-app")
      return Response.json(repository);
    expect(url.pathname).toBe("/api/v5/repos/fixture-team/inventory-app/commits");
    expect(url.searchParams.get("sha")).toBe("release/v2");
    return Response.json([{ sha }]);
  });
  const result = await discoverTeamRepositories(
    { profileUrl: `${repository.html_url}.git`, accessToken: readToken },
    { send: request },
  );
  expect(request).toHaveBeenCalledTimes(2);
  expect(result.items).toMatchObject([
    { repository: `${repository.html_url}.git`, baseRevision: sha },
  ]);
  expect(JSON.stringify(result)).not.toContain(readToken);
});

it("uses the authenticated repository list for collaborator discovery and keeps private metadata out of model ranking", async () => {
  const send = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    expect(url.host).toBe("gitee.com");
    expect(init?.redirect).toBe("error");
    if (url.pathname === "/api/v5/user/repos") {
      expect(url.searchParams.get("affiliation")?.split(",")).toEqual([
        "owner",
        "collaborator",
        "organization_member",
        "enterprise_member",
      ]);
      return Response.json([repository]);
    }
    expect(url.pathname).toBe("/api/v5/repos/fixture-team/inventory-app/commits");
    return Response.json([{ sha }]);
  });
  const resolveModel = vi.fn();
  const input = {
    profileUrl: "https://gitee.com/developer-fixture",
    scope: "accessible",
    projectName: "Inventory",
  };
  await expect(discoverTeamRepositories(input, { send })).rejects.toThrow(
    "TEAM_REPO_ACCESS_TOKEN_REQUIRED",
  );
  expect(send).not.toHaveBeenCalled();
  const result = await discoverTeamRepositories(
    { ...input, accessToken: readToken },
    { send, resolveModel },
  );
  expect(result.items).toMatchObject([{ fullName: repository.full_name }]);
  expect(result.aiRanked).toBe(false);
  expect(resolveModel).not.toHaveBeenCalled();
});

it("does not fall back to unrelated repositories if the exact repository is not visible", async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 404 }));
  await expect(
    discoverTeamRepositories({ profileUrl: repository.html_url }, { send }),
  ).rejects.toThrow("TEAM_REPO_LOOKUP_UNAVAILABLE");
  expect(send).toHaveBeenCalledTimes(1);
});

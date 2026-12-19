import { describe, expect, it } from "vite-plus/test";
import { fetchTeamOpenApiSummary, isBlockedIpAddress } from "../src/services/team-openapi-fetch";

const PUBLIC_DNS = async () => [{ address: "93.184.216.34" }];

const SAMPLE_SPEC = {
  openapi: "3.0.3",
  info: { title: "Catalog Test API", version: "1.4.0" },
  paths: {
    "/api/v1/catalog/import": {
      post: {
        summary: "Preflight catalog archive",
        parameters: [{ name: "dryRun", in: "query" }],
      },
    },
    "/api/v1/catalog/items": {
      get: { summary: "List catalog items" },
    },
  },
  components: {
    schemas: {
      CatalogItem: {
        type: "object",
        properties: { sku: { type: "string" }, sortOrder: { type: "integer" } },
      },
    },
  },
};

describe("team OpenAPI live fetcher", () => {
  it("blocks private, loopback, link-local, metadata and IPv4-mapped IPv6 addresses", () => {
    for (const blocked of [
      "127.0.0.1",
      "10.0.0.8",
      "172.16.0.1",
      "192.168.1.10",
      "169.254.169.254",
      "0.0.0.0",
      "::1",
      "fc00::1",
      "fe80::1",
      "::ffff:127.0.0.1",
    ]) {
      expect(isBlockedIpAddress(blocked)).toBe(true);
    }
    expect(isBlockedIpAddress("93.184.216.34")).toBe(false);
    expect(isBlockedIpAddress("2606:2800:220:1:248:1893:25c8:1946")).toBe(false);
  });

  it("summarizes a direct HTTPS OpenAPI JSON document", async () => {
    const result = await fetchTeamOpenApiSummary(
      { url: "https://api.example.test/openapi.json" },
      {
        resolveHost: PUBLIC_DNS,
        send: async () =>
          new Response(JSON.stringify(SAMPLE_SPEC), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
      },
    );
    expect(result.resolvedUrl).toBe("https://api.example.test/openapi.json");
    expect(result.apiTitle).toBe("Catalog Test API");
    expect(result.endpointCount).toBe(2);
    expect(result.fields).toContain("sku");
    expect(result.markdown).toContain("POST /api/v1/catalog/import");
  });

  it("cancels a response that exceeds the size limit without Content-Length", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(3 * 1024 * 1024));
        controller.enqueue(new Uint8Array(3 * 1024 * 1024));
      },
      cancel() {
        cancelled = true;
      },
    });
    await expect(
      fetchTeamOpenApiSummary(
        { url: "https://api.example.test/openapi.json" },
        {
          resolveHost: PUBLIC_DNS,
          send: async () => new Response(body),
        },
      ),
    ).rejects.toThrow("TEAM_OPENAPI_TOO_LARGE");
    expect(cancelled).toBe(true);
  });

  it("discovers same-origin Swagger JSON from Swagger UI HTML and initializer JS", async () => {
    const visited: string[] = [];
    const result = await fetchTeamOpenApiSummary(
      { url: "https://api.example.test/swagger/index.html" },
      {
        resolveHost: PUBLIC_DNS,
        send: async (input) => {
          const url = String(input);
          visited.push(url);
          if (url.endsWith("/swagger/index.html")) {
            return new Response(
              `<!doctype html><html><script src="./swagger-initializer.js"></script></html>`,
              { status: 200, headers: { "content-type": "text/html" } },
            );
          }
          if (url.endsWith("/swagger/swagger-initializer.js")) {
            return new Response(
              `window.ui = SwaggerUIBundle({ url: "/swagger/v1/swagger.json" });`,
              { status: 200, headers: { "content-type": "application/javascript" } },
            );
          }
          if (url.endsWith("/swagger/v1/swagger.json")) {
            return new Response(JSON.stringify(SAMPLE_SPEC), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return new Response("not found", { status: 404 });
        },
      },
    );
    expect(result.resolvedUrl).toBe("https://api.example.test/swagger/v1/swagger.json");
    expect(result.endpointCount).toBe(2);
    expect(visited).toContain("https://api.example.test/swagger/swagger-initializer.js");
  });

  it("rejects SSRF targets including localhost, metadata IPs, and DNS resolving to private IPs", async () => {
    await expect(
      fetchTeamOpenApiSummary(
        { url: "https://localhost/swagger.json" },
        { resolveHost: PUBLIC_DNS },
      ),
    ).rejects.toThrow("TEAM_OPENAPI_HOST_BLOCKED");

    await expect(
      fetchTeamOpenApiSummary(
        { url: "https://169.254.169.254/latest/meta-data" },
        { resolveHost: PUBLIC_DNS },
      ),
    ).rejects.toThrow("TEAM_OPENAPI_HOST_BLOCKED");

    await expect(
      fetchTeamOpenApiSummary(
        { url: "https://rebind.example.test/openapi.json" },
        { resolveHost: async () => [{ address: "10.0.1.25" }] },
      ),
    ).rejects.toThrow("TEAM_OPENAPI_HOST_BLOCKED");
  });
});

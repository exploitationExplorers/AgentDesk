export interface OpenApiSummaryResult {
  specVersion: string;
  apiTitle: string;
  apiVersion: string;
  endpointCount: number;
  fields: string[];
  markdown: string;
}

const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete", "head", "options"]);
const MAX_ENDPOINTS = 40;
const MAX_FIELDS = 40;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function collectSchemaFields(schema: unknown, fields: Set<string>, depth = 0): void {
  if (depth > 3 || fields.size >= MAX_FIELDS || !isRecord(schema)) return;
  if (isRecord(schema.properties)) {
    for (const [key, prop] of Object.entries(schema.properties)) {
      if (fields.size >= MAX_FIELDS) break;
      fields.add(key);
      collectSchemaFields(prop, fields, depth + 1);
    }
  }
  if (isRecord(schema.items)) {
    collectSchemaFields(schema.items, fields, depth + 1);
  }
}

/**
 * Parses an OpenAPI 3.x or Swagger 2.0 JSON object into a reviewable business-fact summary.
 * Documentation parsed here is reference-only and never grants execution permissions.
 */
export function summarizeOpenApiDocument(raw: unknown): OpenApiSummaryResult | undefined {
  if (!isRecord(raw)) return undefined;
  const specVersion =
    typeof raw.openapi === "string"
      ? `OpenAPI ${raw.openapi}`
      : typeof raw.swagger === "string"
        ? `Swagger ${raw.swagger}`
        : undefined;
  if (!specVersion || !isRecord(raw.paths)) return undefined;

  const info = isRecord(raw.info) ? raw.info : {};
  const apiTitle =
    typeof info.title === "string" && info.title.trim() ? info.title.trim() : "Untitled API";
  const apiVersion =
    typeof info.version === "string" && info.version.trim() ? info.version.trim() : "unknown";

  const endpoints: string[] = [];
  const fields = new Set<string>();

  for (const [path, pathItem] of Object.entries(raw.paths)) {
    if (!isRecord(pathItem)) continue;
    for (const [method, operation] of Object.entries(pathItem)) {
      if (!HTTP_METHODS.has(method.toLowerCase()) || !isRecord(operation)) continue;
      if (endpoints.length < MAX_ENDPOINTS) {
        const summary =
          typeof operation.summary === "string" && operation.summary.trim()
            ? ` — ${operation.summary.trim()}`
            : "";
        endpoints.push(`- \`${method.toUpperCase()} ${path}\`${summary}`);
      }
      if (Array.isArray(operation.parameters)) {
        for (const param of operation.parameters) {
          if (isRecord(param) && typeof param.name === "string" && fields.size < MAX_FIELDS) {
            fields.add(param.name);
          }
          if (isRecord(param) && param.schema) collectSchemaFields(param.schema, fields);
        }
      }
      if (isRecord(operation.requestBody) && isRecord(operation.requestBody.content)) {
        for (const media of Object.values(operation.requestBody.content)) {
          if (isRecord(media) && media.schema) collectSchemaFields(media.schema, fields);
        }
      }
    }
  }

  const definitions =
    isRecord(raw.components) && isRecord(raw.components.schemas)
      ? raw.components.schemas
      : isRecord(raw.definitions)
        ? raw.definitions
        : undefined;
  if (definitions) {
    for (const schema of Object.values(definitions)) {
      if (fields.size >= MAX_FIELDS) break;
      collectSchemaFields(schema, fields);
    }
  }

  const fieldList = [...fields];
  const lines = [
    `# ${apiTitle} (${apiVersion})`,
    "",
    `- Spec: ${specVersion}`,
    `- Endpoints parsed: ${endpoints.length}`,
    fieldList.length > 0
      ? `- Key fields: ${fieldList.join(", ")}`
      : "- Key fields: (none detected)",
    "",
    "## Endpoints",
    ...(endpoints.length > 0 ? endpoints : ["- (no HTTP operations listed)"]),
  ];

  return {
    specVersion,
    apiTitle,
    apiVersion,
    endpointCount: endpoints.length,
    fields: fieldList,
    markdown: lines.join("\n").slice(0, 58_000),
  };
}

import { z } from "zod";

export const AtlasEnvironment = z.enum(["test", "development"]);
export type AtlasEnvironment = z.infer<typeof AtlasEnvironment>;
export const AtlasQuery = z.strictObject({ environment: AtlasEnvironment });
const format = z.enum(["markdown", "openapi", "repository"]);
const label = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\r\n\u2028\u2029]+$/u);
const counter = z.int().nonnegative();
export const AtlasImport = AtlasQuery.extend({
  topic: label,
  source: label,
  format,
  content: z
    .string()
    .min(1)
    .max(30000)
    .refine((text) => !!text.trim()),
  commit: z
    .string()
    .regex(/^[a-f0-9]{40}$/)
    .optional(),
  expectedRevision: counter,
}).refine((input) => (input.format === "repository") === !!input.commit);
export type AtlasImport = z.infer<typeof AtlasImport>;
export const AtlasDecision = AtlasQuery.extend({
  id: z.uuid(),
  expectedRevision: counter,
  action: z.enum(["approve", "reject", "withdraw"]),
  share: z.boolean().default(false),
});
export type AtlasDecision = z.infer<typeof AtlasDecision>;
export const AtlasFact = z.strictObject({
  kind: z.enum(["role", "page", "rule", "api", "field", "entity"]),
  label,
  quote: z.string().min(1).max(480),
  location: z.string().min(1).max(220),
});
export type AtlasFact = z.infer<typeof AtlasFact>;
export const AtlasVersion = z.strictObject({
  version: z.int().positive(),
  createdAt: z.iso.datetime(),
  commit: AtlasImport.shape.commit,
  facts: AtlasFact.array().min(1).max(80),
  status: z.enum(["pending", "approved", "rejected", "withdrawn", "superseded"]),
  reviewedAt: z.iso.datetime().optional(),
  shared: z.boolean(),
});
export type AtlasVersion = z.infer<typeof AtlasVersion>;
export const AtlasSource = z.strictObject({
  id: z.uuid(),
  topic: label,
  source: label,
  format,
  revision: counter,
  versions: AtlasVersion.array().min(1),
  conflicts: z.array(z.string()),
});
export type AtlasSource = z.infer<typeof AtlasSource>;
export const AtlasNode = z.strictObject({
  id: z.string(),
  kind: z.enum(["topic", ...AtlasFact.shape.kind.options]),
  label,
  references: z.array(
    z.strictObject({ sourceId: z.uuid(), version: z.int().positive(), index: counter }),
  ),
});
export type AtlasNode = z.infer<typeof AtlasNode>;
export const TeamAtlas = z.strictObject({
  roomId: z.uuid(),
  environment: AtlasEnvironment,
  canReview: z.boolean(),
  canReadTechnical: z.boolean(),
  sources: AtlasSource.array(),
  nodes: AtlasNode.array(),
  edges: z.array(z.strictObject({ from: z.string(), to: z.string() })),
});
export type TeamAtlas = z.infer<typeof TeamAtlas>;

export const AtlasReceipt = z.strictObject({
  id: z.uuid(),
  revision: counter,
  changed: z.boolean(),
});

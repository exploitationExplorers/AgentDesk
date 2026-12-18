import { z } from "zod";

export const TeamOpenApiUrl = z
  .string()
  .trim()
  .url()
  .max(1000)
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return parsed.protocol === "https:" && !parsed.username && !parsed.password;
    } catch {
      return false;
    }
  }, "Only credential-free HTTPS URLs are allowed");

export const TeamOpenApiFetchInput = z.strictObject({
  url: TeamOpenApiUrl,
});
export type TeamOpenApiFetchInput = z.infer<typeof TeamOpenApiFetchInput>;

export const TeamOpenApiFetchResult = z.object({
  resolvedUrl: z.string().url().max(1000),
  specVersion: z.string().min(1).max(80),
  apiTitle: z.string().min(1).max(200),
  apiVersion: z.string().min(1).max(80),
  endpointCount: z.number().int().nonnegative(),
  fields: z.array(z.string().max(120)).max(60),
  markdown: z.string().min(1).max(60_000),
});
export type TeamOpenApiFetchResult = z.infer<typeof TeamOpenApiFetchResult>;

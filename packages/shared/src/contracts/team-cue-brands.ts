import { z } from "zod";

const position = z.int().min(1).max(2500);
const value = z.int().min(0).max(2147483647);
const snapshot = z.string().regex(/^[a-f0-9]{64}$/);
const scope = { roomId: z.uuid(), memberId: z.uuid() };
const shift = { from: position, to: position };

export const TeamCueBrandQuery = z.strictObject({
  ...scope,
  move: z.strictObject({ ...shift, snapshot }).optional(),
});
export type TeamCueBrandQuery = z.infer<typeof TeamCueBrandQuery>;

export const TeamCueBrandCatalog = z
  .strictObject({
    ...scope,
    snapshot,
    readAt: z.iso.datetime(),
    items: z
      .array(
        z.strictObject({
          name: z
            .string()
            .min(1)
            .max(200)
            .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u),
          position,
          sortOrder: value,
        }),
      )
      .min(1)
      .max(2500),
    preview: z.strictObject({ ...shift, afterValue: value }).optional(),
  })
  .refine(({ items, preview }) => {
    if (
      items.some(
        (r, i) => r.position !== i + 1 || (i > 0 && items[i - 1]!.sortOrder >= r.sortOrder),
      )
    )
      return false;
    if (!preview) return true;
    const { from, to, afterValue } = preview;
    if (from === to || from > items.length || to > items.length) return false;
    const rest = items.filter((r) => r.position !== from);
    return (
      (rest[to - 2]?.sortOrder ?? -1) < afterValue &&
      (rest[to - 1]?.sortOrder ?? Infinity) > afterValue
    );
  });
export type TeamCueBrandCatalog = z.infer<typeof TeamCueBrandCatalog>;

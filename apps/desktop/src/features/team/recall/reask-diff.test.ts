import { expect, it } from "vite-plus/test";
import { changedWords } from "./reask-diff";

it("highlights the changed units and preserves whitespace, markup and emoji as text", () => {
  const left = "🎱 Weight 15 g\n<SKU>",
    right = "🎱 Weight 15 oz\n<SKU>";
  const diff = changedWords(left, right);
  expect(diff.map((parts) => parts.map((p) => p.text).join(""))).toEqual([left, right]);
  expect(
    diff.map((parts) =>
      parts
        .filter((p) => p.changed)
        .map((p) => p.text)
        .join(""),
    ),
  ).toEqual(["g", "oz"]);
});
it("handles identical replies and bounded alignment of unrelated long answers", () => {
  expect(changedWords("same", "same")[0]).toEqual([{ text: "same", changed: false }]);
  const left = "SKU ".repeat(1100),
    right = "Price ".repeat(1100);
  expect(changedWords(left, right).map((parts) => parts.map((p) => p.text).join(""))).toEqual([
    left,
    right,
  ]);
});

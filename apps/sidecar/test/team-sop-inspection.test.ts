import { getEventListeners } from "node:events";
import { setImmediate as yieldToIO } from "node:timers/promises";
import JSZip from "jszip";
import { expect, it } from "vite-plus/test";
import { repairTeamImport } from "../src/services/team-import-archive";
import { inspectSopArchive } from "../src/services/team-sop-inspection";

async function archive(rows: string[], imageSize = 8) {
  const book = new JSZip();
  book.file(
    "xl/workbook.xml",
    '<workbook xmlns:r="urn:r"><sheets><sheet name="Items" r:id="r1"/></sheets></workbook>',
  );
  book.file(
    "xl/_rels/workbook.xml.rels",
    '<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>',
  );
  const header = '<c r="A1" t="str"><v>SKU</v></c><c r="B1" t="str"><v>Price</v></c>';
  const data = [header, ...rows].map((cells, i) => `<row r="${i + 1}">${cells}</row>`);
  book.file(
    "xl/worksheets/sheet1.xml",
    `<worksheet><sheetData>${data.join("")}</sheetData></worksheet>`,
  );
  const zip = new JSZip();
  zip.file("sensitive-photo.png", Buffer.alloc(imageSize));
  zip.file("sensitive-catalog.xlsx", await book.generateAsync({ type: "nodebuffer" }));
  return zip.generateAsync({ type: "nodebuffer" });
}

const first = '<c r="A2" t="str"><v>Private</v></c><c r="B2" t="str"><v> </v></c>';
const inspect = (bytes: Buffer) => inspectSopArchive(bytes, new AbortController().signal);

it("returns counts and safe coordinates without rewriting or disclosing the archive", async () => {
  const bytes = await archive([
    first,
    '<c r="A3" t="str"><v>PRIVATE</v></c><c r="B3"><f>SUM(B2)</f></c>',
    '<c r="A4" t="str"><v>Other</v></c><c r="B4"><v>0</v></c>',
  ]);
  const before = Buffer.from(bytes);
  expect(await inspect(bytes)).toEqual({
    rows: 3,
    images: 1,
    fixes: 1,
    warnings: 2,
    formulas: 1,
    duplicates: 1,
    cells: ["B3", "A2 · A3", "B2"],
  });
  expect(bytes.equals(before)).toBe(true);
});

it("bounds evidence without truncating issue counts", async () => {
  const repeats = Array.from(
    { length: 10 },
    (_, i) => `<c r="A${i + 3}" t="str"><v>Private</v></c>`,
  );
  const evidence = await inspect(await archive([first, ...repeats]));
  expect(evidence.duplicates).toBe(10);
  expect(evidence.cells).toHaveLength(8);
  for (const value of evidence.cells) expect(value).toMatch(/^[A-Z0-9 ·]{1,32}$/);
});

it.each([
  '<c r="B2" t="str"><v>sensitive-price</v></c>',
  '<c r="B2" t="inlineStr"><is><t>100 USD</t></is></c>',
  '<c r="B2"><v>0x10</v></c>',
  '<c r="B2"><v>1e999</v></c>',
  '<c r="B2" t="b"><v>1</v></c>',
])(
  "rejects unusable prices without exposing their values or changing legacy import",
  async (cell) => {
    const bytes = await archive(['<c r="A2" t="str"><v>Item</v></c>' + cell]);
    await expect(inspect(bytes)).rejects.toThrow(/^TEAM_IMPORT_INVALID$/);
    const original = await repairTeamImport(bytes, {
      worksheet: "Items",
      optionalNumbers: ["Price"],
      unique: "SKU",
    });
    expect(original.summary).toMatchObject({ rows: 1, fixes: [], warnings: [] });
  },
);

it("accepts finite decimal prices in numeric and text cells", async () => {
  const bytes = await archive([
    '<c r="A2"><v>1</v></c><c r="B2" t="n"><v>19.99</v></c>',
    '<c r="A3"><v>2</v></c><c r="B3" t="str"><v> 4.2E+2 </v></c>',
  ]);
  expect(await inspect(bytes)).toMatchObject({ rows: 2, fixes: 0, warnings: 0, cells: [] });
});

it.each([
  '<c r="B3"><v>10</v></c>',
  '<c r="A3" t="str"><v>  </v></c>',
  '<c r="A3"><f>SUM(B2)</f></c>',
  '<c r="private-address"><v>hidden</v></c>',
])("rejects rows without a usable SKU or valid cell address", async (row) => {
  await expect(inspect(await archive([first, row]))).rejects.toThrow(/^TEAM_IMPORT_INVALID$/);
});

it("aborts while unpacking and releases the cancellation listener", async () => {
  const bytes = await archive([first], 1024 * 1024);
  const controller = new AbortController();
  const inspection = inspectSopArchive(bytes, controller.signal);
  await yieldToIO();
  expect(getEventListeners(controller.signal, "abort")).toHaveLength(1);
  controller.abort();
  await expect(inspection).rejects.toBe(controller.signal.reason);
  expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
  await expect(inspectSopArchive(bytes, controller.signal)).rejects.toBe(controller.signal.reason);
});

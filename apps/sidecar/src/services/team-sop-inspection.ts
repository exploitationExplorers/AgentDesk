import { inspectTeamImport } from "./team-import-archive";

const layout = { worksheet: "Items", optionalNumbers: ["Price"], unique: "SKU" };
const coordinate = /^[A-Z]{1,3}[1-9]\d{0,6}(?: · [A-Z]{1,3}[1-9]\d{0,6})?$/;

export async function inspectSopArchive(bytes: Buffer, signal: AbortSignal) {
  signal.throwIfAborted();
  const summary = await inspectTeamImport(bytes, layout, signal).catch(() => {
    signal.throwIfAborted();
    // ZIP and XML parser errors can include file names or cell contents.
    throw new Error("TEAM_IMPORT_INVALID");
  });
  signal.throwIfAborted();
  const { rows, images, fixes, warnings } = summary;
  const cells = [...warnings.map((item) => item.cells), ...fixes]
    .filter((value) => value.length <= 32 && coordinate.test(value))
    .slice(0, 8);
  return {
    rows,
    images,
    fixes: fixes.length,
    warnings: warnings.length,
    duplicates: warnings.filter((item) => item.kind === "duplicate").length,
    formulas: warnings.filter((item) => item.kind === "formula").length,
    cells,
  };
}

import JSZip from "jszip";
import { DOMParser, XMLSerializer, type Element } from "@xmldom/xmldom";
import { TeamImportLimit, type TeamImportReport } from "@agentdesk/shared";
import { z } from "zod";

const header = z.string().trim().min(1).max(120);
export const ImportLayout = z.strictObject({
  worksheet: header,
  optionalNumbers: header.array().min(1).max(50),
  unique: header.optional(),
  compare: z.tuple([header, header]).optional(),
});
type Layout = z.infer<typeof ImportLayout>;
function invalid(): never {
  throw new Error("TEAM_IMPORT_INVALID");
}

// Bound both levels of the archive before regenerating any entry. No extraction to disk.
async function unpack(bytes: Buffer, workbook = false) {
  const source = await JSZip.loadAsync(bytes);
  const files = Object.values(source.files);
  if (files.length > 1000) invalid();
  const output = new JSZip();
  let remaining = workbook ? 12 * 1024 * 1024 : 40 * 1024 * 1024;
  for (const entry of files) {
    if (entry.dir) continue;
    if (
      entry.name !== entry.unsafeOriginalName ||
      (entry.name !== "_rels/.rels" && /^[./]|[\\:\0]|\/\./.test(entry.name)) ||
      entry.name.length > 512
    )
      invalid();
    if (!workbook && !/\.(xlsx|jpe?g|webp|png)$/i.test(entry.name)) invalid();
    if (workbook && /vbaProject|externalLinks|_xmlsignatures|embeddings/i.test(entry.name))
      invalid();
    const chunks: Buffer[] = [];
    let size = 0;
    await new Promise<void>((resolve, reject) => {
      const stream = entry.nodeStream("nodebuffer");
      stream
        .on("data", (chunk: Buffer) => {
          remaining -= chunk.length;
          size += chunk.length;
          if (remaining < 0 || (workbook && size > 4 * 1024 * 1024)) {
            stream.pause();
            reject(new Error("TEAM_IMPORT_LIMIT"));
            return;
          }
          chunks.push(chunk);
        })
        .on("error", reject)
        .on("end", resolve)
        .resume();
    });
    output.file(entry.name, Buffer.concat(chunks), { createFolders: false });
  }
  return output;
}
async function xml(zip: JSZip, path: string) {
  const value = await zip.file(path)?.async("string");
  if (!value || /<!DOCTYPE|<!ENTITY/i.test(value)) invalid();
  return new DOMParser({ onError: invalid }).parseFromString(value, "application/xml");
}
function valueOf(cell: Element, strings: string[]) {
  const type = cell.getAttribute("t");
  const raw = cell.getElementsByTagNameNS("*", "v")[0]?.textContent ?? "";
  if (type === "s") return /^\d+$/.test(raw) ? (strings[Number(raw)] ?? invalid()) : invalid();
  if (type === "inlineStr") return cell.getElementsByTagNameNS("*", "is")[0]?.textContent ?? "";
  return raw;
}
async function worksheetPath(zip: JSZip, layout: Layout) {
  const book = await xml(zip, "xl/workbook.xml");
  const sheet = Array.from(book.getElementsByTagNameNS("*", "sheet")).find(
    (item) => item.getAttribute("name") === layout.worksheet,
  );
  const relation = sheet?.getAttribute("r:id");
  if (!relation) invalid();
  const links = await xml(zip, "xl/_rels/workbook.xml.rels");
  const target = Array.from(links.getElementsByTagNameNS("*", "Relationship"))
    .find((link) => link.getAttribute("Id") === relation)
    ?.getAttribute("Target");
  if (!target || !/^(?:\/xl\/)?worksheets\/sheet\d+\.xml$/.test(target)) invalid();
  return target.startsWith("/") ? target.slice(1) : `xl/${target}`;
}
export async function repairTeamImport(bytes: Buffer, layout: Layout) {
  if (bytes.length > TeamImportLimit) invalid();
  const archive = await unpack(bytes);
  const workbooks = archive.file(/\.xlsx$/i);
  if (workbooks.length !== 1) invalid();
  const file = workbooks[0]!;
  const workbook = await unpack(await file.async("nodebuffer"), true);
  const path = await worksheetPath(workbook, layout);
  const sheet = await xml(workbook, path);
  const shared = "xl/sharedStrings.xml";
  const strings = workbook.file(shared)
    ? Array.from(
        (await xml(workbook, shared)).getElementsByTagNameNS("*", "si"),
        (item) => item.textContent ?? "",
      )
    : [];
  const headers = new Map<string, string>();
  const seen = new Map<string, string>();
  const warnings: TeamImportReport["warnings"] = [];
  const fixes: string[] = [];
  const rows = Array.from(sheet.getElementsByTagNameNS("*", "row"));
  if (rows.length > 5001 || rows[0]?.getAttribute("r") !== "1") invalid();
  let count = 0;
  let lastRow = 0;
  for (const row of rows) {
    const number = row.getAttribute("r");
    if (!number || !/^\d{1,7}$/.test(number) || Number(number) <= lastRow) invalid();
    lastRow = Number(number);
    const values = new Map<string, { address: string; value: string }>();
    for (const cell of Array.from(row.getElementsByTagNameNS("*", "c"))) {
      const address = cell.getAttribute("r") ?? "";
      const match = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(address);
      if (!match || match[2] !== number) invalid();
      const column = match[1]!;
      const value = valueOf(cell, strings).trim();
      if (number === "1") {
        if (value) {
          if (headers.has(column) || Array.from(headers.values()).includes(value)) invalid();
          headers.set(column, value);
        }
        continue;
      }
      const name = headers.get(column);
      if (!name) continue;
      if (values.has(name)) invalid();
      values.set(name, { address, value });
      if (cell.getElementsByTagNameNS("*", "f").length) {
        warnings.push({ kind: "formula", cells: address });
        continue;
      }
      if (
        value ||
        !layout.optionalNumbers.includes(name) ||
        !["s", "str", "inlineStr"].includes(cell.getAttribute("t") ?? "")
      )
        continue;
      cell.removeAttribute("t");
      for (const child of Array.from(cell.childNodes))
        if (["is", "v"].includes(child.localName ?? "")) cell.removeChild(child);
      fixes.push(address);
    }
    if (!Array.from(values.values()).some((entry) => entry.value)) continue;
    count++;
    const unique = layout.unique && values.get(layout.unique);
    if (unique && unique.value) {
      const key = unique.value.toLowerCase();
      const previous = seen.get(key);
      if (previous) warnings.push({ kind: "duplicate", cells: `${previous} · ${unique.address}` });
      else seen.set(key, unique.address);
    }
    if (layout.compare) {
      const first = values.get(layout.compare[0]),
        second = values.get(layout.compare[1]);
      if (
        first?.value &&
        second?.value &&
        Number.isFinite(Number(first.value)) &&
        Number(first.value) === Number(second.value)
      )
        warnings.push({ kind: "equal", cells: `${first.address} · ${second.address}` });
    }
  }
  const required = [...layout.optionalNumbers, ...(layout.compare ?? []), layout.unique];
  if (
    !count ||
    required.some((name) => name && !Array.from(headers.values()).includes(name)) ||
    fixes.length + warnings.length > 5000
  )
    invalid();
  workbook.file(path, new XMLSerializer().serializeToString(sheet));
  const settings = { type: "nodebuffer", compression: "DEFLATE" } as const;
  archive.file(file.name, await workbook.generateAsync(settings));
  const copy = await archive.generateAsync(settings);
  if (copy.length > TeamImportLimit) invalid();
  return {
    copy,
    summary: { rows: count, images: archive.file(/\.(png|webp|jpe?g)$/i).length, fixes, warnings },
  };
}

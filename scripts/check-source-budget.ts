import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import ts from "typescript";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export interface SourceBudgetResult {
  file: string;
  codeLines: number;
  lineBudget: number;
  explicitAny: number;
}

const sourceExtensions = new Set([".ts", ".tsx", ".mts", ".cts", ".mjs"]);

function git(args: string[]): string {
  return execFileSync("git", ["-c", `safe.directory=${root}`, ...args], {
    cwd: root,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });
}

function isSourceFile(file: string): boolean {
  const normalized = file.replaceAll("\\", "/");
  if (!/^(?:apps|packages|scripts)\//.test(normalized)) return false;
  if (/(?:^|\/)(?:vendor|dist|node_modules|generated)(?:\/|$)/.test(normalized)) return false;
  return sourceExtensions.has(extname(normalized));
}

function budgetFor(file: string): number {
  const normalized = file.replaceAll("\\", "/");
  if (/(?:^|\/)(?:test|tests|__tests__)(?:\/|$)|\.(?:test|spec)\./.test(normalized)) return 800;
  if (extname(normalized) === ".tsx") return 400;
  if (extname(normalized) === ".mjs") return 600;
  return 300;
}

function scriptKindFor(file: string): ts.ScriptKind {
  switch (extname(file)) {
    case ".tsx":
      return ts.ScriptKind.TSX;
    case ".mjs":
      return ts.ScriptKind.JS;
    default:
      return ts.ScriptKind.TS;
  }
}

export function inspectSource(file: string, source: string): SourceBudgetResult {
  const sourceFile = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    scriptKindFor(file),
  );
  const codeLines = new Set<number>();
  let explicitAny = 0;

  function visit(node: ts.Node): void {
    if (node.kind === ts.SyntaxKind.AnyKeyword) explicitAny += 1;
    const start = node.getStart(sourceFile);
    const end = node.getEnd();
    for (let position = start; position < end;) {
      const line = sourceFile.getLineAndCharacterOfPosition(position).line;
      codeLines.add(line);
      const lineEnd = source.indexOf("\n", position);
      position = lineEnd === -1 ? end : Math.min(end, lineEnd + 1);
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return {
    file,
    codeLines: codeLines.size,
    lineBudget: budgetFor(file),
    explicitAny,
  };
}

function changedFiles(): string[] {
  const tracked = git(["diff", "--name-only", "--diff-filter=ACMR", "HEAD"]);
  const untracked = git(["ls-files", "--others", "--exclude-standard"]);
  return [...new Set(`${tracked}\n${untracked}`.split(/\r?\n/).filter(Boolean))].filter(
    isSourceFile,
  );
}

function allFiles(): string[] {
  return git(["ls-files", "--cached", "--others", "--exclude-standard", "--"])
    .split(/\r?\n/)
    .filter(Boolean)
    .filter(isSourceFile);
}

export function scanFiles(files: string[]): SourceBudgetResult[] {
  return files.map((file) => inspectSource(file, readFileSync(resolve(root, file), "utf8")));
}

function printReport(results: SourceBudgetResult[], changed: boolean): number {
  const oversized = results.filter((result) => result.codeLines > result.lineBudget);
  const anyFiles = results.filter((result) => result.explicitAny > 0);
  const scope = changed ? "changed source" : "source";
  console.info(`Scanned ${results.length} ${scope} files.`);
  console.info(
    `Explicit any: ${anyFiles.reduce((total, result) => total + result.explicitAny, 0)}.`,
  );
  if (oversized.length) {
    console.info("Files over the design budget:");
    for (const result of oversized.sort((a, b) => b.codeLines - a.codeLines))
      console.info(`  ${result.file}: ${result.codeLines}/${result.lineBudget} code lines`);
  }
  if (anyFiles.length) {
    console.info("Files containing explicit any:");
    for (const result of anyFiles) console.info("  %s: %d", result.file, result.explicitAny);
  }
  return oversized.length + anyFiles.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const changed = process.argv.includes("--changed");
  const check = process.argv.includes("--check");
  const issues = printReport(scanFiles(changed ? changedFiles() : allFiles()), changed);
  if (check && issues > 0) process.exitCode = 1;
}

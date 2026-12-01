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

export interface SourceBudgetRegression {
  file: string;
  reason: "line-budget-regression" | "explicit-any";
  current: SourceBudgetResult;
  baseline?: SourceBudgetResult;
}

const sourceExtensions = new Set([".ts", ".tsx", ".mts", ".cts", ".mjs"]);

function git(repositoryRoot: string, args: string[]): string {
  return execFileSync("git", ["-c", `safe.directory=${repositoryRoot}`, ...args], {
    cwd: repositoryRoot,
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
  const nonblankLines = source.split(/\r\n|[\n\r\u2028\u2029]/u).map((line) => line.trim() !== "");
  const codeLines = new Set<number>();
  let explicitAny = 0;

  function visit(node: ts.Node): void {
    if (ts.isJSDoc(node)) return;
    if (node.kind === ts.SyntaxKind.AnyKeyword) explicitAny += 1;

    // Child tokens cover code while leaving the trivia between them out of the count.
    const children = node.getChildren(sourceFile);
    if (children.length > 0) {
      children.forEach(visit);
      return;
    }
    const start = node.getStart(sourceFile);
    const end = node.getEnd();
    if (start >= end) return;
    const firstLine = sourceFile.getLineAndCharacterOfPosition(start).line;
    const lastLine = sourceFile.getLineAndCharacterOfPosition(end - 1).line;
    for (let line = firstLine; line <= lastLine; line++) {
      if (nonblankLines[line]) codeLines.add(line);
    }
  }

  visit(sourceFile);
  return {
    file,
    codeLines: codeLines.size,
    lineBudget: budgetFor(file),
    explicitAny,
  };
}

function changedFiles(repositoryRoot: string, base: string): Map<string, string | undefined> {
  const changes = git(repositoryRoot, [
    "diff",
    "--name-status",
    "-z",
    "--find-renames",
    "--diff-filter=AMRT",
    base,
    "--",
  ]).split("\0");
  const files = new Map<string, string | undefined>();
  for (let index = 0; index < changes.length - 1;) {
    const status = changes[index++];
    const previous = changes[index++];
    const file = status?.startsWith("R") ? changes[index++] : previous;
    if (!status || !previous || !file) throw new Error("Unexpected Git name-status output");
    if (isSourceFile(file)) {
      files.set(file, status === "A" || !isSourceFile(previous) ? undefined : previous);
    }
  }
  for (const file of git(repositoryRoot, [
    "ls-files",
    "-z",
    "--others",
    "--exclude-standard",
  ]).split("\0")) {
    if (isSourceFile(file) && !files.has(file)) files.set(file, undefined);
  }
  return files;
}

export function inspectChangedSource(repositoryRoot: string, base: string) {
  if (!base || base.startsWith("-")) throw new Error("--base requires a Git commit or ref");
  const baseCommit = git(repositoryRoot, ["rev-parse", "--verify", `${base}^{commit}`]).trim();
  const changes = changedFiles(repositoryRoot, baseCommit);
  const results = scanFiles([...changes.keys()], repositoryRoot);
  const baselines = new Map<string, SourceBudgetResult>();
  for (const [file, previous] of changes) {
    if (previous === undefined) continue;
    const source = git(repositoryRoot, ["show", `${baseCommit}:${previous}`]);
    baselines.set(file, inspectSource(file, source));
  }
  return { results, regressions: findRegressions(results, baselines) };
}

export function findRegressions(
  results: SourceBudgetResult[],
  baselines: ReadonlyMap<string, SourceBudgetResult | undefined>,
): SourceBudgetRegression[] {
  const regressions: SourceBudgetRegression[] = [];
  for (const current of results) {
    const baseline = baselines.get(current.file);
    if (current.explicitAny > (baseline?.explicitAny ?? 0))
      regressions.push({ file: current.file, reason: "explicit-any", current, baseline });
    if (
      current.codeLines > current.lineBudget &&
      current.codeLines > (baseline ? baseline.codeLines : current.lineBudget)
    )
      regressions.push({ file: current.file, reason: "line-budget-regression", current, baseline });
  }
  return regressions;
}

function allFiles(): string[] {
  return git(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--"])
    .split("\0")
    .filter(Boolean)
    .filter(isSourceFile);
}

function scanFiles(files: string[], repositoryRoot: string): SourceBudgetResult[] {
  return files.map((file) =>
    inspectSource(file, readFileSync(resolve(repositoryRoot, file), "utf8")),
  );
}

function printReport(
  results: SourceBudgetResult[],
  changed: boolean,
  regressions: SourceBudgetRegression[] = [],
  base = "HEAD",
): number {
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
  if (changed && regressions.length) {
    console.info("Changed-source regressions:");
    for (const regression of regressions) {
      if (regression.reason === "explicit-any")
        console.info(`  ${regression.file}: explicit any increased`);
      else
        console.info(
          `  ${regression.file}: ${regression.current.codeLines} lines (baseline ${base}: ${regression.baseline?.codeLines ?? "new file"})`,
        );
    }
  }
  return changed ? regressions.length : oversized.length + anyFiles.length;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const baseIndex = args.indexOf("--base");
  const base = baseIndex === -1 ? "HEAD" : (args[baseIndex + 1] ?? "");
  const changed = baseIndex !== -1 || args.includes("--changed");
  const check = args.includes("--check");
  let issues: number;
  if (changed) {
    const { results, regressions } = inspectChangedSource(root, base);
    issues = printReport(results, true, regressions, base);
  } else {
    issues = printReport(scanFiles(allFiles(), root), false);
  }
  if (check && issues > 0) process.exitCode = 1;
}

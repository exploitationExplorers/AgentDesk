import type { TeamImportDiagnosis, TeamImportReport } from "@agentdesk/shared";

// Build a deterministic, credential-free human-reviewable diagnosis from sanitized
// workbook evidence and backend row errors. Never mutate files or execute writes here.
export function buildRuleDiagnosis(job: TeamImportReport): TeamImportDiagnosis {
  const suggestions: string[] = [];
  const rowErrors = job.rowErrors ?? [];

  if (job.failureReason === "browser_auth_expired") {
    suggestions.push(
      "Refresh the test admin browser session file (storageFile) on the team host, then resume preflight.",
    );
  } else if (job.failureReason === "region_missing") {
    suggestions.push(
      "Verify the configured test admin page URL, container selector and file input selector match the current frontend build.",
    );
  } else if (job.failureReason === "upload_timeout") {
    suggestions.push(
      "Do not blindly re-upload. Check the test admin batch list first or refresh the batch status if a batch ID was recorded.",
    );
  } else if (job.failureReason === "response_invalid") {
    suggestions.push(
      "Check the backend response envelope for { id, state, total, failed } and verify the preflight token is valid for the test environment.",
    );
  }

  for (const error of rowErrors.slice(0, 4)) {
    const loc = [
      error.row ? `Row ${error.row}` : undefined,
      error.column,
      error.cell ? `(${error.cell})` : undefined,
    ]
      .filter(Boolean)
      .join(" ");
    if (/format|number|decimal|integer|parse|numeric/i.test(error.message)) {
      suggestions.push(
        `${loc ? `${loc}: ` : ""}Non-numeric or empty string detected by backend ("${error.message}"). Check whether this column should be added to optionalNumbers or corrected in the source workbook.`,
      );
    } else if (/duplicate|exist|unique/i.test(error.message)) {
      suggestions.push(
        `${loc ? `${loc}: ` : ""}Duplicate identifier reported ("${error.message}"). Confirm with business owners before renaming or merging rows.`,
      );
    } else {
      suggestions.push(
        `${loc ? `${loc}: ` : ""}Backend validation failed ("${error.message}"). Review the source workbook cell and re-upload a corrected ZIP.`,
      );
    }
  }

  for (const warning of job.warnings.slice(0, 3)) {
    if (warning.kind === "duplicate") {
      suggestions.push(
        `Cells ${warning.cells}: case-only duplicate key. Confirm whether both models are distinct or merge manually in the source Excel.`,
      );
    } else if (warning.kind === "equal") {
      suggestions.push(
        `Cells ${warning.cells}: compared numeric columns have identical values. Check for accidental copy-paste across columns.`,
      );
    } else if (warning.kind === "formula") {
      suggestions.push(
        `Cell ${warning.cells}: contains a formula. Replace with an explicit reviewed value if the backend does not evaluate formulas.`,
      );
    }
  }

  if (job.stage === "invalid" && suggestions.length === 0) {
    suggestions.push(
      "Verify the ZIP is under 16 MiB, contains exactly one .xlsx workbook with the expected worksheet name and unique first-row headers, and only PNG/JPEG/WebP images.",
    );
  }

  if (suggestions.length === 0) {
    suggestions.push(
      "Inspect the downloaded reviewed copy against the backend preflight batch details before re-submitting.",
    );
  }

  const summaryParts = [
    `Stage: ${job.stage}`,
    `${job.rows} rows`,
    `${job.fixes.length} auto-fixed`,
    `${job.warnings.length} warnings`,
  ];
  if (rowErrors.length > 0) summaryParts.push(`${rowErrors.length} backend row errors`);
  if (job.failureReason) summaryParts.push(`reason: ${job.failureReason}`);

  return {
    summary: summaryParts.join(" · "),
    suggestions: suggestions.slice(0, 8),
    generatedAt: new Date().toISOString(),
    source: "rules",
  };
}

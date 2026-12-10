---
name: agentdesk-review
description: Review a requested AgentDesk diff or pull request for evidenced bugs, regressions, and architecture violations. Use for code review and regression assessment with concrete triggers and file locations.
license: MIT
metadata:
  project: AgentDesk
---

# AgentDesk code review

Apply the root `AGENTS.md` and applicable
engineering and UI guides. Review is read-only unless fixes are also requested.

## Establish the review scope

- Use the requested files, commits, or PR base. For pending changes, inspect
  `git status --short`, `git diff`, and `git diff --cached`; include relevant
  untracked source files without treating unrelated work as part of the task.
- Read surrounding code, callers, shared schemas, and relevant tests before
  deciding that a changed line is defective.
- Trace validation and error handling across layers. A check in the caller,
  transport, schema, or framework may already cover the apparent problem.

## Prioritize behavior and ownership

- Find regressions, authorization bypasses, data loss, broken compatibility,
  races, replay bugs, and cancellation or cleanup failures.
- Keep state transitions and side effects with the owning service. Check that
  desktop/Tauri, sidecar, and CLI agree on shared contracts and error mapping.
- For persistence, check transaction boundaries, idempotency, migration
  compatibility, and project/environment isolation.
- Preserve strict TypeScript, boundary validation, and `import type`. New
  production code avoids explicit `any`; evaluate a violation in its context.
- For UI changes, check state, subscriptions, keyboard/focus behavior,
  accessibility, theme primitives, and matching typed English/Chinese copy.
- Follow repository size and ownership conventions. Length alone is not proof
  of a behavioral defect, and memoization alone is not proof of a speedup.

## Filter findings before reporting

Report only issues supported by the actual change. For each finding, establish:

1. The exact changed location responsible for the issue.
2. A concrete input, state, or interaction that triggers the failure.
3. The observable bad outcome and affected users or data.
4. Why existing types, guards, callers, or framework behavior do not prevent it.

Drop speculative findings, stylistic preferences outside project conventions,
and duplicates. Do not print credential values as evidence. A review with zero
findings is a valid result.

## Report

List actionable findings first, ordered by impact. Include severity, file and
line, trigger, consequence, and a focused correction. Use the host's inline
review feature when available, with the same evidence and tight line ranges.

Use P0 for an immediate critical failure, P1 for an urgent high-impact defect,
P2 for a normal defect, and P3 for a minor actionable issue. State the inspected
scope and any material verification limits. Do not imply tests were run merely
because test files were read, or treat a clean review as deployment approval.

Copyright and license: [MIT notice](../../standards/LICENSE).

# AgentDesk review criteria

Check the changed path against its callers, schemas, surrounding code and tests. Trace error handling and explain why existing guards in callers, transports or frameworks do not prevent the observed failure.

## Prioritize behavior and ownership

- Find regressions, authorization bypasses, data loss, broken compatibility,
  races, replay bugs, and cancellation or cleanup failures.
- Keep state transitions and side effects with the owning service. Check that
  desktop/Tauri, sidecar, CLI, and mobile agree on shared contracts and error mapping.
- For persistence, check transaction boundaries, idempotency, migration
  compatibility, and project/environment isolation.
- Preserve strict TypeScript, boundary validation, and `import type`. New
  production code avoids explicit `any`; evaluate a violation in its context.
- For UI changes, check state, subscriptions, keyboard/focus behavior,
  accessibility, theme primitives, and matching typed English/Simplified Chinese copy.
- Follow repository size and ownership conventions. Length alone is not proof
  of a behavioral defect, and memoization alone is not proof of a speedup.

## Severity and evidence

Use P0 for immediate critical failures, P1 for urgent high-impact defects, P2 for normal defects and P3 for minor actionable issues. Tie each to an actual change and a concrete input, state or interaction with an observable effect on users or data. Omit speculation, duplicates and style preferences outside project conventions.

Copyright and license: [MIT notice](../../../standards/LICENSE).

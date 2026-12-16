# AgentDesk verification matrix

## Package and delivery checks

- While iterating, run typecheck and tests for the affected packages using
  their existing scripts, plus ESLint for changed JS/TS and Prettier for changed
  supported text files. Read the scripts before supplying runner-specific flags.
- Before pushing, run the root gate once when the change is ready:

  ```sh
  pnpm typecheck
  pnpm lint
  pnpm format:check
  pnpm test
  ```

- For source changes, run `pnpm analyze:source:check` to check growth against
  `HEAD`. For an Oxc comparison, use `pnpm lint:ox`, `pnpm lint:ox:audit`, and
  `pnpm format:ox:check <paths>` as specified by the repository conventions.
- Build when the change affects bundling, packaging, native integration, or
  build behavior. Exercise the actual affected application entry point.
- For UI behavior, record a reproducible entry, viewport, interaction, and
  expected result. Use the existing E2E entry when relevant.
- Add or run regressions for real permission, migration, concurrency,
  idempotency, compatibility, and cross-surface behavior. Check cancellation,
  reconnect, and replay when those paths change.
- Inspect the final diff for unrelated changes, accidental credentials,
  generated files, and whitespace errors. Use `git diff --check` and read new
  files as well as tracked diffs. Follow the existing public-file checks when
  publishing is in scope; never print a discovered secret.

Retain exit status when limiting command output. Do not substitute generic npm
commands, add an arbitrary coverage gate, run dependency fixes, or repeat a
passing suite without a new change or unresolved concern that justifies it.

## Failure handling

Fix failures in the authorized scope, then rerun the relevant failed check.
If a dependency, environment, permission, or unrelated baseline failure blocks
a check, state the command and evidence instead of silently treating it as pass.

Copyright and license: [MIT notice](../../../standards/LICENSE).

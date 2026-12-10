---
name: agentdesk-verify
description: Verify completed AgentDesk changes or PR readiness using this repository's pnpm scripts and verification standards. Use when actual pass, fail, skipped, and target-environment evidence must be reported.
license: MIT
metadata:
  project: AgentDesk
---

# AgentDesk verification loop

Use the current root and affected package
`package.json` scripts as the source of truth for commands and required checks.

## Establish scope

Inspect the requested diff, staged changes, relevant untracked files, and
existing checkout changes. Separate failures in the requested work from
pre-existing failures using concrete evidence; do not reset unrelated edits.

Choose checks proportional to the change. A Markdown-only setup can be checked
with formatting, frontmatter validation, and link checks. It does not need an
application build or mirrored tests of the same text.

## Run the applicable checks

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

## Diagnose and report

Fix failures in the authorized scope, then rerun the relevant failed check.
If a dependency, environment, permission, or unrelated baseline failure blocks
a check, state the command and evidence instead of silently treating it as pass.

For each applicable check, report PASS, FAIL, or NOT RUN with the reason and
relevant result. Distinguish reading a test from executing it. State whether
the requested local verification is complete and identify remaining failures.

Report target-environment acceptance separately when deployment or installation
is requested: VERIFIED, FAILED, NOT PERFORMED, or NOT APPLICABLE. Local checks
and a clean review do not establish target acceptance or authorize publishing.

Copyright and license: [MIT notice](../../standards/LICENSE).

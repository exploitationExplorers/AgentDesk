# AgentDesk — Agent Conventions

These conventions apply to AI coding assistants and human contributors working
in this repository. They take
precedence over an assistant's own default/global preferences for this repo
specifically — a repo-scoped rule is more specific than a general one.

## Commit messages and PR text: English only

- Git commit subject and body **must be in English**, following Conventional
  Commits (`type(scope): description`), enforced by `commitlint.config.js`.
- Pull request titles and descriptions **must be in English**.
- This repository is open source; commit history and PRs are public-facing
  and should be readable by contributors who don't read Chinese.
- Scope: this rule covers **git-facing text only** — commit messages, PR
  titles/descriptions, and code review comments posted to GitHub. It does
  **not** cover in-repo documentation (`docs/*.md`), code comments, or an
  assistant's conversational replies to the person it's working with — those
  may stay in whatever language is otherwise appropriate.
- If an assistant's own user/global instructions say to write commits in
  Chinese, that's a general default; this file is the repo-specific override
  and wins for commits/PRs made in this repository.

## `docs/` is local-only

`.gitignore` excludes `docs/` (same policy as root-level `*.md` files other
than `README.md`): internal engineering notes, architecture research, and
parity/comparison writeups stay on the contributor's machine and are not
part of the public repository. Don't remove this `.gitignore` entry and
don't try to force-add files under `docs/` unless explicitly asked to.

## Where the engineering rules live

`docs/engineering-standards.md` (local-only, see above) has the actual
coding/architecture conventions for this repo — directory layout, TypeScript
style, the permission/risk model, etc. Read it before a non-trivial change if
you have access to it on this machine. For UI changes, also read
`docs/styleguide/components.md`, `docs/styleguide/color.md`, and the applicable
interaction or chat guide.

## Checks

- The active gate is the root `package.json` scripts, Husky, and commitlint: `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and `pnpm test`.
- Pull request CI runs ESLint, Oxlint, and `scripts/check-source-budget.ts --base <base-sha> --check`. The source budget rejects new over-budget growth and increases in explicit `any`. Use `pnpm analyze:source:check` to check local changes against `HEAD`.
- While iterating, run typecheck, ESLint, Prettier, and tests for the packages you touched. Run this gate once when the change is ready to push.
- Run `pnpm lint:ox`, `pnpm lint:ox:audit`, and `pnpm format:ox:check <paths>` when comparing the Oxc checks. Keep git hooks enabled.

## Code ownership and boundaries

- Extend the existing owner of a behavior. Keep HTTP and native bridge handlers focused on input validation, authentication, and output mapping. Put state transitions and side effects in the owning service.
- Keep platform-neutral request, response, and event schemas in `packages/shared`. Apps may depend on packages. Shared contracts must stay independent of apps, UI, and host APIs. Put external tools and platform adapters behind an explicit interface.
- Organize UI by feature. Use `packages/ui` primitives, Tailwind, and existing theme tokens. Keep queries, mutations, and subscriptions scoped to the resource they own.
- Put new desktop UI copy, including accessible names and validation feedback, in typed feature catalogs under `apps/desktop/src/i18n/locales`. Use matching English and Simplified Chinese keys and preserve user-provided content.
- Put new and moved CLI display copy in typed feature catalogs under `apps/cli/src/i18n` with matching English and Simplified Chinese messages. Keep model names, command tokens, machine-readable fields, and upstream diagnostics intact. Extend the locale lint coverage as legacy CLI modules are migrated.
- Extract a component for its own interaction, state, accessibility contract, or reuse. Keep single-use presentational markup with its owner when extraction only forwards props.
- Name files for the domain operation they contain. Prefer the concrete domain concept (`tab-group-state.ts`) over a vague role. Names such as `helpers`, `utils`, `common`, `misc`, and `shared-stuff` are dumping grounds.
- Every change considers the desktop (`apps/desktop`, Tauri), the sidecar (`apps/sidecar`), and the CLI (`apps/cli`). A missing permission or risk declaration stays fail-closed: it asks, and it does not allow.

## TypeScript and change scope

- Preserve strict TypeScript. Use `unknown` and validate or narrow inputs from HTTP, external processes, and storage. Use `import type` for type-only imports. Keep ordinary types next to the implementation or schema. Use `.d.ts` for actual ambient, module, or public package declarations.
- Keep new production code free of explicit `any`. If a third-party boundary requires an exception, keep it local and explain the reason. Preserve the existing formatter. Keep bulk formatting and build tool migrations in focused changes.
- Before a non-trivial TS or TSX change, inspect AgentDesk implementations with the same responsibility. Follow existing naming, branching, type boundaries, and component ownership.
- Write new TS and TSX comments in English. Explain why a compatibility, boundary, performance, or security constraint exists. Keep the comment to one line when possible.
- Split files at ownership boundaries. Use 300 lines for TS, 400 for TSX, 600 for MJS, and 800 for test files as design review targets, excluding comments and blank lines. Review new growth in legacy files. Explain an exception when a cohesive file needs to stay together.

## Verification and review

- Exercise the normal entry point. Run the checks above for the affected packages and surfaces.
- Add regression tests for real permission, migration, concurrency, idempotency, and compatibility invariants. Show UI interaction with a reproducible entry, viewport, and expected outcome.
- For cross-process or cross-device changes, check cancellation, reconnect, replay, and old clients as applicable. For writes, verify authorization, conflict handling, retry behavior, and the observable result. Scope logs and credentials by project and environment.
- Describe user impact, verification, performance implications, and rollback in the PR. The repository scripts and CI define the active automated checks.

## AgentDesk development standards

- Name project-maintained skills, workflows, and engineering standards for AgentDesk. Describe rules using this repository's owners, contracts, checks, and acceptance criteria.
- Use AgentDesk implementations and tests as the reference for project conventions. Use accurate tool, library, and protocol identifiers when describing integrations.
- Preserve applicable third-party copyright and license notices when maintaining adapted materials.

## AgentDesk development workflows

Project-local workflows live in `.agents/skills/`. Select the relevant workflow for the task without requiring a manual skill command:

- `agentdesk-plan`: plan a substantial feature or refactor around the existing owners and cross-surface contracts.
- `agentdesk-review`: review a requested diff for evidenced bugs, regressions, and architecture violations.
- `agentdesk-verify`: choose and run the relevant project checks, then report the actual verification evidence.
- `agentdesk-security-review`: review security or substantive changes to authentication, approvals, tool execution, credentials, or project isolation.

Existing project conventions, package scripts, and the user's requested scope remain authoritative. See [AgentDesk development standards](.agents/standards/README.md) for workflow selection, invocation examples, and maintenance.

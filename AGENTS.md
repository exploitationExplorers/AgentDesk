# AgentDesk — Agent Conventions

These conventions apply to any AI coding assistant working in this repository
(Claude Code, Codex, Cursor, or others) and to human contributors. They take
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
you have access to it on this machine.

## Code ownership and boundaries

- Extend the existing owner of a behavior. Keep HTTP and native bridge handlers focused on input validation, authentication, and output mapping. Put state transitions and side effects in the owning service.
- Keep platform-neutral request, response, and event schemas in `packages/shared`. Apps may depend on packages. Shared contracts must stay independent of apps, UI, and host APIs. Put external tools and platform adapters behind an explicit interface.
- Organize UI by feature. Use existing UI primitives and theme tokens. Keep queries, mutations, and subscriptions scoped to the resource they own. Name files for the domain operation they contain.

## TypeScript and change scope

- Preserve strict TypeScript. Use `unknown` and validate or narrow inputs from HTTP, external processes, and storage. Use `import type` for type-only imports. Keep ordinary types next to the implementation or schema. Use `.d.ts` for actual ambient, module, or public package declarations.
- Keep new production code free of explicit `any`. If a third-party boundary requires an exception, keep it local and explain the reason. Preserve the existing formatter. Keep bulk formatting and build tool migrations in focused changes.
- Split files at ownership boundaries. Use 300 lines for TS, 400 for TSX, 600 for MJS, and 800 for test files as design review targets, excluding comments and blank lines. Review new growth in legacy files. Explain an exception when a cohesive file needs to stay together.

## Verification and review

- Exercise the normal entry point. Run checks for the affected packages and surfaces. Add regression tests for meaningful failures in validation, authorization, persistence, compatibility, or concurrent state. Show UI interaction with a reproducible viewport and expected outcome.
- For cross-process or cross-device changes, check cancellation, reconnect, replay, and old clients as applicable. For writes, verify authorization, conflict handling, retry behavior, and the observable result. Scope logs and credentials by project and environment.
- Describe user impact, verification, performance implications, and rollback in the PR. Keep checks and hooks enabled. The repository scripts and CI define the active automated checks.

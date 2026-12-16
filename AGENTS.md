# AgentDesk conventions

Current explicit user instructions take precedence over skill defaults. Stay within the authorized scope and applicable safety and permission boundaries. Preserve unrelated work. Confirm authorization before deleting data, changing credentials, making payments, publishing externally, or performing irreversible operations. An implementation request alone does not authorize these actions.

## Contributions

- Use English Conventional Commits (`type(scope): description`, English body), PR titles, descriptions and public GitHub review comments. Explain impact, verification, performance and rollback in PRs. Conversation and documentation may use Chinese.
- Keep new internal notes under `docs/` local by default. Preserve tracked documents and the ignore policy. Do not force-add ignored files or change tracking without explicit approval.
- Use AgentDesk names for project workflows and standards, accurate integration identifiers and applicable third-party copyright and license notices.

## Ownership and trust

- Extend the existing owner. HTTP and native bridges validate input, authenticate and map output. Services own state transitions and side effects. Isolate external tools and platform adapters behind interfaces.
- Keep request, response and event schemas in `packages/shared`, independent of apps, UI and host APIs. Check affected desktop/Tauri, sidecar, CLI and mobile consumers when contracts change.
- Authorize before side effects. Missing permission or risk declarations fail closed: request approval, never assume allow. Scope credentials and logs by project and environment; redact secrets.

## Code and UI

- For substantial TS/TSX changes, follow comparable AgentDesk code and tests for names, branching, types and ownership. Name files for domain operations, not generic roles. Write concise English comments explaining non-obvious constraints.
- Keep strict TypeScript, `import type` and validated `unknown` at external boundaries. No new explicit `any` in production except isolated, documented third-party constraints. Keep types near their implementation or schema; reserve `.d.ts` for ambient, module or public package declarations.
- Split by responsibility. Review growth against 300 TS, 400 TSX, 600 MJS and 800 test lines excluding comments and blanks. Explain cohesive exceptions. Preserve the formatter; isolate bulk formatting and tooling migrations.
- Organize UI by feature. Scope queries, mutations and subscriptions to their resource. Extract components for independent interaction, state, accessibility or reuse, not just prop forwarding. Use `packages/ui`, Tailwind and theme tokens on desktop.
- Put new or moved display copy, accessible names and validation feedback in matching typed English and Simplified Chinese catalogs: `apps/desktop/src/i18n/locales`, `apps/cli/src/i18n` and `apps/mobile/src/i18n`. Extend CLI locale lint coverage as modules migrate. Preserve user data, model names, command tokens, machine fields and upstream diagnostics.

## Guidance and verification

Use relevant sections of `docs/engineering-standards.md` for architecture, contracts, permissions or lifecycle changes when available. Under `docs/styleguide/`, use `components.md` and `color.md` for components and themes, `ux-rules.md` and `ux-review-rubric.md` for interactions, and `native-chat.md` for chat.

Select [project workflows](.agents/standards/README.md) by task: `agentdesk-plan` for substantial design, `agentdesk-review` for requested reviews, `agentdesk-security-review` for trust boundaries and `agentdesk-verify` for completed changes or PR readiness.

- Verify affected packages and real entry points. Cover permissions, migrations, concurrency, idempotency and compatibility with relevant regressions. For writes check authorization, conflicts, retries and results; across devices or processes check cancellation, reconnect, replay and old clients. Record UI entry, viewport, interaction and outcome.
- Follow current package scripts and CI. Keep Husky and commitlint enabled. Check source growth and explicit `any` against `HEAD` with `pnpm analyze:source:check`; PR CI checks ESLint, Oxlint and the source budget against the PR base.
- Before pushing, run the root gate once: `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test`. See the [verification matrix](.agents/skills/agentdesk-verify/references/verification-matrix.md) for scoped checks and Oxc comparisons.

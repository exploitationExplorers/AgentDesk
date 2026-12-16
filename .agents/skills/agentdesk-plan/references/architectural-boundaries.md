# AgentDesk architectural boundaries

## Ownership and contracts

Trace the normal entry through the adapter, service, shared schema, persistence and affected consumers. A historical design note does not establish current behavior.

- Extend the existing service. Leave validation, authentication and output mapping in HTTP and native adapters.
- Keep platform-neutral contracts in `packages/shared`. Check compatibility for affected desktop/Tauri, sidecar, CLI and mobile consumers, including older clients.
- For UI changes, account for interaction and accessibility, matching typed English and Simplified Chinese catalogs, and the relevant style guides in `AGENTS.md`.

## Risk and acceptance

- Permissions: decisions precede side effects. Missing risk or permission declarations fail closed.
- Persistence: identify transaction boundaries between source and derived records. Account for migrations, conflicts, retries and idempotency.
- Lifecycle: identify who cleans up resources and how cancellation, reconnect and replay affect each consumer.

Tie each affected invariant to the owning files, a normal entry point and a relevant regression or observable outcome. Use existing package scripts; avoid arbitrary coverage thresholds.

Copyright and license: [MIT notice](../../../standards/LICENSE).

---
name: agentdesk-plan
description: Plan substantial AgentDesk features, architecture changes, or refactors around the project's existing owners and contracts. Use for implementation planning across services, shared contracts, desktop, or CLI.
license: MIT
metadata:
  project: AgentDesk
---

# AgentDesk implementation planning

Read the root `AGENTS.md` and, when available,
`docs/engineering-standards.md` before planning a substantial change.

## Establish the requested outcome

- Identify the user-visible behavior and a concrete acceptance scenario.
- Separate the requested work from unrelated work already in the checkout.
- Record assumptions that affect the design. Ask only when missing information
  blocks a sound choice; continue independent investigation while waiting.

## Find the existing owners

- Trace the normal entry point through transport, owning service, shared
  contracts, persistence, and consumers. Verify current code instead of relying
  on architecture notes as a feature inventory.
- Extend the owner of the behavior. Keep HTTP and native bridge adapters focused
  on validation, authentication, and output mapping.
- Account for desktop/Tauri, sidecar, and CLI consumers. Shared request, response,
  and event contracts belong in `packages/shared` and stay independent of apps.
- Before non-trivial TS/TSX work, inspect implementations with the same
  responsibility in AgentDesk. Follow the existing naming, control flow,
  type boundaries, and ownership. For UI work, read the applicable local style
  and interaction guides; plan typed English and Simplified Chinese copy together.

## Build an executable plan

For each coherent step, identify the owning files, the behavior being changed,
dependencies, and how to verify the observable result. Order steps so useful
slices can be delivered and checked independently.

Consider the risks that apply to the change:

- Permissions: validate before side effects; missing risk or permission
  declarations remain fail-closed.
- Persistence: migrations, retries, conflicts, idempotency, and transaction
  boundaries between source records and derived state.
- Lifecycle: cancellation, reconnect, replay, old clients, and resource cleanup.
- Compatibility: schema changes and the behavior seen by each consumer.

Prefer the smallest change to the current owner. Explain any new abstraction,
dependency, file-size exception, or migration that the design actually needs.

## Verification and handoff

Choose checks from the current package scripts and existing test entry points.
Add regression tests for real permission, migration, concurrency, idempotency,
and compatibility invariants. Do not introduce a blanket coverage threshold.

Present the outcome, affected owners, ordered steps, validation, and material
risks in enough detail for the task. A short plan is sufficient for a small
change. A plan-only request ends with the plan; an authorized implementation
request continues into implementation without an extra plan-approval gate.

Copyright and license: [MIT notice](../../standards/LICENSE).

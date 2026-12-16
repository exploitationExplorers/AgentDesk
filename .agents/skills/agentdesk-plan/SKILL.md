---
name: agentdesk-plan
description: Plan substantial AgentDesk features or refactors that change service ownership, shared contracts or coordination across clients.
license: MIT
metadata:
  project: AgentDesk
---

# AgentDesk implementation planning

Define the requested behavior, an observable acceptance scenario, affected owners, dependencies and verification. Separate unrelated checkout changes. State material assumptions; ask only if missing information blocks a sound decision, continuing independent work where possible.

For changes spanning services, storage or clients, use the applicable [architectural boundaries](references/architectural-boundaries.md). Base the design on current code and tests. Explain necessary new dependencies, abstractions, migrations or size exceptions.

Deliver independently verifiable steps and material risks. Stop at the plan for planning-only requests; continue with authorized implementation without another approval gate.

Copyright and license: [MIT notice](../../standards/LICENSE).

---
name: agentdesk-security-review
description: Use for a requested AgentDesk security review or substantive changes to authentication, approvals, authorization, tool execution, filesystem access, credentials or project isolation.
license: MIT
metadata:
  project: AgentDesk
---

# AgentDesk security review

Trace the actual path from untrusted input through principal, project and environment, validation, authorization and execution to the observable result. A prompt or metadata field does not establish enforcement.

Apply the relevant [trust boundaries and verification cases](references/trust-boundaries.md) to affected clients and services. Missing risk or permission declarations fail closed. Use isolated fixtures; live actions require authorization. Redact secrets.

Report demonstrated defects separately from unverified concerns, with source location, trigger, invariant, impact, existing guards and verification limits. Zero findings is valid.

Copyright and license: [MIT notice](../../standards/LICENSE).

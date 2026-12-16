---
name: agentdesk-verify
description: Verify completed AgentDesk changes, PR readiness or a requested deployment check using the affected packages and target environment.
license: MIT
metadata:
  project: AgentDesk
---

# AgentDesk verification

Scope the diff, including staged and relevant untracked files. Preserve unrelated edits and distinguish baseline failures with evidence. Use the current root and affected package scripts.

For documentation or workflow-only changes, check formatting, links, applicable frontmatter and new files. No application build is needed. For code, UI, integration or pre-push checks, use the applicable [verification matrix](references/verification-matrix.md). Always run the root gate before pushing.

Report PASS, FAIL or NOT RUN for applicable checks, with evidence, blockers and remaining failures. Reading tests does not count as running them. For installation or deployment, report target acceptance separately as VERIFIED, FAILED, NOT PERFORMED or NOT APPLICABLE. Local success does not authorize publication.

Copyright and license: [MIT notice](../../standards/LICENSE).

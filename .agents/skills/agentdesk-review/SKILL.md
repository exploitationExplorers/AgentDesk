---
name: agentdesk-review
description: Review an AgentDesk diff, commit, file set or PR when the user requests code review or regression assessment.
license: MIT
metadata:
  project: AgentDesk
---

# AgentDesk code review

Stay read-only unless fixes are requested. Use the requested base or file scope. For pending work include staged, unstaged and relevant untracked changes, excluding unrelated edits.

Apply the relevant [review criteria](references/review-criteria.md). Report actionable findings first, ordered by impact, with severity, changed file and line, trigger, consequence and focused correction. Use inline comments with tight ranges when available. Redact secrets.

State scope and verification limits. Zero findings is valid. Reading tests is not execution; a clean review does not authorize deployment.

Copyright and license: [MIT notice](../../standards/LICENSE).

# Booking persona reviews

## Choose a role

| Agent                         | Focus                                             |
| ----------------------------- | ------------------------------------------------- |
| `booking-parent`              | Family booking, interruptions and changed plans   |
| `booking-admin`               | Visit planning, communication and team handoffs   |
| `booking-deployment-operator` | Setup and maintenance by an occasional volunteer  |
| `booking-security-tester`     | Bounded authorization, disclosure and input tests |

Goals live in each [agent file](../.opencode/agents/); shared safety, evidence and report rules live in [booking-review](../.opencode/skills/booking-review/SKILL.md).
Choose an overall goal or review phase, not a click sequence or preferred solution.

## Start a review

Run from a primary session at the project root:

```text
/review-booking
```

Supply the mode, persona and goal; the [coordinator](../.opencode/skills/booking-review-coordinator/SKILL.md) asks for missing context and returns the persona's report link.

```text
/review-booking plan, booking-admin, review tasks/0014-route-planning-and-team-assignment.md against the overall goal
/review-booking browser, booking-parent, goal phase 1, scenario booking
```

Plan reviews read the plan and relevant linked files, identifying risks, gaps and alternatives without a demo or MCP.
Browser reviews use the [demo setup guide](../scripts/booking-review-demo/README.md); missing setup or approved isolated MCP access produces a blocked report.

## Permission limits

- Agents inherit the selected model and normal project permissions; no persona-specific allowlists or MCP activation.
- Like other reviewers, they are instructed not to edit reviewed files; writes stay in the assigned report.
- Review-only behavior, report no-overwrite rules, plan-mode browser avoidance and approved browser origins are instruction-level constraints, not a filesystem or URL sandbox.
- Validate agent discovery, parsed permissions and tool availability after definition changes; loading definitions alone proves no UI coverage.

See OpenCode V2 [agents](https://opencode.ai/docs/agents/), [permissions](https://opencode.ai/docs/permissions/), [skills](https://opencode.ai/docs/skills/) and [MCP](https://opencode.ai/docs/mcp-servers/) references.

---
name: booking-review-coordinator
description: Coordinate booking plan critiques or disposable browser reviews
---

1. Use supplied context; ask only for missing mode (`plan` or `browser`), persona, and overall goal or goal phase.
   Read `.opencode/agents/booking-*.md` for persona goals; leave `booking-review` loading to the delegated persona.
2. Assign a unique report path using the [report contract](../booking-review/SKILL.md#save-the-report).
3. For `plan`, obtain the plan path or inline text and delegate with mode, goal/phase and report path; include relevant supplied context and references.
   Return the report and stop here: no demo scenario, startup, manifest or MCP is needed.
4. For `browser`, obtain the demo scenario (`booking`, `assignment`, `closed`); confirm disposable-run authorization, approved Playwright MCP availability and exclusive isolated-browser ownership.
   Missing access blocks startup; do not install or enable anything.
5. With access confirmed, follow `scripts/booking-review-demo/README.md` to start a fresh demo for the chosen scenario and obtain its ready manifest.
   Missing guide/launcher or failed readiness is a setup blocker; do not invent setup commands or delegate interactive work.
6. Delegate the chosen persona with `browser` mode, goal/phase, ready manifest path, approved origins, browser handoff and report path, without a UI walkthrough.
   If setup or browser access failed, supply the observed blocker and request only a `BLOCKED` report, without browser actions.
7. After the persona finishes or is blocked, stop only this invocation's demo using the setup guide, then return its status/report link.

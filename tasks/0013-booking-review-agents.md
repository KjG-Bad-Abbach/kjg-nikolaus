# Persona review agents and disposable booking demo

## Rationale

Four personas critique plans or review practical booking workflows through Playwright MCP: novice parent, event organizer with varying experience, volunteer deployment operator and security tester.
Reviews are goal-driven, exploratory and evidence-based.
A Docker-free launcher provides an isolated real frontend, Strapi/SQLite and captured mail without changing the application.
Browser reviews reuse the installed Playwright's bundled MCP and matching image-provided Chromium, without another package, browser or container.

## Concept overview / diagram

```mermaid
flowchart TD
    Setup[Launcher] --> Snapshot[Isolated app copies]
    Snapshot --> Backend[Real Strapi and SQLite]
    Snapshot --> Frontend[Real frontend]
    Backend --> Mail[Captured dummy mail]
    Setup --> Manifest[Run manifest]
    Manifest --> Review["Shared protocol<br>Four personas"]
    Plan[Plan and linked context] --> Review
    Config[OpenCode configuration] --> MCP["Installed Playwright<br>browser MCP"]
    Review --> MCP
    MCP --> Browser[Matching installed Chromium]
    Review --> Reports[Reports or access blockers]
```

## Implementation phases

### Phase 1: Define project review agents

Goal: Four personas produce actionable browser-review reports.

#### Acceptance criteria (AC)

- [x] Four project agents share one skill, inherit the selected model and use narrow native permissions.
- [x] Parent/admin goals include realistic exploration, invalid/partial input, repeated/premature actions, navigation, cancellation, correction and recovery with synthetic data.
- [x] Reviews assess information, effort, workload and alternatives; unclear goals are findings, with continued exploration using labelled assumptions.
- [x] Interactive claims require actual MCP evidence, authorized origins and isolated sequential browser ownership; application edits remain denied.
- [x] Missing MCP, reachability, rendering, login or scenario prerequisites produce explicit blockers with attempts and recovery.
- [x] Reports distinguish defects, friction, suggestions and unverified behavior, including missing undo, and follow the skill's evidence/reproduction/impact/recovery contract.
- [x] Personas save all report statuses to unique coordinator-assigned Markdown paths in their own report directories, without overwrites; persistence failures are explicit.
- [x] Security checks stay bounded to authorized dummy targets; no brute force, DoS or destructive exploitation.
- [x] Native agent discovery, inherited models and permissions are validated, with unavailable checks disclosed.

### Phase 2: Provide a real disposable review environment

Goal: One script starts a seeded real frontend and Strapi/SQLite backend without Docker or external mail delivery.

#### Acceptance criteria (AC)

- [ ] A documented foreground script starts isolated real frontend/Strapi copies using installed, unchanged dependencies.
- [ ] Ignored runtime data/builds leave existing source, `.env`, databases, outputs and development/test servers untouched.
- [ ] Fresh SQLite includes synthetic portal/non-admin accounts, complete/partial/unfilled bookings, available/full slots and sent/unsent confirmations.
- [ ] Selectable booking, assignment and closed-deadline scenarios use setup-relative dates.
- [ ] Authentication, authorization, validation, persistence, capacity and email rendering remain native, without bypasses or HTTP mocks.
- [ ] Verification/confirmation mail is captured locally with usable booking links, without SMTP delivery or real credentials.
- [ ] Printed/written manifests contain approved origins, scenario, synthetic credentials, mailbox and limitations.
- [ ] Loopback is default; browser-container exposure is explicit, dummy-only and warned.
- [ ] Missing tools/dependencies, busy ports, startup/login failures explain recovery; existing processes are never killed or reused.
- [ ] Readiness checks native endpoints, wrong-credential rejection and successful login; HTTP checks are not browser-review evidence.
- [ ] Cleanup stops only run-owned processes; fresh runs never reset another review.
- [ ] Automated tests cover isolation, seeds/deadlines, captured mail, readiness failure and cleanup; real-stack smoke verifies parent/admin paths.

### Phase 3: Guide reviews through a project command

Goal: `/review-booking` gathers missing context, starts the demo and delegates one persona review.

#### Acceptance criteria (AC)

- [x] Native command/skill discovery succeeds; the command definition loads one coordinator skill, keeps the current session/model and accepts optional context.
- [ ] Coordination asks for missing persona, goal/review phase and demo scenario; confirms authorization and isolated MCP access.
- [ ] Coordination uses the documented launcher, waits for a ready manifest, delegates with a unique report path and cleans up only its own run.
- [ ] Missing setup/browser prerequisites produce a delegated blocked report, not an invented review.

### Phase 4: Support plan critiques with inherited permissions

Goal: The same personas critique plans and linked context without starting a demo or using MCP.

#### Acceptance criteria (AC)

- [x] All four agents load the shared protocol for either mode and inherit normal project permissions without persona-specific permission blocks.
- [x] Plan reviews read supplied plans and relevant linked files, assess persona goals and recovery, and distinguish plan risks/assumptions from observed behavior.
- [ ] Coordination routes plan reviews directly to a persona with a unique report path, without requiring browser prerequisites.
- [x] Both modes retain review-only instructions and the shared report/no-overwrite contract; browser evidence and safety requirements remain scoped to browser mode.
- [x] Native agent/skill/command discovery and scoped Markdown formatting pass; any unexercised behavior is disclosed.

### Phase 5: Use the installed Playwright browser MCP

Goal: Prove the bundled MCP works through a minimal temporary integration without installing dependencies or browsers.

#### Acceptance criteria (AC)

- [x] Independent review covers the installed Playwright/Core 1.59.1 MCP entry points, proposed command and integration access; user approves that reviewed scope before execution or activation.
- [x] A project-local OpenCode V2 stdio entry starts the bundled browser MCP headless with an isolated profile and the matching installation's Chromium executable.
- [x] No dependencies, lockfiles, image versions or browsers change; module resolution follows the frontend's actual Playwright dependency rather than hardcoded pnpm-store versions.
- [x] Startup, native tool discovery, a harmless browser interaction and shutdown pass without downloads; failures and unverified behavior are disclosed.
- [x] A brief usage note documents internal-API coupling and the startup/browser check required after Playwright upgrades.

#### Technical details

- Use one root OpenCode V2 `mcp.servers` entry with an inline Node bootstrap and `frontend` working directory; no standalone launcher.
  Preserve the existing legacy definition in `frontend/opencode.json`.
- Resolve `playwright/package.json`, create a resolver from that package, and obtain its `playwright-core` exports.
  Register `decorateMCPCommand` on the core CLI program; pass headless, isolated and that installation's `chromium.executablePath()` to its asynchronous argument parser.
- Keep maintained code minimal; reuse the installed dependency rather than duplicating the existing metadata/version-check logic.
  Repository-root invocation is the initial supported scope.
- After Playwright upgrades, verify MCP connection/tool discovery, navigate a synthetic loopback page, capture an inline snapshot, close and confirm shutdown before persona reviews.
  Missing internal exports or browser executables are upgrade failures, not reasons to install a second Playwright.
- The [activation review](../security-reviews/playwright-bundled-mcp-1.59.1-2026-11-27.md) and user approval on 2026-11-27 cover only the temporary sanitized-environment command, synthetic-loopback navigation/snapshot/close and local-use licenses.
  Actual startup validates prerequisites without separate external-directory inspection.
  Remove the trial configuration afterward; persistent activation and broader tool access require a separate decision.
- This smoke excludes full persona assessments and unrelated version-checker/Renovate changes.
  No changelog or version bump is required; the caller owns plan and approval records.
- Trial passed: Playwright/Core 1.59.1 connected through native MCP, launched installed headless isolated Chromium, navigated/snapshotted the synthetic loopback page and closed successfully without downloads.
  Owned configuration/fixture removed, listeners closed and MCP/browser processes exited; one exited fixture zombie awaits its unrelated supervisor's reaping.
  Independent smoke-evidence review: no open findings; one optional cleanup-evidence gap resolved.
- Concurrent `opencode.jsonc` was not created or changed by this trial.
  Removing the trial configuration briefly exposed its broader tool catalog; no such tools were invoked, and the connection was disabled.
  That separate configuration remains outside this trial's approval.

## Out of Scope

- Application improvements or edits to existing source, packages/lockfiles, frontend OpenCode configuration or shared fixtures.
- MCP, browser, dependency, container or tool installation/downloads; phase 5 only activates existing installed code temporarily.
- Production deployment, PostgreSQL/Docker/HTTPS verification or real email delivery.
- Real data/accounts or live-target penetration testing.

## Technical details

- Files: four `.opencode/agents/booking-*.md` profiles, review/coordinator skills, `.opencode/commands/review-booking.md`, [invocation guide](../docs/booking-review-agents.md), `scripts/start-booking-review.mjs`, `scripts/booking-review-demo/**` and this task; `.gitignore` permits the runtime rule.
- Setup commands belong only in `scripts/booking-review-demo/README.md`; the invocation guide links there.
- Runtime copies, generated configuration, SQLite, captures and logs belong under `.reviews/booking-runs/`; never touch `.data` (PostgreSQL storage).
- Never copy real `.env` files or inherit deployment credentials; reuse dependencies read-only with isolated writable caches and builds.
- Reuse native provisioning, schemas, policies and services without duplicated grants or relaxed rules.
- Use a local captured-mail text/link viewer, not raw HTML, production routes or arbitrary file serving.
- Portal and Strapi back-office accounts are separate; unserved CMS and HTTP development-cookie policy must be labelled as limitations.
- Setup-relative cutoffs (planning/final): booking `+24/+48h`, assignment `−24/+48h`, closed `−24/−12h`; slots start at `+72h`.
- Launcher tests: `node --test scripts/booking-review-demo/demo.test.mjs`.
- CLI smoke: `node scripts/booking-review-demo/smoke.mjs <manifest-path>`, once per fresh run with native throttling retained.
- Smoke screenshots: `<run>/logs/smoke/`; credential-bearing network traces are not saved.
- Manifest/report contracts: [shared skill](../.opencode/skills/booking-review/SKILL.md).
- The command loads `booking-review-coordinator`; only delegated personas load `booking-review`.
  Plan mode skips demo setup; browser restrictions exclude environment startup and delegation.
- Set the manifest `ready` only after checks and `stopped` on launcher exit; cleanup must never use global process-name killing.
- Permission boundaries: [invocation guide](../docs/booking-review-agents.md#permission-limits); agent-specific allowlists are removed in phase 4, without installing or activating integrations.

### Sibling map

- Agents: native OpenCode V2 Markdown/ordered permissions, inherited models and existing findings conventions, with MCP evidence.
- Backend isolation: `backend/tests/integration/disposableStrapi.ts`, without importing Vitest guards or changing the fixture.
- Frontend: existing explicit external/internal variables and native admin login.
- Seeds: existing schemas/provisioning; public and admin flows share one disposable backend.

## Notes / risks / open questions

- Runtime baseline: Strapi 5.61.1; installed SQLite binding verified in memory.
- Interactive coverage includes only the phase-5 synthetic smoke, not full persona reviews; CLI smoke checks cannot substitute for MCP evidence.
- Verified: native discovery/model/permission checks, honest blocked response, report creation/read-back/collision handling and Markdown formatting.
- Phase 4: native discovery/inheritance and formatting passed; the parent plan-only smoke read linked context and saved a proposal-only critique without MCP.
  Independent instruction/architecture review: no findings.
  Full command routing and persona browser reviews have not been exercised after phase 4.
- Independent agent and report-persistence reviews: no findings.
- Bundled MCP uses internal exports that may change on upgrade.
  Isolated browser storage is not an operating-system sandbox; the approved command sanitizes inherited environment variables but retains filesystem authority.
- Simulated personas do not replace real usability research or independent security assessment.

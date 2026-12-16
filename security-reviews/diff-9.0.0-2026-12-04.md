# Security review: diff 9.0.0 (jsdiff)

**Decision:** Recommend local comparison of historical booking fields subject to the controls below.
**Scope:** Reuse installed npm [`diff@9.0.0`](https://registry.npmjs.org/diff/9.0.0) `diffWords` in the admin browser for selected historical booking comparisons, including child notes, contact details and addresses.
No new packages, commands, integrations or external egress.
**Reviewer/date:** Independent GPT-6.2 Sol, 2026-12-04.
**License:** [BSD-3-Clause](https://unpkg.com/diff@9.0.0/LICENSE), [allowed](../DEVELOPMENT.md#license-policy); retain copyright, conditions and disclaimer on redistribution; no endorsement.

## Findings

- **High (conditional) — Historical data disclosure:** Authentication alone does not authorize access to past values.
  Require server-side authorization for the booking, both selected versions and the requested fields; deliver only allowed values for that pair, never raw history.
  Render as escaped text; exclude inputs and results from logs, telemetry, caches and persistent storage.
- **Medium (conditional) — Browser stalls:** [Tokenization precedes timeout checks](https://unpkg.com/diff@9.0.0/libesm/diff/base.js).
  Bound field and total payload sizes before delivery and diffing; enforce a time budget and omit the comparison on limit breach.

**Prior evidence:** No dependencies, hooks or binaries; [published ESM](https://unpkg.com/diff@9.0.0/libesm/index.js) word-diff path showed no network, storage or host access.
Registry publisher is a maintainer; [`gitHead`](https://github.com/kpdecker/jsdiff/commit/db0b12ace208da7fd741cf96d97f009347a9eaa8) matches the [tag tree](https://github.com/kpdecker/jsdiff/tree/v9.0.0).
[Tarball](https://registry.npmjs.org/diff/-/diff-9.0.0.tgz) registry integrity: `sha512-svtcdpS8CgJyqAjEQIXdb3OjhFVVYjzGAPO8WGCmRbrml64SPw/jJD4GoE98aR7r25A0XcgrK3F02yw9R/vhQw==`.
[GitHub advisories](https://api.github.com/advisories?ecosystem=npm&affects=diff) and OSV: no match on the prototype review date.

**Gap:** Real-data controls are requirements, not verified behavior.
Tarball bytes, registry signature and build reproducibility were not independently verified.
**Approval:** On 2026-12-04 the user approved the selected real-data comparison under these controls, in addition to the pinned installation, build and license.

# Security review: Strapi 5.30.0 upgrade scope

**Decision:** Defer the combined dependency-alignment proposal because it downgraded packages with known advisories.
The user separately approved execution of the pinned upgrade tool; dependency alignment was excluded.
**Scope:** Proposed Strapi 5.30.0 package changes and codemod execution for Linux backend; no acquisition or transform was performed by the reviewer.
**Reviewer/date:** Independent GPT-6.1 Sol, 2026-11-10.

## Findings

- **High — vulnerable downgrades:** proposed Nodemailer `10.0.9` to `6.10.1` raised [advisory](https://github.com/advisories/GHSA-rcmh-qjqh-p98v).
  Apollo `4.13.0` to `4.11.0` raised [advisory](https://github.com/advisories/GHSA-mp6q-xf9x-fwf7) and lifecycle concerns; exploitability through the Koa application was not established.
  Do not apply these downgrades without a separate resolution.
- **High — codemod results may be incomplete:** the [runner](https://unpkg.com/@strapi/upgrade@5.30.0/dist/src/modules/codemod-runner/codemod-runner.js) may ignore range checks for explicit UIDs and not fail on per-file errors.
  Bound selections, inspect every result, and do not infer success from exit status or advance the marker without verification.
- **Medium — execution scope:** transforms and dependency hooks can access inherited files, environment, and network.
  A package pin is not a sandbox; transitive dependencies and runtime behavior were not fully audited.

**Gap:** The original review did not record an SPDX/license assessment.
Final dependency resolution, artifact verification, runtime tracing, and production-database migration were not tested.
**Approval:** Tool execution was approved separately; application dependency alignment and the proposed downgrades were not approved by this report.
See the distinct [CLI implementation review](strapi-cli-5.30.0-2026-11-10.md) and [acquisition review](strapi-npx-5.30.0-2026-11-10.md).

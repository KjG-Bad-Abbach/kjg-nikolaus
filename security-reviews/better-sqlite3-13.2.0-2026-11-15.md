# Security review: better-sqlite3 13.2.0

**Decision:** Reviewer recommended deferral without effective runtime isolation.
The user approved the exact scripts-disabled backend test-driver installation and execution, accepting unsandboxed native-code access.
**Scope:** npm `better-sqlite3@13.2.0` as a backend devDependency for disposable SQLite tests; Linux x64, synthetic data, no deployment or production database.
See [manifest](../backend/package.json#L36) and [lockfile](../backend/pnpm-lock.yaml).
**Reviewer/date:** Independent GPT-6.1 Sol subagent, 2026-11-15.

## Findings

- **High — native code has host process access:** the [database constructor](https://unpkg.com/better-sqlite3@13.2.0/lib/database.js) loads native code in-process with Node's permitted file, environment, and network access.
  Application guards are not an OS sandbox.
  The user accepted this risk for the reviewed smoke and test scope; do not reuse production data or credentials.
- **Medium — artifact identity is not fully authenticated:** npm integrity and the Linux prebuild digest matched recorded values by caller-supplied checks; this reviewer did not independently recompute tarball/signature or source-to-binary correspondence.
  Basic binary loading and disposable Strapi persistence/rollback tests passed.
  Those results do not prove binary safety, PostgreSQL behavior, or OS isolation; see the [native implementation](https://unpkg.com/better-sqlite3@13.2.0/src/objects/database.cpp).
- **Medium — production reachability remains unverified:** [lockfile peer paths](../backend/pnpm-lock.yaml#L9837) retain the optional driver through Strapi/Knex despite its direct devDependency declaration.
  Verify the actual production artifact before deployment.

**Gap:** The original review did not record an SPDX/license assessment; license status remains unverified.
Production pruning and PostgreSQL deployment behavior were not tested.
**Approval:** Approved for the exact reviewed dependency, smoke test, and disposable integration suite; not for new artifacts, rebuilds, production deployment, or expanded access.
Original findings remain applicable.

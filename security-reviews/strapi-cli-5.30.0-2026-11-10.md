# Security review: Strapi upgrade CLI 5.30.0

**Decision:** Conditional implementation approval for the interactive user-invoked wrapper and authored fake-command fixtures; no reviewer execution, live acquisition, or real codemod run.
**Scope:** Linux Bash wrapper invoking `@strapi/upgrade@5.30.0` codemod listing and selected transforms.
**Reviewer/date:** Independent GPT-6.1 Sol subagent, 2026-11-10.

## Findings

- **High — CLI success can conceal transform failures:** the [runner](https://unpkg.com/@strapi/upgrade@5.30.0/dist/src/modules/codemod-runner/codemod-runner.js) may return success despite per-file errors.
  The wrapper therefore requires inspecting each result, resolving all failures or unconfirmed runs, and final marker confirmation.
  Exit zero alone is insufficient.
- **High — install hooks and transforms execute with user access:** normal npx acquisition may run dependency hooks; transforms retain filesystem, environment, subprocess, and network access.
  The wrapper is not a sandbox; see the [published package manifest](https://unpkg.com/@strapi/upgrade@5.30.0/package.json).
- **Medium — dependency identity is incomplete:** the top-level version is pinned, but transitive and peer ranges are not locked by npx.
  No live dependency graph or host npm configuration was verified.

**Gap:** The original review did not record an SPDX/license assessment.
Live acquisition, real CLI behavior, and runtime isolation were not verified.
**Approval:** Implementation and fake-command verification only.
No live acquisition or workspace transform is approved by this report.
The combined package-downgrade scope in the [Strapi upgrade report](strapi-upgrade-5.30.0-2026-11-10.md) remains separate.

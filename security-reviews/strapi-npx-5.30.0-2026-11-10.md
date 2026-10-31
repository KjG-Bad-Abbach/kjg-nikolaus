# Security review: on-demand Strapi acquisition

**Decision:** Defer live acquisition.
The user approved implementation and fake-subprocess verification, not agent acquisition or codemod execution.
**Scope:** Proposed `npx` resolution of `@strapi/upgrade@5.30.0` for the backend codemod wrapper on Linux; exact runtime command was not executed.
**Reviewer/date:** Independent GPT-6.1 Sol, 2026-11-10.

## Findings

- **High — acquisition and transforms have user-level effects:** npm hooks may execute during acquisition; imported transforms retain filesystem, environment, subprocess, and network access. `--ignore-scripts` does not constrain runtime code, and the proposal used `--yes`; compare [npm exec behavior](https://github.com/npm/cli/blob/v10.9.9/workspaces/libnpmexec/lib/index.js#L222-L298).
- **Medium — executor and configuration are unverified:** the installed npx, Node wrapper, npm configuration, registry, cache, and shell behavior were not inspected.
  Environment and startup settings can affect execution.
- **Medium — package resolution and graph were unverified:** the proposed resolver was not implemented or tested against live npx.
  Transitive dependencies, peers, and native components were not fully audited.
  The reviewed graph included `simple-git` and Undici advisories; exploitability through the proposed command was not established ([simple-git](https://github.com/advisories/GHSA-r275-fr43-pm7q), [Undici](https://github.com/advisories/GHSA-2m5v-pch6-74hx)).

**Gap:** The original review did not record an SPDX/license assessment.
No candidate was acquired or executed, and no runtime isolation was established.
**Approval:** Implementation and authored fake-subprocess verification only.
Live acquisition requires a scoped decision under the applicable review policy; this report does not authorize it.

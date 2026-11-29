# Security review: locked local-package restoration

**Decision:** Reuse approval with fail-closed commands; no new approval for narrower controls.
**Scope:** Existing Node `22.23.5`, pnpm `12.9.0`, [backend](../backend/pnpm-lock.yaml)/[frontend](../frontend/pnpm-lock.yaml) lockfiles and private [`@kjg/booking-completion@0.0.0`](../shared/booking-completion/package.json); unchanged inputs/access only.
**Reviewer/date:** Independent GPT-6.1 Sol, 2026-11-27; delta 2026-11-29.

Before either `run` or `exec`, set both spellings:

```sh
export PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=error pnpm_config_verify_deps_before_run=error
```

Pinned 12.9.0 source [parses these environment settings](https://github.com/pnpm/pnpm/blob/247bfc45e5f011185e9a7088d9c39ac6bc084e44/pnpm/crates/config/src/env_overlay.rs#L414-L428) and [errors on detected stale dependencies without installing](https://github.com/pnpm/pnpm/blob/247bfc45e5f011185e9a7088d9c39ac6bc084e44/pnpm/crates/cli/src/cli_args/verify_deps.rs#L75-L114); unlike `false`, checks remain enabled.
No reliance on later-version flag forwarding.
Examples, caller-selected verification:

```sh
pnpm --dir backend run test
pnpm --dir backend exec vitest run tests/utils/Appointment.test.ts tests/api/booking-confirmation/deadlineEnforcement.test.ts tests/integration/teams.test.ts tests/integration/confirmationGraphql.test.ts --pool=forks --maxWorkers=1
```

Approved refreshes, repository root:

```sh
pnpm --dir backend install --frozen-lockfile --offline --ignore-scripts --ignore-pnpmfile
pnpm --dir frontend install --frozen-lockfile --offline --ignore-scripts --ignore-pnpmfile
```

These [reimport mutable directories](https://github.com/pnpm/pnpm/blob/247bfc45e5f011185e9a7088d9c39ac6bc084e44/pnpm/crates/directory-fetcher/src/fetcher.rs#L60-L65), traverse app trees/write modules/store metadata, and skip frontend prepare/type generation.
Stop on failures/cache misses, stale-state errors or unexpected changes; no force, upgrades, online fallback or permission widening.

**License:** [pnpm 12.9.0](https://github.com/pnpm/pnpm/blob/247bfc45e5f011185e9a7088d9c39ac6bc084e44/LICENSE)/[esbuild 0.28.2](https://unpkg.com/esbuild@0.28.2/LICENSE.md)/[core-js-pure 3.51.0](https://unpkg.com/core-js-pure@3.51.0/LICENSE): MIT; [SWC 1.16.22](https://unpkg.com/@swc/core@1.16.22/LICENSE): Apache-2.0.
Preserve distribution notices; full acquisition/transitive licenses unassessed, no SPDX allowlist.
Future acquisitions require explicit license decisions; allowlist remains proposed.

## Findings

- **High — implicit install/hooks:** Caller reports SWC/core-js postinstall before Vitest; existing [allowBuilds](../backend/pnpm-workspace.yaml#L1-L6) enables them.
  Consistent with default pre-run installation; not evidence of approved execution.
  [SWC WASM](https://unpkg.com/@swc/core@1.16.22/postinstall.js)/esbuild [0.25.12](https://unpkg.com/esbuild@0.25.12/install.js)/[0.28.2](https://unpkg.com/esbuild@0.28.2/install.js) fallback hooks can download outside frozen resolution, inheriting host/environment access.
  Disable automatic installation; never blanket-approve hooks.
- **Medium — unnecessary execution:** [Frontend prepare](../frontend/package.json#L10) runs SvelteKit/configuration and masks failure; retain hook suppression.

**Gap:** Log/binary access denied; no before/after modules or download trace.
Native SWC file exists now, not proof of usability or prior presence.
Actual downloads, effective configuration, binary provenance and fresh advisories remain unverified; no reviewer execution.
**Approval:** [Recorded user decision](../DEVELOPMENT.md#L10-L22) 2026-11-27 unchanged: bounded unchanged restores/trusted first-party refreshes only.
New hook downloads, toolchains or access remain excluded.

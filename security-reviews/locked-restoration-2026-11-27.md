# Security review: locked local-package restoration

**Decision:** Proceed within recorded user approval using bounded offline commands.
**Scope:** Existing Node `22.23.5`, pnpm `12.9.0`, and [backend](../backend/pnpm-lock.yaml)/[frontend](../frontend/pnpm-lock.yaml) lockfiles; refresh private `@kjg/booking-completion@0.0.0` from [local source](../shared/booking-completion/package.json#L1-L30), without dependency/script additions.
Installed unchanged third-party inputs are not newly acquired code.

Broader commands assessed, unnecessary for this refresh:

```sh
pnpm --dir backend install --frozen-lockfile
pnpm --dir frontend install --frozen-lockfile
```

Approved bounded commands, individually from repository root:

```sh
pnpm --dir backend install --frozen-lockfile --offline --ignore-scripts --ignore-pnpmfile
pnpm --dir frontend install --frozen-lockfile --offline --ignore-scripts --ignore-pnpmfile
```

pnpm `12.9.0` [reimports mutable directories](https://github.com/pnpm/pnpm/blob/247bfc45e5f011185e9a7088d9c39ac6bc084e44/pnpm/crates/directory-fetcher/src/fetcher.rs#L60-L65); [options](https://github.com/pnpm/pnpm/blob/247bfc45e5f011185e9a7088d9c39ac6bc084e44/pnpm/crates/cli/src/cli_args/install_options.rs#L5-L39) disable lifecycle/pnpmfile execution and downloads.
Not package-targeted: traverses app trees and writes node_modules/store metadata.
Tradeoff: cache misses fail; frontend prepare/type generation is skipped.
Stop on failure or unexpected third-party changes; no force, upgrades, permission widening, or online fallback.

**Reviewer/date:** Independent GPT-6.1 Sol, 2026-11-27.
**License:** Existing [pnpm `12.9.0`](https://github.com/pnpm/pnpm/blob/247bfc45e5f011185e9a7088d9c39ac6bc084e44/LICENSE) and [esbuild `0.28.2`](https://unpkg.com/esbuild@0.28.2/LICENSE.md): MIT; [SWC `1.16.22`](https://unpkg.com/@swc/core@1.16.22/LICENSE): Apache-2.0.
Preserve licenses/notices when distributing.
Full acquisition/transitive licenses remain unassessed; no project SPDX allowlist found.
Future acquisitions need an explicit license decision; a conditional project allowlist remains proposed, not approved.

## Findings

- **High — conditional downloads outside frozen resolution:** Allowed [SWC hook](https://unpkg.com/@swc/core@1.16.22/postinstall.js) invokes npm for WASM fallback; esbuild [0.25.12](https://unpkg.com/esbuild@0.25.12/install.js)/[0.28.2](https://unpkg.com/esbuild@0.28.2/install.js) invokes npm/direct downloads when binaries are missing.
  Hooks inherit host/environment access; frozen lockfiles do not constrain these subprocesses.
- **Medium — unnecessary execution:** [Frontend prepare](../frontend/package.json#L10) executes SvelteKit/configuration and masks failure with `|| echo ''`; unnecessary for copying first-party exports.

**Gap:** Effective user/global configuration, installed-binary provenance and fresh advisories unverified; no reviewer execution.
**Approval:** User decision, 2026-11-27: unchanged locked restores and trusted first-party refreshes preapproved; bounded offline commands selected.
See [recorded policy](../DEVELOPMENT.md#L10-L22).
New hook downloads, changed toolchains and broader access remain outside approval.

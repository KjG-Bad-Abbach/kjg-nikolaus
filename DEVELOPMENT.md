# Development guidelines

## Use SQLite for development verification

Use the existing disposable SQLite infrastructure for development tests, including schema-transition and restart checks.
Do not require a local PostgreSQL installation for these checks.
Defer PostgreSQL-specific schema preservation to rollout verification; report it as unverified rather than treating SQLite results as PostgreSQL evidence.
See the [database verification guide](backend/database/README.md) for the existing test commands and preservation requirements.

## Reuse approval for unchanged dependency restores

Restoring the same approved locked dependencies and refreshing trusted first-party local packages are preapproved; do not request another security review or approval when third-party inputs, hooks and access remain unchanged.
Use `--frozen-lockfile`; leave manifests, lockfiles and hook allowlists unchanged.
For a first-party package refresh using installed dependencies, run from the repository root:

```sh
pnpm --dir backend install --frozen-lockfile --offline --ignore-scripts --ignore-pnpmfile
pnpm --dir frontend install --frozen-lockfile --offline --ignore-scripts --ignore-pnpmfile
```

Stop on cache misses or unexpected dependency changes; do not retry online or enable hooks to bypass failure.
An unchanged lockfile alone does not approve new software downloaded by hooks, changed toolchains or expanded integration access; review only that new scope.

## Prevent implicit dependency installation

Before `pnpm run` or `pnpm exec`, set both environment spellings in the command's shell:

```sh
export PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=error pnpm_config_verify_deps_before_run=error
```

The installed pnpm otherwise may install dependencies and run allowed hooks before the requested command.
Keep dependency checks enabled and fail on stale inputs instead.
Use only the approved restore commands above when a refresh is needed; stop if they leave stale dependencies or require missing artifacts.
See the [locked-restoration review](security-reviews/locked-restoration-2026-11-27.md) for the pinned-version evidence and unverified effects of the observed implicit installation.

## Run frontend verification serially

Frontend generators and tests share `.svelte-kit` artifacts and coverage/blob output in one checkout.
Finish E2E/build/review checks and stop the frontend dev server before running the full unit coverage command.
Do not run another collector while it gathers and merges reports.

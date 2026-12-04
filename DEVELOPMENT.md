# Development guidelines

## License policy

Original project code uses the [MIT License](LICENSE).
Allowed dependency licenses (SPDX): `MIT`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`, `0BSD`, and `CC0-1.0`.
`Apache-2.0` is allowed subject to the release checklist below.
For an `OR` expression, record the license you choose; for `AND`, meet both licenses' conditions.
For the bundled `jszip` and `dompurify`, use the `MIT` and `Apache-2.0` alternatives, respectively.
Retain third-party licenses and notices when redistributing their code; the project license does not replace them.
Keep the generated frontend `BUNDLED-LICENSES.md` and Strapi admin `THIRD-PARTY-NOTICES.txt` beside their respective browser bundles.
Check `/usr/share/IMAGE-INVENTORY.txt` in each final image for installed OS and Node packages; preserve their original license files.
These inventories are not redistribution approvals: before publishing, resolve missing notices, bundled assets not attributed to a module, and licenses outside the allowlist.
In particular, Strapi distinguishes `ee/` software from its MIT-licensed code; confirm the applicable terms for the actual image before redistribution.

### Apache-2.0 release checklist

- Include the full [Apache-2.0 license](https://www.apache.org/licenses/LICENSE-2.0) with each distribution containing Apache-licensed code.
- Preserve applicable upstream copyright, patent, trademark, and attribution notices in redistributed source.
- Reproduce relevant attributions from any upstream `NOTICE` in a readable file accompanying the distribution.
- Mark each upstream file you modify with a prominent statement that you changed it.
- Use upstream names for attribution, not to imply endorsement.
- Before release, check the actual source distribution, final images, and deployed browser bundles for their license text and notices; a package inventory or link alone does not suffice.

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
When running commands separately, finish E2E/build/review checks and stop the frontend dev server before running the full unit coverage command.
Do not run another collector while it gathers and merges reports.

## Run pre-commit checks for the repository or one package

For repository-wide verification, run from the root with dependencies and Playwright browsers already provisioned:

```sh
./pre-commit.sh
```

The repository hook requires Linux.
To check one package, run `./backend/pre-commit.sh` or `./frontend/pre-commit.sh` from the checkout root.
`pnpm run ci` in `frontend/` runs the same checks as the frontend hook; set both dependency-check variables above before invoking it.
Use these same entry points for automated agent verification.
None of the hooks installs dependencies; if pnpm reports stale dependencies, follow the [approved restore procedure](#reuse-approval-for-unchanged-dependency-restores).

The root hook runs the booking-review demo tests alone, then runs the backend build alongside the serialized frontend format, lint, type check, and build.
The Strapi version check and tests and the fixture checks start after formatting finishes.
Backend coverage (including disposable SQLite tests) then runs before frontend coverage to limit contention on the four-CPU development machine.

On Linux, headless Playwright starts with Firefox after the build and fixture checks pass, then takes the Chromium projects and the request-only project in that order.
Only one project runs at a time during coverage; up to two run at a time once coverage finishes.
Each project uses the same frontend build, with one headless worker and a separate loopback app and fixture.
Keep ports 4180–4183 and 13480–13483 free, and do not run a dev server or other verification commands in the same checkout during the run.
For other platforms or headed frontend runs, the frontend hook and `ci` use standalone Playwright, whose fixture performs the build once.

The runner prints colored stage results and one final status, plus each stage's duration and offsets in seconds.
On failure, use the printed `cat` command to read the relevant color-preserving logs.
Repository and frontend logs are under `frontend/.full-suite/`; Linux headless runs also write each project's HTML, JUnit and test artifacts there.
Backend-only logs are in the printed temporary directory.
Coverage reports stay at `backend/coverage/` and `frontend/coverage/`.
Use the [standalone frontend commands](frontend/README.md#check-and-test) for focused runs, headed debugging and screenshot updates.

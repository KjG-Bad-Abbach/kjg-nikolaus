# Run the full suite in under ten minutes locally

## Rationale

Overlap independent work instead of deleting coverage.

## Parallel checks

### Acceptance criteria

- [x] Use the root `pre-commit.sh` for the whole repository and the frontend and backend scripts for their respective packages. Preserve all existing checks without duplicate runs; document the scripts as the user and agent entry points.
- [x] Run independent suites concurrently without sharing mutable outputs, databases or ports. Keep frontend generation and coverage serial in one checkout unless fully isolated.
- [x] Give concurrent browser projects independent loopback apps and resettable fixtures. Keep each project serial and preserve the request-only project, native focus checks and screenshot baselines.
- [x] Propagate failures, clean up owned processes, and preserve individual suite results.
- [x] Diagnose failures alone and under representative overlap. Fix test synchronization or isolate owned resources without weakening assertions. Increase only a measured, test-specific hang guard, not a deadline under test.
- [x] Time two green root pre-commit runs, including non-test checks, with unchanged skips and fresh coverage. Target ten minutes per run; retain a repeatable improvement over a comparable root-hook baseline even if it misses the target.

## Share parallel checks across pre-commit entry points

### Acceptance criteria

- [x] Keep the three shell entry points and use one runner for repository, frontend, and backend scopes. Package hooks run only their own checks.
- [x] Make both package `ci` scripts use their respective scoped checks and build once. Preserve standalone CI usage and avoid recursive commands.
- [x] Show colored stage statuses and one final status. On failure, print the relevant log path without dumping the log; preserve tool colors in captured human-readable output for `cat`.
- [x] Verify success, failure and scope selection, then measure the actual hooks without changing the coverage matrix.

## Out of scope

Production changes, test retirements, new dependencies, CI redesign, Slot 8 consolidation, upgrade rehearsal and manual smoke.

## Test changes

No tests deleted or merged.
The two green root runs took 14:33 and 14:22 versus 22:29 for the serial checks; neither met the ten-minute target.
After the scoped runner change, the backend, frontend and root hooks passed in 6:33, 11:47 and 19:04 respectively.

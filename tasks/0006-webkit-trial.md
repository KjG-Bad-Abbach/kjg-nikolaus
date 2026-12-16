# WebKit coverage

## Rationale

Catch WebKit regressions before browser coverage goes stale.

## Concept overview / diagram

Run Linux WebKit alongside the other default browser projects.

## Acceptance criteria (AC)

- [x] Include WebKit in CI and pre-commit without an opt-in flag.
- [x] Remove the temporary trial instructions from the frontend README.
- [x] Run the browser suite and report runtime, failures and skips without weakening tests or replacing screenshot baselines.
- [x] Add visually reviewed WebKit baselines and diagnose and fix feasible focus, overflow and logout failures.
- [x] Rerun WebKit without updating snapshots.

## Test changes

No tests deleted or merged.

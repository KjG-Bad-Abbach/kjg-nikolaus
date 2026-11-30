# Compare preserved schema independently of table discovery order

## Rationale

The release regression reproduced B003: the relation-transition test compares Strapi's schema table list in discovery order.
Representative records were preserved, but reordered component tables failed the schema assertion before later preservation checks.
The user approved correcting this test in a separate commit before the capacity feature commit.

## Concept overview / diagram

Compare complete schema snapshots with their table lists sorted by table name.
Do not change database state, table definitions, nested schema arrays or production behavior.

## Acceptance criteria (AC)

- [x] Table discovery order does not affect schema equality; every schema definition and all existing preservation assertions remain checked.
- [x] The existing failing run supplies red evidence; repeated focused transition/restart checks and the full backend coverage suite pass.
- [x] Independent review has no unresolved introduced findings; formatting passes.
- [x] B003 is recorded as resolved and the test correction is committed separately before the capacity feature.

## Technical details

The only test change belongs in `backend/tests/integration/relationTransition.test.ts`.
Normalize both expected and actual snapshots through one small local helper without mutating Strapi's live schema.
Sort only the top-level `tables` list, retaining duplicate entries and the complete schema object.
The caller owns this plan, follow-up tracking and commits.

## Out of Scope

- Production schemas, migrations, data, dependency changes or unrelated test cleanup.
- Capacity-feature implementation or public booking changes.
- Assertion removal, subset-only schema checks, baseline changes, push or deployment.

## Verification

The original full run passed 797 tests and failed the ordered schema comparison.
After the correction, two independent focused transition runs passed, followed by all 798 backend tests across 22 files with unchanged coverage gates.
Scoped formatting and backend typecheck passed; no production source changed.
Independent correctness, test and simplicity review found no introduced findings.
PostgreSQL rollout preservation remains unverified.

# Browser history comparison

## Rationale

An admin should be able to read a selected comparison even if matching or highlighting takes too long.

## Concept overview

Authorized selected fields → one response containing both versions → plain preview → browser worker → highlighted comparison.

## Acceptance criteria (AC)

- Hide the full-history reset when the date filter is empty.
- Preserve filtering, authorization, payload bounds and net/individual selection; load both selected child lists together.
- Show plain values immediately with a loading badge; use inexpensive text matching with length weighting or tie-breaking for preliminary child pairs and mark unmatched records as additions/removals.
- Move full child association and text diffing to a cancellable browser worker; terminate on selection change.
- On timeout or cancellation, keep preliminary pairs and plain values with a status badge; retry globally without a calculation timeout or retry an individual child's fixed comparison without matching other children or fetching data again.

## Release hardening

- Cover projection, selection, bounds, child association and highlighting with synthetic domain and server-contract cases.
- Cover filter persistence, selection, worker lifecycle and retries at the UI boundary; exercise the integrated admin workflow without duplicating lower-layer cases.
- Fix defects exposed by verification, without expanding into deferred history-write gaps.
- Run repository-wide verification and commit the hardening separately from the prototype.

## Worker coverage

- [x] Assert that the worker highlights additions and removals without rendering text on the missing side.
- [x] Count this browser-only worker in the browser collector, not the Node collector.
      Keep its merged-report entry and coverage thresholds.

## Test changes

- Added synthetic domain, bounded-read, request, UI and cross-browser workflow coverage.
- Covered no-threshold global child pairing, worker cancellation and retries, field filtering, scoped limit errors and booking navigation.
- No baseline tests deleted.

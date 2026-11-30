# Persistent booking highlighting

## Rationale

- Keep connected bookings identifiable while scrolling on desktop and mobile.

## Concept overview

`Row click/tap or focusin → grid-owned activeBookingId → existing blue highlight`

## Acceptance criteria (AC)

- [ ] Activation highlights every matching occurrence across the sibling family below.
- [ ] Child-control focus and programmatic navigation/restoration activate the corresponding booking.
- [ ] Highlight persists through scrolling, pointer movement, and focus loss; another activation switches it.
- [ ] Background clicks, focus on unrelated controls, and reactivating the same booking do not clear the highlight.
- [ ] Hover alone neither activates nor clears highlighting.
- [ ] Only the compact checkbox/name label toggles the slot assignment; trailing whitespace, the address, and other card areas do not.
- [ ] Existing styling, other assignment actions, and focus management remain unchanged.

## Technical details

- Row-level `onclick` and `onfocusin` handlers pass the row's known booking ID to one grid-owned activation callback; no DOM lookup.
- Grid-owned `activeBookingId` starts as null.
- Activation only assigns the booking ID; no toggle, forced focus, scrolling, or duplicate-event suppression.
- Rename existing hover props and callbacks; update comments and examples, and remove hover handlers without compatibility aliases.
- Reuse existing components and callback forwarding; no new abstraction, store, or focus-management logic.

### Sibling map

- Same behavior: slot rows, collapsed copies, optional bookings, and “without slot”/“without team” work lists.
- Forwarding: `TimeSlotCell` passes the shared contract to `BookingCheckboxGroup`.
- Existing difference retained: team-route entries have no highlight.
- Implementation: `frontend/src/lib/components/admin/TimeSlotGrid.svelte`, `TimeSlotCell.svelte`, and `BookingCheckboxGroup.svelte`.

### Verification procedure

1. Run relevant existing tests to establish the baseline.
2. Replace obsolete hover assertions with browser coverage for the acceptance criteria, including the compact checkbox/name click target.
   Update SSR fixtures only for renamed props; do not add SSR interaction tests.
3. Run affected tests, including existing save/focus-restoration coverage, and frontend lint/type checks.
4. Verify mobile taps and scrolling.
5. Complete independent feature review and run the full frontend suite once after the final code changes.

## Out of Scope

- Clear button, details-dialog or email-selection changes.

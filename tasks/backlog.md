# Backlog

## Preserve the saved instant when Step 2 returns to the displayed minute

- With a visit override of `17:35:12.123` and a slot starting at `17:30`, edit the Step 2 visit time and return it to `17:35`.
- Step 2 can save `17:35:00` even though the displayed minute is unchanged.
- Preserve the original timestamp without saving another value.
- Keep explicit reset and clear actions unchanged.

## Report incomplete dates in an empty visit field in Details

- Open booking Details with no saved visit and fill only one date segment.
- The browser can report incomplete input without emitting a value change, leaving Details without an actionable error.
- Report incomplete input on blur without treating an untouched empty field as an error.

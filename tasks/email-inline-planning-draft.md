# Inline visit planning with autosave

Use the original email wizard, booking details and planning controls, not a separate demo page.
Autosave approved changes through the authenticated planning workflow; never send an email on save.

- Edit a visit timestamp and team in Step 2 and details, even without an assigned slot.
- Clear the override with a right-aligned link-style button; fall back to the assigned slot time. Without a slot, confirm clearing both time and team if the visit has a team.
- Keep the parent hint intact when changing assignments.
- Ask whether to retain an existing override, use the new slot time, or cancel before changing slots.
- Count a visit with time and team as assigned; allow teamless appointments as an explicit email-filter option, not the default.
- Show direct visits like slot-based visits in team plans and parent previews. Persist the median configured slot duration for a direct visit when saved; the midpoint applies for an even count. Unknown duration must not imply a successful conflict check.
- Preserve existing permissions, delivery checks and explicit resend after a family-visible appointment change. A team-only change that does not alter the family-facing email does not require resend.
- Layer tests under TESTING_STANDARDS, verify the full suite, and commit all approved changes together.

## Test changes

Extended assignment, SQLite restart, delivery, portal action, component, and browser coverage.
The direct-visit browser journey verifies that autosave does not dispatch mail and explicit approval sends once.
No tests deleted or merged.

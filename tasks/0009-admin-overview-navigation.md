# Admin overview navigation

## Rationale

The user requested clickable header branding that returns to the admin overview, plus a back control to its left.
The user also approved correcting the confirmation-email heading and description.

## Concept overview / diagram

```mermaid
flowchart LR
    Branding[Header branding] --> Overview["/admin overview"]
    Back["Left-hand overview link"] --> Overview
    Link[Ordinary internal link] --> Guard[Existing navigation guards]
```

## Acceptance criteria (AC)

- [x] Signed-in users can click the header branding to return to `/admin`.
- [x] Admin subpages show a keyboard-accessible left-hand “Zur Übersicht” control that also leads to `/admin`, not browser history.
- [x] The overview itself and unauthenticated login do not show the back control.
- [x] Existing unsaved-change navigation warnings still apply to both links.
- [x] The email page heading reads “Bestätigungs-E-Mails versenden”; its description uses the same spelling.
- [x] Focused component tests and real-router browser checks verify the changed navigation and wording; typecheck and scoped formatting/lint pass.

## Out of Scope

- Full navigation menus, breadcrumbs, browser-history management or authentication changes.
- Translating the rest of the portal or extracting partial localization.
- New dependencies, navigation abstractions or screenshot baseline updates.

## Technical details

Use ordinary internal anchors in the shared admin layout, following existing route resolution.
Reuse the existing left-chevron icon.
Keep both overview destinations consistent without introducing a navigation service.
Preserve existing page-owned navigation guards rather than duplicating confirmation logic in the header.

### Sibling map

- Header overview links mirror `frontend/src/routes/admin/+page.svelte` internal links and route resolution; their destination is the overview rather than its child views.
- The left-hand control reuses `frontend/src/lib/components/icons/ChevronLeft.svelte`.
- Navigation warnings remain owned by the assignment page and email wizard.
- Email wording matches the existing “Bestätigungs-E-Mails” spelling in `EmailWizard.svelte` and `SendConfirmation.svelte`.

## Notes / risks / open questions

Browser checks use the existing synthetic admin backend; they do not verify the user's deployed Strapi or HTTPS setup.
No changelog or version update is required by repository guidance.
Implementation verification passed 302 focused component tests, nine SSR tests and 33 cross-browser navigation checks.
Typecheck, production build and scoped formatting/lint passed.
Independent test review ran 173 component tests with both changed source files reaching full line coverage; its findings are resolved.
The independent feature review found no correctness, architecture or security findings.
Deadline presentation, broader localization and selection-count badges remain outside this change.

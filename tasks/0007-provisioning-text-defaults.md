# Provisioning text defaults

## Rationale

Keep provisioned defaults in localization rather than asking operators to copy text from the README.
Fill missing or whitespace-only content without overwriting meaningful custom configuration.
Reuse the same localized email defaults at startup and during runtime fallback rendering.

### Approved requirements

- User: “add a default for the introduction_text”.
- User: “treat whitespace only as empty when evaluating if defaults should be applied”.
- User requested the README-derived introduction, then supplied date/time and organization placeholders in localization as the final wording.
- User: “remove all defaults already in the DB provisioning (when equal; otherwise mirror the texts from readme to DB provisioning) then remove them from the readme”.
- User requested delegation of the complete implementation, tests and documentation cleanup.
- User approved reusing provisioned defaults for runtime fallbacks in both verification and confirmation emails.
- User approved sharing the content check to keep the admin fallback indicator consistent with backend selection for image-only templates.
- User requested finalizing their locale edits: preserve the literal `???`/`20??`/`??:??` placeholders and the confirmation booking button; update affected tests and formatting.

## Concept overview / diagram

```mermaid
flowchart LR
    Locale[Localized Config defaults] --> Provision[Startup provisioning]
    Stored[Stored Config values] --> Blank[Whitespace-aware checks]
    Blank --> Provision
    Provision --> Write[Fill only empty values]
    Provision --> Keep[Preserve meaningful values]
    Locale --> Emails[Runtime email selection]
    Blank --> Emails
    Emails --> Output[Subject, HTML and plain text]
    Guide[README setup guide] --> Locale
```

## Acceptance criteria (AC)

- [x] `backend/src/locales/de.json` retains the user's final README-derived introduction with literal date/time and organization placeholders; provisioning tests follow these localized defaults.
- [x] Localized confirmation defaults retain the approved README wording, the user's organization placeholder and booking button; tests verify the button's booking URL in HTML and plain text without unresolved template placeholders.
- [x] Fresh Config records receive all localized defaults; existing Config records receive missing, empty or whitespace-only introduction and verification/confirmation template defaults.
- [x] Blank rich-text paragraphs count as empty; meaningful text and other meaningful rich-text content remain unchanged, including surrounding whitespace.
- [x] Verification and confirmation runtime fallbacks select the same localized subject/body defaults as provisioning for missing, empty or whitespace-only template values, without extra database queries or writes.
- [x] Both email flows render HTML and plain text from the selected body template, replacing duplicated hardcoded fallbacks, including the verification sender's separate plain-text fallback.
- [x] Backend selection and backend/admin missing-template indicators share the same meaningful-content rule, including native image-only bodies; general text detection and rendering remain unchanged.
- [x] A whitespace-only `Config.api_token` counts as empty for managed-key assignment; populated token values remain unchanged, and unavailable-key recovery still warns and continues without rotation.
- [x] Repeated provisioning performs no Config update once defaults are filled; exact managed grants, transaction rollback, unrelated records and user memberships remain covered by existing behavioral tests.
- [x] The README removes duplicated editable default text and manual-entry directions, replacing them with a short automatic-setup explanation and localization reference.
- [x] Relevant unit/integration tests, configured coverage, typecheck, production build and formatting checks pass; the upgrade rehearsal retains explicit preservation checks for all changes outside the requested default backfills.

## Out of Scope

- New defaults for deadlines, time slots, legal/privacy URLs or deployment settings.
- Changes to existing numeric/boolean defaults, managed grant allowlists, users, role assignments or token rotation policy.
- Trimming or rewriting meaningful stored content, including older populated defaults.
- New dependencies, schema changes, generated-type edits, production writes, deployment or VCS mutations.
- Removing explanatory booking-capacity calculations or illustrative output unrelated to manual default entry.

## Technical details

Use `backend/src/provisioning.ts` as the owner of Config-default application and managed-token assignment.
Keep defaults application in the existing transaction and combine changed Config fields into its existing update.
Use trimming only to evaluate emptiness, never to normalize a populated stored value.
Reuse existing content predicates where their semantics match and keep fallback selection consistent with provisioning.
Meaningful rich text includes native image blocks with a non-whitespace `image.url`; preserving them does not add image rendering to emails.
Share this Config-content rule between backend selection and both missing-template indicators rather than maintaining a backend-only image predicate.
Preserve existing rendering and transport boundaries; runtime fallback selection must not write defaults to Config or introduce another database lookup.
Keep German content in localization and replace README copies with references to that source.

### Sibling map

| Concept                       | Existing sibling                                         | Required consistency                                                                                                                             |
| ----------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Introduction default          | Localized email bodies                                   | Same rich-text representation and fresh/existing Config backfill path; only the content differs                                                  |
| String and rich-text defaults | Existing confirmation defaults and shared content checks | One whitespace-aware application rule across introduction and verification/confirmation fields; preserve meaningful content                      |
| Runtime email fallbacks       | Verification and confirmation rendering                  | Same localized defaults and whitespace-aware selection as provisioning; subject, HTML and plain text remain consistent without database mutation |
| Managed API-token assignment  | Existing empty-only token recovery                       | Whitespace becomes empty; ownership, no-rotation, mismatch and warning-only recovery contracts otherwise unchanged                               |
| Operator guidance             | Existing localization references                         | No duplicated editable default copy; manual season/deployment settings remain documented                                                         |
| Persistence verification      | Existing provisioning and upgrade fixtures               | Assert intentional default backfills explicitly; retain unrelated-row, identity, restart and rollback comparisons                                |

## Notes / risks / open questions

Whitespace-only token scenarios now assert the approved empty-value behavior.
Existing populated text, including previous seeded defaults, remains unchanged; this is not a content-replacement migration.
Upgrade expectations predict the requested default backfills while retaining unrelated-data comparisons.
The scope includes provisioning, localization, verification/confirmation runtime fallback selection, the shared Config-content rule and admin indicator regression, README cleanup and affected existing tests.
Other behavior changes require a separate decision before editing.
No changelog or version-bump duty is specified by the applicable repository instructions.
The implementer owns source, tests and README cleanup; the orchestrator owns this plan and its acceptance status.

After the final locale edits, 468 backend tests with native integration and 100% configured coverage, backend typecheck/build, upgrade rehearsal and scoped formatting passed.
The earlier frontend typecheck/build and 1,098 Node/SSR tests passed; frontend gates were not rerun for the backend-only locale/test adjustments.
Independent reviews verified the shared-indicator correction and final locale/test adjustments; no remaining in-scope findings.

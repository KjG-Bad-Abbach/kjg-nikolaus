# Task Description

As a maintainer, I want the unresolved parity-review findings addressed so that the Svelte frontend is safer, easier to maintain, and verified against the live stack.

Completed migration fixes and accepted Firefox screenshot skips remain recorded in [the parity task](0001-svelte-booking-parity.md); they are not reopened here.

## Acceptance criteria

- [x] AC 1 — High priority: inherited CMS rich-text XSS
  - **Given:** The former HTML-string renderer interpolated CMS text and link attributes into raw HTML in `IntroSection.svelte`.
  - **When:** Text escaping, attribute handling, and permitted link protocols are secured at the rendering boundary.
  - **Then:** Malicious text and links cannot execute script; supported formatting remains intact; behavioral security regressions and existing rendering tests pass.
  - **Resolution:** `RichText.svelte` renders nodes with native Svelte text and attribute bindings, without `{@html}` or a new dependency.
    Heading tags are limited to levels 1–6; `getSafeRichTextUrl` allows relative links and HTTP, HTTPS, mailto, and tel protocols, leaving rejected links as formatted text.
    Existing renderer scenarios now assert rendered DOM; new regressions cover literal markup, attribute injection, unsafe/obfuscated URLs, and invalid headings.
  - **Verification:** 18 security regressions failed before the fix; final checks passed: 813 unit tests, 110 browser tests, type checking, lint, and the production build.
    Four inherited Firefox visual skips and all screenshot baselines remain unchanged; coverage gates pass.

- [x] AC 2 — Maintenance: duplicated completion rules
  - **Given:** `derivedStores.isEverythingFilled` repeats the rule in `stepNavigation.getFirstIncompleteStep`.
  - **When:** The getter reuses the existing completion predicate instead of maintaining another copy.
  - **Then:** Routing, step metadata, and the final summary agree; existing completion tests pass without changed outcomes.
  - **Resolution:** `derivedStores.isEverythingFilled` delegates to `getFirstIncompleteStep` with the configured slot count; existing behavioral tests remain unchanged.

- [x] AC 3 — Public booking live verification
  - The user confirmed that booking creation, verification email/link, reload/edit, resend, permissions/CORS, and production assets were verified against the live public flow.
  - This does not establish admin deployment behavior; outstanding admin checks remain in [the admin implementation plan](0005-admin-booking-management.md).

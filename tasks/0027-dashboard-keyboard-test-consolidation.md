# Consolidate dashboard keyboard tests

## Rationale

Check link contracts without launching a browser.
Keep one browser journey for behavior that requires the built app.

## Acceptance criteria

- [ ] Browser-free tests render the actual admin layout for overview, assignment, and email. Assert accessible link names, exact branding and Back destinations, and Back absence on overview.
- [ ] A browser-free test renders the overview and verifies the bookings link and its matching anchor.
- [ ] A desktop Chromium journey starts on assignment, tabs to Back, verifies its visible focus outline, and presses Enter. On overview, it tabs to the bookings link, presses Enter, and verifies the fragment URL and bookings heading in view.
- [ ] Verify the replacements before retiring the six existing keyboard variants. Keep unrelated responsive and browser tests unchanged.

## Out of scope

- Dedicated checks for every route's Tab order, branding activation, header overlap, and Firefox/mobile navigation parity. These are deliberate coverage reductions, not covered by the browser-free assertions.
- Production, dependency, and global browser matrix changes.

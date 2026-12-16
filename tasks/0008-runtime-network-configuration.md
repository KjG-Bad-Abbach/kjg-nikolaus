# Explicit runtime network configuration

## Rationale

The user requested `INTERNAL_` and `EXTERNAL_` prefixes, following `PUBLIC_` for browser-visible values, to remove ambiguous URL settings.
The user approved the proposed four-variable design and requested implementation.
Runtime configuration must distinguish browser addresses from Docker-network addresses without rebuilding browser assets.
The user then requested removing or migrating all remaining older configuration machinery and terminology.

## Concept overview / diagram

```mermaid
flowchart LR
    FrontendURL[EXTERNAL_FRONTEND_URL] --> Origin[Frontend ORIGIN]
    FrontendURL --> Email[Backend booking links]
    ExternalAPI["PUBLIC_EXTERNAL_API_BASE_URL"] --> Public[Explicit public page data]
    Public --> Browser[Browser request configuration]
    ExternalAPI --> Config[Backend Config API]
    InternalAPI[INTERNAL_API_BASE_URL] --> Server[Frontend server requests]
    Token["PUBLIC_EXTERNAL_API_TOKEN"] --> Public
    Config -->|Token when override empty| Browser
```

## Acceptance criteria (AC)

- [x] Environment examples group the current URL/token settings together with literal URLs and concise comments; the internal URL has a Compose default but is explicitly configured for standalone server use.
- [x] Compose requires both external URLs without silent `localhost` fallbacks, maps the frontend URL to framework `ORIGIN`, and defaults the internal API address to the backend service with its configured port.
- [x] Backend booking links and setup warnings use the current external variables; Config responses expose `external_frontend_url` and `external_api_base_url`, and frontend response types/readers use the same fields without aliases.
- [x] Frontend server/admin requests read `INTERNAL_API_BASE_URL` without static, cached or localhost application fallbacks; missing configuration fails before a request is dispatched.
- [x] Public page data and browser configuration use `externalApiBaseUrl` and `externalApiToken`; server configuration uses `internalApiBaseUrl` and the public token only where the existing SSR client needs it.
- [x] Browser requests use explicit initialized runtime configuration, not window configuration globals or implicit relative `/api/` fallback; an explicitly configured frontend origin still supports same-origin routing.
- [x] Static configuration JSON, the dead loader, process-wide server cache and obsolete generic configuration fields are removed, with no compatibility aliases or replacement fallback chain.
- [x] Active configuration, fixtures and tests use only current environment names; the historical environment adapter and old-name rejection stubs/checks are removed without adding compatibility paths.
- [x] The optional public override retains precedence; when empty, Config supplies the browser-public token, including after retries/remounts, without changing authentication, credentials or grants.
- [x] Existing browser/SSR/configuration tests are migrated to explicit runtime inputs and fresh server reads; current transport, privacy, error handling, token adoption and authentication assertions remain meaningful.
- [x] E2E fixtures configure real frontend runtimes instead of injecting browser config globals; runtime-only, local-env, same-build/different-config and native HTTP/security checks pass without new production test-configuration paths.
- [x] E2E fixture builds use the project's `pnpm build` command rather than invoking Vite's installed implementation path directly.
- [x] Operator guides, technical docs and existing task/spec descriptions use the current configuration vocabulary and explicit inputs, without stale Vite variables, old URL-field examples or migration mappings.
- [x] Obsolete Alpine.js migration/provenance comments are removed from active frontend source while historical reviews and screenshot provenance remain intact.
- [x] Relevant suites, configured coverage gates, typechecks, production builds, scoped formatting/lint and installed-tool checks pass; unavailable Docker validation is explicitly reported rather than simulated.

## Out of Scope

- New dependencies, integrations, containers or persisted-schema changes.
- Changing secrets, database settings, session-cookie security, grants, user membership or token rotation.
- Editing the user's real `.env`, deploying, deleting current-behavior tests, changing screenshot baselines or VCS mutations.
- Generic configuration frameworks, compatibility aliases or automatic address discovery.
- Changing the persisted `api_token`, current Config API URL fields, domain booking options or the existing test-only transport hook.
- Using the test transport hook as a replacement production configuration mechanism.
- Rewriting historical review findings or audit records as if they described the current implementation.
- Unrelated existing failures and speculative support for new hosting modes.

## Technical details

Keep `.env.example` operator-facing names identical to application environment readers.
`ORIGIN` remains framework-owned Compose plumbing, derived from `EXTERNAL_FRONTEND_URL`; it is not another independent operator setting.
Use required Compose interpolation for external URLs and the existing backend port setting for the internal default.
Keep the external frontend value an origin matching the browser's scheme, hostname and port, without an admin path or trailing slash.
API base URLs omit `/api`.
The current Config API URL fields are `external_frontend_url` and `external_api_base_url`.
Rename their backend producers and frontend response types/readers together; do not retain old response-field aliases.
This is an environment-owned response contract, not a database-schema change.
The public page-data contract contains only `externalApiBaseUrl` and `externalApiToken`.
Server configuration contains `internalApiBaseUrl` and, where required by the existing SSR request client, `externalApiToken`; no server configuration object is serialized to the browser.
Retain the current narrow public configuration whitelist and existing renderer/authentication boundaries.
Use the existing runtime page-data path rather than adding an endpoint or injecting scripts.
Repurpose the existing frontend configuration module for `PublicApiConfig` and minimal browser-owned request settings, with booking initialization as writer and the browser request client as reader.
Keep business option stores free of transport configuration and avoid mutating browser-owned settings during SSR.
One server-only configuration module exposes `getServerApiConfig()` to the existing SSR request client, authentication and admin-read callers; read environment values on each call, without a process-wide cache.
Preserve documented local Vite development, direct Node startup and standalone-image operation.
Development runtime readers must honor the new names from the existing `.env.local` workflow, not only shell-exported process variables.
For direct Node startup, keep framework `ORIGIN` derived from the external frontend variable in startup plumbing or documented invocation rather than introducing another independently configured URL.
Remove the static configuration asset and its references rather than retaining an empty compatibility file.
Outside Compose, server callers require an explicit internal API URL; Compose alone supplies its existing backend-service default.
Do not substitute the external API URL, localhost or a relative path for a missing internal URL.
Browser bootstrap requires an explicit external API origin; the Config response supplies a token when needed, not another URL fallback.
When runtime URL/token inputs change, invalidate loaded business configuration before reloading Config so token adoption also works after a failed reload and retry.
Same-input remounts retain the adopted token; changing origins must not reuse the previous origin's adopted token.

### Sibling map

| Concept               | Existing sibling                                         | Required consistency                                                  |
| --------------------- | -------------------------------------------------------- | --------------------------------------------------------------------- |
| External frontend URL | Backend email URL and frontend origin                    | One operator value feeds both; framework `ORIGIN` is only an adapter  |
| External API URL      | Public page data, browser requests and Config URL output | Same explicit external origin; no browser-global or relative fallback |
| Internal API URL      | Existing frontend server/admin configuration             | Fresh server-only value; Compose owns its optional default            |
| Optional public token | Existing provisioned Config-token fallback               | Same public-only scope and empty-override behavior under the new name |
| Runtime configuration | Existing root page-data and artifact tests               | Explicit public/internal fields and isolation; no build embedding     |
| Deployment guidance   | README, frontend guide and maintained build fixtures     | Current four-variable vocabulary only; no migration mappings          |

## Notes / risks / open questions

The user approved removing all remaining older configuration paths, not only deployment-variable aliases.
This supersedes the earlier retention of browser configuration globals, static/server fallbacks, shared generic URL fields and server caching.
The user retained Compose required-value validation and chose full URLs rather than composing them from separate environment variables.
Migrate obsolete configuration tests to current explicit-input behavior; preserve transport, error, privacy, token and database-preservation coverage rather than deleting test files.
Remove the historical environment-name adapter rather than adding support for obsolete container configuration.
Do not remove the existing database-preservation rehearsal or unrelated fixtures merely because they can exercise historical data.
The active frontend adapter is Node; no supported static-host deployment was established.
Build-time URL/token embedding can therefore be removed while preserving the documented runtime contracts above.
No changelog/version duty or schema-generation duty applies; the implementer owns source/tests/operator and technical documentation, while the caller owns all task/spec updates.
Merged V8 coverage counts a generated browser callback for the SSR-only dynamic configuration import as an uncovered function.
A single-line instrumentation annotation excludes only that generated callback, with source SSR behavior still exercised and existing coverage thresholds unchanged.
Local Vite configuration tests use synthetic environment files in an isolated source copy with the real project configuration, without modifying the user's environment files or reconstructing its plugins.

Corrected-source verification passed 2,341 frontend unit tests with merged coverage gates, typecheck, production build and 391 E2E tests with five pre-existing skips.
The cleared-override regression failed before correction; 71 focused tests then passed, covering token adoption, remount retention, origin isolation and failed-reload retry.
Independent full-feature review verified the corrections, final test evidence and comment-only cleanup; no findings remain open.
The later Alpine.js cleanup removes only provenance comments; its diff and scoped formatting passed without executable changes.
Compose and frontend Dockerfiles already use the current environment inputs without URL/token build arguments.
Backend/shared behavior was unchanged, so the backend suite was not repeated.
Docker execution and Semgrep were unavailable.
`tasks/05-SPEC-admin-booking-management.md` retains a confirmed pre-existing whole-file formatting warning; its configuration guidance was updated without unrelated reformatting.

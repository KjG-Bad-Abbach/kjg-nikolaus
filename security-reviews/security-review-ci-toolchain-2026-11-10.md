# Security review: pinned npm tools and frontend CI

**Decision:** User approved the reviewed tool versions, workflow commands, permissions, and artifact scope on 2026-11-10.
**Scope:** Four Dockerfiles and frontend CI using Node `22.23.4`, pnpm `12.9.0`, node-gyp `11.2.0`, Playwright image `v1.59.1-noble` at digest `sha256:b0ab6f3cb99aa7803adbc14d9027ec1785fc6e433b97e134e0f8fe61683b6b53`, and the reviewed GitHub Action SHAs.
**Reviewer/date:** Independent GPT-6.1 Sol, 2026-11-10.

## Findings

- **High — untrusted PR execution:** hooks and tests run with container-root access.
  Keep fixtures synthetic, runners ephemeral, and secrets/production endpoints out of test jobs; see the reviewed [workflow](../.github/workflows/docker-image.yml#L20-L72).
- **High — artifact exposure:** Playwright reports can contain source and traces.
  Retention and repository access control limit exposure but do not sanitize content.
- **Medium — supply-chain coverage:** package hooks and downloads may extend beyond lockfile pinning; the review did not establish complete dependency or image provenance.
- **Medium — runtime currency:** the reviewed Node patch required a security recheck before execution after the November 11, 2026 release.

**Gap:** No license assessment was recorded in the original review.
Hosted workflow, image build, artifact upload, and image scanning were not verified.
**Approval:** Applies only to the reviewed identities and access scope.
Current pins are Node `22.23.5`, pnpm `12.20.0`, and node-gyp `11.5.0`; see [the current scope note](../tasks/0004-pinned-ci-toolchain.md).
This report does not approve those changed versions.

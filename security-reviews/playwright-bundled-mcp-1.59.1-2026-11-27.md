# Security review: bundled Playwright/Core MCP 1.59.1

**Decision:** Recommend bounded smoke after informed approval, not persistent/global activation.
**Scope:** Existing [Microsoft Playwright/Core v1.59.1](https://github.com/microsoft/playwright/tree/v1.59.1), unchanged [pins](../frontend/pnpm-lock.yaml#L2044-L2052); local stdio.
No installs/downloads, external browsing, credentials or application writes.
**Reviewer/date:** Independent GPT-6.1 Sol (OpenAI), 2026-11-27.
**License:** [Apache-2.0](https://github.com/microsoft/playwright/blob/v1.59.1/LICENSE); [bundles](https://github.com/microsoft/playwright/blob/v1.59.1/packages/playwright-core/ThirdPartyNotices.txt): MIT, ISC, BSD-2-Clause, jsbn custom terms.
[jsbn explicitly permits use](https://github.com/microsoft/playwright/blob/v1.59.1/packages/playwright-core/ThirdPartyNotices.txt#L1951-L1986): restricted local-use-only approval is supportable; retain notices, exclude redistribution until custom terms resolved.
No allowlist found; propose those SPDX entries plus a separate local-use jsbn exception, without inventing its SPDX classification (not yet allowed).

## Findings

- **High — conditional host exposure:** Defaults expose page-JavaScript `browser_evaluate`, server-side Node-VM `browser_run_code`, workspace `browser_file_upload`; no `browser_install` ([tools](https://github.com/microsoft/playwright/blob/v1.59.1/packages/playwright-core/src/tools/backend/tools.ts)).
  Profile/VM isolation does not sandbox host permissions; [Chromium](https://github.com/microsoft/playwright/blob/v1.59.1/packages/playwright-core/src/server/chromium/chromium.ts#L298-L335) adds CDP TCP and defaults to no sandbox; [origins unrestricted](https://github.com/microsoft/playwright/blob/v1.59.1/packages/playwright-core/src/tools/mcp/program.ts#L34-L38).
- **Medium — filesystem effects:** [Downloads persist](https://github.com/microsoft/playwright/blob/v1.59.1/packages/playwright-core/src/tools/backend/tab.ts#L203-L215); [outputs](https://github.com/microsoft/playwright/blob/v1.59.1/packages/playwright-core/src/tools/backend/context.ts#L359-L390) use `.playwright-mcp`; filename arguments can overwrite workspace files.
- **Medium — advisory uncertainty:** 2026-11-27 OSV flags bundled [Zod](https://osv.dev/vulnerability/GHSA-mrhx-c7xc-m3w5)/[ws](https://osv.dev/vulnerability/GHSA-96hv-2xvq-fx4p) DoS; other matches incompletely triaged; [SDK HTTP findings](https://osv.dev/vulnerability/GHSA-f897-62hf-6gxq) do not establish stdio exposure.

After approval only: transient root config, [ordered permissions](https://opencode.ai/docs/permissions); preserve `frontend/opencode.json`.

```text
{
  "$schema":"https://opencode.ai/config.json",
  "mcp":{"servers":{"playwright":{
    "type":"local","cwd":"frontend",
    "command":["env","-i","PATH={env:PATH}","HOME={env:HOME}","TMPDIR=/tmp/nix-shell.5hAyUh/opencode","PLAYWRIGHT_BROWSERS_PATH=/ms-playwright","node","-e","const r=require('node:module').createRequire(require.resolve('playwright/package.json'));const {program}=r('playwright-core/lib/cli/program');r('playwright-core/lib/tools/mcp/program').decorateMCPCommand(program);program.parseAsync(['node','mcp','--headless','--isolated','--executable-path',r('playwright-core').chromium.executablePath()]);"]
  }}},
  "permissions":[
    {"action":"playwright_*","resource":"*","effect":"deny"},
    {"action":"playwright_browser_navigate","resource":"*","effect":"ask"},
    {"action":"playwright_browser_snapshot","resource":"*","effect":"ask"},
    {"action":"playwright_browser_close","resource":"*","effect":"ask"}
  ]
}
```

[env -i](https://www.gnu.org/software/coreutils/manual/html_node/env-invocation.html) retains only PATH/HOME; fixes scratch and [image browser lookup](../.github/workflows/docker-image.yml#L31-L32), dropping secrets/NODE_OPTIONS/PLAYWRIGHT_MCP_*.
[Absolute browser lookup](https://github.com/microsoft/playwright/blob/v1.59.1/packages/playwright-core/src/server/registry/index.ts) needs no XDG_CACHE_HOME/INIT_CWD.
Discover tools; approve once only synthetic `http://127.0.0.1:<fixture-port>/`, no redirects/external subresources; snapshot `{}`, close `{}`, disconnect/terminate, verify subprocess exit, remove transient entry.
Verify effective tool denials; permissions cannot enforce URL/filename arguments; inspect requests.
**Trial:** Native connection, isolated Chromium launch, loopback navigation/snapshot/close and owned-process/listener shutdown passed without downloads.
[Registry](https://registry.npmjs.org/playwright-core/1.59.1)/lock metadata agrees; signatures/binary provenance unverified.
**Approved 2026-11-27:** Temporary command/configuration, synthetic-loopback navigation/snapshot/close and local-use licenses, including jsbn exception.
Retain notices; no redistribution/downloads, permission expansion or persistent/global activation.
Launch validated prerequisites without directory inspection.
Trial configuration removed; concurrent configuration untouched and outside this approval.

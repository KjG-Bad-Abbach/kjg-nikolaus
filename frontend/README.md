# Nikolaus booking frontend

The Svelte frontend uses the existing Strapi API and builds with the Node adapter.
All commands below run from `frontend/` unless stated otherwise.

## Develop locally

Use Node.js 22 and pnpm, then prepare the frontend:

```sh
pnpm install --frozen-lockfile
cp .env.example .env.local
```

Keep `../shared/booking-completion/` beside the application when installing dependencies.
Both applications install this private local package independently; no registry publication or package build is needed.

Use the local HTTP values in `.env.local`, adjusting the API address for your Strapi instance.
Follow the [runtime URL and token rules](../README.md#initial-setup-runs-on-backend-startup).

```sh
pnpm dev --host 0.0.0.0 --port 3000 --strictPort
```

Open <http://localhost:3000> with Strapi running at the configured origin.
Allow the frontend origin in the backend's CORS configuration when using separate origins.
Runtime configuration reads the URL/token settings from `.env.local` in development.
Keep `INTERNAL_API_BASE_URL` explicit for standalone server/admin requests.
Leave the public token override empty to adopt `Config.api_token`.
Restart development after changing settings; URL changes do not require a production rebuild.

For the existing Docker development stack, run `docker compose up --build` from the repository root.
Set both external URLs in the [root environment example](../.env.example); Compose requires them without silent localhost defaults.
The backend receives the same external URLs for booking email links and the public Config response.
`INTERNAL_API_BASE_URL` controls only server/admin requests; Compose defaults it to the backend service with the configured backend port and never copies it into public settings.
Outside Compose, it is required; missing configuration fails before a server request.
The frontend remains at <http://localhost:3000>.
Recreate affected containers after changing root network settings; no URL-only rebuild is needed.
For a remote server, follow the [portal account and HTTPS setup](../README.md#set-up-the-svelte-admin-portal); `localhost` refers to the browser's machine, not the Docker host.

## Check and test

```sh
pnpm check
pnpm lint
pnpm test:unit
pnpm test:e2e
```

The [frontend-checks job](../.github/workflows/docker-image.yml) must pass before image builds run.
In GitHub, edit the ruleset targeting `main` and require the `frontend-checks` status check; committing this workflow does not enable branch protection.

See the [backend codemod instructions](../backend/README.md#check-and-apply-strapi-codemods) for shared Strapi version checks and codemod application across both manifests.

`pnpm test:unit` runs browser and Node/SSR tests once each, then merges their Vitest blobs without rerunning tests.
The final per-file coverage gate writes reports to `coverage/`; Svelte component coverage comes only from the browser, while shared logic receives credit from both environments.
The command clears its own cached blobs before collection and stops on any collector or final coverage failure.
After a collector failure, any existing `coverage/` report is from an earlier run; only the final merge refreshes it.
Use `pnpm test:unit:focused <file-filter>` for a coverage-free focused run, or `pnpm test:unit:watch <file-filter>` while editing.
Focused/watch runs do not replace the full coverage gate required by `pnpm test` and CI.
Visual expectations now track the Svelte frontend, not historical Alpine pixels; see [baseline provenance and update instructions](e2e/__screenshots__/PROVENANCE.md).
Browser tests require provisioned Playwright Chromium, Firefox, and WebKit browsers; the E2E command builds and starts its own preview server on port 4173.

The booking regression suite uses fixtures rather than a live Strapi service, so passing it does not prove real email delivery.
For live verification, create a booking, follow its verification link, reload it, and request a verification resend against Strapi; inspect notification output at <http://localhost:8025> when using the development stack's Mailhog.
Inside the development container, reload the project's Nix shell after changes to `shell.nix` before running browser tests.

## Build locally

```sh
pnpm build
pnpm preview
```

The Node adapter writes `build/`; use the runtime startup commands below to start that server.
Preview is available at <http://localhost:4173>.
URL/token settings are runtime inputs, not build inputs; build without deployment values.
Docker builds use the repository root as their context and exclude local environment files.
The production entrypoint does not load `.env` files automatically; export runtime settings or pass a frontend-only environment file.

Create `frontend/.env.production` with deployment-specific values:

```dotenv
NODE_ENV=production
HOST=0.0.0.0
PORT=3000
EXTERNAL_FRONTEND_URL=https://booking.example.org
PUBLIC_EXTERNAL_API_BASE_URL=https://api.example.org
INTERNAL_API_BASE_URL=http://backend:1337
PUBLIC_EXTERNAL_API_TOKEN=
```

Use a Strapi address reachable from Node for `INTERNAL_API_BASE_URL`; `backend` is the Compose service name, not a general deployment hostname.
The browser must reach `PUBLIC_EXTERNAL_API_BASE_URL`; configure backend CORS for the frontend origin.
Keep this file private and outside the image; do not pass the backend's complete secret environment to the frontend.

Start the built server from `frontend/`, loading your trusted, shell-compatible environment file and deriving framework `ORIGIN` from the external frontend origin:

```sh
set -a
. ./.env.production
set +a
ORIGIN="$EXTERNAL_FRONTEND_URL" node build
```

Or build and run the production image from the repository root:

```sh
docker build -f frontend/Dockerfile.prod \
  -t kjg-nikolaus-frontend:prod .
docker run --rm -p 3000:3000 --env-file frontend/.env.production \
  kjg-nikolaus-frontend:prod
```

The image's startup script derives `ORIGIN` from `EXTERNAL_FRONTEND_URL` and runs the Node server on port 3000, including protected admin server routes.
Always set the external API URL, even when `/api/` is routed through the frontend origin; use that explicit origin in this case.
An empty public token override adopts `Config.api_token`.
Browser requests use initialized runtime page data, without browser globals or static configuration files.
See the [technical configuration contract](../docs/admin-booking-management.md#node-deployment-separates-private-and-public-configuration) for public/server field names and isolation.
Set `EXTERNAL_FRONTEND_URL` to the external HTTPS origin for production CSRF checks; never maintain an independent `ORIGIN` setting.
Restart the Node process or recreate containers after runtime URL/token changes; reuse the same built assets.
Keep `NODE_ENV=production` so admin cookies are Secure.
Trust forwarded host/protocol/client-address headers only behind a proxy you control that sanitizes them; see the [Node deployment guidance](https://svelte.dev/docs/kit/adapter-node#Environment-variables).
Before rollout, follow the [admin release gates](../tasks/0005-admin-booking-management.md#phase-5-deployed-admin-operation) and [database backup/rehearsal guide](../backend/database/README.md).
Local artifact tests do not prove Docker execution, deployed HTTPS/proxy behavior, grants, PostgreSQL, or SMTP delivery.
No Alpine directory is needed for development, builds, tests, or either image.

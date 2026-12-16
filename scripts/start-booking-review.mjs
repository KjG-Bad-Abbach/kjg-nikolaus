#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { readFile, writeFile, access } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import {
  createRun,
  childEnvironment,
  assertPortsFree,
  stopChildren,
} from './booking-review-demo/runtime.mjs';
import { prepareSnapshot } from './booking-review-demo/setup.mjs';
import { startMailbox } from './booking-review-demo/mail.mjs';
import { checkPortal } from './booking-review-demo/readiness.mjs';

const repository = resolve(import.meta.dirname, '..');
const { values } = parseArgs({
  options: {
    phase: { type: 'string', default: 'booking' },
    host: { type: 'string', default: '127.0.0.1' },
    'browser-host': { type: 'string', default: '127.0.0.1' },
    'frontend-port': { type: 'string', default: '4310' },
    'backend-port': { type: 'string', default: '4311' },
    'mailbox-port': { type: 'string', default: '4312' },
    help: { type: 'boolean' },
  },
});
if (values.help) {
  console.log(
    'node scripts/start-booking-review.mjs [--phase booking|assignment|closed] [--frontend-port 4310 --backend-port 4311 --mailbox-port 4312] [--host 0.0.0.0 --browser-host HOST]\nSee scripts/booking-review-demo/README.md',
  );
  process.exit(0);
}
if (!['booking', 'assignment', 'closed'].includes(values.phase))
  throw new Error('Use --phase booking|assignment|closed');
if (!['127.0.0.1', '0.0.0.0'].includes(values.host))
  throw new Error('--host must be 127.0.0.1 or explicitly 0.0.0.0');
if (!/^[a-z0-9.-]+$/i.test(values['browser-host']) || values['browser-host'] === '0.0.0.0')
  throw new Error('--browser-host requires an explicit hostname or IPv4 address, not a URL');
const ports = ['frontend-port', 'backend-port', 'mailbox-port'].map((name) => {
  const port = Number(values[name]);
  if (!/^\d+$/.test(values[name]) || !Number.isInteger(port) || port < 1024 || port > 65535)
    throw new Error(`Invalid --${name}; use an unprivileged port`);
  return port;
});
if (new Set(ports).size !== ports.length) throw new Error('Review ports must be distinct');
if (values.host !== '127.0.0.1' || values['browser-host'] !== '127.0.0.1')
  console.warn(
    'WARNING: SYNTHETIC DEMO EXPOSURE. HTTP dummy accounts and booking links may be reachable beyond loopback. No production data, HTTPS security claim, automatic tunnel or interface discovery.',
  );
if (Number(process.versions.node.split('.')[0]) !== 22)
  throw new Error('Installed Node 22 required; no tools will be downloaded');
const children = [];
let run;
let mailbox;
let manifest;
let stopping;

/** @returns {Promise<void>} */
async function writeManifest() {
  await writeFile(join(run, 'manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 });
}

/** @returns {Promise<void>} */
function stop() {
  stopping ??= stopChildren(children);
  return stopping;
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => {
    process.exitCode = signal === 'SIGINT' ? 130 : 143;
    void stop();
  });

/** @returns {import('node:child_process').ChildProcess} */
function start(label, args, cwd, env) {
  if (stopping) throw new Error('Startup interrupted');
  const log = createWriteStream(join(run, 'logs', `${label}.log`), { mode: 0o600 });
  const child = spawn(process.execPath, args, {
    cwd,
    env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  child.once('close', () => log.end());
  child.once('error', () => void stop());
  return child;
}

/** @returns {Promise<void>} */
async function waitFor(label, check) {
  const startupTimeout_ms = 180000;
  const pollInterval_ms = 250;
  const deadline_ms = Date.now() + startupTimeout_ms;
  while (!stopping && Date.now() < deadline_ms) {
    if (children.some((child) => child.exitCode !== null || child.signalCode !== null))
      throw new Error(`${label}: owned child exited; inspect run logs`);
    if (await check()) return;
    await delay(pollInterval_ms);
  }
  throw new Error(`${label}: interrupted or timed out; inspect run logs`);
}

try {
  await assertPortsFree(values.host, ports);
  const backendRequire = createRequire(join(repository, 'backend/package.json'));
  if (backendRequire('@strapi/strapi/package.json').version !== '5.61.1')
    throw new Error('Installed Strapi 5.61.1 required; restore the approved installed runtime');
  const SQLite = backendRequire('better-sqlite3');
  new SQLite(':memory:').close();
  await access(join(repository, 'frontend/node_modules/vite/bin/vite.js'));
  run = await createRun(repository);
  console.log(
    `Private review run: ${run}\nPrivate synthetic credentials: ${join(run, 'manifest.json')}`,
  );
  const browserHost = values['browser-host'];
  const options = {
    host: values.host,
    backendPort: ports[1],
    phase: values.phase,
    now_ms: Date.now(),
    frontendUrl: `http://${browserHost}:${ports[0]}`,
    backendUrl: `http://${browserHost}:${ports[1]}`,
    mailboxUrl: `http://${browserHost}:${ports[2]}`,
    accounts: {
      bookingAdmin: {
        identifier: 'synthetic-admin@example.invalid',
        password: `Synthetic-${randomBytes(18).toString('hex')}!`,
      },
      nonAdmin: {
        identifier: 'synthetic-reader@example.invalid',
        password: `Synthetic-${randomBytes(18).toString('hex')}!`,
      },
    },
  };
  manifest = {
    status: 'starting',
    phase: options.phase,
    frontendUrl: options.frontendUrl,
    adminUrl: `${options.frontendUrl}/admin/login`,
    backendUrl: options.backendUrl,
    mailboxUrl: options.mailboxUrl,
    approvedOrigins: [options.frontendUrl, options.backendUrl, options.mailboxUrl],
    accounts: options.accounts,
    bookings: [],
    runDirectory: run,
    limitations: [
      'Synthetic data only. Local captures replace email delivery; no SMTP.',
      'CMS back-office admin panel and GraphQL are not served.',
      'Production-built frontend uses NODE_ENV=development for HTTP cookies; NOT production HTTPS cookie verification.',
      'CLI/HTTP smoke checks do not replace Playwright MCP persona assessment; MCP is unavailable in this session.',
      'Snapshots reflect source at setup; no hot reload, reset endpoint, or deadline-control backdoor. New run for a new phase.',
    ],
  };
  await writeManifest();
  await prepareSnapshot(repository, run, options);
  if (stopping) throw new Error('Startup interrupted');
  const internalBackendUrl = `http://127.0.0.1:${ports[1]}`;
  const common = {
    EXTERNAL_FRONTEND_URL: options.frontendUrl,
    PUBLIC_EXTERNAL_API_BASE_URL: options.backendUrl,
    INTERNAL_API_BASE_URL: internalBackendUrl,
  };
  const env = childEnvironment(run, { ...common, NODE_ENV: 'development' });
  mailbox = await startMailbox(run, values.host, ports[2], options.frontendUrl);
  start(
    'backend',
    [join(import.meta.dirname, 'booking-review-demo/backend.mjs'), run],
    join(run, 'backend'),
    env,
  );
  await waitFor('Native backend bootstrap/seed', async () => {
    try {
      await access(join(run, 'backend-ready.json'));
      return true;
    } catch {
      return false;
    }
  });
  const backendResponse = await fetch(`${internalBackendUrl}/api/config`, {
    signal: AbortSignal.timeout(15000),
  });
  const nativeConfig = await backendResponse.json();
  if (!backendResponse.ok || !nativeConfig.data?.api_token)
    throw new Error('Native Config endpoint/bootstrap failed');
  const slotsResponse = await fetch(`${internalBackendUrl}/api/time-slots`, {
    headers: { Authorization: `Bearer ${nativeConfig.data.api_token}` },
    signal: AbortSignal.timeout(15000),
  });
  const slots = await slotsResponse.json();
  if (!slotsResponse.ok || !slots.data?.some((slot) => slot.available_reservations === 0))
    throw new Error('Native slot capacity endpoint failed');
  const frontend = join(run, 'frontend');
  const frontendRequire = createRequire(join(frontend, 'package.json'));
  const kitBin = join(
    dirname(frontendRequire.resolve('@sveltejs/kit/package.json')),
    'svelte-kit.js',
  );
  const buildEnv = childEnvironment(run, { ...common, NODE_ENV: 'production' });
  const sync = start('frontend-sync', [kitBin, 'sync'], frontend, buildEnv);
  if ((await once(sync, 'exit'))[0] !== 0) throw new Error('Frontend sync failed');
  await stopChildren([sync]);
  children.splice(children.indexOf(sync), 1);
  const build = start(
    'frontend-build',
    [join(repository, 'frontend/node_modules/vite/bin/vite.js'), 'build'],
    frontend,
    buildEnv,
  );
  if ((await once(build, 'exit'))[0] !== 0) throw new Error('Frontend snapshot build failed');
  await stopChildren([build]);
  // Finished build children are no longer candidates for readiness supervision.
  children.splice(children.indexOf(build), 1);
  start('frontend', [join(frontend, 'build/index.js')], frontend, {
    ...env,
    HOST: values.host,
    PORT: String(ports[0]),
    ORIGIN: options.frontendUrl,
  });
  const localFrontendUrl = `http://127.0.0.1:${ports[0]}`;
  await waitFor('Frontend listening', async () => {
    try {
      return (await fetch(localFrontendUrl, { signal: AbortSignal.timeout(1000) })).ok;
    } catch {
      return false;
    }
  });
  const localRequest = (url, init) =>
    fetch(url.replace(options.frontendUrl, localFrontendUrl), init);
  await checkPortal(options.frontendUrl, options.accounts.bookingAdmin, localRequest);
  manifest.bookings = JSON.parse(await readFile(join(run, 'backend-ready.json'), 'utf8')).bookings;
  if (stopping) throw new Error('Startup interrupted');
  manifest.status = 'ready';
  await writeManifest();
  console.log(
    `READY\nParent: ${manifest.frontendUrl}\nPortal admin: ${manifest.adminUrl}\nBackend: ${manifest.backendUrl}\nCaptured mail: ${manifest.mailboxUrl}\nManifest: ${join(run, 'manifest.json')}\nCtrl+C stops only this run; private artifacts retained.`,
  );
  if (!stopping && children.every((child) => child.exitCode === null && child.signalCode === null))
    await Promise.race(children.map((child) => once(child, 'exit')));
  if (!stopping) throw new Error('An owned server exited unexpectedly');
} catch (error) {
  process.exitCode = 1;
  if (manifest) {
    manifest.status = 'failed';
    manifest.failure = error.message;
    await writeManifest();
  }
  console.error(
    `Review startup failed: ${error.message}\nLogs: ${run ? join(run, 'logs') : 'no run created'}\nRecovery: inspect the named logs, fix the installed runtime/source blocker in its owning task, or choose unused ports; start a fresh run. No existing service was killed or reused.`,
  );
} finally {
  await stop();
  if (mailbox) await new Promise((done) => mailbox.close(done));
  if (manifest) {
    manifest.status = 'stopped';
    await writeManifest();
  }
}

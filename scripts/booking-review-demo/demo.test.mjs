import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  mkdtemp,
  readFile,
  mkdir,
  writeFile,
  symlink,
  realpath,
  stat,
  readdir,
} from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import {
  childEnvironment,
  copySources,
  createRun,
  assertPortsFree,
  stopChildren,
  linkDependencies,
} from './runtime.mjs';
import { scenarioDates } from './seed.mjs';
import { captureMail, startMailbox } from './mail.mjs';
import { checkPortal } from './readiness.mjs';

const repository = resolve(import.meta.dirname, '../..');
const artifactDirectory = join(repository, '.reviews/booking-persona-feature-20261127/phase2');
await mkdir(artifactDirectory, { recursive: true });

test('createRun_freshDirectories_Expect_PrivateDistinctOwnedPaths', async () => {
  // Arrange
  const root = join(repository, '.reviews/booking-runs');
  // Act
  const runs = await Promise.all([createRun(repository), createRun(repository)]);
  // Assert
  assert.notEqual(runs[0], runs[1]);
  for (const run of runs) {
    assert.equal(resolve(run, '..'), root);
    assert.equal((await stat(run)).mode & 0o777, 0o700);
  }
});

test('copySources_secretsSymlinksAndBuilds_Expect_ExcludedAndRejected', async () => {
  // Arrange
  await mkdir(artifactDirectory, { recursive: true });
  const root = await mkdtemp(join(artifactDirectory, 'copy-test-'));
  const source = join(root, 'source');
  const target = join(root, 'target');
  await mkdir(source);
  for (const name of ['.env', '.env.production', 'bookings.sqlite', 'safe.ts'])
    await writeFile(join(source, name), name);
  await mkdir(join(source, 'dist'));
  await writeFile(join(source, 'dist', 'secret.js'), 'secret');
  // Act
  await copySources(source, target);
  // Assert
  assert.equal(await readFile(join(target, 'safe.ts'), 'utf8'), 'safe.ts');
  for (const name of ['.env', '.env.production', 'bookings.sqlite', 'dist'])
    await assert.rejects(readFile(join(target, name)));
  await symlink(repository, join(source, 'escape'));
  await assert.rejects(copySources(source, join(root, 'reject')), /symbolic/i);
  assert.equal(await realpath(source), source);
});

test('createRun_symlinkedReviewParent_Expect_NoWritesOutsideOwner', async () => {
  // Arrange
  const fixture = await mkdtemp(join(artifactDirectory, 'boundary-test-'));
  const outside = join(fixture, 'outside');
  const repository = join(fixture, 'repository');
  await mkdir(outside);
  await mkdir(repository);
  await symlink(outside, join(repository, '.reviews'));
  // Act / Assert
  await assert.rejects(createRun(repository), /symbolic/i);
  assert.deepEqual(await readdir(outside), []);
});

test('linkDependencies_cacheWrites_Expect_LocalCacheAndPrivateFirstPartyPackage', async () => {
  // Arrange
  const fixture = await mkdtemp(join(artifactDirectory, 'dependencies-test-'));
  const original = join(fixture, 'original');
  const copy = join(fixture, 'copy');
  const shared = join(fixture, 'shared');
  await mkdir(join(original, 'node_modules', '.cache'), { recursive: true });
  await mkdir(join(original, 'node_modules', '@kjg', 'booking-completion'), { recursive: true });
  await mkdir(copy);
  await mkdir(shared);
  await writeFile(join(original, 'node_modules', '.cache', 'sentinel'), 'unchanged');
  // Act
  await linkDependencies(original, copy, shared);
  await writeFile(join(copy, 'node_modules', '.cache', 'sentinel'), 'isolated');
  // Assert
  assert.equal(
    await readFile(join(original, 'node_modules', '.cache', 'sentinel'), 'utf8'),
    'unchanged',
  );
  assert.equal(await realpath(join(copy, 'node_modules', '@kjg', 'booking-completion')), shared);
});

test('childEnvironment_deploymentSecrets_Expect_OnlySyntheticExplicitValues', () => {
  // Arrange
  const old = process.env.SMTP_PASSWORD;
  process.env.SMTP_PASSWORD = 'not-for-the-demo';
  // Act
  const environment = childEnvironment('/owned', {
    INTERNAL_API_BASE_URL: 'http://127.0.0.1:4311',
  });
  if (old === undefined) delete process.env.SMTP_PASSWORD;
  else process.env.SMTP_PASSWORD = old;
  // Assert
  assert.equal(environment.SMTP_PASSWORD, undefined);
  assert.equal(environment.HOME, '/owned/home');
  assert.equal(environment.ENV_PATH, '/owned/absent.env');
  assert.equal(environment.INTERNAL_API_BASE_URL, 'http://127.0.0.1:4311');
});

for (const phase of ['booking', 'assignment', 'closed'])
  test(`scenarioDates_${phase}_Expect_RelativeCutoffs`, () => {
    // Arrange
    const now_ms = Date.parse('2031-04-03T12:00:00Z');
    // Act
    const dates = scenarioDates(phase, now_ms);
    // Assert
    assert.equal(Date.parse(dates.route_planning_deadline) > now_ms, phase === 'booking');
    assert.equal(Date.parse(dates.final_deadline) > now_ms, phase !== 'closed');
    assert.ok(Date.parse(dates.slotStart) > now_ms);
  });

test('mailbox_untrustedContent_Expect_EscapedTextAndOnlyLocalBookingLinks', async (t) => {
  // Arrange
  const run = await createRun(repository);
  const frontendUrl = 'http://127.0.0.1:4310';
  const box = await startMailbox(run, '127.0.0.1', 0, frontendUrl);
  t.after(() => box.close());
  await captureMail(run, {
    to: 'synthetic@example.invalid',
    subject: '<script>alert(1)</script>',
    text: `hello <img src=x onerror=alert(1)> [native booking link](${frontendUrl}/?id=abc123) https://evil.invalid/?id=no`,
    html: '<script>not rendered</script>',
  });
  // Act
  const response = await fetch(`http://127.0.0.1:${box.address().port}/`);
  const html = await response.text();
  const unknown = await fetch(`http://127.0.0.1:${box.address().port}/../../package.json`);
  // Assert
  assert.equal(response.status, 200);
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes(`href="${frontendUrl}/?id=abc123"`));
  assert.ok(!html.includes('href="https://evil'));
  assert.equal(unknown.status, 404);
  assert.ok(response.headers.get('content-security-policy').includes("default-src 'none'"));
  await assert.rejects(captureMail(run, { to: 'real@example.com', text: 'no' }), /synthetic/i);
});

test('assertPortsFree_occupiedPort_Expect_FailureWithoutTakingOwnership', async (t) => {
  // Arrange
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  // Act / Assert
  await assert.rejects(assertPortsFree('127.0.0.1', [server.address().port]), /occupied/i);
  assert.equal(server.listening, true);
});

test('checkPortal_loginPageWithStatus200_Expect_NotReady', async () => {
  // Arrange
  const fakeFetch = async () => new Response('<form>Login</form>', { status: 200 });
  // Act / Assert
  await assert.rejects(
    checkPortal('http://127.0.0.1:4310', { identifier: 'dummy', password: 'dummy' }, fakeFetch),
    /credential|login/i,
  );
});

test('launcher_startupTermination_Expect_StoppedManifestAndReleasedPorts', async (t) => {
  // Arrange
  const reservations = await Promise.all(
    Array.from({ length: 3 }, async () => {
      const server = createServer();
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      return server;
    }),
  );
  const ports = reservations.map((server) => server.address().port);
  await Promise.all(reservations.map((server) => new Promise((done) => server.close(done))));
  const child = spawn(process.execPath, [
    join(repository, 'scripts/start-booking-review.mjs'),
    '--frontend-port',
    String(ports[0]),
    '--backend-port',
    String(ports[1]),
    '--mailbox-port',
    String(ports[2]),
  ]);
  t.after(() => child.kill('SIGTERM'));
  const [output] = await once(child.stdout, 'data');
  const run = output.toString().match(/Private review run: (.+)/)[1];
  // Act
  child.kill('SIGTERM');
  const timeout_ms = 30000;
  await once(child, 'exit', { signal: AbortSignal.timeout(timeout_ms) });
  // Assert
  assert.equal(JSON.parse(await readFile(join(run, 'manifest.json'), 'utf8')).status, 'stopped');
  await assertPortsFree('127.0.0.1', ports);
});

for (const [name, stage, replacement, expectedError] of [
  ['validLogin200', 1, { status: 200 }, /login/i],
  ['wrongRedirect', 1, { status: 303, headers: { Location: '/admin/login' } }, /login/i],
  [
    'missingCookie',
    1,
    { status: 303, headers: { Location: '/admin', 'Set-Cookie': 'auth_token=synthetic' } },
    /login/i,
  ],
  ['protectedLoginForm200', 2, { status: 200, body: 'dummy<input name="password">' }, /protected/i],
  [
    'protectedRedirectLoop',
    2,
    { status: 303, headers: { Location: '/admin/login' } },
    /protected/i,
  ],
  [
    'logoutUnconfirmed',
    3,
    { status: 303, headers: { Location: '/admin/login?logout=unconfirmed' } },
    /logout/i,
  ],
  ['healthy', -1, {}, null],
])
  test(`checkPortal_${name}_Expect_ValidatedReadinessAndScopedLogout`, async () => {
    // Arrange
    const account = { identifier: 'dummy', password: 'synthetic-password' };
    const cookieHeaders = new Headers({ Location: '/admin' });
    cookieHeaders.append('Set-Cookie', 'auth_token=synthetic; HttpOnly; Path=/');
    cookieHeaders.append('Set-Cookie', 'auth_refresh=synthetic; HttpOnly; Path=/');
    const replies = [
      { status: 400 },
      { status: 303, headers: cookieHeaders },
      { status: 200, body: 'Protected dashboard dummy' },
      { status: 303, headers: { Location: '/admin/login' } },
    ];
    if (stage >= 0) replies[stage] = replacement;
    const requests = [];
    const request = async (url, options) => {
      const reply = replies[requests.length];
      requests.push({ url, options });
      return new Response(reply.body ?? null, reply);
    };
    // Act / Assert
    const check = checkPortal('http://127.0.0.1:4310', account, request);
    if (expectedError) await assert.rejects(check, expectedError);
    else await check;
    assert.equal(requests[0].options.body.get('password'), 'synthetic-wrong-password');
    assert.equal(requests[1].options.body.get('password'), account.password);
    assert.equal(requests.length, stage === 1 ? 2 : 4);
    if (requests.length === 4) {
      assert.equal(
        requests[2].options.headers.Cookie,
        'auth_token=synthetic; auth_refresh=synthetic',
      );
      assert.ok(requests[3].url.endsWith('/admin/logout'));
      assert.equal(requests[3].options.method, 'POST');
    }
  });

async function assertDescendantStopped(pid) {
  // SIGKILL delivery does not wait for the descendant to exit.
  const timeout_ms = 1000;
  const interval_ms = 10;
  const deadline_ms = performance.now() + timeout_ms;
  while (true) {
    const stat = await readFile(`/proc/${pid}/stat`, 'utf8').catch((error) => {
      if (!['ENOENT', 'ESRCH'].includes(error.code)) throw error;
      return null;
    });
    if (stat === null) return;
    const state = stat.split(' ')[2];
    if (state === 'Z') return;
    if (performance.now() >= deadline_ms)
      assert.equal(state, 'Z', 'Descendant must not remain running');
    await delay(interval_ms);
  }
}

for (const exitedLeader of [false, true])
  test(`stopChildren_${exitedLeader ? 'exitedLeaderResistantDescendant' : 'ownedProcessGroup'}_Expect_DescendantsStoppedAndOtherProcessAlive`, async (t) => {
    // Arrange
    const descendantProgram = `
    ${exitedLeader ? "process.on('SIGTERM',()=>{});" : ''}
    console.log('ready');
    setInterval(()=>{},1000);
  `;
    const owned = spawn(
      process.execPath,
      [
        '-e',
        `
    const child = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(descendantProgram)}], {stdio:['ignore','pipe','ignore']});
    child.stdout.once('data',()=> {
      console.log(child.pid);
      ${exitedLeader ? 'process.exit(0);' : ''}
    });
    setInterval(()=>{},1000);
  `,
      ],
      { detached: true },
    );
    t.after(() => stopChildren([owned]));
    const leaderExit = exitedLeader ? once(owned, 'exit') : undefined;
    const [[output]] = await Promise.all([once(owned.stdout, 'data'), leaderExit]);
    const descendantPid = Number(output.toString().trim());
    const other = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)']);
    t.after(() => other.kill());
    // Act
    await stopChildren([owned]);
    // Assert
    if (exitedLeader) assert.equal(owned.exitCode, 0);
    else assert.notEqual(owned.signalCode, null);
    await assertDescendantStopped(descendantPid);
    assert.doesNotThrow(() => process.kill(other.pid, 0));
  });

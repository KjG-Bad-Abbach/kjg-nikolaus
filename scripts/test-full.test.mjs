import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { promisify, stripVTControlCharacters } from 'node:util';
import { projectDevices } from '../frontend/playwright.projects.mjs';

const exec = promisify(execFile);
const projectNames = Object.keys(projectDevices);
const frontendScripts = ['format', 'lint', 'check', 'build', 'test:unit'];
const fixtureCheck = 'frontend/e2e/fixtures/adminHttpBackend.check.ts';
const frontendChecks = [
  ...frontendScripts.map((script) => `frontend/${script}`),
  fixtureCheck,
  ...projectNames.map((name) => `playwright/${name}`),
];
const mockFailsafe_ms = 30_000;
const waitForFiles = `
function waitForFiles(paths, ready) {
  const timeout_ms = 8_000;
  const deadline_ms = Date.now() + timeout_ms;
  const timer = setInterval(() => {
    if (Date.now() >= deadline_ms) throw new Error('Missing markers: ' + paths.join(', '));
    if (!paths.every(existsSync)) return;
    clearInterval(timer);
    ready();
  }, 20);
}
`;
const detachedProcess = `
  process.on('SIGINT', () => {});
  process.on('SIGTERM', () => {});
  require('node:fs').writeFileSync(process.argv[1], String(process.pid));
  setInterval(() => {}, 1_000);
  const failsafe_ms = ${mockFailsafe_ms};
  setTimeout(() => process.exit(0), failsafe_ms);
`;
const launchDetachedProcess = `
function leaveDetachedProcess(pidFile) {
  const child = require('node:child_process').spawn(process.execPath, [
    '-e', ${JSON.stringify(detachedProcess)}, pidFile,
  ], { detached: true, stdio: 'ignore' });
  child.unref();
}
`;

async function createFixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'full-suite-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const strapiCheck = 'scripts/check-strapi-versions.mjs';
  const strapiTests = 'scripts/strapi-versions.test.mjs';
  const buildStarted = join(root, 'frontend/build-attempted');
  const heldStrapi = join(root, 'strapi-held');
  const setupMarkers = new Map(
    [strapiCheck, strapiTests, fixtureCheck].map((path, index) => [
      path,
      join(root, `setup-check-${index}-started`),
    ]),
  );
  // Both sides wait for the other to start so serialized setup cannot pass by timing alone.
  function waitForBuild(path) {
    const marker = setupMarkers.get(path);
    if (!marker) return '';
    return `
if (process.env.CHECK_SCHEDULE) {
  writeFileSync(${JSON.stringify(marker)}, '');
  waitForFiles([${JSON.stringify(buildStarted)}], () => {});
}
`;
  }
  async function file(path, contents, mode) {
    const destination = join(root, path);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, contents, { mode });
  }
  for (const name of ['frontend', 'backend']) {
    const manifest = new URL(`../${name}/package.json`, import.meta.url);
    await file(`${name}/package.json`, await readFile(manifest, 'utf8'));
  }
  await file(
    strapiCheck,
    `
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
${waitForFiles}
assert.equal(process.cwd(), ${JSON.stringify(root)});
appendFileSync(${JSON.stringify(join(root, 'checks'))}, ${JSON.stringify(`${strapiCheck}\n`)});
${waitForBuild(strapiCheck)}
if (process.env.FAIL_BUILD) {
  setInterval(() => {}, 1_000);
  writeFileSync(${JSON.stringify(heldStrapi)}, '');
}
`,
  );
  for (const path of [strapiTests, 'scripts/booking-review-demo/demo.test.mjs', fixtureCheck]) {
    const cwd = path.startsWith('frontend/') ? join(root, 'frontend') : root;
    await file(
      path,
      `
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
${waitForFiles}
test(${JSON.stringify(path)}, () => {
  assert.equal(process.cwd(), ${JSON.stringify(cwd)});
  if (${JSON.stringify(path.includes('booking-review-demo'))} && process.env.HOLD_INSTALL)
    assert.ok(existsSync('backend/install-complete') && existsSync('frontend/install-complete'));
  appendFileSync(${JSON.stringify(join(root, 'checks'))}, ${JSON.stringify(`${path}\n`)});
  assert.ok(!(${JSON.stringify(path.startsWith('frontend/'))} && process.env.FAIL_FIXTURE));
  assert.ok(!(${JSON.stringify(path.includes('booking-review-demo'))} && process.env.FAIL_DEMO));
});
${waitForBuild(path)}
`,
    );
  }
  await file(
    'bin/pnpm',
    `#!${process.execPath}
const fs = require('node:fs');
const { existsSync } = fs;
${waitForFiles}
const { PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN: upper, pnpm_config_verify_deps_before_run: lower } = process.env;
const args = process.argv.slice(2);
const install = args[0] === '--dir';
const assert = require('node:assert/strict');
if (install) {
  const { join } = require('node:path');
  const directory = args[1];
  assert.ok(['backend', 'frontend'].some((name) =>
    directory === join(${JSON.stringify(root)}, name)));
  assert.deepEqual(args.slice(2), [
    'install', '--frozen-lockfile', '--offline', '--ignore-scripts', '--ignore-pnpmfile',
  ]);
  process.chdir(directory);
}
const cwd = process.cwd();
const command = cwd.split('/').pop() + '/' + (install ? 'install' : args.join(' ').replace(/^run /, ''));
const { spawnSync } = require('node:child_process');
const script = command.split('/').pop();
function invoke(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
if (script === 'ci' && process.env.MOCK_CI === command)
  throw new Error('Recursive ' + command);
if (['frontend/test', 'frontend/test:e2e', 'frontend/ci', 'backend/ci'].includes(command) &&
    process.env.FAIL_STAGE !== command) {
  if (script === 'ci') process.env.MOCK_CI = command;
  invoke('sh', ['-c', JSON.parse(fs.readFileSync('package.json')).scripts[script]]);
}
fs.appendFileSync(${JSON.stringify(join(root, 'checks'))}, command + '\\n');
if (!install && (upper !== 'error' || lower !== 'error')) process.exit(3);
console.log(process.env.FORCE_COLOR === '1' && !process.env.NO_COLOR
  ? '\\x1b[35m' + command + '\\x1b[0m'
  : command);
if (process.env.FAIL_STAGE === command) {
  console.error('mock tool failure details');
  process.exit(7);
}
if (install) {
  if (process.env.HOLD_INSTALL === command) {
    fs.writeFileSync('../install-held', '');
    waitForFiles(['../release-install'], () => fs.writeFileSync('install-complete', ''));
  } else fs.writeFileSync('install-complete', '');
  return;
}
if (process.env.HOLD_INSTALL) assert.ok(existsSync('install-complete'));
if (command === 'backend/build') fs.writeFileSync('build-attempted', '');
if (command === 'backend/test' && !fs.existsSync('build-attempted')) process.exit(4);
if (command === 'backend/test' && process.env.FAIL_LOG) {
  fs.writeSync(1, Buffer.alloc(1024 * 1024));
  setInterval(() => {}, 1_000);
}
if (command === 'frontend/build') {
  fs.writeFileSync('build-attempted', '');
  if (process.env.FAIL_BUILD) {
    waitForFiles([${JSON.stringify(heldStrapi)}], () => {
      console.error('mock build failure details');
      process.exit(7);
    });
    return;
  }
  const finishBuild = () => fs.writeFileSync('built', '');
  if (process.env.CHECK_SCHEDULE)
    waitForFiles(${JSON.stringify([...setupMarkers.values()])}, finishBuild);
  else finishBuild();
} else if (!['backend/build', 'backend/test', 'frontend/format', 'frontend/lint', 'frontend/check'].includes(command) &&
   command !== 'frontend/test:unit') process.exit(4);
if (command === 'frontend/test:unit')
  console.log('unit PWDEBUG=' + process.env.PWDEBUG);
${launchDetachedProcess}
if (command === 'frontend/test:unit' && process.env.LEAK_UNIT_BROWSER) {
  const pidFile = 'unit-browser-pid';
  leaveDetachedProcess(pidFile);
  waitForFiles([pidFile], () => {});
}
`,
    0o755,
  );
  await file(
    'bin/playwright',
    `#!${process.execPath}
require(require('node:path').join(process.cwd(), 'node_modules/@playwright/test/cli.cjs'));
`,
    0o755,
  );
  await file(
    'frontend/e2e/fixtures/adminServer.ts',
    `
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const directory = process.env.PLAYWRIGHT_RUN_DIR;
assert.ok(fs.existsSync('built'));
assert.deepEqual(process.argv.slice(2), ['--prebuilt']);
const alive = path.join(directory, 'fixture-alive');
fs.writeFileSync(alive, '');
process.on('SIGTERM', () => {
  fs.unlinkSync(alive);
  console.log('fixture stopped');
  process.exit(0);
});
process.send(process.env.PLAYWRIGHT_BASE_URL);
setInterval(() => {
  if (process.env.LOSE_FIXTURE && directory.endsWith('/firefox') &&
      fs.existsSync(path.join(directory, 'lose-fixture'))) process.exit(8);
}, 20);
`,
  );
  const fakePlaywright = 'frontend/node_modules/@playwright/test';
  await file(`${fakePlaywright}/package.json`, '{"exports":{"./cli":"./cli.cjs"}}');
  await file(
    `${fakePlaywright}/cli.cjs`,
    `
const fs = require('node:fs');
const path = require('node:path');
const { existsSync } = fs;
${waitForFiles}
const [command, failFast, projectArg, ...extra] = process.argv.slice(2);
const assert = require('node:assert/strict');
assert.equal(command, 'test');
assert.equal(failFast, '--max-failures=1');
assert.deepEqual(extra, []);
if (!projectArg) {
  require('node:assert').equal(process.env.PLAYWRIGHT_RUN_DIR, undefined);
  if (process.env.CHECK_STANDALONE_REPORT)
    require('node:assert').equal(process.env.PLAYWRIGHT_HTML_OUTPUT_DIR, 'custom-html-report');
  const { spawn, spawnSync } = require('node:child_process');
  fs.appendFileSync('../checks', 'frontend/playwright-test\\n');
  if (process.env.FAIL_STANDALONE) {
    console.error('mock tool failure details');
    process.exit(7);
  }
  const result = spawnSync('pnpm', ['run', 'build'], { stdio: 'inherit' });
  if (result.status !== 0 || !process.env.WAIT_FOR_INTERRUPT) process.exit(result.status ?? 1);
  // Only Playwright's SIGINT handler can stop this separately grouped fixture.
  const fixture = spawn(process.execPath, ['-e', \`
    const fs = require('node:fs');
    process.on('SIGTERM', () => {
      fs.writeFileSync('standalone-stopped', '');
      process.exit(0);
    });
    fs.writeFileSync('standalone-pid', String(process.pid));
    // Fixture-directory cleanup ends the mock even when the signal test fails.
    setInterval(() => {
      if (!fs.existsSync('standalone-pid')) process.exit(0);
    }, 20);
    setTimeout(() => process.exit(0), ${mockFailsafe_ms});
  \`], { detached: true, stdio: 'ignore' });
  process.once('SIGINT', () => {
    fixture.once('exit', () => process.exit(130));
    fixture.kill('SIGTERM');
  });
  return;
}
assert.match(projectArg, /^--project=/);
const project = projectArg.slice('--project='.length);
const directory = process.env.PLAYWRIGHT_RUN_DIR;
fs.appendFileSync('../checks', 'playwright/' + project + '\\n');
fs.writeFileSync(path.join(directory, 'project.json'), JSON.stringify({
  project, url: process.env.PLAYWRIGHT_BASE_URL, port: process.env.PLAYWRIGHT_ADMIN_BACKEND_PORT,
  scratch: process.env.TMPDIR,
  transformCache: process.env.PWTEST_CACHE_DIR,
  html: process.env.PLAYWRIGHT_HTML_OUTPUT_DIR || process.env.PLAYWRIGHT_HTML_REPORT,
  open: process.env.PLAYWRIGHT_HTML_OPEN || process.env.PW_TEST_HTML_REPORT_OPEN,
  junit: process.env.PLAYWRIGHT_JUNIT_OUTPUT_FILE,
  junitDir: process.env.PLAYWRIGHT_JUNIT_OUTPUT_DIR,
  junitName: process.env.PLAYWRIGHT_JUNIT_OUTPUT_NAME,
  debug: process.env.PWDEBUG,
}));
${launchDetachedProcess}
const detachedPidFile = path.join(directory, 'detached-pid');
if (process.env.WAIT_FOR_INTERRUPT ||
    (project === 'chromium' && (process.env.FAIL_PROJECT || process.env.LOSE_FIXTURE))) {
  process.on('SIGINT', () => {
    setTimeout(() => {
      require('node:assert').ok(fs.existsSync(path.join(directory, 'fixture-alive')));
      fs.writeFileSync(path.join(directory, 'teardown-finished'), '');
      console.log('playwright interrupted while fixture alive');
      process.exit(130);
    }, 100);
  });
  if (process.env.LOSE_FIXTURE) {
    const descendant = require('node:child_process').spawn(process.execPath, [
      '-e', 'setTimeout(() => process.exit(0), ${mockFailsafe_ms})',
    ], { stdio: 'inherit' });
    descendant.unref();
    fs.writeFileSync(path.join(directory, 'inherited-stdio-pid'), String(descendant.pid));
    leaveDetachedProcess(detachedPidFile);
    waitForFiles([detachedPidFile], () => fs.writeFileSync(path.join(directory, 'ready'), ''));
  } else if (process.env.FAIL_PROJECT) fs.writeFileSync(path.join(directory, 'ready'), '');
  console.log('playwright ready');
  setInterval(() => {}, 1_000);
} else if (process.env.LOSE_FIXTURE && project === 'firefox') {
  leaveDetachedProcess(detachedPidFile);
  process.on('SIGINT', () => console.log('ignoring SIGINT'));
  setInterval(() => {
    if (fs.existsSync(detachedPidFile) && fs.existsSync(path.join(directory, '../chromium/ready')))
      fs.writeFileSync(path.join(directory, 'lose-fixture'), '');
  }, 20);
} else {
  if (project === 'firefox') {
    leaveDetachedProcess(detachedPidFile);
    waitForFiles([detachedPidFile], () => {
      if (process.env.FAIL_PROJECT) {
        waitForFiles([path.join(directory, '../chromium/ready')], () => { process.exitCode = 7; });
      } else if (process.env.CHECK_SCHEDULE) {
        waitForFiles([path.join(directory, '../chromium/project.json')], () => {});
      }
    });
  }
}
`,
  );
  await cp(new URL('./test-full.mjs', import.meta.url), join(root, 'scripts/test-full.mjs'));
  for (const path of ['pre-commit.sh', 'backend/pre-commit.sh', 'frontend/pre-commit.sh'])
    await cp(new URL(`../${path}`, import.meta.url), join(root, path));
  await cp(
    new URL('../frontend/playwright.projects.mjs', import.meta.url),
    join(root, 'frontend/playwright.projects.mjs'),
  );
  const env = {
    ...process.env,
    PATH: `${join(root, 'bin')}:${process.env.PATH}`,
    TMPDIR: root,
    PLAYWRIGHT_HEADED: '',
    PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN: 'install',
    pnpm_config_verify_deps_before_run: 'install',
  };
  delete env.NODE_TEST_CONTEXT;
  delete env.PLAYWRIGHT_WEBKIT;
  return { root, env };
}

async function projectResults(root) {
  const parent = join(root, 'frontend/.full-suite');
  const [run] = await readdir(parent);
  return join(parent, run);
}

async function runFixture(t, settings) {
  const { root, env } = await createFixture(t);
  if (settings.FAIL_LOG) {
    // Redirect only the backend log in this disposable checkout.
    const hook = join(root, 'scripts/broken-log.cjs');
    await writeFile(
      hook,
      `
const fs = require('node:fs');
const create = fs.createWriteStream;
fs.createWriteStream = (path, ...args) => {
  if (!path.endsWith('/backend.log')) return create(path, ...args);
  const stream = create('/dev/full');
  const write = stream.write;
  stream.write = function () {
    // Let the command header through; fail when the child starts writing.
    stream.write = write;
    return true;
  };
  return stream;
};
require('node:module').syncBuiltinESMExports();
`,
    );
    env.NODE_OPTIONS = `--require ${JSON.stringify(hook)}`;
  }
  const completed = exec(join(root, 'pre-commit.sh'), [], {
    cwd: join(root, 'frontend'),
    env: { ...env, ...settings },
    timeout: 25_000,
    killSignal: 'SIGTERM',
  }).catch((error) => error);
  if (settings.HOLD_INSTALL) await releaseInstall(root, ['backend/install', 'frontend/install']);
  const result = await completed;
  return { ...result, root, run: await projectResults(root) };
}

function startUnrelatedProcess(t) {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1_000)'], {
    detached: true,
    stdio: 'ignore',
  });
  t.after(() => child.kill());
  return child;
}

async function assertProcessStopped(pidFile) {
  const pid = Number(await readFile(pidFile, 'utf8'));
  const stat = await readFile(`/proc/${pid}/stat`, 'utf8').catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return '';
  });
  assert.ok(!stat || stat.slice(stat.lastIndexOf(')') + 2).startsWith('Z '));
}

test('PreCommit_HealthySchedule_Expect_EachCheckOnceWithBoundedOverlap', async (t) => {
  // Arrange
  const settings = { CHECK_SCHEDULE: '1', HOLD_INSTALL: 'frontend/install' };
  // Act
  const result = await runFixture(t, settings);
  // Assert
  assert.equal(result.code, undefined, result.stdout + result.stderr);
  const [backendInstall, frontendInstall, ...checks] = await checksRun(result.root);
  assert.equal(backendInstall, 'backend/install');
  assert.equal(frontendInstall, 'frontend/install');
  assert.deepEqual(
    checks.toSorted(),
    [
      'scripts/check-strapi-versions.mjs',
      'scripts/strapi-versions.test.mjs',
      'scripts/booking-review-demo/demo.test.mjs',
      'frontend/e2e/fixtures/adminHttpBackend.check.ts',
      'backend/build',
      'backend/test',
      'frontend/format',
      'frontend/lint',
      'frontend/check',
      'frontend/build',
      'frontend/test:unit',
      ...projectNames.map((name) => `playwright/${name}`),
    ].toSorted(),
  );
  const phases = Object.fromEntries(
    Array.from(
      stripVTControlCharacters(result.stdout).matchAll(
        /^PASS (\S+) \(\d+\.\d+ s; \+(\d+\.\d+) to \+(\d+\.\d+) s\)$/gm,
      ),
      ([, name, start, end]) => [name, { start_s: Number(start), end_s: Number(end) }],
    ),
  );
  const { backend, firefox, chromium } = phases;
  const unit = phases['frontend-unit'];
  const setup = [
    'backend-build',
    'frontend-format',
    'frontend-lint',
    'frontend-check',
    'frontend-build',
    'fixture-check',
    'tooling-strapi',
    'strapi-versions',
  ];
  for (const name of setup) {
    assert.ok(phases['tooling-demo'].end_s <= phases[name].start_s, name);
    assert.ok(phases[name].end_s <= backend.start_s, name);
  }
  for (const name of ['fixture-check', 'tooling-strapi', 'strapi-versions'])
    assert.ok(phases['frontend-format'].end_s <= phases[name].start_s, name);
  for (const [first, second] of [
    ['frontend-format', 'frontend-lint'],
    ['frontend-lint', 'frontend-check'],
    ['frontend-check', 'frontend-build'],
    ['frontend-build', 'frontend-unit'],
  ])
    assert.ok(
      phases[first].end_s <= phases[second].start_s,
      `${first} must finish before ${second}`,
    );
  assert.ok(phases['frontend-format'].start_s < phases['backend-build'].end_s);
  assert.ok(phases['backend-build'].start_s < phases['frontend-format'].end_s);
  assert.ok(backend.end_s <= unit.start_s, 'coverage jobs must not compete');
  assert.ok(chromium.start_s < firefox.end_s, 'the second lane overlaps Firefox');
  assert.deepEqual(
    Array.from(
      stripVTControlCharacters(result.stdout).matchAll(/^START (\S+)$/gm),
      ([, name]) => name,
    ),
    ['firefox', 'chromium', 'chromium-mobile', 'assignment-http', 'webkit'],
  );
  for (const name of projectNames) {
    assert.ok(phases[name].start_s >= unit.end_s, `${name} must not overlap coverage`);
    const active = projectNames.filter(
      (other) =>
        phases[other].start_s <= phases[name].start_s && phases[other].end_s > phases[name].start_s,
    );
    assert.ok(active.length <= 2, `too many active projects: ${active.join(', ')}`);
  }
});

async function checksRun(root) {
  return (await readFile(join(root, 'checks'), 'utf8')).trim().split('\n');
}

async function releaseInstall(root, expected) {
  const deadline_ms = Date.now() + 5_000;
  while (
    !(await readFile(join(root, 'install-held'), 'utf8').then(
      () => true,
      () => false,
    ))
  ) {
    assert.ok(Date.now() < deadline_ms, 'Install never reached the gate');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  try {
    assert.deepEqual(await checksRun(root), expected);
    assert.ok(!(await readdir(join(root, 'frontend')).catch(() => [])).includes('.full-suite'));
    assert.ok(!(await readdir(root)).some((name) => name.startsWith('backend-checks-')));
  } finally {
    await writeFile(join(root, 'release-install'), '');
  }
}

async function mockMacOS(root, env) {
  const platform = join(root, 'platform.cjs');
  await writeFile(
    platform,
    `
Object.defineProperty(process, 'platform', { value: 'darwin' });
const fs = require('node:fs/promises');
const mkdtemp = fs.mkdtemp;
fs.mkdtemp = (prefix, ...args) => {
  if (!prefix.endsWith('/backend-checks-') && !prefix.endsWith('/.full-suite/run-'))
    throw new Error('Unused project scratch');
  return mkdtemp(prefix, ...args);
};
require('node:module').syncBuiltinESMExports();
`,
  );
  env.NODE_OPTIONS = `--require ${JSON.stringify(platform)}`;
}

function finalStatuses(result) {
  return `${result.stdout}\n${result.stderr}`
    .split('\n')
    .filter((line) => /^(GREEN|RED): /.test(stripVTControlCharacters(line)));
}

for (const [name, checks, entry, nonLinux] of [
  ['backend', ['backend/build', 'backend/test'], 'hook', true],
  ['frontend', frontendChecks, 'hook'],
  ['frontend', frontendChecks, 'ci'],
]) {
  test(`PreCommit_${name}${entry}_Expect_ExactScopedChecks${entry === 'hook' ? 'AfterInstall' : 'WithoutInstall'}`, async (t) => {
    // Arrange
    const { root, env } = await createFixture(t);
    await rm(join(root, name === 'frontend' ? 'backend' : 'frontend'), {
      recursive: true,
    });
    if (nonLinux) await mockMacOS(root, env);
    const cwd = join(root, name);
    const invocation = entry === 'ci' ? ['pnpm', ['run', 'ci']] : [join(cwd, 'pre-commit.sh'), []];
    // Act
    const completed = exec(...invocation, {
      cwd: entry === 'ci' ? cwd : root,
      env: {
        ...env,
        HOLD_INSTALL: entry === 'hook' ? `${name}/install` : '',
      },
      timeout: 10_000,
    }).catch((error) => error);
    if (entry === 'hook') await releaseInstall(root, [`${name}/install`]);
    const result = await completed;
    // Assert
    assert.equal(result.code, undefined, result.stdout + result.stderr);
    const observed = await checksRun(root);
    if (entry === 'hook') assert.equal(observed.shift(), `${name}/install`);
    assert.deepEqual(observed.toSorted(), checks.toSorted());
    if (name === 'frontend') {
      const stages = stripVTControlCharacters(result.stdout).match(
        /^(?:START|PASS frontend-unit)\b[^\n]*/gm,
      );
      assert.match(stages[0], /^PASS frontend-unit /);
      assert.equal(stages[1], 'START firefox');
    }
    assert.deepEqual(finalStatuses(result), [
      `\x1b[32mGREEN: ${name} pre-commit checks passed\x1b[0m`,
    ]);
  });
}

for (const [hook, failedInstall, expected] of [
  ['pre-commit.sh', 'backend/install', ['backend/install']],
  ['pre-commit.sh', 'frontend/install', ['backend/install', 'frontend/install']],
  ['backend/pre-commit.sh', 'backend/install', ['backend/install']],
  ['frontend/pre-commit.sh', 'frontend/install', ['frontend/install']],
]) {
  test(`PreCommit_${hook}Fails${failedInstall}_Expect_NoFurtherWork`, async (t) => {
    // Arrange
    const { root, env } = await createFixture(t);
    // Act
    const result = await exec(join(root, hook), [], {
      cwd: root,
      env: { ...env, FAIL_STAGE: failedInstall },
      timeout: 10_000,
    }).catch((error) => error);
    // Assert
    assert.equal(result.code, 7, result.stdout + result.stderr);
    assert.deepEqual(await checksRun(root), expected);
    assert.doesNotMatch(result.stdout, /Full-suite results:/);
  });
}

for (const [entry, fail] of [
  ['workflow', false],
  ['hook', false],
  ['ci', false],
  ['ci', true],
]) {
  test(`PreCommit_${entry}StandalonePlaywrightFailure=${fail}_Expect_OneFixtureBuildOrFailure`, async (t) => {
    // Arrange
    const { root, env } = await createFixture(t);
    const cwd = join(root, 'frontend');
    await rm(join(root, 'backend'), { recursive: true });
    if (entry === 'workflow') await rm(join(root, 'scripts'), { recursive: true });
    else await mockMacOS(root, env);
    const invocation = {
      workflow: ['sh', ['-ec', 'pnpm check; pnpm lint; pnpm test']],
      hook: [join(cwd, 'pre-commit.sh'), []],
      ci: ['pnpm', ['run', 'ci']],
    }[entry];
    // Act
    const result = await exec(...invocation, {
      cwd,
      env: {
        ...env,
        CHECK_STANDALONE_REPORT: '1',
        PLAYWRIGHT_HTML_OUTPUT_DIR: 'custom-html-report',
        ...(entry !== 'workflow' && { PLAYWRIGHT_RUN_DIR: '/inherited/run' }),
        ...(fail && { FAIL_STANDALONE: '1' }),
        ...(entry !== 'hook' && {
          PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN: 'error',
          pnpm_config_verify_deps_before_run: 'error',
        }),
      },
      timeout: 10_000,
    }).catch((error) => error);
    // Assert
    assert.equal(result.code, fail ? 1 : undefined, result.stdout + result.stderr);
    assert.deepEqual(
      finalStatuses(result),
      entry === 'workflow'
        ? []
        : fail
          ? ['\x1b[31mRED: frontend pre-commit checks failed (exit 1)\x1b[0m']
          : ['\x1b[32mGREEN: frontend pre-commit checks passed\x1b[0m'],
    );
    assert.deepEqual(
      await checksRun(root),
      [
        ...(entry === 'hook' ? ['install'] : []),
        ...(entry === 'workflow' ? ['check', 'lint'] : ['format', 'lint', 'check']),
        'test:unit',
        'playwright-test',
        ...(fail ? [] : ['build']),
      ].map((script) => `frontend/${script}`),
    );
    if (fail) {
      const [, logPath] = result.stderr.match(/cat '([^']+\/frontend-e2e\.log)'/) ?? [];
      assert.ok(logPath, result.stderr);
      assert.match(await readFile(logPath, 'utf8'), /mock tool failure details/);
      assert.doesNotMatch(result.stdout + result.stderr, /mock tool failure details/);
    }
  });
}

for (const script of ['build', 'test'])
  test(`PreCommit_FailedBackend${script}_Expect_AnsiFailureAndNoDependentWork`, async (t) => {
    // Arrange
    const { root, env } = await createFixture(t);
    // Act
    const result = await exec(join(root, 'backend/pre-commit.sh'), [], {
      cwd: root,
      env: { ...env, NO_COLOR: '1', FAIL_STAGE: `backend/${script}` },
      timeout: 10_000,
    }).catch((error) => error);
    // Assert
    assert.equal(result.code, 1, result.stdout + result.stderr);
    const stages = result.stdout.split('\n');
    assert.deepEqual(await checksRun(root), [
      'backend/install',
      'backend/build',
      ...(script === 'test' ? ['backend/test'] : []),
    ]);
    const stage = script === 'build' ? 'backend-build' : 'backend';
    for (const prefix of [
      `\x1b[31mFAIL ${stage} `,
      ...(script === 'test' ? ['\x1b[32mPASS backend-build '] : []),
    ])
      assert.ok(stages.some((line) => line.startsWith(prefix) && line.endsWith('\x1b[0m')));
    assert.deepEqual(finalStatuses(result), [
      '\x1b[31mRED: backend pre-commit checks failed (exit 1)\x1b[0m',
    ]);
    assert.doesNotMatch(result.stdout + result.stderr, /mock tool failure details/);
    const [, logPath] = result.stderr.match(new RegExp(`cat '([^']+/${stage}\\.log)'`)) ?? [];
    assert.ok(logPath, result.stderr);
    const { stdout } = await exec('cat', [logPath], { cwd: root });
    assert.ok(stdout.includes(`\x1b[35mbackend/${script}\x1b[0m`));
    assert.match(stdout, /mock tool failure details/);
    assert.match(stdout, /^EXIT: 7$/m);
  });

test('PreCommit_DemoFailure_Expect_NonzeroExitAndNoFurtherChecks', async (t) => {
  // Arrange
  const settings = { FAIL_DEMO: '1' };
  // Act
  const result = await runFixture(t, settings);
  // Assert
  assert.equal(result.code, 1);
  assert.match(stripVTControlCharacters(result.stdout), /^FAIL tooling-demo /m);
  const log = await readFile(join(result.run, 'tooling-demo.log'), 'utf8');
  assert.match(log, /^EXIT: 1$/m);
  assert.deepEqual(await checksRun(result.root), [
    'backend/install',
    'frontend/install',
    'scripts/booking-review-demo/demo.test.mjs',
  ]);
});

for (const fail of [false, true])
  test(`FullSuite_ProjectFailure=${fail}_Expect_${fail ? 'SiblingCancelledAndQueueStopped' : 'IsolatedResults'}`, async (t) => {
    // Arrange
    const unrelated = startUnrelatedProcess(t);
    const settings = {
      FAIL_PROJECT: fail ? '1' : '',
      LEAK_UNIT_BROWSER: '1',
      PLAYWRIGHT_HTML_OUTPUT_DIR: '/inherited/html',
      PLAYWRIGHT_HTML_REPORT: '/inherited/legacy-html',
      PLAYWRIGHT_HTML_OPEN: 'always',
      PW_TEST_HTML_REPORT_OPEN: 'always',
      PLAYWRIGHT_JUNIT_OUTPUT_FILE: '/inherited/junit',
      PLAYWRIGHT_JUNIT_OUTPUT_DIR: '/inherited/junit-dir',
      PLAYWRIGHT_JUNIT_OUTPUT_NAME: 'inherited.xml',
      PWTEST_CACHE_DIR: '/inherited/cache',
      PWDEBUG: '1',
    };
    // Act
    const result = await runFixture(t, settings);
    // Assert
    assert.equal(result.code, fail ? 1 : undefined);
    assert.match(result.stdout, fail ? /FAIL firefox/ : /PASS firefox/);
    if (fail) {
      assert.match(result.stdout, /BLOCKED chromium/);
      assert.deepEqual(
        (await checksRun(result.root))
          .filter((check) => check.startsWith('playwright/'))
          .toSorted(),
        ['playwright/chromium', 'playwright/firefox'],
      );
      assert.match(
        await readFile(join(result.run, 'chromium/suite.log'), 'utf8'),
        /playwright interrupted while fixture alive/,
      );
    }
    if (fail)
      assert.ok(
        result.stderr.includes(
          `cat '${join(result.run, 'firefox/suite.log')}' '${join(result.run, 'firefox/server.log')}'`,
        ),
      );
    const run = result.run;
    assert.match(await readFile(join(run, 'frontend-unit.log'), 'utf8'), /^unit PWDEBUG=0$/m);
    for (const [suite, marker] of [
      ['backend', 'backend/test'],
      ['frontend-build', 'frontend/build'],
      ['frontend-unit', 'frontend/test:unit'],
      ['tooling-strapi', 'scripts/strapi-versions.test.mjs'],
      ['tooling-demo', 'scripts/booking-review-demo/demo.test.mjs'],
      ['fixture-check', 'frontend/e2e/fixtures/adminHttpBackend.check.ts'],
    ]) {
      const log = await readFile(join(run, `${suite}.log`), 'utf8');
      const expectedLine =
        suite.startsWith('tooling-') || suite === 'fixture-check' ? `ok 1 - ${marker}` : marker;
      assert.ok(stripVTControlCharacters(log).split('\n').includes(expectedLine), log);
      assert.match(log, /EXIT: 0/);
    }
    const projects = await Promise.all(
      (fail ? ['firefox', 'chromium'] : projectNames).map(async (project) => {
        const index = projectNames.indexOf(project);
        const directory = join(run, project);
        assert.match(await readFile(join(directory, 'server.log'), 'utf8'), /fixture stopped/);
        const result = JSON.parse(await readFile(join(directory, 'project.json'), 'utf8'));
        assert.equal(result.project, project);
        assert.equal(result.url, `http://127.0.0.1:${4180 + index}`);
        assert.equal(result.port, String(13480 + index));
        assert.equal(result.html, join(directory, 'playwright-report'));
        assert.equal(result.open, 'never');
        assert.equal(result.junit, join(directory, 'playwright-report/junit/results.xml'));
        assert.equal(result.junitDir, undefined);
        assert.equal(result.junitName, undefined);
        assert.equal(result.debug, '0');
        assert.equal(result.transformCache, join(result.scratch, 'transform-cache'));
        return result;
      }),
    );
    assert.equal(
      new Set(projects.map(({ scratch }) => scratch)).size,
      fail ? 2 : projectNames.length,
    );
    assert.match(
      await readFile(join(run, 'firefox/suite.log'), 'utf8'),
      fail ? /EXIT: 7/ : /EXIT: 0/,
    );
    await assertProcessStopped(join(run, 'firefox/detached-pid'));
    await assertProcessStopped(join(result.root, 'frontend/unit-browser-pid'));
    assert.ok(unrelated.kill(0), 'unrelated process still running');
  });

for (const prerequisite of ['BUILD', 'FIXTURE'])
  test(`FullSuite_${prerequisite}Failure_Expect_NoCoverageOrBrowsers`, async (t) => {
    // Arrange
    const settings = { [`FAIL_${prerequisite}`]: '1' };
    // Act
    const result = await runFixture(t, settings);
    // Assert
    assert.equal(result.code, 1);
    assert.match(result.stdout, /PASS tooling-demo/);
    assert.match(
      result.stdout,
      prerequisite === 'BUILD' ? /FAIL frontend-build/ : /FAIL fixture-check/,
    );
    const checks = await checksRun(result.root);
    assert.ok(!checks.some((check) => ['backend/test', 'frontend/test:unit'].includes(check)));
    assert.ok((await readdir(result.run)).every((name) => name.endsWith('.log')));
    if (prerequisite === 'BUILD') {
      assert.match(result.stdout, /BLOCKED strapi-versions/);
      assert.match(
        await readFile(join(result.run, 'strapi-versions.log'), 'utf8'),
        /EXIT: SIGTERM/,
      );
      const buildLog = join(result.run, 'frontend-build.log');
      assert.ok(result.stderr.includes(`frontend-build log: cat '${buildLog}'`));
      const log = await readFile(buildLog, 'utf8');
      assert.match(log, /mock build failure details/);
      assert.match(log, /^EXIT: 7$/m);
      assert.deepEqual(finalStatuses(result), [
        '\x1b[31mRED: repository pre-commit checks failed (exit 1)\x1b[0m',
      ]);
    }
  });

test('FullSuite_LostFixture_Expect_StuckPlaywrightKilledAndSiblingCancelled', async (t) => {
  // Arrange
  const settings = { LOSE_FIXTURE: '1' };
  const unrelated = startUnrelatedProcess(t);
  // Act
  const result = await runFixture(t, settings);
  // Assert
  assert.equal(result.code, 1);
  assert.match(result.stderr, /Fixture server exited during Playwright/);
  assert.match(result.stdout, /FAIL firefox/);
  assert.match(result.stdout, /BLOCKED chromium/);
  assert.deepEqual(
    (await checksRun(result.root)).filter((check) => check.startsWith('playwright/')).toSorted(),
    ['playwright/chromium', 'playwright/firefox'],
  );
  const chromiumLog = await readFile(join(result.run, 'chromium/suite.log'), 'utf8');
  assert.match(chromiumLog, /playwright interrupted while fixture alive/);
  assert.match(chromiumLog, /^EXIT: 130$/m);
  assert.match(await readFile(join(result.run, 'chromium/server.log'), 'utf8'), /fixture stopped/);
  const log = await readFile(join(result.run, 'firefox/suite.log'), 'utf8');
  assert.match(log, /ignoring SIGINT/);
  assert.match(log, /EXIT: SIGKILL/);
  await assertProcessStopped(join(result.run, 'firefox/detached-pid'));
  await assertProcessStopped(join(result.run, 'chromium/inherited-stdio-pid'));
  await assertProcessStopped(join(result.run, 'chromium/detached-pid'));
  assert.ok(unrelated.kill(0), 'unrelated process still running');
});

test('FullSuite_FailedLog_Expect_ReportedFailureWithoutBlockedWriter', async (t) => {
  // Arrange
  const settings = { FAIL_LOG: '1' };
  // Act
  const result = await runFixture(t, settings);
  // Assert
  assert.equal(result.code, 1);
  assert.match(result.stderr, /backend\.log: ENOSPC/);
  assert.match(result.stdout, /FAIL backend/);
  assert.ok(!(await checksRun(result.root)).includes('frontend/test:unit'));
  assert.doesNotMatch(result.stdout, /START /);
});

test('FullSuite_FailedFrontendCoverage_Expect_NoPlaywrightProjects', async (t) => {
  // Arrange
  const settings = { FAIL_STAGE: 'frontend/test:unit' };
  // Act
  const result = await runFixture(t, settings);
  // Assert
  assert.equal(result.code, 1);
  assert.match(result.stdout, /PASS backend /);
  assert.match(result.stdout, /FAIL frontend-unit /);
  assert.doesNotMatch(result.stdout, /START /);
  assert.ok((await readdir(result.run)).every((name) => name.endsWith('.log')));
});

for (const [signal, status] of [
  ['SIGINT', 130],
  ['SIGHUP', 129],
])
  test(
    `FullSuite_${signal}_Expect_PlaywrightTeardownBeforeFixtureShutdown`,
    { timeout: 10_000 },
    async (t) => {
      // Arrange
      const { root, env } = await createFixture(t);
      const child = spawn(join(root, 'pre-commit.sh'), [], {
        cwd: root,
        env: { ...env, WAIT_FOR_INTERRUPT: '1' },
        stdio: 'ignore',
      });
      const completed = once(child, 'close');
      t.after(() => child.kill('SIGINT'));
      // Act
      const deadline_ms = Date.now() + 5_000;
      while (true) {
        const ready = await projectResults(root)
          .then(async (run) =>
            (await readFile(join(run, 'firefox/suite.log'), 'utf8')).includes('playwright ready'),
          )
          .catch(() => false);
        if (ready) break;
        assert.ok(Date.now() < deadline_ms, 'Playwright stub never reached readiness');
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      child.kill(signal);
      // Assert
      assert.deepEqual(await completed, [status, null]);
      const run = await projectResults(root);
      assert.match(
        await readFile(join(run, 'firefox/suite.log'), 'utf8'),
        /playwright interrupted while fixture alive/,
      );
      assert.equal(await readFile(join(run, 'firefox/teardown-finished'), 'utf8'), '');
      assert.match(await readFile(join(run, 'firefox/server.log'), 'utf8'), /fixture stopped/);
    },
  );

test(
  'PreCommit_StandaloneSIGINT_Expect_PlaywrightStopsSeparateFixture',
  { timeout: 10_000 },
  async (t) => {
    // Arrange
    const { root, env } = await createFixture(t);
    const cwd = join(root, 'frontend');
    const pidFile = join(cwd, 'standalone-pid');
    // Use the headed fallback to isolate the cancellation regression from the scratch allocation check.
    const child = spawn(join(cwd, 'pre-commit.sh'), [], {
      cwd,
      env: { ...env, PLAYWRIGHT_HEADED: '1', WAIT_FOR_INTERRUPT: '1' },
      stdio: 'ignore',
    });
    const completed = once(child, 'close');
    t.after(() => child.kill('SIGINT'));
    // Act
    const deadline_ms = Date.now() + 5_000;
    let pid;
    while (!pid) {
      assert.ok(Date.now() < deadline_ms, 'Standalone fixture never reached readiness');
      pid = Number(await readFile(pidFile, 'utf8').catch(() => ''));
      if (!pid) await new Promise((resolve) => setTimeout(resolve, 20));
    }
    child.kill('SIGINT');
    // Assert
    assert.deepEqual(await completed, [130, null]);
    assert.equal(await readFile(join(cwd, 'standalone-stopped'), 'utf8'), '');
    await assertProcessStopped(pidFile);
  },
);

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const backend = join(root, 'backend');
const frontend = join(root, 'frontend');
const node = process.execPath;
const linux = process.platform === 'linux';
const windows = process.platform === 'win32';
const env = {
  ...process.env,
  FORCE_COLOR: '1',
  PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN: 'error',
  pnpm_config_verify_deps_before_run: 'error',
};
delete env.NO_COLOR;
delete env.NODE_DISABLE_COLORS;
const colors = { START: 36, PASS: 32, FAIL: 31, BLOCKED: 33 };
const ownerKey = 'KJG_FULL_SUITE_JOB';
const stopTimeout_ms = 15_000;
const startupTimeout_ms = 60_000;
const reapTimeout_ms = 2_000;
const reapInterval_ms = 25;
const interruptExitCodes = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };
const active = new Set();
let interrupted;
let stopping = false;
let stopTimer;

function signalProcess(pid, signal) {
  try {
    process.kill(pid, signal);
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
}

function signalGroup(child, signal) {
  if (windows) child.kill(signal);
  else if (child.pid) signalProcess(-child.pid, signal);
}

async function reapDetached(marker) {
  const entry = Buffer.from(`\0${ownerKey}=${marker}\0`);
  const deadline_ms = performance.now() + reapTimeout_ms;
  while (true) {
    let found = false;
    for (const pid of readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
      try {
        const dir = join('/proc', pid);
        const environ = readFileSync(join(dir, 'environ'));
        if (!Buffer.concat([Buffer.from('\0'), environ]).includes(entry)) continue;
        const stat = readFileSync(join(dir, 'stat'), 'utf8');
        const [, , group] = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
        // A marked browser group leader can own children that do not retain its environment.
        signalProcess(group === pid ? -Number(pid) : Number(pid), 'SIGKILL');
        found = true;
      } catch (error) {
        if (!['ENOENT', 'ESRCH', 'EACCES', 'EPERM'].includes(error.code)) throw error;
      }
    }
    if (!found) return;
    if (performance.now() >= deadline_ms) throw new Error('Owned processes did not stop');
    await delay(reapInterval_ms);
  }
}

function forceStop(job) {
  signalGroup(job.child, 'SIGKILL');
  if (linux)
    job.reaped ??= reapDetached(job.marker).catch((error) => {
      console.error(`${job.logPath}: ${error.message}`);
      return false;
    });
}

function cancelChecks() {
  if (stopping) return;
  stopping = true;
  for (const job of active) {
    const { child, role } = job;
    if (child.exitCode !== null || child.signalCode !== null) continue;
    job.cancelled = !job.failed;
    // Keep the fixture alive while Playwright stops workers, runs teardown and finishes reports.
    if (role === 'playwright') child.kill('SIGINT');
    else if (!job.playwright) signalGroup(child, 'SIGTERM');
  }
  stopTimer = setTimeout(() => {
    for (const job of active) forceStop(job);
  }, stopTimeout_ms);
}

function interrupt(signal) {
  interrupted ??= signal;
  cancelChecks();
}

function failJob(job) {
  if (job.cancelled) return;
  job.failed = true;
  cancelChecks();
}

function start(logPath, command, args, { cwd, jobEnv = env, role = 'suite' }) {
  const marker = randomUUID();
  const child = spawn(command, args, {
    cwd,
    env: { ...jobEnv, [ownerKey]: marker },
    detached: !windows,
    shell: windows && command === 'pnpm',
    stdio: ['ignore', 'pipe', 'pipe', ...(role === 'server' ? ['ipc'] : [])],
  });
  const job = { child, role, logPath, marker };
  active.add(job);
  const log = createWriteStream(logPath);
  const logged = new Promise((resolve, reject) => {
    log.on('error', (error) => {
      reject(error);
      console.error(`${logPath}: ${error.message}`);
      child.stdout.resume();
      child.stderr.resume();
      failJob(job);
    });
    log.on('finish', resolve);
  });
  log.write(`COMMAND: ${command} ${args.join(' ')}\n`);
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  const exited = new Promise((resolve) => {
    child.once('error', (error) => {
      log.write(`${error.message}\n`);
      failJob(job);
    });
    child.once('exit', (code, signal) => {
      if (code !== 0 || signal || (role === 'server' && !job.stopping)) failJob(job);
      // A crashed worker can leave a detached browser even if the CLI retries and passes.
      if (
        role === 'playwright' ||
        role === 'frontend-unit' ||
        job.cancelled ||
        job.failed ||
        signal
      )
        forceStop(job);
      else signalGroup(child, 'SIGKILL');
    });
    child.once('close', async (code, signal) => {
      const cleanup = await job.reaped;
      active.delete(job);
      log.end(`\nEXIT: ${signal ?? code ?? 'spawn failed'}\n`);
      resolve(cleanup !== false && !signal && code === 0);
    });
  });
  job.done = Promise.allSettled([exited, logged]).then(
    ([exit, output]) => exit.value === true && output.status === 'fulfilled',
  );
  return job;
}

async function checkResult(job) {
  const passed = await job.done;
  return job.cancelled ? null : passed;
}

async function stopServer(job) {
  job.stopping = true;
  if (job.child.exitCode === null && job.child.signalCode === null) job.child.kill('SIGTERM');
  const timer = setTimeout(() => forceStop(job), stopTimeout_ms);
  try {
    return await job.done;
  } finally {
    clearTimeout(timer);
  }
}

async function waitForServer(server, origin) {
  let timer;
  try {
    await Promise.race([
      new Promise((resolve) => {
        server.child.on('message', (message) => {
          if (message === origin) resolve();
        });
      }),
      server.done.then(() => {
        throw new Error('Fixture server exited before readiness');
      }),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Fixture server startup timed out')),
          startupTimeout_ms,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function startPlaywright(logPath, options, jobEnv) {
  const cli = createRequire(join(frontend, 'package.json')).resolve('@playwright/test/cli');
  return start(logPath, node, [cli, 'test', ...options], {
    cwd: frontend,
    jobEnv,
    role: 'playwright',
  });
}

async function runProject(directory, scratch, name, index) {
  await mkdir(directory);
  const projectScratch = join(scratch, name);
  await mkdir(projectScratch);
  if (stopping) return null;
  const origin = `http://127.0.0.1:${4180 + index}`;
  const jobEnv = {
    ...env,
    PWDEBUG: '0',
    TMPDIR: projectScratch,
    PWTEST_CACHE_DIR: join(projectScratch, 'transform-cache'),
    PLAYWRIGHT_BASE_URL: origin,
    PLAYWRIGHT_ADMIN_BACKEND_PORT: String(13480 + index),
    PLAYWRIGHT_RUN_DIR: directory,
    PLAYWRIGHT_HTML_OUTPUT_DIR: join(directory, 'playwright-report'),
    PLAYWRIGHT_HTML_OPEN: 'never',
    PLAYWRIGHT_JUNIT_OUTPUT_FILE: join(directory, 'playwright-report/junit/results.xml'),
    PUBLIC_EXTERNAL_API_BASE_URL: origin,
    PUBLIC_EXTERNAL_API_TOKEN: '',
  };
  for (const key of [
    'PLAYWRIGHT_HTML_REPORT',
    'PW_TEST_HTML_REPORT_OPEN',
    'PLAYWRIGHT_JUNIT_OUTPUT_DIR',
    'PLAYWRIGHT_JUNIT_OUTPUT_NAME',
  ])
    delete jobEnv[key];
  const server = start(
    join(directory, 'server.log'),
    node,
    ['--experimental-strip-types', 'e2e/fixtures/adminServer.ts', '--prebuilt'],
    { cwd: frontend, jobEnv, role: 'server' },
  );
  let passed;
  let stopped;
  try {
    await waitForServer(server, origin);
    if (stopping && !server.failed) return null;
    if (server.failed) throw new Error('Fixture server exited before readiness');
    server.playwright = startPlaywright(
      join(directory, 'suite.log'),
      ['--max-failures=1', `--project=${name}`],
      jobEnv,
    );
    passed = await checkResult(server.playwright);
    if (server.failed) throw new Error('Fixture server exited during Playwright');
  } catch (error) {
    if (server.cancelled) return null;
    failJob(server);
    throw error;
  } finally {
    stopped = await stopServer(server);
  }
  if (passed && server.cancelled) return null;
  if (!stopped && passed) throw new Error('Fixture server shutdown failed');
  return passed;
}

function color(status, message) {
  return `\x1b[${colors[status]}m${message}\x1b[0m`;
}

function catCommand(paths) {
  return `cat ${paths.map((path) => `'${path.replaceAll("'", "'\\''")}'`).join(' ')}`;
}

async function runChecks(scope, reportDir, started_ms) {
  const repository = scope === 'repository';
  const parallelFrontend = scope !== 'backend' && linux && !env.PLAYWRIGHT_HEADED;
  async function record(name, logPaths, run) {
    if (stopping) return null;
    const start_ms = performance.now();
    let passed = false;
    try {
      passed = await run();
    } catch (error) {
      console.error(`${name}: ${error.message}`);
    }
    const status = passed === null ? 'BLOCKED' : passed ? 'PASS' : 'FAIL';
    const end_ms = performance.now();
    console.log(
      color(
        status,
        `${status} ${name} (${((end_ms - start_ms) / 1000).toFixed(3)} s; ` +
          `+${((start_ms - started_ms) / 1000).toFixed(3)} to +${((end_ms - started_ms) / 1000).toFixed(3)} s)`,
      ),
    );
    if (status === 'FAIL') {
      cancelChecks();
      const available = logPaths.filter((path) => existsSync(path));
      console.error(`${name} log: ${catCommand(available.length ? available : logPaths)}`);
    }
    return passed;
  }
  function suite(name, command, args, options) {
    const logPath = join(reportDir, `${name}.log`);
    return record(name, [logPath], () => checkResult(start(logPath, command, args, options)));
  }
  async function prepareFrontend() {
    for (const script of ['lint', 'check']) {
      const passed = await suite(`frontend-${script}`, 'pnpm', ['run', script], {
        cwd: frontend,
      });
      if (!passed) return false;
    }
    if (parallelFrontend)
      return suite('frontend-build', 'pnpm', ['run', 'build'], {
        cwd: frontend,
        jobEnv: { ...env, NODE_ENV: 'production' },
      });
    return true;
  }
  function backendCoverage() {
    return suite('backend', 'pnpm', ['run', 'test'], { cwd: backend });
  }
  function frontendCoverage() {
    return suite('frontend-unit', 'pnpm', ['run', 'test:unit'], {
      cwd: frontend,
      jobEnv: parallelFrontend ? { ...env, PWDEBUG: '0' } : env,
      role: 'frontend-unit',
    });
  }
  if (
    repository &&
    !(await suite('tooling-demo', node, ['--test', 'scripts/booking-review-demo/demo.test.mjs'], {
      cwd: root,
    }))
  )
    return false;
  const backendBuild =
    scope !== 'frontend' && suite('backend-build', 'pnpm', ['run', 'build'], { cwd: backend });
  if (scope === 'backend') {
    if (await backendBuild) await backendCoverage();
    return !stopping;
  }

  // The formatter can rewrite the manifest and fixture sources read by the next phases.
  if (!(await suite('frontend-format', 'pnpm', ['run', 'format'], { cwd: frontend }))) {
    await backendBuild;
    return false;
  }
  if (!parallelFrontend) {
    // Standalone Playwright's fixture checks itself and builds the frontend.
    if ((await prepareFrontend()) && (await frontendCoverage())) {
      const logPath = join(reportDir, 'frontend-e2e.log');
      const jobEnv = { ...env };
      delete jobEnv.PLAYWRIGHT_RUN_DIR;
      await record('frontend-e2e', [logPath], () =>
        checkResult(startPlaywright(logPath, ['--max-failures=1'], jobEnv)),
      );
    }
    return !stopping;
  }

  const setup = [
    prepareFrontend(),
    suite(
      'fixture-check',
      node,
      ['--experimental-strip-types', '--test', 'e2e/fixtures/adminHttpBackend.check.ts'],
      { cwd: frontend },
    ),
  ];
  if (repository)
    setup.push(
      suite('tooling-strapi', node, ['--test', 'scripts/strapi-versions.test.mjs'], { cwd: root }),
      suite('strapi-versions', node, ['scripts/check-strapi-versions.mjs'], {
        cwd: root,
      }),
      backendBuild,
    );
  await Promise.all(setup);
  if (stopping) return false;

  const { projectDevices } = await import('../frontend/playwright.projects.mjs');
  const projects = Object.keys(projectDevices);
  const scratch = await mkdtemp(join(tmpdir(), 'full-suite-'));
  const coverage = repository
    ? backendCoverage().then((passed) => passed && frontendCoverage())
    : frontendCoverage();
  // Both lanes draw from the same queue; the second lane cannot compete with coverage.
  const pending = [
    ...projects.filter((name) => name === 'firefox'),
    ...projects.filter((name) => name !== 'firefox'),
  ].values();
  async function runProjectLane() {
    for (const name of pending) {
      if (stopping) break;
      const directory = join(reportDir, name);
      await record(name, [join(directory, 'suite.log'), join(directory, 'server.log')], () => {
        console.log(color('START', `START ${name}`));
        return runProject(directory, scratch, name, projects.indexOf(name));
      });
    }
  }
  try {
    await Promise.all([runProjectLane(), coverage.then(runProjectLane)]);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
  return !stopping;
}

async function main(scope, args) {
  const started_ms = performance.now();
  let passed = false;
  for (const signal of Object.keys(interruptExitCodes)) process.on(signal, interrupt);
  try {
    if (
      args.length ||
      !['repository', 'frontend', 'backend'].includes(scope) ||
      (scope === 'repository' && (!linux || env.PLAYWRIGHT_HEADED))
    )
      throw new Error(
        'Use ./pre-commit.sh without arguments on Linux for repository checks, or use a package hook.',
      );
    const reportRoot = scope === 'backend' ? tmpdir() : join(frontend, '.full-suite');
    await mkdir(reportRoot, { recursive: true });
    const reportDir = await mkdtemp(
      join(reportRoot, scope === 'backend' ? 'backend-checks-' : 'run-'),
    );
    console.log(`Full-suite results: ${reportDir}`);
    passed = await runChecks(scope, reportDir, started_ms);
  } catch (error) {
    console.error(error.message);
  } finally {
    clearTimeout(stopTimer);
    for (const signal of Object.keys(interruptExitCodes)) process.off(signal, interrupt);
  }
  console.log(`Elapsed: ${((performance.now() - started_ms) / 1000).toFixed(1)} s`);
  process.exitCode = interrupted ? interruptExitCodes[interrupted] : Number(!passed);
  if (process.exitCode)
    console.error(
      color('FAIL', `RED: ${scope} pre-commit checks failed (exit ${process.exitCode})`),
    );
  else console.log(color('PASS', `GREEN: ${scope} pre-commit checks passed`));
}

const [scope, ...args] = process.argv.slice(2);
await main(scope, args);

import { mkdir, readdir, copyFile, symlink, realpath, lstat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join, dirname } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

const excludedNames = new Set([
  'node_modules',
  '.data',
  '.git',
  '.reviews',
  'uploads',
  'dist',
  'build',
  '.svelte-kit',
  '.cache',
  '.tmp',
  '.vite',
  'coverage',
]);

/** @returns {Promise<void>} */
export async function copySources(source, target) {
  await mkdir(target, { recursive: true });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (
      excludedNames.has(entry.name) ||
      entry.name.startsWith('.env') ||
      /\.(sqlite|sqlite3|db|log|tsbuildinfo)([.-]|$)/.test(entry.name)
    )
      continue;
    if (entry.isSymbolicLink())
      throw new Error(`Source symbolic link rejected: ${join(source, entry.name)}`);
    if (entry.isDirectory()) await copySources(join(source, entry.name), join(target, entry.name));
    else if (entry.isFile()) await copyFile(join(source, entry.name), join(target, entry.name));
  }
}

/** @returns {Promise<string>} */
export async function createRun(repository) {
  const root = join(await realpath(repository), '.reviews', 'booking-runs');
  for (const directory of [dirname(root), root]) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    if ((await lstat(directory)).isSymbolicLink())
      throw new Error(`Runtime parent must not be a symbolic link: ${directory}`);
  }
  // Strapi normalizes provider module paths to lowercase.
  const run = join(root, `run-${randomUUID()}`);
  await mkdir(run, { mode: 0o700 });
  for (const name of ['home', 'tmp', 'logs', 'captures'])
    await mkdir(join(run, name), { mode: 0o700 });
  return run;
}

/** @returns {object} */
export function childEnvironment(run, explicit) {
  return {
    PATH: dirname(process.execPath),
    HOME: join(run, 'home'),
    TMPDIR: join(run, 'tmp'),
    XDG_CONFIG_HOME: join(run, 'home', '.config'),
    XDG_CACHE_HOME: join(run, 'home', '.cache'),
    ENV_PATH: join(run, 'absent.env'),
    STRAPI_TELEMETRY_DISABLED: 'true',
    STRAPI_DISABLE_EE: 'true',
    DO_NOT_TRACK: '1',
    // Installed Nix browser/native dependencies need these read-only runtime paths.
    ...Object.fromEntries(
      ['LD_LIBRARY_PATH', 'XDG_DATA_DIRS']
        .filter((name) => process.env[name])
        .map((name) => [name, process.env[name]]),
    ),
    ...explicit,
  };
}

/** @returns {Promise<void>} */
export async function linkDependencies(source, target, sharedDirectory) {
  const installed = join(source, 'node_modules');
  const local = join(target, 'node_modules');
  await mkdir(local);
  for (const entry of await readdir(installed, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    if (entry.name.startsWith('@')) {
      await mkdir(join(local, entry.name));
      for (const name of await readdir(join(installed, entry.name))) {
        const destination =
          entry.name === '@kjg' && name === 'booking-completion'
            ? sharedDirectory
            : await realpath(join(installed, entry.name, name));
        await symlink(destination, join(local, entry.name, name), 'dir');
      }
    } else
      await symlink(await realpath(join(installed, entry.name)), join(local, entry.name), 'dir');
  }
  // Tool caches are local directories, never links to the source installation.
  for (const name of ['.vite', '.cache', '.vite-temp']) await mkdir(join(local, name));
}

/** @returns {Promise<void>} */
export async function assertPortsFree(host, ports) {
  for (const port of ports) {
    const server = createServer();
    try {
      server.listen(port, host);
      await once(server, 'listening');
    } catch {
      throw new Error(
        `Port ${host}:${port} occupied or unavailable. Choose unused --frontend-port, --backend-port, --mailbox-port; no existing process was reused or stopped.`,
      );
    } finally {
      if (server.listening) await new Promise((done) => server.close(done));
    }
  }
}

/** @returns {Promise<void>} */
export async function stopChildren(children) {
  const owned = children.filter((child) => child.pid);
  const active = owned.filter((child) => child.exitCode === null && child.signalCode === null);
  const shutdownTimeout_ms = 5000;
  for (const child of owned) {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  }
  await Promise.all(
    owned.map(async (child) => {
      if (active.includes(child))
        await Promise.race([once(child, 'exit'), delay(shutdownTimeout_ms)]);
      // The group may outlive its leader (for example a build worker).
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch (error) {
        if (error.code !== 'ESRCH') throw error;
      }
    }),
  );
}

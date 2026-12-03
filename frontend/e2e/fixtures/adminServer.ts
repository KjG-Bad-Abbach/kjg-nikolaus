import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import {
  ADMIN_BACKEND_PORT,
  createAdminScenario,
  startAdminHttpBackend,
} from './adminHttpBackend.ts';

const frontend = new URL(process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:4173');
const prebuilt = process.argv.includes('--prebuilt');
assert.equal(frontend.hostname, '127.0.0.1');
assert.equal(frontend.protocol, 'http:');
assert.equal(frontend.pathname, '/');
assert.ok(frontend.port);

// Binding completes before runtime server config can be imported.
const backend = await startAdminHttpBackend(createAdminScenario(), ADMIN_BACKEND_PORT);
const env = { ...process.env, INTERNAL_API_BASE_URL: backend.baseUrl };
let child: ChildProcess | undefined;
let stopping = false;

async function stop(signal: NodeJS.Signals): Promise<void> {
  if (stopping) return;
  stopping = true;
  child?.kill(signal);
  await backend.close();
}

process.once('SIGTERM', () => void stop('SIGTERM'));
process.once('SIGINT', () => void stop('SIGINT'));

function run(
  command: string,
  args: string[],
  nodeEnv: 'production' | 'development',
): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    child = spawn(command, args, {
      env: {
        ...env,
        NODE_ENV: nodeEnv,
        HOST: frontend.hostname,
        PORT: frontend.port,
        EXTERNAL_FRONTEND_URL: frontend.origin,
      },
      stdio: ['inherit', 'pipe', 'pipe'],
    });
    let startupOutput: string | undefined = prebuilt && process.send ? '' : undefined;
    for (const [source, target] of [
      [child.stdout, process.stdout],
      [child.stderr, process.stderr],
    ] as const) {
      source!.on('data', (chunk: Buffer) => {
        target.write(chunk);
        if (nodeEnv === 'development') backend.recordOutput(chunk.toString());
        if (startupOutput !== undefined) {
          startupOutput += chunk.toString();
          if (startupOutput.includes(`Listening on ${frontend.origin}`)) {
            process.send!(frontend.origin);
            startupOutput = undefined;
          }
        }
      });
    }
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve(signal ? 1 : (code ?? 1)));
  });
}

try {
  const buildExit = prebuilt ? 0 : await run('pnpm', ['build'], 'production');
  process.exitCode = buildExit;
  if (buildExit === 0 && !stopping) {
    // Built assets remain production output; loopback HTTP uses development cookie policy.
    process.exitCode = await run('sh', ['docker-startup.sh'], 'development');
  }
} finally {
  await stop('SIGTERM');
}

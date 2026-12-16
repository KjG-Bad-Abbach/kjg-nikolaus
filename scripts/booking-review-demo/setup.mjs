import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { copySources, linkDependencies } from './runtime.mjs';

/** @returns {Promise<void>} */
export async function prepareSnapshot(repository, run, options) {
  // Keep this CommonJS package beneath node_modules so Vite applies its native CJS transform.
  const shared = join(run, 'shared', 'node_modules', '@kjg', 'booking-completion');
  await copySources(join(repository, 'shared/booking-completion'), shared);
  for (const name of ['frontend', 'backend']) {
    const original = join(repository, name);
    const target = join(run, name);
    await mkdir(target);
    const files =
      name === 'frontend'
        ? ['package.json', 'tsconfig.json', 'vite.config.ts', 'svelte.config.js']
        : ['package.json', 'tsconfig.json'];
    for (const filename of files) await copyFile(join(original, filename), join(target, filename));
    for (const directory of name === 'frontend' ? ['src', 'static'] : ['src', 'config', 'types'])
      await copySources(join(original, directory), join(target, directory));
    await linkDependencies(original, target, shared);
  }
  const backend = join(run, 'backend');
  await mkdir(join(backend, 'public/uploads'), { recursive: true });
  const packageFile = join(backend, 'package.json');
  const manifest = JSON.parse(await readFile(packageFile, 'utf8'));
  manifest.strapi = { telemetryDisabled: true };
  await writeFile(packageFile, JSON.stringify(manifest));
  const tsconfigFile = join(backend, 'tsconfig.json');
  // Keep the project's compiler settings; only narrow its source set to runtime files.
  const require = createRequire(join(backend, 'package.json'));
  const ts = require('typescript');
  const parsed = ts.parseConfigFileTextToJson(tsconfigFile, await readFile(tsconfigFile, 'utf8'));
  if (parsed.error) throw new Error('Cannot parse copied backend tsconfig');
  const tsconfig = {
    ...parsed.config,
    include: ['src/**/*.ts', 'src/**/*.json', 'config/**/*.ts', 'types/**/*.d.ts'],
    exclude: [...parsed.config.exclude, '**/*.spec.*'],
  };
  await writeFile(tsconfigFile, JSON.stringify(tsconfig));
  const secret = () => randomBytes(32).toString('hex');
  const provider = join(run, 'capture-provider.cjs');
  await writeFile(
    provider,
    `module.exports = { init: () => ({ send: async message => {
    const { captureMail } = await import(${JSON.stringify(new URL('./mail.mjs', import.meta.url).href)});
    await captureMail(${JSON.stringify(run)}, message);
  } }) };\n`,
  );
  const configurations = {
    database: {
      connection: {
        client: 'sqlite',
        connection: { filename: join(run, 'bookings.sqlite') },
        useNullAsDefault: true,
      },
    },
    server: {
      host: options.host,
      port: options.backendPort,
      app: { keys: [secret(), secret()] },
      cron: { enabled: false },
      transfer: { remote: { enabled: false } },
      logger: { updates: { enabled: false }, startup: { enabled: false } },
    },
    admin: {
      auth: { secret: secret() },
      apiToken: { salt: secret() },
      transfer: { token: { salt: secret() } },
      secrets: { encryptionKey: secret() },
      autoOpen: false,
      flags: { nps: false, promoteEE: false },
    },
  };
  for (const [name, value] of Object.entries(configurations))
    await writeFile(
      join(backend, 'config', `${name}.ts`),
      `export default ${JSON.stringify(value)};\n`,
    );
  // Compose the actual project plugin configuration; provisioning remains the permission owner.
  await copyFile(
    join(backend, 'config/plugins.ts'),
    join(backend, 'config/review-project-plugins.ts'),
  );
  await writeFile(
    join(backend, 'config/plugins.ts'),
    `import projectPlugins from './review-project-plugins';
export default (context) => {
  const plugins = projectPlugins(context);
  return { ...plugins, cloud: { enabled: false }, graphql: { enabled: false },
    'users-permissions': { ...plugins['users-permissions'], enabled: true,
      config: { ...plugins['users-permissions'].config, jwtSecret: ${JSON.stringify(secret())} } },
    email: { config: { provider: ${JSON.stringify(provider)}, settings: {
      defaultFrom: 'synthetic-review@example.invalid', defaultReplyTo: 'synthetic-review@example.invalid'
    } } }
  };
};\n`,
  );
  const runtimeOptions = { ...options };
  delete runtimeOptions.accounts;
  await writeFile(join(run, 'options.json'), JSON.stringify(runtimeOptions), { mode: 0o600 });
}

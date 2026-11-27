import { createRequire } from 'node:module';
import { readFile, writeFile, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { seed } from './seed.mjs';

const run = process.argv[2];
const options = JSON.parse(await readFile(join(run, 'options.json'), 'utf8'));
const { accounts } = JSON.parse(await readFile(join(run, 'manifest.json'), 'utf8'));
const directory = join(run, 'backend');
const require = createRequire(join(directory, 'package.json'));
const { compileStrapi, createStrapi } = require('@strapi/strapi');
const context = await compileStrapi({ appDir: directory });
// Native TypeScript compilation copies schemas, but not the CSS used by email rendering.
for (const type of ['booking', 'booking-confirmation'])
  await copyFile(
    join(directory, 'src/api', type, 'services/mail.css'),
    join(context.distDir, 'src/api', type, 'services/mail.css'),
  );
const app = createStrapi({ ...context, serveAdminPanel: false });
await app.load();
const bookings = await seed(app, { ...options, accounts });
await app.listen();
await writeFile(join(run, 'backend-ready.json'), JSON.stringify({ bookings }), { mode: 0o600 });
let stopping = false;
/** @returns {Promise<void>} */
async function stop() {
  if (stopping) return;
  stopping = true;
  await app.destroy();
  process.exit(0);
}
process.once('SIGTERM', () => void stop());
process.once('SIGINT', () => void stop());

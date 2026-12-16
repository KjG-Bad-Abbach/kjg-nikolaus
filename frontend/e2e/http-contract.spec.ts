import { expect, test as base, type Page } from '@playwright/test';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  ADMIN_CREDENTIALS,
  createAdminScenario,
  startAdminHttpBackend,
} from './fixtures/adminHttpBackend';
import {
  bookingDetails,
  HTTP_BOOKING_ID,
  HTTP_BOOKING_NUMERIC_ID,
  HTTP_TOKEN,
  startHttpBackend,
  type HttpBackend,
} from './fixtures/httpBackend';
import { createBaseScenario, createResumeScenario } from './fixtures/scenarioFactory';
import type { BookingScenario } from './fixtures/types';
import { freezeDate } from './fixtures/visual';
import { WizardPage } from './pages/wizardPage';

// In the full run, keep runtime processes in the owning Playwright process group.
const detached = !process.env.PLAYWRIGHT_RUN_DIR;

async function reserveFrontendOrigin(): Promise<URL> {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return origin;
}

async function startFrontendRuntime(
  frontend: URL,
  start: (directory: string) => Promise<ChildProcessWithoutNullStreams>,
): Promise<{ directory: string; close: () => Promise<void> }> {
  const scratchDirectory = join(tmpdir(), 'opencode');
  await mkdir(scratchDirectory, { recursive: true });
  const directory = await mkdtemp(join(scratchDirectory, 'frontend-artifact-'));
  let child: ChildProcessWithoutNullStreams | undefined;
  let output = '';
  async function close(): Promise<void> {
    try {
      if (child?.pid && child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'close');
        if (detached) process.kill(-child.pid, 'SIGTERM');
        else child.kill('SIGTERM');
        await exited;
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
  try {
    const runtime = await start(directory);
    child = runtime;
    await new Promise<void>((resolve, reject) => {
      const startupTimeout_ms = 10_000;
      const timeout = setTimeout(
        () => reject(new Error(`Frontend startup timed out: ${output}`)),
        startupTimeout_ms,
      );
      const fail = (error: Error): void => {
        clearTimeout(timeout);
        reject(error);
      };
      runtime.once('error', fail);
      runtime.once('exit', () => fail(new Error(`Frontend exited before listening: ${output}`)));
      for (const source of [runtime.stdout, runtime.stderr]) {
        source.on('data', (chunk: Buffer) => {
          output += chunk.toString();
          if (output.includes(frontend.origin)) {
            clearTimeout(timeout);
            resolve();
          }
        });
      }
    });
    return { directory, close };
  } catch (error) {
    await close();
    throw error;
  }
}

async function startNodeArtifact(
  frontend: URL,
  privateApiOrigin: string,
  publicConfig: { externalApiBaseUrl: string; externalApiToken: string },
): Promise<{ directory: string; close: () => Promise<void> }> {
  return startFrontendRuntime(frontend, async (directory) => {
    for (const path of ['build', 'package.json', 'docker-startup.sh']) {
      await cp(path, join(directory, path), { recursive: true });
    }
    const shutdownTimeout_s = 1;
    return spawn('sh', ['docker-startup.sh'], {
      cwd: directory,
      detached,
      env: {
        PATH: process.env.PATH,
        KJG_FULL_SUITE_JOB: process.env.KJG_FULL_SUITE_JOB,
        NODE_ENV: 'production',
        HOST: frontend.hostname,
        PORT: frontend.port,
        EXTERNAL_FRONTEND_URL: frontend.origin,
        SHUTDOWN_TIMEOUT: String(shutdownTimeout_s),
        INTERNAL_API_BASE_URL: privateApiOrigin,
        PUBLIC_EXTERNAL_API_BASE_URL: publicConfig.externalApiBaseUrl,
        PUBLIC_EXTERNAL_API_TOKEN: publicConfig.externalApiToken,
        JWT_SECRET: 'private-artifact-jwt-secret',
        SERVER_ONLY_TOKEN: 'private-artifact-server-token',
      },
      stdio: 'pipe',
    });
  });
}

async function startViteDevelopment(
  frontend: URL,
  privateApiOrigin: string,
  publicConfig: { externalApiBaseUrl: string; externalApiToken: string },
): Promise<{ directory: string; close: () => Promise<void> }> {
  return startFrontendRuntime(frontend, async (directory) => {
    for (const path of [
      'src',
      'static',
      'package.json',
      'svelte.config.js',
      'vite.config.ts',
      'tsconfig.json',
    ]) {
      await cp(path, join(directory, path), { recursive: true });
    }
    const installedModules = resolve('node_modules');
    const fixtureModules = join(directory, 'node_modules');
    await mkdir(fixtureModules);
    // Keep Vite's optimizer and config-loader caches in the disposable checkout.
    for (const name of await readdir(installedModules)) {
      if (!name.startsWith('.'))
        await symlink(join(installedModules, name), join(fixtureModules, name));
    }
    await writeFile(
      join(directory, '.env.local'),
      [
        `EXTERNAL_FRONTEND_URL=${frontend.origin}`,
        `PUBLIC_EXTERNAL_API_BASE_URL=${publicConfig.externalApiBaseUrl}`,
        `PUBLIC_EXTERNAL_API_TOKEN=${publicConfig.externalApiToken}`,
        `INTERNAL_API_BASE_URL=${privateApiOrigin}`,
      ].join('\n'),
    );
    const vite = join(
      createRequire(import.meta.url).resolve('vite/package.json'),
      '../bin/vite.js',
    );
    return spawn(
      process.execPath,
      [vite, '--host', frontend.hostname, '--port', frontend.port, '--strictPort'],
      {
        cwd: directory,
        detached,
        env: {
          PATH: process.env.PATH,
          KJG_FULL_SUITE_JOB: process.env.KJG_FULL_SUITE_JOB,
          NODE_ENV: 'development',
        },
        stdio: 'pipe',
      },
    );
  });
}

async function expectNoPrivateAssets(directory: string, privateValues: string[]): Promise<void> {
  expect((await readdir(directory)).sort()).toEqual(['build', 'docker-startup.sh', 'package.json']);
  const clientDirectory = join(directory, 'build/client');
  for (const path of await readdir(clientDirectory, { recursive: true })) {
    const file = join(clientDirectory, path);
    if (!(await stat(file)).isFile()) continue;
    const contents = await readFile(file);
    for (const value of privateValues)
      expect(contents.includes(Buffer.from(value)), path).toBe(false);
  }
}

const test = base.extend<{
  httpBackend: (
    scenario: BookingScenario,
    externalApiToken: string,
  ) => Promise<HttpBackend & { frontendOrigin: string }>;
}>({
  httpBackend: async ({ page }, use, testInfo) => {
    const servers: HttpBackend[] = [];
    const runtimes: Awaited<ReturnType<typeof startNodeArtifact>>[] = [];
    try {
      await use(async (scenario, externalApiToken) => {
        const frontend = await reserveFrontendOrigin();
        const backend = await startHttpBackend(scenario, frontend.origin);
        servers.push(backend);
        runtimes.push(
          await startNodeArtifact(frontend, backend.baseUrl, {
            externalApiBaseUrl: backend.baseUrl,
            externalApiToken,
          }),
        );
        await freezeDate(page);
        page.on('dialog', (dialog) => dialog.accept());
        return Object.assign(backend, { frontendOrigin: frontend.origin });
      });
    } finally {
      for (const runtime of runtimes) await runtime.close();
      for (const backend of servers) {
        await backend.close();
        await testInfo.attach('http-contract-requests', {
          body: JSON.stringify(backend.requests, null, 2),
          contentType: 'application/json',
        });
        expect(backend.violations, 'Unexpected HTTP traffic').toEqual([]);
      }
    }
  },
});

async function fillContact(wizard: WizardPage): Promise<void> {
  const contact = bookingDetails.contact_person;
  await wizard.startWizard();
  await wizard.contactStep().fill({
    firstName: contact.first_name,
    lastName: contact.last_name,
    email: contact.email,
    phone: contact.phone_number,
  });
}

async function expectNativeTransport(page: Page, backend: HttpBackend): Promise<void> {
  expect(await page.evaluate(() => '__bookingTestApi' in window)).toBe(false);
  expect(await page.evaluate(() => 'API_BASE_URL' in window || 'API_TOKEN' in window)).toBe(false);
  expect(new URL(page.url()).origin).not.toBe(backend.baseUrl);
  expect(backend.requests.filter((request) => request.method === 'OPTIONS').length).toBeGreaterThan(
    0,
  );
  expect(backend.violations).toEqual([]);
}

test('persists a complete booking through cross-origin HTTP and a supplied booking link', async ({
  page,
  httpBackend,
}) => {
  // Arrange
  const scenario = createBaseScenario();
  const backend = await httpBackend(scenario, HTTP_TOKEN);
  const wizard = new WizardPage(page);
  const slotIds = scenario.timeSlots
    .slice(0, scenario.config.max_time_slots)
    .map((slot) => slot.documentId);

  // Act
  await page.goto(backend.frontendOrigin);
  await fillContact(wizard);
  await wizard.contactStep().submit();

  // Assert
  await wizard.contactStep().expectVerificationViewVisible();
  expect(backend.state.bookings[0].documentId).toBe(HTTP_BOOKING_ID);
  expect(HTTP_BOOKING_ID).not.toBe(String(HTTP_BOOKING_NUMERIC_ID));
  expect(backend.requests.find((request) => request.method === 'POST')?.body).toEqual({
    data: { contact_person: bookingDetails.contact_person },
  });
  await wizard.contactStep().resendVerification();
  await expect.poll(() => backend.verificationLinks).toHaveLength(1);
  expect(backend.verificationLinks[0]).toBe(`${new URL(page.url()).origin}/?id=${HTTP_BOOKING_ID}`);
  await page.goto(backend.verificationLinks[0]);
  await expect(page.getByTestId('qa-address-form')).toBeVisible();
  await wizard.addressStep().fill({
    street: bookingDetails.location.street,
    houseNumber: bookingDetails.location.house_number,
    zipCode: bookingDetails.location.zip_code,
    place: bookingDetails.location.place,
    presentLocation: bookingDetails.present_location,
  });
  await wizard.addressStep().submit();
  await expect(page.getByTestId('qa-time-slot-form')).toBeVisible();
  for (const slot of scenario.timeSlots) {
    await expect(page.getByTestId(`qa-time-slot-${slot.documentId}`)).toBeVisible();
  }
  for (const documentId of slotIds) await wizard.timeSlotStep().toggleSlot(documentId);
  await wizard.timeSlotStep().submit();
  await expect(page.getByTestId('qa-children-form')).toBeVisible();
  await wizard.childrenStep().addChild();
  const child = bookingDetails.children[0];
  await wizard.childrenStep().fillChild({
    index: 0,
    name: child.name,
    identification: child.identification_trait,
    speech: child.speech,
  });
  await wizard.childrenStep().fillNotes(bookingDetails.additional_notes);
  await wizard.childrenStep().submit();
  await wizard.summaryPage().expectAllComplete();
  await page.reload();
  await wizard.summaryPage().expectAllComplete();
  await expect(page.getByTestId('qa-step-panel-summary')).toBeVisible();

  const summary = page.getByTestId('qa-view-steps');
  for (const value of [
    bookingDetails.contact_person.email,
    bookingDetails.location.street,
    bookingDetails.present_location,
    child.name,
    child.identification_trait!,
    child.speech!,
    bookingDetails.additional_notes,
  ])
    await expect(summary).toContainText(value);
  expect(backend.state.bookings[0]).toEqual({
    ...bookingDetails,
    documentId: HTTP_BOOKING_ID,
    time_slots: slotIds,
    email_resend_count: 1,
  });
  expect(
    backend.requests.filter((request) => request.method === 'PUT').map((request) => request.body),
  ).toEqual([
    {
      data: {
        location: bookingDetails.location,
        present_location: bookingDetails.present_location,
      },
    },
    { data: { time_slots: slotIds } },
    {
      data: {
        children: bookingDetails.children,
        additional_notes: bookingDetails.additional_notes,
      },
    },
  ]);
  await wizard.jumpToStep('time-slot');
  for (const documentId of slotIds) await wizard.timeSlotStep().expectSelected(documentId);
  const inventoryRequests = backend.requests.filter(
    (request) => request.method === 'GET' && request.path === '/api/time-slots',
  );
  expect(inventoryRequests.length).toBeGreaterThan(0);
  for (const request of inventoryRequests) expect(request.query).not.toContain('filters');
  await expectNativeTransport(page, backend);
});

test('renders every repeated-path validation message in response order', async ({
  page,
  httpBackend,
}) => {
  // Arrange
  const scenario = createResumeScenario();
  const zipMessages = ['must be at least 5 characters', 'must contain only digits'];
  scenario.failures = [
    {
      stage: 'address-save',
      error: {
        message: 'Validation failed',
        status: { code: 400, text: 'Bad Request' },
        body: {
          error: {
            details: {
              errors: [
                { path: ['location', 'zip_code'], message: zipMessages[0] },
                { path: ['location', 'street'], message: 'Invalid street' },
                { path: ['location', 'zip_code'], message: zipMessages[1] },
              ],
            },
          },
        },
      },
    },
  ];
  const backend = await httpBackend(scenario, HTTP_TOKEN);
  const wizard = new WizardPage(page);
  // Act
  await page.goto(`${backend.frontendOrigin}/?id=${scenario.bookings[0].documentId}`);
  await expect(page.getByTestId('qa-view-steps')).toBeVisible();
  await wizard.jumpToStep('address');
  await wizard.addressStep().submit();
  await wizard.errorModal().expectVisible();
  await wizard.errorModal().dismiss();
  // Assert
  const zipErrors = page.getByTestId('qa-address-zip').locator('..').locator('div');
  await expect(zipErrors).toHaveText(zipMessages);
  await expect(zipErrors.nth(0)).toBeVisible();
  await expect(zipErrors.nth(1)).toBeVisible();
  await expect(page.getByTestId('qa-address-street').locator('..').locator('div')).toHaveText(
    'Invalid street',
  );
  await expectNativeTransport(page, backend);
});

for (const stage of ['config', 'contact-save', 'send-verification'] as const) {
  test(`recovers from a rejected ${stage} HTTP request without losing its view`, async ({
    page,
    httpBackend,
  }) => {
    // Arrange
    const scenario = createBaseScenario();
    scenario.failures = [
      {
        stage,
        once: true,
        error: {
          message: 'Contract request rejected',
          status: { code: 503, text: 'Service Unavailable' },
          body: {
            error: { name: 'ServiceUnavailableError', message: 'Contract request rejected' },
          },
        },
      },
    ];
    scenario.config.api_token = HTTP_TOKEN;
    const backend = await httpBackend(scenario, stage === 'config' ? '' : HTTP_TOKEN);
    const wizard = new WizardPage(page);

    // Act
    await page.goto(backend.frontendOrigin);
    if (stage !== 'config') {
      await fillContact(wizard);
      await wizard.contactStep().submit();
      if (stage === 'send-verification') {
        await wizard.contactStep().expectVerificationViewVisible();
        await wizard.contactStep().resendVerification();
      }
    }

    // Assert
    await wizard.errorModal().expectVisible();
    expect(backend.requests.filter((request) => request.status === 503)).toHaveLength(1);
    if (stage === 'config') {
      await wizard.errorModal().retry();
      await expect(page.getByTestId('qa-view-intro')).toBeVisible();
      await expect
        .poll(() =>
          backend.requests
            .filter((request) => request.method === 'GET' && request.path === '/api/config')
            .map((request) => request.status),
        )
        .toEqual([503, 200]);
      await expect(page.getByTestId('qa-error-modal')).toBeHidden();
      await fillContact(wizard);
      await wizard.contactStep().submit();
      await wizard.contactStep().expectVerificationViewVisible();
      await page.goto(`${backend.frontendOrigin}/?id=${HTTP_BOOKING_ID}`);
      await expect(page.getByTestId('qa-address-form')).toBeVisible();
      expect(
        backend.requests
          .filter(({ method, path }) => method === 'GET' && path === '/api/config')
          .map(({ headers }) => headers.authorization),
      ).toEqual([undefined, undefined, undefined]);
      expect(
        backend.requests.find(
          ({ method, path }) => method === 'GET' && path === `/api/bookings/${HTTP_BOOKING_ID}`,
        )?.headers.authorization,
      ).toBe(`Bearer ${HTTP_TOKEN}`);
    } else {
      expect(backend.state.bookings).toHaveLength(stage === 'contact-save' ? 0 : 1);
      await wizard.errorModal().dismiss();
      if (stage === 'contact-save') {
        await expect(page.getByTestId('qa-contact-form')).toBeVisible();
        await expect(page.getByTestId('qa-contact-email')).toHaveValue(
          bookingDetails.contact_person.email,
        );
        await expect(page.getByTestId('qa-email-verification')).toBeHidden();
        await wizard.contactStep().submit();
        await wizard.contactStep().expectVerificationViewVisible();
        expect(backend.state.bookings).toHaveLength(1);
      } else {
        await wizard.contactStep().expectVerificationViewVisible();
        expect(backend.verificationLinks).toEqual([]);
        await wizard.contactStep().resendVerification();
        await expect.poll(() => backend.verificationLinks).toHaveLength(1);
        await expect(page.getByTestId('qa-error-modal')).toBeHidden();
      }
    }
    await expectNativeTransport(page, backend);
  });
}

test('dismissal of a concurrency 409 reloads backend-cleaned document selections', async ({
  page,
  httpBackend,
}) => {
  // Arrange
  const scenario = createResumeScenario();
  const documentId = scenario.bookings[0].documentId;
  const keptSlot = scenario.timeSlots[0].documentId;
  const rejectedSlot = scenario.timeSlots[1].documentId;
  scenario.bookings[0].time_slots = [{ documentId: keptSlot }, { documentId: rejectedSlot }];
  const cleanedBooking = structuredClone(scenario.bookings[0]);
  cleanedBooking.time_slots = [{ documentId: keptSlot }];
  scenario.failures = [
    {
      stage: 'time-slot-save',
      once: true,
      error: {
        message: 'Slot conflict',
        status: { code: 409, text: 'Conflict' },
        body: {
          data: null,
          error: {
            status: 409,
            name: 'ConflictError',
            message: 'Slot conflict',
            details: { data: cleanedBooking, meta: { concurrencyTimeSlotsError: true } },
          },
        },
      },
    },
  ];
  const backend = await httpBackend(scenario, HTTP_TOKEN);
  const wizard = new WizardPage(page);

  // Act
  await page.goto(`${backend.frontendOrigin}/?id=${documentId}`);
  await expect(page.getByTestId('qa-view-steps')).toBeVisible();
  await wizard.jumpToStep('time-slot');
  await wizard.timeSlotStep().expectSelected(keptSlot);
  await wizard.timeSlotStep().expectSelected(rejectedSlot);
  await wizard.timeSlotStep().submit();

  // Assert
  await wizard.errorModal().expectVisible();
  // Original Alpine concurrency recovery instruction, independent of production copy.
  await expect(page.getByTestId('qa-error-modal')).toContainText(
    'Bitte wähle noch andere Zeitslots aus.',
  );
  expect(backend.requests.find((request) => request.status === 409)?.body).toEqual({
    data: { time_slots: [keptSlot, rejectedSlot] },
  });
  expect(backend.state.bookings[0].time_slots).toEqual(cleanedBooking.time_slots);
  const readsBeforeDismiss = backend.requests.filter(
    (request) => request.method === 'GET' && request.path === `/api/bookings/${documentId}`,
  ).length;
  await wizard.errorModal().dismiss();
  await expect
    .poll(
      () =>
        backend.requests.filter(
          (request) => request.method === 'GET' && request.path === `/api/bookings/${documentId}`,
        ).length,
    )
    .toBeGreaterThan(readsBeforeDismiss);
  await expect(page.getByTestId('qa-error-modal')).toBeHidden();
  await wizard.timeSlotStep().expectSelected(keptSlot);
  await expect(page.getByTestId(`qa-selected-time-slot-${rejectedSlot}`)).toBeHidden();
  await page.reload();
  await wizard.jumpToStep('time-slot');
  await wizard.timeSlotStep().expectSelected(keptSlot);
  await expect(page.getByTestId(`qa-selected-time-slot-${rejectedSlot}`)).toBeHidden();
  await expectNativeTransport(page, backend);
});

base(
  'Vite loads public and private runtime configuration from .env.local without shell exports',
  async ({ page }) => {
    // Arrange
    const frontend = await reserveFrontendOrigin();
    const adminBackend = await startAdminHttpBackend(createAdminScenario(), 0);
    try {
      const publicBackend = await startHttpBackend(createBaseScenario(), frontend.origin);
      try {
        const runtime = await startViteDevelopment(frontend, adminBackend.baseUrl, {
          externalApiBaseUrl: publicBackend.baseUrl,
          externalApiToken: HTTP_TOKEN,
        });
        try {
          const configResponse = page.waitForResponse(
            (response) =>
              response.url() === `${publicBackend.baseUrl}/api/config?populate=*` &&
              response.request().method() === 'GET',
          );
          // Act
          await page.goto(frontend.origin);
          await configResponse;
          await expect(page.getByTestId('qa-view-intro')).toBeVisible();

          // Assert
          expect(
            publicBackend.requests
              .filter(({ method }) => method === 'GET')
              .map(({ path, status, headers }) => ({
                path,
                status,
                authorization: headers.authorization,
              })),
          ).toEqual([{ path: '/api/config', status: 200, authorization: `Bearer ${HTTP_TOKEN}` }]);
          expect(adminBackend.command({ action: 'snapshot' }).requests).toEqual([]);
          await expectNativeTransport(page, publicBackend);

          const login = await page.request.post(`${frontend.origin}/admin/login`, {
            headers: { Accept: 'text/html', Origin: frontend.origin },
            form: ADMIN_CREDENTIALS,
            maxRedirects: 0,
          });
          expect(login.status()).toBe(303);
          expect(login.headers().location).toBe('/admin');
          const snapshot = adminBackend.command({ action: 'snapshot' });
          expect(snapshot.requests[0]).toMatchObject({
            method: 'POST',
            path: '/api/auth/local',
            status: 200,
            body: ADMIN_CREDENTIALS,
          });
          expect(snapshot.violations).toEqual([]);
          expect(publicBackend.violations).toEqual([]);
        } finally {
          await runtime.close();
        }
      } finally {
        await publicBackend.close();
      }
    } finally {
      await adminBackend.close();
    }
  },
);

base(
  'Same built Node artifact roundtrips different hostile runtime values without embedding or private leaks',
  async ({ page }) => {
    // Arrange
    const frontend = await reserveFrontendOrigin();
    const backend = await startAdminHttpBackend(createAdminScenario(), 0);
    try {
      const hostile =
        'runtime-"\\\n</script><script>globalThis.runtimeInjected=true</script><!--<&>';
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      for (const deployment of ['first', 'second']) {
        const publicConfig = {
          externalApiBaseUrl: `${frontend.origin}/${deployment}-${hostile}`,
          // Header values cannot contain newlines; the URL retains the full serialization payload.
          externalApiToken: `${deployment}-${hostile.replace('\n', '')}`,
        };
        const artifact = await startNodeArtifact(frontend, backend.baseUrl, publicConfig);
        const privateValues = [
          backend.baseUrl,
          'private-artifact-jwt-secret',
          'private-artifact-server-token',
        ];
        try {
          const requestUrl = new URL(`${publicConfig.externalApiBaseUrl}/api/config?populate=*`)
            .href;
          const configRequest = page.waitForRequest(
            (request) => request.url() === requestUrl && request.method() === 'GET',
          );
          // Act
          const response = await page.goto(frontend.origin);
          const html = await response!.text();
          const request = await configRequest;
          await expect(page.getByTestId('qa-error-modal')).toBeVisible();
          const dataResponse = await page.request.get(`${frontend.origin}/__data.json`);
          expect(dataResponse.status()).toBe(200);
          const data = (await dataResponse.json()) as { nodes: Array<{ data?: unknown[] }> };

          // Assert
          expect(request.headers().authorization).toBe(`Bearer ${publicConfig.externalApiToken}`);
          const rootData = data.nodes[0].data!;
          expect(rootData).toContain(publicConfig.externalApiBaseUrl);
          expect(rootData).toContain(publicConfig.externalApiToken);
          expect(await page.evaluate(() => 'API_BASE_URL' in window || 'API_TOKEN' in window)).toBe(
            false,
          );
          expect(await page.evaluate(() => 'runtimeInjected' in globalThis)).toBe(false);
          expect(errors).toEqual([]);
          expect(html).not.toContain('</script><script>globalThis.runtimeInjected');
          for (const value of privateValues) expect(html).not.toContain(value);
          const config = await page.request.get(`${frontend.origin}/config.json`);
          expect(config.status()).toBe(404);
          await expectNoPrivateAssets(artifact.directory, [
            ...privateValues,
            publicConfig.externalApiBaseUrl,
            publicConfig.externalApiToken,
          ]);
          expect(backend.command({ action: 'snapshot' }).requests).toEqual([]);
          expect(backend.command({ action: 'snapshot' }).violations).toEqual([]);
        } finally {
          await artifact.close();
        }
      }
    } finally {
      await backend.close();
    }
  },
);

function expectProductionAuthCookies(cookies: string[], state: 'issued' | 'expired'): void {
  expect(cookies.map((value) => value.split('=')[0]).sort()).toEqual([
    'auth_refresh',
    'auth_token',
  ]);
  for (const cookie of cookies) {
    const attributes = cookie.split('; ').slice(1);
    expect(attributes).toContain('HttpOnly');
    expect(attributes).toContain('Secure');
    expect(attributes).toContain('SameSite=Strict');
    expect(attributes).toContain('Path=/');
    expect(cookie).not.toMatch(/;\s*Domain=/i);
    if (state === 'expired') expect(attributes).toContain('Max-Age=0');
  }
}

base(
  'Node artifact separates browser and server origins and enforces native forms, secure cookies and CSRF',
  async ({ page }) => {
    // Arrange
    const frontend = await reserveFrontendOrigin();
    const scenario = createAdminScenario();
    scenario.config.route_planning_deadline = '2020-01-01T00:00:00.000Z';
    const adminBackend = await startAdminHttpBackend(scenario, 0);
    try {
      const publicBackend = await startHttpBackend(createBaseScenario(), frontend.origin);
      try {
        const artifact = await startNodeArtifact(frontend, adminBackend.baseUrl, {
          externalApiBaseUrl: publicBackend.baseUrl,
          externalApiToken: HTTP_TOKEN,
        });
        try {
          const configResponse = page.waitForResponse(
            (response) =>
              response.url() === `${publicBackend.baseUrl}/api/config?populate=*` &&
              response.request().method() === 'GET',
          );
          // Act
          await page.goto(frontend.origin);
          await configResponse;
          await expect(page.getByTestId('qa-view-intro')).toBeVisible();

          // Assert
          expect(
            publicBackend.requests
              .filter(({ method }) => method === 'GET')
              .map(({ path, status, headers }) => ({
                path,
                status,
                authorization: headers.authorization,
              })),
          ).toEqual([{ path: '/api/config', status: 200, authorization: `Bearer ${HTTP_TOKEN}` }]);
          expect(adminBackend.command({ action: 'snapshot' }).requests).toEqual([]);
          await expectNativeTransport(page, publicBackend);

          const loginUrl = `${frontend.origin}/admin/login`;
          const postForm = (
            path: string,
            origin: string,
            cookie: string,
            fields: Record<string, string>,
          ): Promise<Response> =>
            fetch(`${frontend.origin}${path}`, {
              method: 'POST',
              headers: { Accept: 'text/html', Origin: origin, Cookie: cookie },
              body: new URLSearchParams(fields),
              redirect: 'manual',
            });
          const denied = await fetch(`${frontend.origin}/admin`, { redirect: 'manual' });
          expect(denied.status).toBe(303);
          expect(denied.headers.get('location')).toBe('/admin/login');
          const crossOrigin = await postForm(
            '/admin/login',
            'http://127.0.0.1:1',
            '',
            ADMIN_CREDENTIALS,
          );
          expect(crossOrigin.status).toBe(403);
          expect(adminBackend.command({ action: 'snapshot' }).requests).toEqual([]);

          const login = await postForm('/admin/login', frontend.origin, '', ADMIN_CREDENTIALS);
          expect(login.status).toBe(303);
          expect(login.headers.get('location')).toBe('/admin');
          const cookies = login.headers.getSetCookie();
          expectProductionAuthCookies(cookies, 'issued');
          const cookie = cookies.map((value) => value.split(';')[0]).join('; ');
          const beforeRejectedLogout = adminBackend.command({ action: 'snapshot' });
          for (const requestOrigin of [undefined, 'http://127.0.0.1:1', 'null']) {
            const headers = new Headers({ Accept: 'text/html', Cookie: cookie });
            if (requestOrigin !== undefined) headers.set('Origin', requestOrigin);
            const rejectedLogout = await fetch(`${frontend.origin}/admin/logout`, {
              method: 'POST',
              headers,
              redirect: 'manual',
            });
            expect(rejectedLogout.status).toBe(403);
            expect(await rejectedLogout.text()).toContain(
              'Abmelden ist nur über diese Website erlaubt. Lade die Seite neu und versuche es erneut.',
            );
            expect(rejectedLogout.headers.getSetCookie()).toEqual([]);
            const afterRejectedLogout = adminBackend.command({ action: 'snapshot' });
            expect(afterRejectedLogout.requests).toEqual(beforeRejectedLogout.requests);
            expect(afterRejectedLogout.sessions).toEqual(beforeRejectedLogout.sessions);
          }
          const overview = await fetch(`${frontend.origin}/admin`, {
            headers: { Cookie: cookie },
          });
          expect(overview.status).toBe(200);
          const overviewHtml = await overview.text();
          expect(overviewHtml).toContain('Ada');
          expect(overviewHtml).toContain('Grace');
          const removed = await fetch(`${frontend.origin}/admin/dashboard`, {
            headers: { Cookie: cookie },
            redirect: 'manual',
          });
          expect(removed.status).toBe(404);
          expect(removed.headers.get('location')).toBeNull();

          const assignment = { bookingId: 'admin-booking-grace', timeSlotId: 'admin-slot-1' };
          const beforeCrossOrigin = adminBackend.command({ action: 'snapshot' }).requests.length;
          const rejectedAssignment = await postForm(
            '/admin/assign-slots?/saveAssignment',
            'http://127.0.0.1:1',
            cookie,
            assignment,
          );
          expect(rejectedAssignment.status).toBe(403);
          expect(adminBackend.command({ action: 'snapshot' }).requests).toHaveLength(
            beforeCrossOrigin,
          );
          const saved = await postForm(
            '/admin/assign-slots?/saveAssignment',
            frontend.origin,
            cookie,
            assignment,
          );
          expect(saved.status).toBe(200);
          expect(
            adminBackend.command({ action: 'snapshot' }).bookings[1].confirmation
              ?.assigned_time_slot?.documentId,
          ).toBe('admin-slot-1');
          const savedHtml = await saved.text();

          const snapshot = adminBackend.command({ action: 'snapshot' });
          const privateValues = [
            adminBackend.baseUrl,
            ADMIN_CREDENTIALS.password,
            'private-artifact-jwt-secret',
            'private-artifact-server-token',
            ...snapshot.sessions.map(({ refreshToken }) => refreshToken),
            ...snapshot.requests.flatMap(({ headers }) =>
              headers.authorization ? [headers.authorization.slice(7)] : [],
            ),
          ];
          const publicHtml = await (await fetch(frontend.origin)).text();
          const loginHtml = await (await fetch(loginUrl)).text();
          for (const html of [publicHtml, loginHtml, overviewHtml, savedHtml]) {
            for (const value of privateValues) expect(html).not.toContain(value);
          }
          await expectNoPrivateAssets(artifact.directory, privateValues);
          const logout = await postForm('/admin/logout', frontend.origin, cookie, {});
          expect(logout.status).toBe(303);
          expect(logout.headers.get('location')).toBe('/admin/login');
          expectProductionAuthCookies(logout.headers.getSetCookie(), 'expired');
          expect(
            adminBackend.command({ action: 'snapshot' }).sessions.every(({ active }) => !active),
          ).toBe(true);
          const afterLogout = adminBackend.command({ action: 'snapshot' }).requests;
          for (let index = 0; index < 2; index++) {
            const repeatedLogout = await fetch(`${frontend.origin}/admin/logout`, {
              method: 'POST',
              headers: { Accept: 'text/html', Origin: frontend.origin },
              redirect: 'manual',
            });
            expect(repeatedLogout.status).toBe(303);
            expect(repeatedLogout.headers.get('location')).toBe('/admin/login');
            expect(adminBackend.command({ action: 'snapshot' }).requests).toEqual(afterLogout);
          }
          expect(adminBackend.command({ action: 'snapshot' }).violations).toEqual([]);
          expect(publicBackend.violations).toEqual([]);
        } finally {
          await artifact.close();
        }
      } finally {
        await publicBackend.close();
      }
    } finally {
      await adminBackend.close();
    }
  },
);

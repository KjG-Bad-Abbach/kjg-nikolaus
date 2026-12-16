import { createRequire } from 'node:module';
import { expect, test, type APIRequestContext, type APIResponse } from '@playwright/test';
import type {
  BookingCustomization,
  SavedAssignment,
} from '../src/lib/stores/emailSelectionStore.svelte';
import type { AdminBooking } from '../src/lib/types/admin';
import {
  ADMIN_CREDENTIALS,
  createAdminScenario,
  type AdminScenario,
  type AdminSnapshot,
} from './fixtures/adminHttpBackend';
import { controlAdminBackend } from './fixtures/adminTest';

const assignmentPath = '/admin/assign-slots';
const emailPath = '/admin/send-emails';
const previewPath = '/api/booking-confirmations/preview-email';
const sendPath = '/api/booking-confirmations/send-emails';
const bookingId = 'admin-booking-grace';
const editedTime = '2030-12-06T23:30:00.000Z';
const teamDate = '2030-12-05';
type Confirmation = NonNullable<AdminScenario['bookings'][number]['confirmation']>;
type StoredTeam = AdminScenario['teams'][number];
type Team = Omit<StoredTeam, 'id'>;

function editableScenario(): AdminScenario {
  const scenario = createAdminScenario();
  scenario.config.route_planning_deadline = '2000-01-01T00:00:00.000Z';
  return scenario;
}

function assignedScenario(slotIndex: number, override: string): AdminScenario {
  const scenario = editableScenario();
  Object.assign(scenario.timeSlots[slotIndex], {
    start: '2030-12-05T23:30:47.123Z',
    end: '2030-12-06T00:00:47.123Z',
  });
  scenario.bookings[1].confirmation = {
    id: 902,
    documentId: 'admin-confirmation-grace',
    assigned_time_slot: scenario.timeSlots[0],
    assigned_team: null,
    assigned_time_slot_overwrite: override,
    confirmation_sent: false,
    additional_hint_text: null,
  };
  return scenario;
}

async function signIn(
  request: APIRequestContext,
  origin: string,
  scenario: AdminScenario,
): Promise<void> {
  await controlAdminBackend({ action: 'reset', scenario });
  const login = await request.post('/admin/login', {
    headers: { Accept: 'text/html', Origin: origin },
    form: ADMIN_CREDENTIALS,
    maxRedirects: 0,
  });
  expect(login.status()).toBe(303);
  expect(login.headers().location).toBe('/admin');
}

async function postAction(
  request: APIRequestContext,
  origin: string,
  action:
    | 'saveAssignment'
    | 'refreshAssignment'
    | 'saveCustomization'
    | 'previewEmail'
    | 'sendEmails'
    | 'createTeam'
    | 'renameTeam'
    | 'deleteTeam',
  fields: Record<string, string>,
): Promise<APIResponse> {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  // Playwright's multipart encoder skips empty strings, but the browser sends them to clear fields.
  const body = new Response(form);
  const path = ['saveCustomization', 'previewEmail', 'sendEmails'].includes(action)
    ? emailPath
    : assignmentPath;
  return request.post(`${path}?/${action}`, {
    headers: {
      Accept: 'application/json',
      Origin: origin,
      'Content-Type': body.headers.get('content-type')!,
    },
    data: Buffer.from(await body.arrayBuffer()),
    maxRedirects: 0,
  });
}

async function saveAssignment(
  request: APIRequestContext,
  origin: string,
  fields: Record<string, string>,
): Promise<void> {
  const response = await postAction(request, origin, 'saveAssignment', { bookingId, ...fields });
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({ type: 'success', status: 200 });
}

async function unflatten(data: unknown[]): Promise<unknown> {
  // Use the built route's existing serializer, as in the email wire checks.
  const kitDependencies = createRequire(import.meta.resolve('@sveltejs/kit'));
  const { unflatten } = await import(kitDependencies.resolve('devalue'));
  return unflatten(data);
}

async function expectAction(
  response: APIResponse,
  type: 'success' | 'failure',
  status: number,
  expectedData: unknown,
): Promise<void> {
  // SvelteKit's enhanced response carries action failures inside a successful HTTP envelope.
  expect(response.status()).toBe(200);
  const result = await response.json();
  expect(result).toMatchObject({ type, status });
  expect(await unflatten(JSON.parse(result.data))).toEqual(expectedData);
}

interface ExpectedAssignmentWrite {
  booking: string;
  patch: Record<string, string | boolean | null>;
}

function graceWrites(patches: ExpectedAssignmentWrite['patch'][]): ExpectedAssignmentWrite[] {
  return patches.map((patch) => ({ booking: bookingId, patch }));
}

function assignmentWrites(snapshot: AdminSnapshot): Array<{
  method: string;
  status: number;
  body: unknown;
}> {
  return snapshot.requests
    .filter(({ path }) => path === '/api/booking-confirmations')
    .map(({ method, status, body }) => ({ method, status, body }));
}

function expectWrites(snapshot: AdminSnapshot, writes: ExpectedAssignmentWrite[]): void {
  expect(assignmentWrites(snapshot)).toEqual(
    writes.map(({ booking, patch }) => ({
      method: 'POST',
      status: 201,
      body: { data: { ...patch, booking } },
    })),
  );
}

interface AdminRead {
  data: unknown[];
  requests: AdminSnapshot['requests'];
  snapshot: AdminSnapshot;
}

async function readAdminData(request: APIRequestContext, path: string): Promise<AdminRead> {
  const before = await controlAdminBackend({ action: 'snapshot' });
  const response = await request.get(`${path}/__data.json`, { maxRedirects: 0 });
  expect(response.status()).toBe(200);
  const payload = (await response.json()) as {
    type: string;
    nodes: Array<{ type: string; data?: unknown[] } | null>;
  };
  expect(payload.type).toBe('data');
  if (path === emailPath) expect(payload.nodes.at(-1)?.type).toBe('data');
  const data = await Promise.all(
    payload.nodes.flatMap((node) => (node?.type === 'data' ? [unflatten(node.data!)] : [])),
  );
  const snapshot = await controlAdminBackend({ action: 'snapshot' });
  return { data, requests: snapshot.requests.slice(before.requests.length), snapshot };
}

function expectLoadedConfirmation(
  read: AdminRead,
  expected: Confirmation | null,
  expectedBookingId: string,
): void {
  expect(read.requests).toContainEqual(
    expect.objectContaining({ method: 'GET', path: '/api/bookings', status: 200 }),
  );
  expect(
    read.snapshot.bookings.find(({ documentId }) => documentId === expectedBookingId)?.confirmation,
  ).toEqual(expected);
  const slot = expected?.assigned_time_slot;
  const team = expected?.assigned_team;
  expect(read.data).toContainEqual(
    expect.objectContaining({
      bookings: expect.arrayContaining([
        expect.objectContaining({
          documentId: expectedBookingId,
          confirmation: expected
            ? expect.objectContaining({
                documentId: expected.documentId,
                assigned_time_slot: slot
                  ? expect.objectContaining({
                      documentId: slot.documentId,
                      start: slot.start,
                      end: slot.end,
                    })
                  : null,
                assigned_team: team
                  ? { documentId: team.documentId, name: team.name, date: team.date }
                  : null,
                assigned_time_slot_overwrite: expected.assigned_time_slot_overwrite,
                assigned_visit_duration_ms: expected.assigned_visit_duration_ms ?? null,
                additional_hint_text: expected.additional_hint_text,
                confirmation_sent: expected.confirmation_sent,
              })
            : null,
        }),
      ]),
    }),
  );
}

async function rereadAssignment(
  request: APIRequestContext,
  expected: Confirmation | null,
  expectedBookingId: string,
): Promise<AdminSnapshot> {
  const read = await readAdminData(request, assignmentPath);
  expectLoadedConfirmation(read, expected, expectedBookingId);
  return read.snapshot;
}

function assignmentProjection(expectedBookingId: string, expected: Confirmation): SavedAssignment {
  const { assigned_time_slot: slot, assigned_team: team } = expected;
  return {
    bookingId: expectedBookingId,
    documentId: expected.documentId,
    assigned_time_slot: slot
      ? { documentId: slot.documentId, start: slot.start, end: slot.end }
      : null,
    assigned_team: team ? { documentId: team.documentId, name: team.name, date: team.date } : null,
    assigned_time_slot_overwrite: expected.assigned_time_slot_overwrite,
    assigned_visit_duration_ms: expected.assigned_visit_duration_ms ?? null,
    additional_hint_text: expected.additional_hint_text,
    confirmationSent: expected.confirmation_sent,
  };
}

async function expectAssignmentAck(
  response: APIResponse,
  expectedBookingId: string,
  expected: Confirmation,
): Promise<void> {
  await expectAction(response, 'success', 200, {
    assignment: assignmentProjection(expectedBookingId, expected),
  });
}

async function expectAssignmentFailure(response: APIResponse): Promise<void> {
  await expectAction(response, 'failure', 502, {
    error:
      'Die Zuweisung konnte nicht gespeichert werden. Versuche es erneut oder wähle einen anderen Zeitslot.',
  });
}

function postCustomization(
  request: APIRequestContext,
  origin: string,
  snapshot: AdminSnapshot,
  bookingId: string,
  patch: BookingCustomization,
): Promise<APIResponse> {
  return postAction(request, origin, 'saveCustomization', {
    bookingId,
    expectedOwnerId: String(snapshot.sessions[0].userId),
    customization: JSON.stringify(patch),
  });
}

async function expectCustomizationAck(
  response: APIResponse,
  bookingId: string,
  confirmation: Confirmation,
): Promise<void> {
  await expectAction(response, 'success', 200, {
    customization: assignmentProjection(bookingId, confirmation),
  });
}

async function commitWithAssignmentHeld(
  submit: () => Promise<APIResponse>,
  whileHeld: () => Promise<void>,
): Promise<APIResponse> {
  await controlAdminBackend({ action: 'hold-assignment' });
  let actionSettled = false;
  const pending = submit().finally(() => {
    actionSettled = true;
  });
  const [response, checkpoint] = await Promise.allSettled([
    pending,
    (async () => {
      try {
        await expect
          .poll(async () => (await controlAdminBackend({ action: 'snapshot' })).heldAssignments)
          .toBe(1);
        await whileHeld();
        expect(actionSettled).toBe(false);
      } finally {
        if ((await controlAdminBackend({ action: 'snapshot' })).heldAssignments === 1) {
          await controlAdminBackend({ action: 'release-assignment' });
        }
      }
    })(),
  ]);
  if (checkpoint.status === 'rejected') throw checkpoint.reason;
  if (response.status === 'rejected') throw response.reason;
  return response.value;
}

function teamWrites(snapshot: AdminSnapshot): Array<{
  method: string;
  path: string;
  status: number;
  body: unknown;
}> {
  return snapshot.requests
    .filter(({ method, path }) => method !== 'GET' && /^\/api\/teams(?:\/|$)/.test(path))
    .map(({ method, path, status, body }) => ({ method, path, status, body }));
}

async function rereadTeams(
  request: APIRequestContext,
  expected: StoredTeam[],
  pages: string[],
): Promise<AdminRead> {
  const read = await readAdminData(request, assignmentPath);
  expect(read.data).toContainEqual(
    expect.objectContaining({
      teams: expected.map(({ documentId, name, date }) => ({ documentId, name, date })),
    }),
  );
  expect(read.snapshot.teams).toEqual(expected);
  expect(
    read.requests
      .filter(({ method, path }) => method === 'GET' && path === '/api/teams')
      .map(({ query, status }) => [new URLSearchParams(query).get('pagination[page]'), status]),
  ).toEqual(pages.map((page) => [page, 200]));
  return read;
}

test.afterEach(async () => {
  const snapshot = await controlAdminBackend({ action: 'finish' });
  expect(snapshot.violations, 'Unexpected admin HTTP traffic').toEqual([]);
});

const sentTeam = { id: 1103, documentId: 'team-tomorrow', name: 'Tomorrow', date: '2030-12-07' };
const composedSentTime = '2030-12-07T18:00:00.000Z';
const retainedSentTime = '2030-12-05T19:00:00.000Z';
const editedSentTime = '2030-12-05T20:15:00.000Z';
const sentRetries: Array<{
  name: string;
  teamWithoutAppointment: boolean;
  failureStatus: number;
  fields: Record<string, string>;
  patch: {
    assigned_time_slot?: string;
    assigned_team?: string;
    assigned_time_slot_overwrite: string;
  };
}> = [
  {
    name: 'team without appointment',
    teamWithoutAppointment: true,
    failureStatus: 503,
    fields: {
      timeSlotId: 'admin-slot-2',
      teamId: sentTeam.documentId,
      assigned_time_slot_overwrite: JSON.stringify(composedSentTime),
    },
    patch: {
      assigned_time_slot: 'admin-slot-2',
      assigned_team: sentTeam.documentId,
      assigned_time_slot_overwrite: composedSentTime,
    },
  },
  {
    name: 'slot move',
    teamWithoutAppointment: false,
    failureStatus: 500,
    fields: {
      timeSlotId: 'admin-slot-1',
      assigned_time_slot_overwrite: JSON.stringify(retainedSentTime),
    },
    patch: {
      assigned_time_slot: 'admin-slot-1',
      assigned_time_slot_overwrite: retainedSentTime,
    },
  },
  {
    name: 'time edit',
    teamWithoutAppointment: false,
    failureStatus: 503,
    fields: { assigned_time_slot_overwrite: JSON.stringify(editedSentTime) },
    patch: { assigned_time_slot_overwrite: editedSentTime },
  },
];

for (const retry of sentRetries) {
  test(`sent ${retry.name} rereads unchanged after ${retry.failureStatus} and saved after identical 201 retry`, async ({
    request,
    baseURL,
  }) => {
    // Arrange
    const origin = new URL(baseURL!).origin;
    const scenario = editableScenario();
    const booking = scenario.bookings[retry.teamWithoutAppointment ? 1 : 0];
    if (retry.teamWithoutAppointment) {
      scenario.teams = [sentTeam];
      booking.confirmation = {
        ...scenario.bookings[0].confirmation!,
        id: 902,
        documentId: 'admin-confirmation-grace',
        assigned_time_slot: null,
      };
    }
    const original = booking.confirmation!;
    const expectedSlotId = retry.patch.assigned_time_slot;
    const saved: Confirmation = {
      ...original,
      assigned_time_slot:
        expectedSlotId === undefined
          ? original.assigned_time_slot
          : scenario.timeSlots.find(({ documentId }) => documentId === expectedSlotId)!,
      assigned_team: retry.teamWithoutAppointment ? sentTeam : null,
      assigned_time_slot_overwrite: retry.patch.assigned_time_slot_overwrite,
      confirmation_sent: false,
    };
    await signIn(request, origin, scenario);
    await controlAdminBackend({
      action: 'fail',
      failure: { stage: 'assignment', outcome: retry.failureStatus, once: true },
    });
    const fields = { bookingId: booking.documentId, ...retry.fields };
    const write = {
      method: 'POST',
      body: { data: { booking: booking.documentId, ...retry.patch } },
    };
    const failedWrite = { ...write, status: retry.failureStatus };

    // Act
    const rejected = await postAction(request, origin, 'saveAssignment', fields);
    const unchanged = await rereadAssignment(request, original, booking.documentId);

    // Assert
    await expectAssignmentFailure(rejected);
    expect(assignmentWrites(unchanged)).toStrictEqual([failedWrite]);
    expect(unchanged.bookings).toEqual(scenario.bookings);
    expect(unchanged.teams).toEqual(scenario.teams);

    // Act
    const accepted = await postAction(request, origin, 'saveAssignment', fields);
    const persisted = await rereadAssignment(request, saved, booking.documentId);

    // Assert
    await expectAssignmentAck(accepted, booking.documentId, saved);
    expect(assignmentWrites(persisted)).toStrictEqual([failedWrite, { ...write, status: 201 }]);
  });
}

test('sent internal team switch rereads the unchanged slot, custom override, hint and sent flag', async ({
  request,
  baseURL,
}) => {
  // Arrange
  const origin = new URL(baseURL!).origin;
  const scenario = removalScenario(true);
  const today = { id: 1102, documentId: 'team-today', name: 'Today', date: teamDate };
  const later = { id: 1101, documentId: 'team-later', name: 'Later', date: teamDate };
  scenario.teams = [later, today];
  scenario.timeSlots[0].max_bookings = 1;
  scenario.bookings[0].confirmation!.assigned_time_slot = scenario.timeSlots[0];
  const original = scenario.bookings[1].confirmation!;
  Object.assign(original, {
    assigned_team: today,
    assigned_time_slot_overwrite: '2030-12-05T18:15:43.987Z',
    additional_hint_text: 'Saved family hint',
  });
  const saved = { ...original, assigned_team: later };
  await signIn(request, origin, scenario);

  // Act
  const response = await postAction(request, origin, 'saveAssignment', {
    bookingId,
    teamId: later.documentId,
  });

  // Assert
  await expectAssignmentAck(response, bookingId, saved);
  expectWrites(
    await rereadAssignment(request, saved, bookingId),
    graceWrites([{ assigned_team: later.documentId }]),
  );
});

const removalOverride = '2030-12-07T20:45:43.987Z';
const removeGraceTeam = { bookingId, teamId: '' };
const removeTeamWrite = {
  method: 'POST',
  body: { data: { booking: bookingId, assigned_team: null } },
};

function removalScenario(sent: boolean): AdminScenario {
  const scenario = editableScenario();
  scenario.teams = [sentTeam];
  scenario.bookings[1].confirmation = {
    id: 902,
    documentId: 'admin-confirmation-grace',
    assigned_time_slot: scenario.timeSlots[0],
    assigned_team: sentTeam,
    assigned_time_slot_overwrite: removalOverride,
    confirmation_sent: sent,
    additional_hint_text: null,
  };
  return scenario;
}

for (const sent of [true, false]) {
  test(`team-only removal preserves the ${sent ? 'sent' : 'unsent'} override and rereads the retained slot`, async ({
    request,
    baseURL,
  }) => {
    // Arrange
    const origin = new URL(baseURL!).origin;
    const scenario = removalScenario(sent);
    const saved = {
      ...scenario.bookings[1].confirmation!,
      assigned_team: null,
    };
    const writes = [{ ...removeTeamWrite, status: 201 }];
    await signIn(request, origin, scenario);

    // Act
    const response = await commitWithAssignmentHeld(
      () => postAction(request, origin, 'saveAssignment', removeGraceTeam),
      async () => {
        // Assert
        const held = await controlAdminBackend({ action: 'snapshot' });
        expect(assignmentWrites(held)).toStrictEqual(writes);
        expect(held.bookings[1].confirmation).toEqual(saved);
      },
    );

    // Assert
    await expectAssignmentAck(response, bookingId, saved);
    expect(assignmentWrites(await rereadAssignment(request, saved, bookingId))).toStrictEqual(
      writes,
    );
  });
}

test('failed team-only removal rereads the independently saved hint twice before an identical retry', async ({
  request,
  baseURL,
}) => {
  // Arrange
  const origin = new URL(baseURL!).origin;
  const scenario = removalScenario(true);
  const original = scenario.bookings[1].confirmation!;
  const hint = { additional_hint_text: 'Independently saved hint' };
  const refreshed = { ...original, ...hint, confirmation_sent: false };
  const saved = { ...refreshed, assigned_team: null };
  await signIn(request, origin, scenario);
  await controlAdminBackend({
    action: 'fail',
    failure: { stage: 'assignment', outcome: 503, once: true },
  });
  const failedWrite = { ...removeTeamWrite, status: 503 };

  // Act
  const failure = await postAction(request, origin, 'saveAssignment', removeGraceTeam);
  const unchanged = await rereadAssignment(request, original, bookingId);

  // Assert
  await expectAssignmentFailure(failure);
  expect(assignmentWrites(unchanged)).toStrictEqual([failedWrite]);
  expect(unchanged.bookings).toEqual(scenario.bookings);

  // Act
  const hintSave = await postCustomization(request, origin, unchanged, bookingId, hint);
  const hintSaved = await controlAdminBackend({ action: 'snapshot' });

  // Assert
  await expectCustomizationAck(hintSave, bookingId, refreshed);
  const beforeRetry = [
    failedWrite,
    { method: 'POST', status: 201, body: { data: { booking: bookingId, ...hint } } },
  ];
  expect(assignmentWrites(hintSaved)).toStrictEqual(beforeRetry);
  expect(hintSaved.bookings[1].confirmation).toEqual(refreshed);

  let requestCount = hintSaved.requests.length;
  for (const attempt of ['cancelled approval', 'approved retry']) {
    await test.step(`filtered refresh for ${attempt} does not write`, async () => {
      // Act
      const read = await postAction(request, origin, 'refreshAssignment', { bookingId });
      const snapshot = await controlAdminBackend({ action: 'snapshot' });

      // Assert
      await expectAssignmentAck(read, bookingId, refreshed);
      const bookingRequests = snapshot.requests
        .slice(requestCount)
        .filter(({ path }) => path === '/api/bookings');
      expect(bookingRequests).toEqual([expect.objectContaining({ method: 'GET', status: 200 })]);
      const query = new URLSearchParams(bookingRequests[0].query);
      expect(query.get('filters[documentId][$eq]')).toBe(bookingId);
      expect(query.get('populate[confirmation][populate][assigned_team]')).toBe('true');
      expect(assignmentWrites(snapshot)).toStrictEqual(beforeRetry);
      expect(snapshot.bookings).toEqual(hintSaved.bookings);
      requestCount = snapshot.requests.length;
    });
  }

  // Act
  const response = await postAction(request, origin, 'saveAssignment', removeGraceTeam);

  // Assert
  await expectAssignmentAck(response, bookingId, saved);
  expect(assignmentWrites(await rereadAssignment(request, saved, bookingId))).toStrictEqual([
    ...beforeRetry,
    { ...removeTeamWrite, status: 201 },
  ]);
});

test('absent confirmation stays absent after 503 and rereads an atomic slot and team after identical 201 retry', async ({
  request,
  baseURL,
}) => {
  // Arrange
  const origin = new URL(baseURL!).origin;
  const scenario = editableScenario();
  const today = { id: 1102, documentId: 'team-today', name: 'Today', date: teamDate };
  const booking = scenario.bookings[1];
  const slot = scenario.timeSlots[1];
  expect(booking.confirmation).toBeNull();
  scenario.teams = [today];
  const saved: Confirmation = {
    id: 1000 + booking.id,
    documentId: `confirmation-${bookingId}`,
    assigned_time_slot: slot,
    assigned_team: today,
    assigned_time_slot_overwrite: null,
    confirmation_sent: false,
    additional_hint_text: null,
  };
  const fields = { bookingId, timeSlotId: slot.documentId, teamId: today.documentId };
  const write = {
    method: 'POST',
    body: {
      data: {
        booking: bookingId,
        assigned_time_slot: slot.documentId,
        assigned_team: today.documentId,
      },
    },
  };
  const failedWrite = { ...write, status: 503 };
  await signIn(request, origin, scenario);
  await controlAdminBackend({
    action: 'fail',
    failure: { stage: 'assignment', outcome: 503, once: true },
  });

  // Act
  const rejected = await postAction(request, origin, 'saveAssignment', fields);
  const unchanged = await rereadAssignment(request, null, bookingId);

  // Assert
  await expectAssignmentFailure(rejected);
  expect(assignmentWrites(unchanged)).toStrictEqual([failedWrite]);
  expect(unchanged.bookings).toEqual(scenario.bookings);

  // Act
  const accepted = await postAction(request, origin, 'saveAssignment', fields);

  // Assert
  await expectAssignmentAck(accepted, bookingId, saved);
  expect(assignmentWrites(await rereadAssignment(request, saved, bookingId))).toStrictEqual([
    failedWrite,
    { ...write, status: 201 },
  ]);
});

test('switches an unsent team without sending a slot or dropping the unchanged override', async ({
  request,
  baseURL,
}) => {
  // Arrange
  const origin = new URL(baseURL!).origin;
  const scenario = assignedScenario(1, '2030-12-09T20:45:43.987Z');
  const tomorrow = { id: 1103, documentId: 'team-tomorrow', name: 'Tomorrow', date: '2030-12-07' };
  const later = { id: 1101, documentId: 'team-later', name: 'Later', date: '2030-12-07' };
  scenario.teams = [tomorrow, later];
  await signIn(request, origin, scenario);
  // The Node zone matrix owns composition; these are the inputs and expected values from New York.
  const composed = '2030-12-07T23:30:00.000Z';
  const edited = '2030-12-07T15:15:00.000Z';
  const moved = '2030-12-07T17:00:00.000Z';
  const expectedWrites = graceWrites([
    {
      assigned_time_slot: 'admin-slot-2',
      assigned_team: 'team-tomorrow',
      assigned_time_slot_overwrite: composed,
    },
    { assigned_time_slot_overwrite: edited },
    { assigned_time_slot_overwrite: composed },
    { assigned_team: 'team-later', assigned_time_slot_overwrite: composed },
    { assigned_time_slot: 'admin-slot-1', assigned_time_slot_overwrite: moved },
  ]);

  // Act
  await saveAssignment(request, origin, {
    timeSlotId: 'admin-slot-2',
    teamId: 'team-tomorrow',
    assigned_time_slot_overwrite: JSON.stringify(composed),
  });
  const assigned = await controlAdminBackend({ action: 'snapshot' });

  // Assert
  expectWrites(assigned, expectedWrites.slice(0, 1));
  expect(assigned.bookings[1].confirmation?.assigned_time_slot_overwrite).toBe(composed);

  // Act
  for (const override of [edited, composed]) {
    await saveAssignment(request, origin, {
      assigned_time_slot_overwrite: JSON.stringify(override),
    });
  }
  await saveAssignment(request, origin, {
    teamId: 'team-later',
    assigned_time_slot_overwrite: JSON.stringify(composed),
  });
  const expectedSwitch = {
    ...scenario.bookings[1].confirmation!,
    assigned_time_slot: scenario.timeSlots[1],
    assigned_team: later,
    assigned_time_slot_overwrite: composed,
  };
  const switched = await rereadAssignment(request, expectedSwitch, bookingId);

  // Assert
  expectWrites(switched, expectedWrites.slice(0, 4));

  // Act
  await saveAssignment(request, origin, {
    timeSlotId: 'admin-slot-1',
    assigned_time_slot_overwrite: JSON.stringify(moved),
  });
  const reassigned = await rereadAssignment(
    request,
    {
      ...expectedSwitch,
      assigned_time_slot: scenario.timeSlots[0],
      assigned_time_slot_overwrite: moved,
    },
    bookingId,
  );

  // Assert
  expectWrites(reassigned, expectedWrites);
});

test('writes only the non-null time override, then explicitly clears it on a slot change', async ({
  request,
  baseURL,
}) => {
  // Arrange
  const origin = new URL(baseURL!).origin;
  const scenario = assignedScenario(0, '2030-12-07T02:15:43.987Z');
  scenario.bookings[1].time_slots = [scenario.timeSlots[0], scenario.timeSlots[2]];
  await signIn(request, origin, scenario);
  const expectedWrites = graceWrites([
    { assigned_time_slot_overwrite: editedTime },
    { assigned_time_slot: 'admin-slot-2', assigned_time_slot_overwrite: null },
    { assigned_time_slot: null },
  ]);

  // Act
  const edited = {
    ...scenario.bookings[1].confirmation!,
    assigned_time_slot_overwrite: editedTime,
  };
  const response = await commitWithAssignmentHeld(
    () =>
      postAction(request, origin, 'saveAssignment', {
        bookingId,
        assigned_time_slot_overwrite: JSON.stringify(editedTime),
      }),
    async () => {
      // Assert
      const held = await controlAdminBackend({ action: 'snapshot' });
      expectWrites(held, expectedWrites.slice(0, 1));
      expect(held.bookings[1].confirmation).toEqual(edited);
    },
  );
  await expectAssignmentAck(response, bookingId, edited);

  // Act
  await saveAssignment(request, origin, {
    timeSlotId: 'admin-slot-2',
    assigned_time_slot_overwrite: 'null',
  });
  const reassigned = await rereadAssignment(
    request,
    { ...edited, assigned_time_slot: scenario.timeSlots[1], assigned_time_slot_overwrite: null },
    bookingId,
  );

  // Assert
  expectWrites(reassigned, expectedWrites.slice(0, 2));

  // Act
  await saveAssignment(request, origin, { timeSlotId: '' });
  const cleared = await controlAdminBackend({ action: 'snapshot' });

  // Assert
  expectWrites(cleared, expectedWrites);
  expect(cleared.bookings[1].confirmation).toEqual({
    ...scenario.bookings[1].confirmation,
    assigned_time_slot: null,
    assigned_time_slot_overwrite: null,
  });
});

test('email customization rereads rejected, held and acknowledged field-only writes', async ({
  request,
  baseURL,
}) => {
  // Arrange
  const origin = new URL(baseURL!).origin;
  const scenario = assignedScenario(0, editedTime);
  const original = scenario.bookings[1].confirmation!;
  original.additional_hint_text = 'Original hint';
  await signIn(request, origin, scenario);
  const before = await controlAdminBackend({ action: 'snapshot' });
  const updatedHint = { additional_hint_text: 'Updated hint' };
  const updatedAppointment = { assigned_time_slot_overwrite: '2030-12-07T18:30:00.000Z' };
  const hint = { additional_hint_text: '' };
  const override = { assigned_time_slot_overwrite: null };
  await controlAdminBackend({
    action: 'fail',
    failure: { stage: 'assignment', outcome: 503, once: true },
  });

  // Act
  const rejected = await postCustomization(request, origin, before, bookingId, updatedHint);

  // Assert
  await expectAction(rejected, 'failure', 502, {
    error:
      'Die Anpassungen konnten nicht gespeichert werden. Prüfe deine Verbindung und versuche es erneut.',
  });
  expectLoadedConfirmation(await readAdminData(request, emailPath), original, bookingId);

  // Act
  const appointmentSaved = { ...original, ...updatedAppointment };
  const appointment = await commitWithAssignmentHeld(
    () => postCustomization(request, origin, before, bookingId, updatedAppointment),
    async () => {
      // The write becomes visible upstream before the action acknowledgment.
      const read = await readAdminData(request, emailPath);
      expectLoadedConfirmation(read, appointmentSaved, bookingId);
      expect(read.snapshot.heldAssignments).toBe(1);
    },
  );
  await expectCustomizationAck(appointment, bookingId, appointmentSaved);
  const bothSaved = { ...appointmentSaved, ...updatedHint };
  const retried = await commitWithAssignmentHeld(
    () => postCustomization(request, origin, before, bookingId, updatedHint),
    async () => {
      const read = await readAdminData(request, emailPath);
      expectLoadedConfirmation(read, bothSaved, bookingId);
      expect(read.snapshot.heldAssignments).toBe(1);
    },
  );
  await expectCustomizationAck(retried, bookingId, bothSaved);
  const emptyHint = await postCustomization(request, origin, before, bookingId, hint);
  const hintCleared = { ...bothSaved, ...hint };
  await expectCustomizationAck(emptyHint, bookingId, hintCleared);
  expectLoadedConfirmation(await readAdminData(request, emailPath), hintCleared, bookingId);
  const clearedOverride = await postCustomization(request, origin, before, bookingId, override);

  // Assert
  const bothCleared = { ...hintCleared, ...override };
  await expectCustomizationAck(clearedOverride, bookingId, bothCleared);
  const read = await readAdminData(request, emailPath);
  expectLoadedConfirmation(read, bothCleared, bookingId);
  expect(assignmentWrites(read.snapshot)).toEqual([
    { method: 'POST', status: 503, body: { data: { booking: bookingId, ...updatedHint } } },
    { method: 'POST', status: 201, body: { data: { booking: bookingId, ...updatedAppointment } } },
    { method: 'POST', status: 201, body: { data: { booking: bookingId, ...updatedHint } } },
    { method: 'POST', status: 201, body: { data: { booking: bookingId, ...hint } } },
    { method: 'POST', status: 201, body: { data: { booking: bookingId, ...override } } },
  ]);
  expect(
    read.snapshot.requests.filter(({ path }) => path === previewPath || path === sendPath),
  ).toEqual([]);
});

test('email customization persists both bookings through canonical preview without rereading bookings', async ({
  request,
  baseURL,
}) => {
  // Arrange
  const origin = new URL(baseURL!).origin;
  const scenario = assignedScenario(0, editedTime);
  const [, grace, , zoe] = scenario.bookings;
  const original = grace.confirmation!;
  original.assigned_time_slot_overwrite = null;
  const slot = scenario.timeSlots[1];
  await signIn(request, origin, scenario);
  const before = await readAdminData(request, emailPath);
  expectLoadedConfirmation(before, original, bookingId);
  const slotPatch = { assigned_time_slot: slot.documentId };
  const overwritePatch = { assigned_time_slot_overwrite: editedTime };
  const otherPatch = { additional_hint_text: 'Independent booking hint' };
  const hintPatch = { additional_hint_text: 'Private unsaved hint\nSecond line' };
  const overwriteSaved = { ...original, assigned_time_slot: slot, ...overwritePatch };
  const otherSaved = { ...freshConfirmation(zoe, null), ...otherPatch };
  const saved = { ...overwriteSaved, ...hintPatch };
  const expectedWrites = [
    { booking: bookingId, patch: slotPatch },
    { booking: bookingId, patch: overwritePatch },
    { booking: zoe.documentId, patch: otherPatch },
    { booking: bookingId, patch: hintPatch },
  ];

  // Act
  await saveAssignment(request, origin, { timeSlotId: slot.documentId });
  const response = await commitWithAssignmentHeld(
    () => postCustomization(request, origin, before.snapshot, bookingId, overwritePatch),
    async () => {
      await expectCustomizationAck(
        await postCustomization(request, origin, before.snapshot, zoe.documentId, otherPatch),
        zoe.documentId,
        otherSaved,
      );
      // Assert
      const held = await controlAdminBackend({ action: 'snapshot' });
      expect(held.heldAssignments).toBe(1);
      expect(held.bookings[1].confirmation).toEqual(overwriteSaved);
      expect(held.bookings[3].confirmation).toEqual(otherSaved);
      expectWrites(held, expectedWrites.slice(0, 3));
    },
  );
  await expectCustomizationAck(response, bookingId, overwriteSaved);

  // Act
  await expectCustomizationAck(
    await postCustomization(request, origin, before.snapshot, bookingId, hintPatch),
    bookingId,
    saved,
  );
  const preview = { bookingId, customization: {}, timeZone: scenario.config.time_zone };
  await expectAction(
    await postAction(request, origin, 'previewEmail', {
      ...preview,
      customization: JSON.stringify(preview.customization),
    }),
    'success',
    200,
    scenario.previews[bookingId],
  );

  // Assert
  const previewed = await controlAdminBackend({ action: 'snapshot' });
  expectWrites(previewed, expectedWrites);
  expect(previewed.bookings[1].confirmation).toEqual(saved);
  expect(previewed.bookings[3].confirmation).toEqual(otherSaved);
  const bookingReads = (snapshot: AdminSnapshot) =>
    snapshot.requests.filter(({ path }) => path === '/api/bookings');
  expect(bookingReads(previewed)).toEqual(bookingReads(before.snapshot));
  expect(
    previewed.requests
      .filter(({ path }) => path === previewPath)
      .map(({ method, status, body }) => ({
        method,
        status,
        body,
      })),
  ).toEqual([{ method: 'POST', status: 200, body: preview }]);
  expect(previewed.requests.filter(({ path }) => path === sendPath)).toEqual([]);

  // Act
  const read = await readAdminData(request, emailPath);

  // Assert
  expectLoadedConfirmation(read, saved, bookingId);
  expectLoadedConfirmation(read, otherSaved, zoe.documentId);
});

for (const { variant, initialOverride, savedOverride } of [
  {
    variant: 'timestamp',
    initialOverride: '2030-12-05T18:30:00.000Z',
    savedOverride: '2030-12-06T18:30:00.000Z',
  },
  { variant: 'clear', initialOverride: '2030-12-05T16:00:00.000Z', savedOverride: null },
]) {
  test(`fresh ${variant} email customization persists exactly three writes through both rereads`, async ({
    request,
    baseURL,
  }) => {
    // Arrange
    const origin = new URL(baseURL!).origin;
    const scenario = editableScenario();
    const team = { id: 1101, documentId: 'team-current', name: 'Current team', date: teamDate };
    const original: Confirmation = {
      id: 902,
      documentId: 'admin-confirmation-grace',
      assigned_time_slot: scenario.timeSlots[0],
      assigned_team: team,
      confirmation_sent: false,
      assigned_time_slot_overwrite: initialOverride,
      additional_hint_text: null,
    };
    scenario.teams = [team];
    scenario.bookings[1].confirmation = original;
    const blocker = scenario.bookings[2];
    if (savedOverride === null) {
      blocker.confirmation = {
        ...original,
        id: 903,
        documentId: 'admin-confirmation-linus',
        assigned_time_slot: scenario.timeSlots[1],
        assigned_time_slot_overwrite: '2030-12-05T17:15:00.000Z',
      };
    }
    await signIn(request, origin, scenario);
    const loaded = await readAdminData(request, emailPath);
    expectLoadedConfirmation(loaded, original, bookingId);
    if (savedOverride === null) {
      expectLoadedConfirmation(loaded, blocker.confirmation, blocker.documentId);
      expect(loaded.data).toContainEqual(
        expect.objectContaining({
          bookings: expect.arrayContaining([
            expect.objectContaining({
              documentId: blocker.documentId,
              contact_person: expect.objectContaining({
                first_name: 'Linus',
                last_name: 'Charlie',
              }),
            }),
          ]),
        }),
      );
    }
    const hint = { additional_hint_text: 'Keep current membership' };
    const sameDay = { assigned_time_slot_overwrite: '2030-12-04T23:30:00.000Z' };
    const finalPatch = { assigned_time_slot_overwrite: savedOverride };

    // Act
    const withHint = { ...original, ...hint };
    await expectCustomizationAck(
      await postCustomization(request, origin, loaded.snapshot, bookingId, hint),
      bookingId,
      withHint,
    );
    const sameDaySaved = { ...withHint, ...sameDay };
    await expectCustomizationAck(
      await postCustomization(request, origin, loaded.snapshot, bookingId, sameDay),
      bookingId,
      sameDaySaved,
    );

    // Assert
    const sameDaySnapshot = await controlAdminBackend({ action: 'snapshot' });
    expect(sameDaySnapshot.bookings[1].confirmation).toEqual(sameDaySaved);
    expectWrites(sameDaySnapshot, graceWrites([hint, sameDay]));

    // Act
    const saved = { ...sameDaySaved, ...finalPatch };
    await expectCustomizationAck(
      await postCustomization(request, origin, loaded.snapshot, bookingId, finalPatch),
      bookingId,
      saved,
    );
    const acknowledged = await controlAdminBackend({ action: 'snapshot' });
    const email = await readAdminData(request, emailPath);
    const assignment = await readAdminData(request, assignmentPath);

    // Assert
    expect(acknowledged.bookings[1].confirmation).toEqual(saved);
    expectLoadedConfirmation(email, saved, bookingId);
    expectLoadedConfirmation(assignment, saved, bookingId);
    for (const read of [loaded, email, assignment]) {
      expect(
        read.requests
          .filter(({ path }) => path === '/api/bookings')
          .map(({ method, query, status }) => [
            method,
            new URLSearchParams(query).get('pagination[page]'),
            status,
          ]),
      ).toEqual([
        ['GET', '1', 200],
        ['GET', '2', 200],
      ]);
    }
    expect(acknowledged.requests.slice(loaded.snapshot.requests.length)).not.toContainEqual(
      expect.objectContaining({ path: '/api/bookings' }),
    );
    expectWrites(assignment.snapshot, graceWrites([hint, sameDay, finalPatch]));
    expect(
      assignment.snapshot.requests.filter(({ path }) => path === previewPath || path === sendPath),
    ).toEqual([]);
  });
}

test('sent team-day email customization writes only the appointment and clears sent on reread', async ({
  request,
  baseURL,
}) => {
  // Arrange
  const origin = new URL(baseURL!).origin;
  const scenario = assignedScenario(0, '2030-12-05T18:30:00.000Z');
  const team = { id: 1101, documentId: 'team-current', name: 'Current team', date: teamDate };
  scenario.teams = [team];
  const original = scenario.bookings[1].confirmation!;
  Object.assign(original, {
    assigned_team: team,
    additional_hint_text: 'Saved family hint',
    confirmation_sent: true,
  });
  const patch = { assigned_time_slot_overwrite: '2030-12-06T18:30:00.000Z' };
  const saved = { ...original, ...patch, confirmation_sent: false };
  await signIn(request, origin, scenario);
  const before = await controlAdminBackend({ action: 'snapshot' });

  // Act
  const response = await postCustomization(request, origin, before, bookingId, patch);
  const read = await readAdminData(request, emailPath);

  // Assert
  expect(before.bookings[1].confirmation).toEqual(original);
  expectWrites(before, []);
  await expectCustomizationAck(response, bookingId, saved);
  expectLoadedConfirmation(read, saved, bookingId);
  expectWrites(read.snapshot, graceWrites([patch]));
  expect(
    read.snapshot.requests.filter(({ path }) => path === previewPath || path === sendPath),
  ).toEqual([]);
});

test('rereads the saved Grace route time before acknowledgment and the later team move', async ({
  request,
  baseURL,
}) => {
  // Arrange
  const origin = new URL(baseURL!).origin;
  const scenario = editableScenario();
  const today = { id: 1102, documentId: 'team-today', name: 'Today', date: teamDate };
  const tomorrow = { id: 1103, documentId: 'team-tomorrow', name: 'Tomorrow', date: teamDate };
  scenario.teams = [today, tomorrow];
  const override = '2030-12-05T20:00:00.000Z';
  const original: Confirmation = {
    id: 902,
    documentId: 'admin-confirmation-grace',
    assigned_time_slot: scenario.timeSlots[0],
    assigned_team: today,
    assigned_time_slot_overwrite: null,
    additional_hint_text: null,
    confirmation_sent: false,
  };
  scenario.bookings[1].confirmation = original;
  const edited = { ...original, assigned_time_slot_overwrite: override };
  const moved = { ...original, assigned_team: tomorrow };
  const expectedWrites = graceWrites([
    { assigned_time_slot_overwrite: override },
    { assigned_team: tomorrow.documentId, assigned_time_slot_overwrite: null },
  ]);
  await signIn(request, origin, scenario);

  // Act
  const edit = await commitWithAssignmentHeld(
    () =>
      postAction(request, origin, 'saveAssignment', {
        bookingId,
        assigned_time_slot_overwrite: JSON.stringify(override),
      }),
    async () => {
      // Assert: a fresh built-route GET reaches the upstream fixture before the POST is released.
      const reread = await rereadAssignment(request, edited, bookingId);
      expect(reread.heldAssignments).toBe(1);
      expectWrites(reread, expectedWrites.slice(0, 1));
    },
  );
  await expectAssignmentAck(edit, bookingId, edited);

  // Act
  const move = await postAction(request, origin, 'saveAssignment', {
    bookingId,
    teamId: tomorrow.documentId,
    assigned_time_slot_overwrite: 'null',
  });

  // Assert
  await expectAssignmentAck(move, bookingId, moved);
  expectWrites(await rereadAssignment(request, moved, bookingId), expectedWrites);
});

test('rereads the Grace exception and the Linus optional assignment and held explicit clear', async ({
  request,
  baseURL,
}) => {
  // Arrange
  const origin = new URL(baseURL!).origin;
  const scenario = editableScenario();
  scenario.bookings[1].time_slots = [scenario.timeSlots[0]];
  const linusId = 'admin-booking-linus';
  const grace: Confirmation = {
    id: 1802,
    documentId: 'confirmation-admin-booking-grace',
    assigned_time_slot: scenario.timeSlots[2],
    assigned_team: null,
    assigned_time_slot_overwrite: null,
    additional_hint_text: null,
    confirmation_sent: false,
  };
  const linus: Confirmation = {
    ...grace,
    id: 1803,
    documentId: 'confirmation-admin-booking-linus',
    assigned_time_slot: scenario.timeSlots[1],
  };
  const cleared = { ...linus, assigned_time_slot: null };
  const expectedWrites: ExpectedAssignmentWrite[] = [
    { booking: bookingId, patch: { assigned_time_slot: 'admin-slot-3' } },
    { booking: linusId, patch: { assigned_time_slot: 'admin-slot-2' } },
    { booking: linusId, patch: { assigned_time_slot: null } },
  ];
  await signIn(request, origin, scenario);

  // Act
  const exception = await commitWithAssignmentHeld(
    () => postAction(request, origin, 'saveAssignment', { bookingId, timeSlotId: 'admin-slot-3' }),
    async () => {
      // Assert
      const held = await controlAdminBackend({ action: 'snapshot' });
      expect(held.bookings[1].confirmation).toEqual(grace);
      expectWrites(held, expectedWrites.slice(0, 1));
    },
  );

  // Assert
  await expectAssignmentAck(exception, bookingId, grace);
  expectWrites(await rereadAssignment(request, grace, bookingId), expectedWrites.slice(0, 1));

  // Act
  const assign = await postAction(request, origin, 'saveAssignment', {
    bookingId: linusId,
    timeSlotId: 'admin-slot-2',
  });

  // Assert
  await expectAssignmentAck(assign, linusId, linus);
  const assigned = await readAdminData(request, assignmentPath);
  expectLoadedConfirmation(assigned, linus, linusId);
  expect(assigned.data).toContainEqual(
    expect.objectContaining({
      bookings: expect.arrayContaining([
        expect.objectContaining({ documentId: linusId, time_slots: [] }),
      ]),
    }),
  );
  expectWrites(assigned.snapshot, expectedWrites.slice(0, 2));

  // Act
  const clear = await commitWithAssignmentHeld(
    () => postAction(request, origin, 'saveAssignment', { bookingId: linusId, timeSlotId: '' }),
    async () => {
      // Assert
      const held = await rereadAssignment(request, cleared, linusId);
      expect(held.heldAssignments).toBe(1);
      expectWrites(held, expectedWrites);
    },
  );

  // Assert
  await expectAssignmentAck(clear, linusId, cleared);
  const finalRead = await readAdminData(request, assignmentPath);
  expectLoadedConfirmation(finalRead, cleared, linusId);
  expectLoadedConfirmation(finalRead, grace, bookingId);
  expectWrites(finalRead.snapshot, expectedWrites);
});

function capacityScenario(capacities: [number, number, number]): AdminScenario {
  const scenario = editableScenario();
  scenario.timeSlots.forEach((slot, index) => {
    slot.max_bookings = capacities[index];
  });
  return scenario;
}

function freshConfirmation(
  booking: AdminScenario['bookings'][number],
  slot: Confirmation['assigned_time_slot'],
): Confirmation {
  return {
    id: 1000 + booking.id,
    documentId: `confirmation-${booking.documentId}`,
    assigned_time_slot: slot,
    assigned_team: null,
    assigned_time_slot_overwrite: null,
    additional_hint_text: null,
    confirmation_sent: false,
  };
}

function expectLoadedCapacities(read: AdminRead, timeSlots: AdminScenario['timeSlots']): void {
  expect(read.requests).toContainEqual(
    expect.objectContaining({ method: 'GET', path: '/api/time-slots', status: 200 }),
  );
  expect(read.data).toContainEqual(
    expect.objectContaining({
      error: null,
      timeSlots: timeSlots.map(({ documentId, max_bookings }) =>
        expect.objectContaining({ documentId, max_bookings }),
      ),
    }),
  );
}

function expectLoadedMembers(
  read: AdminRead,
  timeSlots: AdminScenario['timeSlots'],
  expected: string[][],
): void {
  const loader = read.data.find(
    (node): node is { bookings: AdminBooking[] } =>
      typeof node === 'object' &&
      node !== null &&
      'bookings' in node &&
      Array.isArray(node.bookings),
  );
  expect(loader).toBeDefined();
  expect(
    timeSlots.map(({ documentId }) =>
      loader!.bookings
        .filter(({ confirmation }) => confirmation?.assigned_time_slot?.documentId === documentId)
        .map((booking) => booking.documentId)
        .sort(),
    ),
  ).toEqual(expected.map((members) => [...members].sort()));
}

test('capacity override writes opt-in on both admissions and the below-capacity refill', async ({
  request,
  baseURL,
}) => {
  // Arrange
  const origin = new URL(baseURL!).origin;
  const scenario = capacityScenario([1, 1, 1]);
  const [ada, grace, , zoe] = scenario.bookings;
  const [slot] = scenario.timeSlots;
  const original = freshConfirmation(grace, slot);
  grace.confirmation = original;
  const admitted = freshConfirmation(zoe, slot);
  const graceCleared = { ...original, assigned_time_slot: null };
  const zoeCleared = { ...admitted, assigned_time_slot: null };
  const optedIn = { timeSlotId: slot.documentId, allow_capacity_override: 'true' };
  const optedInWrite = { assigned_time_slot: slot.documentId, allow_capacity_override: true };
  const expectedWrites = [
    { booking: zoe.documentId, patch: optedInWrite },
    { booking: zoe.documentId, patch: { assigned_time_slot: null } },
    { booking: bookingId, patch: { assigned_time_slot: null } },
    { booking: bookingId, patch: optedInWrite },
    { booking: zoe.documentId, patch: optedInWrite },
  ];
  await signIn(request, origin, scenario);

  // Act
  const firstAdmission = await postAction(request, origin, 'saveAssignment', {
    bookingId: zoe.documentId,
    ...optedIn,
  });

  // Assert
  await expectAssignmentAck(firstAdmission, zoe.documentId, admitted);
  const firstRead = await readAdminData(request, assignmentPath);
  expectLoadedConfirmation(firstRead, admitted, zoe.documentId);
  expectLoadedConfirmation(firstRead, original, bookingId);
  expectWrites(firstRead.snapshot, expectedWrites.slice(0, 1));

  // Act
  const clearZoe = await postAction(request, origin, 'saveAssignment', {
    bookingId: zoe.documentId,
    timeSlotId: '',
  });
  await expectAssignmentAck(clearZoe, zoe.documentId, zoeCleared);
  const clearGrace = await postAction(request, origin, 'saveAssignment', {
    bookingId,
    timeSlotId: '',
  });

  // Assert
  await expectAssignmentAck(clearGrace, bookingId, graceCleared);
  const vacant = await readAdminData(request, assignmentPath);
  expectLoadedConfirmation(vacant, graceCleared, bookingId);
  expectLoadedConfirmation(vacant, zoeCleared, zoe.documentId);
  expectWrites(vacant.snapshot, expectedWrites.slice(0, 3));

  // Act: the mounted owner keeps the destination opt-in set even below capacity.
  const refill = await postAction(request, origin, 'saveAssignment', { bookingId, ...optedIn });
  await expectAssignmentAck(refill, bookingId, original);
  const secondAdmission = await postAction(request, origin, 'saveAssignment', {
    bookingId: zoe.documentId,
    ...optedIn,
  });

  // Assert
  await expectAssignmentAck(secondAdmission, zoe.documentId, admitted);
  const reloaded = await readAdminData(request, assignmentPath);
  expectLoadedCapacities(reloaded, scenario.timeSlots);
  expectLoadedConfirmation(reloaded, original, bookingId);
  expectLoadedConfirmation(reloaded, admitted, zoe.documentId);
  expectLoadedConfirmation(reloaded, ada.confirmation, ada.documentId);
  expectWrites(reloaded.snapshot, expectedWrites);
});

test('independent slot capacities persist a team assignment, chooser move and chooser refill', async ({
  request,
  baseURL,
}) => {
  // Arrange
  const origin = new URL(baseURL!).origin;
  const scenario = capacityScenario([1, 3, 2]);
  scenario.config.max_time_slots = 1;
  const [ada, grace, , zoe] = scenario.bookings;
  const [first, second, third] = scenario.timeSlots;
  const today = { id: 1102, documentId: 'team-today', name: 'Today', date: teamDate };
  scenario.teams = [today];
  const original = freshConfirmation(grace, first);
  grace.confirmation = original;
  const teamed = { ...original, assigned_time_slot: third, assigned_team: today };
  const moved = { ...teamed, assigned_time_slot: second };
  const refilled = freshConfirmation(zoe, third);
  const expectedWrites = [
    ...graceWrites([
      { assigned_time_slot: third.documentId, assigned_team: today.documentId },
      { assigned_time_slot: second.documentId },
    ]),
    { booking: zoe.documentId, patch: { assigned_time_slot: third.documentId } },
  ];
  await signIn(request, origin, scenario);
  const before = await readAdminData(request, assignmentPath);
  expectLoadedConfirmation(before, original, bookingId);
  expectLoadedConfirmation(before, ada.confirmation, ada.documentId);
  expectWrites(before.snapshot, []);

  // Act
  const assignTeam = await postAction(request, origin, 'saveAssignment', {
    bookingId,
    timeSlotId: third.documentId,
    teamId: today.documentId,
  });
  await expectAssignmentAck(assignTeam, bookingId, teamed);
  const teamRead = await readAdminData(request, assignmentPath);
  expectLoadedConfirmation(teamRead, teamed, bookingId);
  expectLoadedConfirmation(teamRead, ada.confirmation, ada.documentId);
  expectLoadedMembers(teamRead, scenario.timeSlots, [[], [], [ada.documentId, bookingId]]);
  expectWrites(teamRead.snapshot, expectedWrites.slice(0, 1));

  // Act
  const move = await postAction(request, origin, 'saveAssignment', {
    bookingId,
    timeSlotId: second.documentId,
  });
  await expectAssignmentAck(move, bookingId, moved);
  const refill = await postAction(request, origin, 'saveAssignment', {
    bookingId: zoe.documentId,
    timeSlotId: third.documentId,
  });

  // Assert
  await expectAssignmentAck(refill, zoe.documentId, refilled);
  const reloaded = await readAdminData(request, assignmentPath);
  expect(reloaded.data).toContainEqual(
    expect.objectContaining({ config: expect.objectContaining({ max_time_slots: 1 }) }),
  );
  expectLoadedCapacities(reloaded, scenario.timeSlots);
  expectLoadedConfirmation(reloaded, moved, bookingId);
  expectLoadedConfirmation(reloaded, refilled, zoe.documentId);
  expectLoadedConfirmation(reloaded, ada.confirmation, ada.documentId);
  expectLoadedMembers(reloaded, scenario.timeSlots, [
    [],
    [bookingId],
    [ada.documentId, zoe.documentId],
  ]);
  expectWrites(reloaded.snapshot, expectedWrites);
});

test('overfull slot cleanup writes only a null slot and rereads the surviving member', async ({
  request,
  baseURL,
}) => {
  // Arrange
  const origin = new URL(baseURL!).origin;
  const scenario = capacityScenario([1, 3, 3]);
  const [ada, grace, , zoe] = scenario.bookings;
  const [slot] = scenario.timeSlots;
  const surviving = { ...ada.confirmation!, assigned_time_slot: slot };
  const original = freshConfirmation(grace, slot);
  const cleared = { ...original, assigned_time_slot: null };
  ada.confirmation = surviving;
  grace.confirmation = original;
  await signIn(request, origin, scenario);
  const before = await readAdminData(request, assignmentPath);
  expectLoadedCapacities(before, scenario.timeSlots);
  expectLoadedConfirmation(before, original, bookingId);
  expectLoadedConfirmation(before, surviving, ada.documentId);
  expectWrites(before.snapshot, []);

  // Act
  const clear = await postAction(request, origin, 'saveAssignment', { bookingId, timeSlotId: '' });

  // Assert
  await expectAssignmentAck(clear, bookingId, cleared);
  const reloaded = await readAdminData(request, assignmentPath);
  expectLoadedCapacities(reloaded, scenario.timeSlots);
  expectLoadedConfirmation(reloaded, cleared, bookingId);
  expectLoadedConfirmation(reloaded, surviving, ada.documentId);
  expectLoadedConfirmation(reloaded, null, zoe.documentId);
  expectWrites(reloaded.snapshot, graceWrites([{ assigned_time_slot: null }]));
});

test('held capacity assignment rereads before acknowledgment, then persists a move and slot-only clear', async ({
  request,
  baseURL,
}) => {
  // Arrange
  const origin = new URL(baseURL!).origin;
  const scenario = capacityScenario([1, 1, 1]);
  const [ada, grace] = scenario.bookings;
  const [first, second] = scenario.timeSlots;
  const assigned = freshConfirmation(grace, first);
  const moved = { ...assigned, assigned_time_slot: second };
  const cleared = { ...assigned, assigned_time_slot: null };
  const expectedWrites = graceWrites([
    { assigned_time_slot: first.documentId },
    { assigned_time_slot: second.documentId },
    { assigned_time_slot: null },
  ]);
  await signIn(request, origin, scenario);

  // Act
  const assign = await commitWithAssignmentHeld(
    () =>
      postAction(request, origin, 'saveAssignment', { bookingId, timeSlotId: first.documentId }),
    async () => {
      // Assert
      const held = await rereadAssignment(request, assigned, bookingId);
      expect(held.heldAssignments).toBe(1);
      expectWrites(held, expectedWrites.slice(0, 1));
    },
  );
  await expectAssignmentAck(assign, bookingId, assigned);

  // Act
  const move = await postAction(request, origin, 'saveAssignment', {
    bookingId,
    timeSlotId: second.documentId,
  });

  // Assert
  await expectAssignmentAck(move, bookingId, moved);
  expectWrites(await rereadAssignment(request, moved, bookingId), expectedWrites.slice(0, 2));

  // Act
  const clear = await postAction(request, origin, 'saveAssignment', { bookingId, timeSlotId: '' });

  // Assert
  await expectAssignmentAck(clear, bookingId, cleared);
  const reloaded = await readAdminData(request, assignmentPath);
  expectLoadedCapacities(reloaded, scenario.timeSlots);
  expectLoadedConfirmation(reloaded, cleared, bookingId);
  expectLoadedConfirmation(reloaded, ada.confirmation, ada.documentId);
  expect(reloaded.snapshot.heldAssignments).toBe(0);
  expectWrites(reloaded.snapshot, expectedWrites);
});

test('held assignment allows an independent booking to commit before the acknowledged target moves again', async ({
  request,
  baseURL,
}) => {
  // Arrange
  const origin = new URL(baseURL!).origin;
  const scenario = editableScenario();
  const [, grace, , zoe] = scenario.bookings;
  const [first, second, third] = scenario.timeSlots;
  const original = freshConfirmation(grace, first);
  grace.confirmation = original;
  const moved = { ...original, assigned_time_slot: second };
  const independent = freshConfirmation(zoe, first);
  const successor = { ...original, assigned_time_slot: third };
  const expectedWrites = [
    { booking: bookingId, patch: { assigned_time_slot: second.documentId } },
    { booking: zoe.documentId, patch: { assigned_time_slot: first.documentId } },
    { booking: bookingId, patch: { assigned_time_slot: third.documentId } },
  ];
  await signIn(request, origin, scenario);

  // Act
  const firstMove = await commitWithAssignmentHeld(
    () =>
      postAction(request, origin, 'saveAssignment', { bookingId, timeSlotId: second.documentId }),
    async () => {
      expectWrites(await controlAdminBackend({ action: 'snapshot' }), expectedWrites.slice(0, 1));
      const separate = await postAction(request, origin, 'saveAssignment', {
        bookingId: zoe.documentId,
        timeSlotId: first.documentId,
      });

      // Assert
      await expectAssignmentAck(separate, zoe.documentId, independent);
      const held = await readAdminData(request, assignmentPath);
      expectLoadedConfirmation(held, moved, bookingId);
      expectLoadedConfirmation(held, independent, zoe.documentId);
      expect(held.snapshot.heldAssignments).toBe(1);
      expectWrites(held.snapshot, expectedWrites.slice(0, 2));
    },
  );
  await expectAssignmentAck(firstMove, bookingId, moved);
  const acknowledged = await controlAdminBackend({ action: 'snapshot' });
  expect(acknowledged.heldAssignments).toBe(0);
  expectWrites(acknowledged, expectedWrites.slice(0, 2));

  // Act: mounted tests own scheduling; this request checks forwarding after the first acknowledgment.
  const nextMove = await commitWithAssignmentHeld(
    () =>
      postAction(request, origin, 'saveAssignment', { bookingId, timeSlotId: third.documentId }),
    async () => {
      // Assert
      const held = await controlAdminBackend({ action: 'snapshot' });
      expect(held.heldAssignments).toBe(1);
      expectWrites(held, expectedWrites);
    },
  );

  // Assert
  await expectAssignmentAck(nextMove, bookingId, successor);
  const reloaded = await readAdminData(request, assignmentPath);
  expectLoadedConfirmation(reloaded, successor, bookingId);
  expectLoadedConfirmation(reloaded, independent, zoe.documentId);
  expectWrites(reloaded.snapshot, expectedWrites);
});

function inventoryReads(snapshot: AdminSnapshot): Array<[string, string | null, number]> {
  return snapshot.requests
    .filter(({ path }) => path === '/api/time-slots')
    .map(({ method, query, status }) => [
      method,
      new URLSearchParams(query).get('pagination[page]'),
      status,
    ]);
}

for (const outcome of [503, 'disconnect'] as const) {
  test(`assignment inventory page 2 ${outcome} returns no partial inventory and fresh reads recover`, async ({
    request,
    baseURL,
  }) => {
    // Arrange
    const scenario = createAdminScenario();
    const completeReads = [
      ['GET', '1', 200],
      ['GET', '2', 200],
    ];
    await signIn(request, new URL(baseURL!).origin, scenario);
    // Follow the login's overview redirect before arming the assignment inventory failure.
    const overview = await request.get('/admin', { maxRedirects: 0 });
    expect(overview.status()).toBe(200);
    const afterOverview = await controlAdminBackend({ action: 'snapshot' });
    expect(inventoryReads(afterOverview)).toEqual(completeReads);
    await controlAdminBackend({
      action: 'fail',
      failure: { stage: 'time-slots', page: 2, outcome, once: true },
    });

    // Act
    const failed = await readAdminData(request, assignmentPath);

    // Assert
    const failedReads = [
      ...completeReads,
      ['GET', '1', 200],
      ['GET', '2', outcome === 503 ? 503 : 0],
    ];
    expect(inventoryReads(failed.snapshot)).toEqual(failedReads);
    expect(failed.data).toContainEqual(
      expect.objectContaining({
        timeSlots: [],
        error: 'Zeitslots konnten nicht geladen werden. Bitte versuche es erneut.',
      }),
    );

    // Act
    const recovered = await readAdminData(request, assignmentPath);

    // Assert
    expect(inventoryReads(recovered.snapshot)).toEqual([...failedReads, ...completeReads]);
    expect(recovered.data).toContainEqual(
      expect.objectContaining({
        timeSlots: scenario.timeSlots.map(({ documentId }) =>
          expect.objectContaining({ documentId }),
        ),
        error: null,
      }),
    );
    expectWrites(recovered.snapshot, []);
  });
}

test('email delivery rereads sent flags after uncertainty, unrelated success and rejected resend', async ({
  request,
  baseURL,
}) => {
  // Arrange
  const origin = new URL(baseURL!).origin;
  const scenario = assignedScenario(0, editedTime);
  const grace = scenario.bookings[1];
  const zoe = scenario.bookings[3];
  const [graceId, zoeId] = [grace.documentId, zoe.documentId];
  const graceConfirmation = grace.confirmation!;
  const zoeConfirmation = {
    ...graceConfirmation,
    id: 904,
    documentId: 'admin-confirmation-zoe',
    assigned_time_slot: scenario.timeSlots[2],
    assigned_time_slot_overwrite: null,
  };
  zoe.confirmation = zoeConfirmation;
  const timeZone = 'Asia/Tokyo';
  scenario.config.time_zone = timeZone;
  const uncertain = {
    success: false,
    deliveryUncertain: true as const,
    error: 'SMTP accepted; sent flag persistence failed',
  };
  const rejected = {
    success: false,
    error: 'Assignment removed before transport. Assign a slot and preview again.',
  };
  const sent = { success: true };
  scenario.sendResults[graceId] = uncertain;
  await signIn(request, origin, scenario);
  function send(target: string): Promise<APIResponse> {
    return postAction(request, origin, 'sendEmails', {
      bookingIds: JSON.stringify([target]),
      customizations: '{}',
      timeZone,
    });
  }
  async function expectPersisted(
    graceSent: boolean,
    requests: string[],
    deliveries: string[],
  ): Promise<void> {
    const read = await readAdminData(request, emailPath);
    expectLoadedConfirmation(read, { ...graceConfirmation, confirmation_sent: graceSent }, graceId);
    expectLoadedConfirmation(read, { ...zoeConfirmation, confirmation_sent: true }, zoeId);
    expect(read.snapshot.deliveries.map(({ bookingId }) => bookingId)).toEqual(deliveries);
    expect(
      read.snapshot.requests.filter(({ path }) => path === sendPath).map(({ body }) => body),
    ).toEqual(requests.map((target) => ({ bookingIds: [target], customizations: {}, timeZone })));
  }

  // Act
  const initial = await send(graceId);
  // Assert
  await expectAction(initial, 'failure', 502, {
    error:
      'Die E-Mail-Zustellung konnte nicht bestätigt werden. Prüfe vor einem erneuten Versand den Versandstatus.',
    results: { [graceId]: uncertain },
  });
  // Act
  const ordinary = await send(zoeId);
  // Assert
  await expectAction(ordinary, 'success', 200, { success: true, results: { [zoeId]: sent } });
  await expectPersisted(false, [graceId, zoeId], [graceId, zoeId]);

  // Act
  await controlAdminBackend({ action: 'send-result', bookingId: graceId, result: rejected });
  const resend = await send(graceId);
  // Assert
  await expectAction(resend, 'success', 200, { success: true, results: { [graceId]: rejected } });
  await expectPersisted(false, [graceId, zoeId, graceId], [graceId, zoeId]);

  // Act
  await controlAdminBackend({ action: 'send-result', bookingId: graceId, result: sent });
  const retry = await send(graceId);
  // Assert
  await expectAction(retry, 'success', 200, { success: true, results: { [graceId]: sent } });
  await expectPersisted(true, [graceId, zoeId, graceId, graceId], [graceId, zoeId, graceId]);
});

for (const { stage, page: failedPage, outcome } of [
  { stage: 'bookings', page: 1, outcome: 503 },
  { stage: 'bookings', page: 1, outcome: 'disconnect' },
  { stage: 'bookings', page: 2, outcome: 503 },
  { stage: 'bookings', page: 2, outcome: 'disconnect' },
  { stage: 'config', page: undefined, outcome: 503 },
  { stage: 'config', page: undefined, outcome: 'disconnect' },
] as const) {
  test(`overview read ${stage} page ${failedPage ?? 'single'} ${outcome} preserves healthy data and recovers`, async ({
    request,
    baseURL,
  }) => {
    // Arrange
    const scenario = createAdminScenario();
    await signIn(request, new URL(baseURL!).origin, scenario);
    const healthyBookings = scenario.bookings.map(({ documentId }) =>
      expect.objectContaining({ documentId }),
    );
    const healthyConfig = expect.objectContaining({
      time_zone: scenario.config.time_zone,
      max_time_slots: scenario.config.max_time_slots,
      route_planning_deadline: scenario.config.route_planning_deadline,
      final_deadline: scenario.config.final_deadline,
    });
    const healthyInventory = {
      timeSlots: scenario.timeSlots.map(({ documentId, available_reservations }) =>
        expect.objectContaining({ documentId, available_reservations }),
      ),
      inventoryError: null,
    };
    const readSequence = (
      requests: AdminSnapshot['requests'],
    ): Array<[string, string, string | null, number]> =>
      requests.map(({ method, path, query, status }) => [
        method,
        path,
        new URLSearchParams(query).get('pagination[page]'),
        status,
      ]);
    const healthyInventoryReads = [
      ['GET', '/api/time-slots', '1', 200],
      ['GET', '/api/time-slots', '2', 200],
    ];
    const healthySequence = [
      ['GET', '/api/users/me', null, 200],
      ['GET', '/api/bookings', '1', 200],
      ['GET', '/api/bookings', '2', 200],
      ['GET', '/api/config', null, 200],
      ['GET', '/api/teams', '1', 200],
      ...healthyInventoryReads,
    ];
    const before = await controlAdminBackend({ action: 'snapshot' });
    const overview = await request.get('/admin', { maxRedirects: 0 });
    expect(overview.status()).toBe(200);
    const initial = await controlAdminBackend({ action: 'snapshot' });
    expect(readSequence(initial.requests.slice(before.requests.length))).toEqual(healthySequence);
    await controlAdminBackend({
      action: 'fail',
      failure: { stage, page: failedPage, outcome, once: true },
    });

    // Act
    const failed = await readAdminData(request, '/admin');

    // Assert
    const failureStatus = outcome === 'disconnect' ? 0 : outcome;
    expect(readSequence(failed.requests)).toEqual([
      ['GET', '/api/users/me', null, 200],
      ['GET', '/api/bookings', '1', failedPage === 1 ? failureStatus : 200],
      ...(failedPage === 1
        ? []
        : [['GET', '/api/bookings', '2', failedPage === 2 ? failureStatus : 200]]),
      ['GET', '/api/config', null, stage === 'config' ? failureStatus : 200],
      ...healthyInventoryReads,
    ]);
    expect(failed.data).toContainEqual(
      expect.objectContaining({
        bookings: stage === 'bookings' ? [] : healthyBookings,
        bookingsError:
          stage === 'bookings'
            ? 'Buchungen konnten nicht geladen werden. Bitte versuche es erneut.'
            : null,
        config: stage === 'config' ? null : healthyConfig,
        configError:
          stage === 'config'
            ? 'Konfiguration konnte nicht geladen werden. Bitte versuche es erneut.'
            : null,
      }),
    );
    expect(failed.data).toContainEqual(healthyInventory);

    // Act
    const recovered = await readAdminData(request, '/admin');

    // Assert
    expect(readSequence(recovered.requests)).toEqual(healthySequence);
    expect(recovered.data).toContainEqual(
      expect.objectContaining({
        bookings: healthyBookings,
        bookingsError: null,
        config: healthyConfig,
        configError: null,
      }),
    );
    expect(recovered.data).toContainEqual(healthyInventory);
  });
}

test('writes exact ordered daily-team CRUD and rereads the paginated duplicate names and deletion', async ({
  request,
  baseURL,
}) => {
  // Arrange
  const origin = new URL(baseURL!).origin;
  await signIn(request, origin, editableScenario());
  const first: Team = { documentId: 'admin-team-1101', name: 'Team 1', date: teamDate };
  const second: Team = { documentId: 'admin-team-1102', name: 'Team 2', date: teamDate };
  const renamed: Team = { ...first, name: 'Evening team' };
  const duplicate: Team = { ...renamed, documentId: 'admin-team-1103' };

  // Act
  for (const team of [first, second]) {
    const response = await postAction(request, origin, 'createTeam', {
      name: team.name,
      date: team.date,
    });
    await expectAction(response, 'success', 200, { team });
  }
  const rename = await postAction(request, origin, 'renameTeam', {
    teamId: first.documentId,
    name: '  Evening team  ',
  });
  const create = await postAction(request, origin, 'createTeam', {
    name: '  Evening team  ',
    date: teamDate,
  });

  // Assert
  await expectAction(rename, 'success', 200, { team: renamed });
  await expectAction(create, 'success', 200, { team: duplicate });
  const storedFirst = { ...renamed, id: 1101 };
  const storedSecond = { ...second, id: 1102 };
  const storedDuplicate = { ...duplicate, id: 1103 };
  await rereadTeams(request, [storedFirst, storedSecond, storedDuplicate], ['1', '2']);

  // Act
  const remove = await postAction(request, origin, 'deleteTeam', { teamId: second.documentId });
  const { snapshot } = await rereadTeams(request, [storedFirst, storedDuplicate], ['1']);

  // Assert
  await expectAction(remove, 'success', 200, { deletedTeamId: second.documentId });
  expect(teamWrites(snapshot)).toStrictEqual([
    {
      method: 'POST',
      path: '/api/teams',
      status: 201,
      body: { data: { name: 'Team 1', date: teamDate } },
    },
    {
      method: 'POST',
      path: '/api/teams',
      status: 201,
      body: { data: { name: 'Team 2', date: teamDate } },
    },
    {
      method: 'PUT',
      path: `/api/teams/${first.documentId}`,
      status: 200,
      body: { data: { name: 'Evening team' } },
    },
    {
      method: 'POST',
      path: '/api/teams',
      status: 201,
      body: { data: { name: 'Evening team', date: teamDate } },
    },
    { method: 'DELETE', path: `/api/teams/${second.documentId}`, status: 204, body: undefined },
  ]);
});

test('rereads both saved teams and the independent booking before releasing the held rename', async ({
  request,
  baseURL,
}) => {
  // Arrange
  const origin = new URL(baseURL!).origin;
  const scenario = editableScenario();
  const first: Team = { documentId: 'team-first', name: 'First saved', date: teamDate };
  const second: Team = { documentId: 'team-second', name: 'Second saved', date: teamDate };
  scenario.teams = [
    { ...first, name: 'First', id: 1101 },
    { ...second, name: 'Second', id: 1102 },
  ];
  const savedTeams = [
    { ...first, id: 1101 },
    { ...second, id: 1102 },
  ];
  const expectedRenames = [first, second].map(({ documentId, name }) => ({
    method: 'PUT',
    path: `/api/teams/${documentId}`,
    status: 200,
    body: { data: { name } },
  }));
  const expectedAssignment = graceWrites([{ assigned_time_slot: 'admin-slot-1' }]);
  const confirmation: Confirmation = {
    id: 1802,
    documentId: 'confirmation-admin-booking-grace',
    assigned_time_slot: scenario.timeSlots[0],
    assigned_team: null,
    assigned_time_slot_overwrite: null,
    confirmation_sent: false,
    additional_hint_text: null,
  };
  await signIn(request, origin, scenario);
  await controlAdminBackend({ action: 'hold-team-write' });
  let actionSettled = false;

  // Act
  const pending = postAction(request, origin, 'renameTeam', {
    teamId: first.documentId,
    name: first.name,
  }).finally(() => {
    actionSettled = true;
  });
  const results = await Promise.allSettled([
    pending.then((response) => expectAction(response, 'success', 200, { team: first })),
    (async () => {
      try {
        await expect
          .poll(async () => (await controlAdminBackend({ action: 'snapshot' })).heldTeamWrites)
          .toBe(1);
        const independent = await postAction(request, origin, 'renameTeam', {
          teamId: second.documentId,
          name: second.name,
        });
        await expectAction(independent, 'success', 200, { team: second });
        await saveAssignment(request, origin, { timeSlotId: 'admin-slot-1' });
        const held = await rereadTeams(request, savedTeams, ['1']);

        // Assert
        expect(held.snapshot.heldTeamWrites).toBe(1);
        expect(actionSettled).toBe(false);
        expect(teamWrites(held.snapshot)).toStrictEqual(expectedRenames);
        expectWrites(held.snapshot, expectedAssignment);
        expectLoadedConfirmation(held, confirmation, bookingId);
      } finally {
        if ((await controlAdminBackend({ action: 'snapshot' })).heldTeamWrites === 1) {
          await controlAdminBackend({ action: 'release-team-write' });
        }
      }
    })(),
  ]);
  for (const result of results) {
    if (result.status === 'rejected') throw result.reason;
  }

  // Act
  const reloaded = await rereadTeams(request, savedTeams, ['1']);

  // Assert
  expectLoadedConfirmation(reloaded, confirmation, bookingId);
  expect(teamWrites(reloaded.snapshot)).toStrictEqual(expectedRenames);
  expectWrites(reloaded.snapshot, expectedAssignment);
});

test('rereads unchanged daily teams after rename 503 and the saved name after the identical retry', async ({
  request,
  baseURL,
}) => {
  // Arrange
  const origin = new URL(baseURL!).origin;
  const scenario = editableScenario();
  const saved = { id: 1101, documentId: 'team-first', name: 'Saved name', date: teamDate };
  const independent = {
    id: 1102,
    documentId: 'team-second',
    name: 'Independent team',
    date: teamDate,
  };
  scenario.teams = [saved, independent];
  await signIn(request, origin, scenario);
  await controlAdminBackend({
    action: 'fail',
    failure: { stage: 'team-write', outcome: 503, once: true },
  });
  const fields = { teamId: saved.documentId, name: 'New name' };
  const attemptedWrite = {
    method: 'PUT',
    path: `/api/teams/${saved.documentId}`,
    body: { data: { name: 'New name' } },
  };

  // Act
  const rejected = await postAction(request, origin, 'renameTeam', fields);
  const unchanged = await rereadTeams(request, [saved, independent], ['1']);

  // Assert
  await expectAction(rejected, 'failure', 502, {
    error:
      'Die Teamänderung konnte nicht gespeichert werden. Versuche es erneut oder verwirf die Änderung.',
  });
  expect(teamWrites(unchanged.snapshot)).toStrictEqual([{ ...attemptedWrite, status: 503 }]);

  // Act
  const accepted = await postAction(request, origin, 'renameTeam', fields);
  const renamed = { documentId: saved.documentId, date: teamDate, name: 'New name' };
  const { snapshot } = await rereadTeams(request, [{ ...saved, ...renamed }, independent], ['1']);

  // Assert
  await expectAction(accepted, 'success', 200, { team: renamed });
  expect(teamWrites(snapshot)).toStrictEqual([
    { ...attemptedWrite, status: 503 },
    { ...attemptedWrite, status: 200 },
  ]);
});

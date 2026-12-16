import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createAdminScenario,
  ADMIN_CREDENTIALS,
  ALTERNATE_ADMIN_CREDENTIALS,
  startAdminHttpBackend,
  type AdminHttpBackend,
} from './adminHttpBackend.ts';

const bookingReadQuery = {
  'populate[contact_person]': 'true',
  'populate[location]': 'true',
  'populate[children]': 'true',
  'populate[time_slots]': 'true',
  'populate[confirmation][populate][assigned_time_slot]': 'true',
  'populate[confirmation][populate][assigned_team]': 'true',
  sort: 'documentId:asc',
  'pagination[page]': '1',
  'pagination[pageSize]': '100',
};

const appointmentTimestamp = '2024-12-06T18:30:00.000Z';

function teamAssignmentScenario(): ReturnType<typeof createAdminScenario> {
  const scenario = createAdminScenario();
  scenario.config.route_planning_deadline = '2000-01-01T00:00:00.000Z';
  scenario.teams = Array.from({ length: 3 }, (_, index) => ({
    id: 1101 + index,
    documentId: `admin-team-${index + 1}`,
    name: `Team ${index + 1}`,
    date: index === 2 ? '2030-12-06' : '2030-12-05',
  }));
  scenario.bookings[0].confirmation!.assigned_team = scenario.teams[0];
  return scenario;
}

async function nativePost(
  backend: AdminHttpBackend,
  path: string,
  body: unknown,
  jwt: string | null,
): Promise<Response> {
  return fetch(`${backend.baseUrl}/api/auth/${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

async function waitForHeldResponse(
  backend: AdminHttpBackend,
  field: 'heldAssignments' | 'heldPreviews' | 'heldSends',
): Promise<void> {
  const timeout_ms = 2000;
  const startedAt_ms = Date.now();
  while (backend.command({ action: 'snapshot' })[field] !== 1) {
    assert.ok(Date.now() - startedAt_ms < timeout_ms, `${field} response was not held`);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

async function emailClient(backend: AdminHttpBackend): Promise<{
  jwt: string;
  post: (path: string, body: unknown) => Promise<Response>;
}> {
  const login = await fetch(`${backend.baseUrl}/api/auth/local`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...ADMIN_CREDENTIALS, deviceId: 'email-login' }),
  });
  assert.equal(login.status, 200);
  const { jwt } = await login.json();
  return {
    jwt,
    post: (path, body) =>
      fetch(`${backend.baseUrl}/api/booking-confirmations${path ? `/${path}` : ''}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
  };
}

test('SendEmails_PartialFailureAndRetry_Expect_PersistedSuccessesAndOnlyRequestedDispatches', async () => {
  // Arrange
  const scenario = createAdminScenario();
  scenario.config.time_zone = 'Asia/Tokyo';
  scenario.sendResults['admin-booking-grace'] = { success: false, error: 'Known render failure' };
  const backend = await startAdminHttpBackend(scenario, 0);
  try {
    const client = await emailClient(backend);
    const payload = {
      bookingIds: ['admin-booking-grace', 'admin-booking-zoe'],
      customizations: {},
      timeZone: 'Asia/Tokyo',
    };
    // Act
    const first = await client.post('send-emails', payload);
    // Assert
    assert.deepEqual(await first.json(), {
      results: {
        'admin-booking-grace': scenario.sendResults['admin-booking-grace'],
        'admin-booking-zoe': { success: true },
      },
    });
    const partial = backend.command({ action: 'snapshot' });
    assert.equal(partial.bookings[3].confirmation?.confirmation_sent, true);
    assert.equal(partial.bookings[1].confirmation, null);
    assert.deepEqual(
      partial.deliveries.map(({ bookingId }) => bookingId),
      ['admin-booking-zoe'],
    );
    backend.command({
      action: 'send-result',
      bookingId: 'admin-booking-grace',
      result: { success: true },
    });
    const retry = await client.post('send-emails', {
      ...payload,
      bookingIds: ['admin-booking-grace'],
    });
    assert.deepEqual(await retry.json(), { results: { 'admin-booking-grace': { success: true } } });
    const final = backend.command({ action: 'snapshot' });
    assert.equal(final.bookings[1].confirmation?.confirmation_sent, true);
    assert.equal(final.bookings[3].confirmation?.confirmation_sent, true);
    assert.deepEqual(
      final.deliveries.map(({ bookingId, timeZone, content }) => ({
        bookingId,
        timeZone,
        content,
      })),
      [
        {
          bookingId: 'admin-booking-zoe',
          timeZone: 'Asia/Tokyo',
          content: scenario.previews['admin-booking-zoe'],
        },
        {
          bookingId: 'admin-booking-grace',
          timeZone: 'Asia/Tokyo',
          content: scenario.previews['admin-booking-grace'],
        },
      ],
    );
    assert.deepEqual(
      final.requests.filter(({ path }) => path.endsWith('/send-emails')).map(({ body }) => body),
      [payload, { ...payload, bookingIds: ['admin-booking-grace'] }],
    );
    assert.deepEqual(final.violations, []);
  } finally {
    await backend.close();
  }
});

for (const [path, staleStatus] of [
  ['preview-email', 400],
  ['send-emails', 200],
] as const) {
  test(`EmailFixture_${path}_Expect_StaleConfiguredZoneRejectedBeforeDispatch`, async () => {
    // Arrange
    const scenario = createAdminScenario();
    const backend = await startAdminHttpBackend(scenario, 0);
    try {
      const client = await emailClient(backend);
      const bookingIds = ['admin-booking-grace', 'admin-booking-zoe'];
      const error =
        'Request timeZone differs from current Config.time_zone. Refresh configuration data and preview before sending.';
      const inputs =
        path === 'preview-email'
          ? { bookingId: 'admin-booking-grace' }
          : { bookingIds, customizations: {} };
      backend.command({ action: 'mail-zone', timeZone: 'Asia/Tokyo' });

      // Act
      const stale = await client.post(path, { ...inputs, timeZone: 'Europe/Berlin' });

      // Assert
      assert.equal(stale.status, staleStatus);
      const outcome = await stale.json();
      if (path === 'preview-email') {
        assert.equal(outcome.error.message, error);
      } else {
        assert.deepEqual(outcome, {
          results: Object.fromEntries(bookingIds.map((id) => [id, { success: false, error }])),
        });
      }
      const snapshot = backend.command({ action: 'snapshot' });
      assert.deepEqual(snapshot.deliveries, []);
      assert.deepEqual(snapshot.bookings, scenario.bookings);
      assert.deepEqual(snapshot.violations, []);

      // Act
      const current = await client.post(path, { ...inputs, timeZone: 'Asia/Tokyo' });

      // Assert
      assert.equal(current.status, 200);
    } finally {
      await backend.close();
    }
  });
}

for (const outcome of [
  'disconnect',
  'disconnect-after-dispatch',
  'malformed-after-dispatch',
] as const) {
  test(`SendEmails_${outcome}_Expect_FaultAtDocumentedDispatchBoundary`, async () => {
    // Arrange
    const backend = await startAdminHttpBackend(createAdminScenario(), 0);
    try {
      const client = await emailClient(backend);
      const payload = {
        bookingIds: ['admin-booking-grace'],
        customizations: {},
        timeZone: 'Europe/Berlin',
      };
      backend.command({ action: 'fail', failure: { stage: 'send-emails', outcome, once: true } });
      // Act
      const sent = client.post('send-emails', payload);
      // Assert
      if (outcome === 'malformed-after-dispatch') {
        const response = await sent;
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), {
          results: { 'admin-booking-grace': { success: 'invalid' } },
        });
      } else await assert.rejects(sent);
      const snapshot = backend.command({ action: 'snapshot' });
      const dispatched = outcome !== 'disconnect';
      assert.equal(snapshot.deliveries.length, dispatched ? 1 : 0);
      assert.equal(snapshot.bookings[1].confirmation?.confirmation_sent ?? false, dispatched);
      assert.deepEqual(snapshot.violations, []);
      assert.equal((await client.post('send-emails', payload)).status, 200);
      assert.equal(backend.command({ action: 'snapshot' }).deliveries.length, dispatched ? 2 : 1);
    } finally {
      await backend.close();
    }
  });
}

for (const [failure, error] of [
  ['TransportRejection', 'Transport invoked then rejected'],
  ['FlagPersistenceFailure', 'SMTP accepted; sent flag persistence failed'],
]) {
  test(`SendEmails_${failure}_Expect_UncertaintyWithoutPersistedSentFlag`, async () => {
    // Arrange
    const scenario = createAdminScenario();
    const result = { success: false, error, deliveryUncertain: true as const };
    scenario.sendResults['admin-booking-grace'] = result;
    const backend = await startAdminHttpBackend(scenario, 0);
    try {
      const client = await emailClient(backend);
      // Act
      const response = await client.post('send-emails', {
        bookingIds: ['admin-booking-grace'],
        customizations: {},
        timeZone: 'Europe/Berlin',
      });
      // Assert
      assert.deepEqual(await response.json(), { results: { 'admin-booking-grace': result } });
      const snapshot = backend.command({ action: 'snapshot' });
      assert.equal(snapshot.bookings[1].confirmation, null);
      assert.deepEqual(
        snapshot.deliveries.map(({ bookingId }) => bookingId),
        ['admin-booking-grace'],
      );
      assert.deepEqual(snapshot.violations, []);
    } finally {
      await backend.close();
    }
  });
}

test('SendEmails_UnsavedCustomization_Expect_KnownFailureUntilSavedValuesAgree', async () => {
  // Arrange
  const scenario = createAdminScenario();
  scenario.config.time_zone = 'Asia/Tokyo';
  scenario.config.route_planning_deadline = '2000-01-01T00:00:00.000Z';
  const backend = await startAdminHttpBackend(scenario, 0);
  try {
    const client = await emailClient(backend);
    const customization = {
      additional_hint_text: 'Saved first line\nSecond line',
      assigned_time_slot_overwrite: null,
    };
    const payload = {
      bookingIds: ['admin-booking-grace'],
      customizations: { 'admin-booking-grace': customization },
      timeZone: 'Asia/Tokyo',
    };
    // Act
    const rejected = await client.post('send-emails', payload);
    // Assert
    assert.deepEqual(await rejected.json(), {
      results: {
        'admin-booking-grace': {
          success: false,
          error: 'Customization differs from saved values. Save and preview again.',
        },
      },
    });
    assert.deepEqual(backend.command({ action: 'snapshot' }).deliveries, []);
    assert.equal(
      (await client.post('', { data: { booking: 'admin-booking-grace', ...customization } }))
        .status,
      201,
    );
    assert.deepEqual(await (await client.post('send-emails', payload)).json(), {
      results: { 'admin-booking-grace': { success: true } },
    });
    const snapshot = backend.command({ action: 'snapshot' });
    assert.deepEqual(snapshot.deliveries[0].customization, customization);
    assert.equal(snapshot.bookings[1].confirmation?.assigned_time_slot_overwrite, null);
    assert.equal(snapshot.bookings[1].confirmation?.confirmation_sent, true);
    const query = new URLSearchParams(bookingReadQuery);
    const read = await fetch(`${backend.baseUrl}/api/bookings?${query}`, {
      headers: { Authorization: `Bearer ${client.jwt}` },
    });
    assert.equal(read.status, 200);
    const inventory = await read.json();
    assert.equal(inventory.data[1].documentId, 'admin-booking-grace');
    assert.equal(inventory.data[1].confirmation.confirmation_sent, true);
    assert.equal(inventory.data[1].confirmation.assigned_time_slot_overwrite, null);
    const afterRead = backend.command({ action: 'snapshot' });
    assert.deepEqual(afterRead.bookings, snapshot.bookings);
    assert.deepEqual(afterRead.deliveries, snapshot.deliveries);
    assert.deepEqual(snapshot.violations, []);
  } finally {
    await backend.close();
  }
});

test('SendEmails_HeldResponse_Expect_PersistedFlagBeforeAcknowledgmentAndExplicitDrain', async () => {
  // Arrange
  const backend = await startAdminHttpBackend(createAdminScenario(), 0);
  try {
    const client = await emailClient(backend);
    const payload = {
      bookingIds: ['admin-booking-grace'],
      customizations: {},
      timeZone: 'Europe/Berlin',
    };
    backend.command({ action: 'hold-send' });
    // Act
    const pending = client.post('send-emails', payload);
    await waitForHeldResponse(backend, 'heldSends');
    // Assert
    assert.equal(
      backend.command({ action: 'snapshot' }).bookings[1].confirmation?.confirmation_sent,
      true,
    );
    assert.equal(backend.command({ action: 'snapshot' }).deliveries.length, 1);
    assert.throws(
      () => backend.command({ action: 'reset', scenario: createAdminScenario() }),
      /Release held sends/,
    );
    backend.command({ action: 'release-send' });
    assert.equal((await pending).status, 200);
    assert.equal(backend.command({ action: 'snapshot' }).heldSends, 0);
    backend.command({ action: 'hold-send' });
    const abandoned = client.post('send-emails', payload);
    await waitForHeldResponse(backend, 'heldSends');
    assert.deepEqual(backend.command({ action: 'finish' }).violations, [
      'Send response left held at teardown',
    ]);
    assert.equal((await abandoned).status, 200);
    backend.command({ action: 'reset', scenario: createAdminScenario() });
    assert.deepEqual(backend.command({ action: 'snapshot' }).deliveries, []);
  } finally {
    await backend.close();
  }
});

for (const rejection of ['missing JWT', 'expired JWT', 'nonadmin role'] as const) {
  test(`SendEmails_${rejection}_Expect_NoDispatchOrSentMutation`, async () => {
    // Arrange
    const scenario = createAdminScenario();
    if (rejection === 'nonadmin role') scenario.role = 'authenticated';
    const backend = await startAdminHttpBackend(scenario, 0);
    try {
      const client = await emailClient(backend);
      if (rejection === 'expired JWT') backend.command({ action: 'expire-access' });
      // Act
      const response = await fetch(`${backend.baseUrl}/api/booking-confirmations/send-emails`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(rejection === 'missing JWT' ? {} : { Authorization: `Bearer ${client.jwt}` }),
        },
        body: JSON.stringify({
          bookingIds: ['admin-booking-grace'],
          customizations: {},
          timeZone: 'Europe/Berlin',
        }),
      });
      // Assert
      assert.equal(response.status, rejection === 'nonadmin role' ? 403 : 401);
      const snapshot = backend.command({ action: 'snapshot' });
      assert.deepEqual(snapshot.deliveries, []);
      assert.deepEqual(snapshot.bookings, scenario.bookings);
      assert.deepEqual(snapshot.violations, []);
    } finally {
      await backend.close();
    }
  });
}

test('NativeRole_RevokedAfterLogin_Expect_ReadVerifiedRoleAndRejectDeliveryWithoutDispatch', async () => {
  // Arrange
  const backend = await startAdminHttpBackend(createAdminScenario(), 0);
  try {
    const client = await emailClient(backend);
    backend.command({ action: 'role', role: 'authenticated' });
    // Act
    const user = await fetch(`${backend.baseUrl}/api/users/me?populate=role`, {
      headers: { Authorization: `Bearer ${client.jwt}` },
    });
    const delivery = await client.post('send-emails', {
      bookingIds: ['admin-booking-grace'],
      customizations: {},
      timeZone: 'Europe/Berlin',
    });
    // Assert
    assert.equal((await user.json()).role.type, 'authenticated');
    assert.equal(delivery.status, 403);
    assert.deepEqual(backend.command({ action: 'snapshot' }).deliveries, []);
    assert.deepEqual(backend.command({ action: 'snapshot' }).violations, []);
  } finally {
    await backend.close();
  }
});

test('assignment fixture paginates inventory and persists create, upsert and unassignment without numeric identities', async () => {
  // Arrange
  const scenario = createAdminScenario();
  scenario.config.route_planning_deadline = '2000-01-01T00:00:00.000Z';
  const backend = await startAdminHttpBackend(scenario, 0);
  try {
    const login = await fetch(`${backend.baseUrl}/api/auth/local`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...ADMIN_CREDENTIALS, deviceId: 'assignment-login' }),
    });
    const { jwt } = await login.json();
    const headers = { Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' };
    const assign = (bookingId: string, slotId: string | null) =>
      fetch(`${backend.baseUrl}/api/booking-confirmations`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          data: { booking: bookingId, assigned_time_slot: slotId },
        }),
      });
    // Act
    const inventory = await fetch(
      `${backend.baseUrl}/api/time-slots?sort=documentId:asc&pagination[page]=2&pagination[pageSize]=100`,
      { headers },
    );
    // Assert
    assert.equal(inventory.status, 200);
    const slots = await inventory.json();
    assert.equal(slots.data[0].documentId, 'admin-slot-3');
    assert.notEqual(String(slots.data[0].id), slots.data[0].documentId);
    assert.deepEqual(slots.meta.pagination, { page: 2, pageSize: 2, pageCount: 2, total: 3 });
    const createdResponse = await assign('admin-booking-grace', 'admin-slot-3');
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json();
    assert.deepEqual(Object.keys(created).sort(), ['data', 'meta']);
    assert.equal(created.data.assigned_time_slot.documentId, 'admin-slot-3');
    assert.equal(created.data.confirmation_sent, false);
    const updated = await (await assign('admin-booking-grace', 'admin-slot-1')).json();
    assert.equal(updated.data.documentId, created.data.documentId);
    assert.equal(updated.data.assigned_time_slot.documentId, 'admin-slot-1');
    const cleared = await (await assign('admin-booking-grace', null)).json();
    assert.equal(cleared.data.documentId, created.data.documentId);
    assert.equal(cleared.data.assigned_time_slot, null);
    const saved = backend.command({ action: 'snapshot' }).bookings[1].confirmation;
    assert.equal(saved?.documentId, created.data.documentId);
    assert.equal(saved?.assigned_time_slot, null);
    backend.command({
      action: 'fail',
      failure: { stage: 'assignment', outcome: 500, once: true },
    });
    assert.equal((await assign('admin-booking-ada', 'admin-slot-1')).status, 500);
    assert.equal(
      backend.command({ action: 'snapshot' }).bookings[0].confirmation?.confirmation_sent,
      true,
    );
    backend.command({ action: 'hold-assignment' });
    const held = assign('admin-booking-ada', 'admin-slot-1');
    await waitForHeldResponse(backend, 'heldAssignments');
    const pending = backend.command({ action: 'snapshot' });
    assert.equal(pending.bookings[0].confirmation?.confirmation_sent, false);
    assert.equal(pending.bookings[0].confirmation?.assigned_time_slot?.documentId, 'admin-slot-1');
    backend.command({ action: 'release-assignment' });
    assert.equal((await held).status, 201);
    assert.equal(backend.command({ action: 'snapshot' }).heldAssignments, 0);
    assert.deepEqual(backend.command({ action: 'snapshot' }).violations, []);
  } finally {
    await backend.close();
  }
});

test('customization fixture creates patch-only confirmations, retains omissions and persists explicit clearing without resetting unchanged sent flags', async () => {
  // Arrange
  const scenario = createAdminScenario();
  scenario.config.route_planning_deadline = '2000-01-01T00:00:00.000Z';
  for (const slot of scenario.timeSlots) slot.max_bookings = 1;
  scenario.bookings[0].confirmation!.additional_hint_text = 'Saved Ada hint';
  const { documentId, start, end } = scenario.timeSlots[0];
  const assignedTimeSlot = { documentId, start, end };
  const backend = await startAdminHttpBackend(scenario, 0);
  try {
    const client = await emailClient(backend);
    // Act
    const createdResponse = await client.post('', {
      data: {
        booking: 'admin-booking-grace',
        assigned_time_slot_overwrite: appointmentTimestamp,
        additional_hint_text: 'First line\nSecond line',
      },
    });
    // Assert
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json();
    assert.deepEqual(created, {
      data: {
        documentId: 'confirmation-admin-booking-grace',
        assigned_time_slot: null,
        assigned_team: null,
        confirmation_sent: false,
        assigned_time_slot_overwrite: appointmentTimestamp,
        assigned_visit_duration_ms: 1_800_000,
        additional_hint_text: 'First line\nSecond line',
      },
      meta: {},
    });
    const assigned = await client.post('', {
      data: { booking: 'admin-booking-grace', assigned_time_slot: 'admin-slot-1' },
    });
    assert.equal(assigned.status, 201);
    assert.deepEqual((await assigned.json()).data, {
      ...created.data,
      assigned_time_slot: assignedTimeSlot,
      assigned_visit_duration_ms: null,
    });
    const cleared = await client.post('', {
      data: { booking: 'admin-booking-grace', additional_hint_text: '' },
    });
    assert.equal(cleared.status, 201);
    assert.deepEqual((await cleared.json()).data, {
      ...created.data,
      assigned_time_slot: assignedTimeSlot,
      assigned_visit_duration_ms: null,
      additional_hint_text: '',
    });
    const saved = backend.command({ action: 'snapshot' }).bookings[1].confirmation;
    assert.equal(saved?.assigned_time_slot?.documentId, 'admin-slot-1');
    assert.equal(saved?.assigned_time_slot_overwrite, appointmentTimestamp);
    assert.equal(saved?.additional_hint_text, '');
    // Act
    const resetResponse = await client.post('', {
      data: { booking: 'admin-booking-grace', assigned_time_slot_overwrite: null },
    });
    // Assert
    assert.equal(resetResponse.status, 201);
    const reset = await resetResponse.json();
    assert.deepEqual(reset.data, {
      ...created.data,
      assigned_time_slot: assignedTimeSlot,
      assigned_time_slot_overwrite: null,
      assigned_visit_duration_ms: null,
      additional_hint_text: '',
    });
    const retained = await client.post('', {
      data: { booking: 'admin-booking-grace', additional_hint_text: '' },
    });
    assert.equal(retained.status, 201);
    assert.deepEqual(await retained.json(), reset);
    assert.deepEqual(backend.command({ action: 'snapshot' }).bookings[1].confirmation, {
      ...saved,
      assigned_time_slot_overwrite: null,
    });
    const unchanged = await client.post('', {
      data: {
        booking: 'admin-booking-ada',
        assigned_time_slot_overwrite: null,
        additional_hint_text: 'Saved Ada hint',
      },
    });
    assert.equal(unchanged.status, 201);
    assert.equal((await unchanged.json()).data.confirmation_sent, true);
    assert.deepEqual(backend.command({ action: 'snapshot' }).bookings[0], scenario.bookings[0]);
    const changed = await client.post('', {
      data: { booking: 'admin-booking-ada', additional_hint_text: '' },
    });
    assert.equal(changed.status, 201);
    assert.equal((await changed.json()).data.confirmation_sent, false);
    assert.equal(
      backend.command({ action: 'snapshot' }).bookings[0].confirmation?.assigned_time_slot
        ?.documentId,
      'admin-slot-3',
    );
    assert.deepEqual(backend.command({ action: 'snapshot' }).violations, []);
  } finally {
    await backend.close();
  }
});

test('customization fixture reuses assignment failure and held-response controls without persisting rejected patches', async () => {
  // Arrange
  const scenario = createAdminScenario();
  scenario.config.route_planning_deadline = '2000-01-01T00:00:00.000Z';
  const backend = await startAdminHttpBackend(scenario, 0);
  try {
    const client = await emailClient(backend);
    const payload = {
      data: { booking: 'admin-booking-grace', additional_hint_text: 'Saved hint' },
    };
    backend.command({ action: 'fail', failure: { stage: 'assignment', outcome: 503, once: true } });
    // Act
    const failed = await client.post('', payload);
    // Assert
    assert.equal(failed.status, 503);
    assert.deepEqual(backend.command({ action: 'snapshot' }).bookings, scenario.bookings);
    backend.command({ action: 'hold-assignment' });
    const held = client.post('', payload);
    await waitForHeldResponse(backend, 'heldAssignments');
    assert.equal(
      backend.command({ action: 'snapshot' }).bookings[1].confirmation?.additional_hint_text,
      'Saved hint',
    );
    backend.command({ action: 'release-assignment' });
    assert.equal((await held).status, 201);
    assert.equal(backend.command({ action: 'snapshot' }).heldAssignments, 0);
    assert.deepEqual(backend.command({ action: 'snapshot' }).violations, []);
  } finally {
    await backend.close();
  }
});

for (const sent of [false, true]) {
  for (const override of [null, appointmentTimestamp]) {
    for (const relation of ['slot', 'same-instant slot', 'team', 'removal', 'unchanged'] as const) {
      test(`Assignment_${relation}_${sent ? 'Sent' : 'Unsent'}_${override ? 'Override' : 'SlotStart'}_Expect_CurrentFlagAppointmentPolicy`, async () => {
        // Arrange
        const scenario = teamAssignmentScenario();
        scenario.timeSlots[2].start = '2030-12-05T19:00:12.345Z';
        if (relation === 'same-instant slot')
          scenario.timeSlots[0].start = scenario.timeSlots[2].start;
        const previous = scenario.bookings[0].confirmation!;
        previous.confirmation_sent = sent;
        previous.assigned_time_slot_overwrite = override;
        const slotChanged = relation === 'slot' || relation === 'same-instant slot';
        const slot = scenario.timeSlots[slotChanged ? 0 : 2];
        const team = relation === 'removal' ? null : scenario.teams[relation === 'team' ? 2 : 0];
        const expectedOverride =
          override ?? (sent && relation === 'slot' ? previous.assigned_time_slot!.start : null);
        const expectedSent = sent && !slotChanged;
        const backend = await startAdminHttpBackend(scenario, 0);
        try {
          const client = await emailClient(backend);

          // Act
          const response = await client.post('', {
            data: {
              booking: 'admin-booking-ada',
              ...(relation === 'team' || relation === 'removal'
                ? {}
                : { assigned_time_slot: slot.documentId }),
              assigned_team: team?.documentId ?? null,
            },
          });

          // Assert
          assert.equal(response.status, 201);
          const { data } = await response.json();
          assert.deepEqual(data, {
            documentId: previous.documentId,
            assigned_time_slot: {
              documentId: slot.documentId,
              start: slot.start,
              end: slot.end,
            },
            assigned_team: team
              ? { documentId: team.documentId, name: team.name, date: team.date }
              : null,
            assigned_time_slot_overwrite: expectedOverride,
            assigned_visit_duration_ms: null,
            additional_hint_text: null,
            confirmation_sent: expectedSent,
          });
          const snapshot = backend.command({ action: 'snapshot' });
          const saved = snapshot.bookings[0].confirmation!;
          assert.equal(saved.assigned_team?.documentId ?? null, team?.documentId ?? null);
          assert.equal(saved.assigned_time_slot?.documentId, slot.documentId);
          assert.equal(saved.assigned_time_slot_overwrite, expectedOverride);
          assert.equal(saved.confirmation_sent, expectedSent);
          assert.deepEqual(snapshot.violations, []);
        } finally {
          await backend.close();
        }
      });
    }
  }
}

for (const sent of [false, true]) {
  for (const { name, patch, expectedOverride, expectedSent, teamIndex } of [
    {
      name: 'SameCalendarTeamSwitchWithIdenticalOverride',
      patch: { assigned_team: 'admin-team-2', assigned_time_slot_overwrite: appointmentTimestamp },
      expectedOverride: appointmentTimestamp,
      expectedSent: true,
      teamIndex: 1,
    },
    {
      name: 'TeamSwitchWithEquivalentOffsetOverride',
      patch: {
        assigned_team: 'admin-team-2',
        assigned_time_slot_overwrite: '2024-12-06T19:30:00+01:00',
      },
      expectedOverride: appointmentTimestamp,
      expectedSent: true,
      teamIndex: 1,
    },
    {
      name: 'CrossDayComposition',
      patch: {
        assigned_time_slot: 'admin-slot-1',
        assigned_team: 'admin-team-3',
        assigned_time_slot_overwrite: '2030-12-06T18:00:00+01:00',
      },
      expectedOverride: '2030-12-06T17:00:00.000Z',
      expectedSent: false,
      teamIndex: 2,
    },
    {
      name: 'ExplicitOverrideClearWithTeamSwitch',
      patch: { assigned_team: 'admin-team-2', assigned_time_slot_overwrite: null },
      expectedOverride: null,
      expectedSent: false,
      teamIndex: 1,
    },
    {
      name: 'CustomizationOnlyRetainsMembership',
      patch: { additional_hint_text: 'Updated family hint' },
      expectedOverride: appointmentTimestamp,
      expectedSent: false,
      teamIndex: 0,
    },
  ]) {
    test(`Assignment_${name}_${sent ? 'Sent' : 'Unsent'}_Expect_AuthoritativeNormalizedMembershipAcknowledgment`, async () => {
      // Arrange
      const scenario = teamAssignmentScenario();
      scenario.bookings[0].confirmation!.confirmation_sent = sent;
      scenario.bookings[0].confirmation!.assigned_time_slot_overwrite = appointmentTimestamp;
      const team = scenario.teams[teamIndex];
      const expectedTeam = { documentId: team.documentId, name: team.name, date: team.date };
      const backend = await startAdminHttpBackend(scenario, 0);
      try {
        const client = await emailClient(backend);

        // Act
        const response = await client.post('', {
          data: { booking: 'admin-booking-ada', ...patch },
        });
        const read = await fetch(
          `${backend.baseUrl}/api/bookings?${new URLSearchParams(bookingReadQuery)}`,
          { headers: { Authorization: `Bearer ${client.jwt}` } },
        );

        // Assert
        assert.equal(response.status, 201);
        const { data } = await response.json();
        assert.deepEqual(data.assigned_team, expectedTeam);
        assert.equal(data.assigned_time_slot_overwrite, expectedOverride);
        assert.equal(data.confirmation_sent, sent && expectedSent);
        assert.equal(read.status, 200);
        const saved = (await read.json()).data[0].confirmation;
        assert.equal(saved.assigned_team.documentId, team.documentId);
        assert.equal(saved.assigned_team.name, team.name);
        assert.equal(saved.assigned_team.date, team.date);
        assert.equal(saved.assigned_time_slot_overwrite, expectedOverride);
        assert.equal(saved.confirmation_sent, sent && expectedSent);
        assert.equal(saved.assigned_time_slot.documentId, data.assigned_time_slot.documentId);
        assert.deepEqual(backend.command({ action: 'snapshot' }).violations, []);
      } finally {
        await backend.close();
      }
    });
  }
}

for (const clearing of [false, true]) {
  test(`Assignment_${clearing ? 'Clear' : 'Set'}EquivalentOverride_Expect_RepresentationChangeResetsSent`, async () => {
    // Arrange
    const scenario = teamAssignmentScenario();
    const slotStart = scenario.bookings[0].confirmation!.assigned_time_slot!.start;
    scenario.bookings[0].confirmation!.assigned_time_slot_overwrite = clearing ? slotStart : null;
    const override = clearing ? null : slotStart;
    const backend = await startAdminHttpBackend(scenario, 0);
    try {
      const client = await emailClient(backend);

      // Act
      const response = await client.post('', {
        data: { booking: 'admin-booking-ada', assigned_time_slot_overwrite: override },
      });

      // Assert
      assert.equal(response.status, 201);
      const { data } = await response.json();
      assert.equal(data.assigned_time_slot_overwrite, override);
      assert.equal(data.assigned_time_slot_overwrite ?? data.assigned_time_slot.start, slotStart);
      assert.equal(data.assigned_time_slot.documentId, 'admin-slot-3');
      assert.equal(data.assigned_team.documentId, 'admin-team-1');
      assert.equal(data.confirmation_sent, false);
      const snapshot = backend.command({ action: 'snapshot' });
      assert.equal(snapshot.bookings[0].confirmation?.assigned_time_slot_overwrite, override);
      assert.equal(snapshot.bookings[0].confirmation?.confirmation_sent, false);
      assert.deepEqual(snapshot.violations, []);
    } finally {
      await backend.close();
    }
  });
}

for (const patch of [
  { assigned_time_slot: null },
  { assigned_time_slot: null, assigned_team: null, assigned_time_slot_overwrite: null },
]) {
  const retainVisit = Object.keys(patch).length === 1;
  test(`Assignment_${retainVisit ? 'SlotClear' : 'FullClear'}_Expect_${retainVisit ? 'RetainedDirectVisit' : 'AtomicRelationAndOverrideCleanup'}`, async () => {
    // Arrange
    const scenario = teamAssignmentScenario();
    const previous = scenario.bookings[0].confirmation!;
    previous.assigned_time_slot_overwrite = appointmentTimestamp;
    const { documentId, name, date } = scenario.teams[0];
    const duration_ms = 1_800_000;
    const backend = await startAdminHttpBackend(scenario, 0);
    try {
      const client = await emailClient(backend);

      // Act
      const response = await client.post('', {
        data: { booking: 'admin-booking-ada', ...patch },
      });

      // Assert
      assert.equal(response.status, 201);
      const { data } = await response.json();
      assert.deepEqual(data, {
        documentId: previous.documentId,
        assigned_time_slot: null,
        assigned_team: retainVisit ? { documentId, name, date } : null,
        assigned_time_slot_overwrite: retainVisit ? appointmentTimestamp : null,
        assigned_visit_duration_ms: retainVisit ? duration_ms : null,
        additional_hint_text: null,
        confirmation_sent: false,
      });
      const snapshot = backend.command({ action: 'snapshot' });
      assert.deepEqual(snapshot.bookings[0].confirmation, {
        ...previous,
        assigned_time_slot: null,
        assigned_team: retainVisit ? previous.assigned_team : null,
        assigned_time_slot_overwrite: data.assigned_time_slot_overwrite,
        ...(retainVisit ? { assigned_visit_duration_ms: duration_ms } : {}),
        confirmation_sent: false,
      });
      assert.deepEqual(snapshot.violations, []);
    } finally {
      await backend.close();
    }
  });
}

for (const { name, patch, status, expected } of [
  {
    name: 'SlotClearWithTeam',
    patch: {
      assigned_time_slot: null,
      assigned_team: 'admin-team-2',
      assigned_time_slot_overwrite: null,
    },
    status: 400,
  },
  {
    name: 'SlotClearWithOverride',
    patch: { assigned_time_slot: null, assigned_time_slot_overwrite: appointmentTimestamp },
    status: 201,
    expected: { assigned_time_slot: null, assigned_visit_duration_ms: 1_800_000 },
  },
  {
    name: 'TeamRemovalWithOverride',
    patch: { assigned_team: null, assigned_time_slot_overwrite: appointmentTimestamp },
    status: 201,
    expected: { assigned_team: null, assigned_visit_duration_ms: null },
  },
  {
    name: 'TeamRemovalWithOverrideClear',
    patch: { assigned_team: null, assigned_time_slot_overwrite: null },
    status: 201,
    expected: { assigned_team: null, assigned_visit_duration_ms: null },
  },
  {
    name: 'MissingTeam',
    patch: { assigned_team: 'missing-team' },
    status: 404,
  },
  {
    name: 'MissingSlot',
    patch: { assigned_time_slot: 'missing-slot', assigned_team: 'admin-team-2' },
    status: 404,
  },
  {
    name: 'SlotlessTeam',
    patch: { assigned_team: 'admin-team-2' },
    status: 400,
  },
]) {
  test(`Assignment_${name}_Expect_${expected ? 'AcknowledgedChange' : 'DomainRejectionWithoutMutation'}`, async () => {
    // Arrange
    const scenario = teamAssignmentScenario();
    const booking = scenario.bookings[name === 'SlotlessTeam' ? 1 : 0];
    const backend = await startAdminHttpBackend(scenario, 0);
    try {
      const client = await emailClient(backend);

      // Act
      const response = await client.post('', { data: { booking: booking.documentId, ...patch } });

      // Assert
      assert.equal(response.status, status);
      const result = await response.json();
      const snapshot = backend.command({ action: 'snapshot' });
      if (expected) {
        assert.equal(result.data.assigned_time_slot_overwrite, patch.assigned_time_slot_overwrite);
        for (const [field, value] of Object.entries(expected))
          assert.equal(result.data[field], value);
        assert.equal(
          snapshot.bookings[0].confirmation?.assigned_time_slot_overwrite,
          patch.assigned_time_slot_overwrite,
        );
      } else {
        assert.equal(result.error.name, 'AssignmentRejected');
        assert.deepEqual(snapshot.bookings, scenario.bookings);
      }
      assert.deepEqual(snapshot.violations, []);
      // Act
      const overridden = await client.post('', {
        data: { booking: booking.documentId, ...patch, allow_capacity_override: true },
      });
      // Assert
      assert.equal(overridden.status, status);
      assert.deepEqual(backend.command({ action: 'snapshot' }).bookings, snapshot.bookings);
      assert.deepEqual(backend.command({ action: 'snapshot' }).violations, []);
    } finally {
      await backend.close();
    }
  });
}

for (const allowCapacityOverride of [undefined, false, true]) {
  test(`Assignment_CapacityOverride_${String(allowCapacityOverride)}_Expect_RequestOnlyOccupancyException`, async () => {
    // Arrange
    const scenario = teamAssignmentScenario();
    scenario.timeSlots[2].max_bookings = 1;
    const backend = await startAdminHttpBackend(scenario, 0);
    try {
      const client = await emailClient(backend);
      // Act
      const response = await client.post('', {
        data: {
          booking: 'admin-booking-grace',
          assigned_time_slot: 'admin-slot-3',
          ...(allowCapacityOverride === undefined
            ? {}
            : { allow_capacity_override: allowCapacityOverride }),
        },
      });
      // Assert
      assert.equal(response.status, allowCapacityOverride === true ? 201 : 409);
      const snapshot = backend.command({ action: 'snapshot' });
      if (allowCapacityOverride === true) {
        const { data } = await response.json();
        assert.equal(data.assigned_time_slot.documentId, 'admin-slot-3');
        assert.equal('allow_capacity_override' in data, false);
        assert.deepEqual(snapshot.bookings[1].confirmation, {
          id: 1000 + scenario.bookings[1].id,
          documentId: 'confirmation-admin-booking-grace',
          assigned_time_slot: scenario.timeSlots[2],
          assigned_team: null,
          assigned_time_slot_overwrite: null,
          additional_hint_text: null,
          confirmation_sent: false,
        });
      } else assert.deepEqual(snapshot.bookings, scenario.bookings);
      assert.deepEqual(snapshot.violations, []);
      // Act
      const next = await client.post('', {
        data: { booking: 'admin-booking-zoe', assigned_time_slot: 'admin-slot-3' },
      });
      // Assert
      assert.equal(next.status, 409);
      assert.deepEqual(backend.command({ action: 'snapshot' }).bookings, snapshot.bookings);
      assert.deepEqual(backend.command({ action: 'snapshot' }).violations, []);
    } finally {
      await backend.close();
    }
  });
}

test('Assignment_DistinctSlotCapacities_Expect_PerSlotAdmissionIndependentOfPreferenceCount', async () => {
  // Arrange
  const scenario = teamAssignmentScenario();
  scenario.config.max_time_slots = 1;
  scenario.timeSlots[0].max_bookings = 1;
  scenario.timeSlots[1].max_bookings = 2;
  const backend = await startAdminHttpBackend(scenario, 0);
  try {
    const client = await emailClient(backend);
    for (const [bookingId, slotId, status] of [
      ['admin-booking-grace', 'admin-slot-1', 201],
      ['admin-booking-zoe', 'admin-slot-1', 409],
      ['admin-booking-grace', 'admin-slot-2', 201],
      ['admin-booking-zoe', 'admin-slot-2', 201],
      ['admin-booking-linus', 'admin-slot-2', 409],
    ] as const) {
      const before = backend.command({ action: 'snapshot' }).bookings;
      // Act
      const response = await client.post('', {
        data: { booking: bookingId, assigned_time_slot: slotId },
      });
      // Assert
      assert.equal(response.status, status);
      const snapshot = backend.command({ action: 'snapshot' });
      if (status === 409) assert.deepEqual(snapshot.bookings, before);
      else
        assert.equal(
          snapshot.bookings.find(({ documentId }) => documentId === bookingId)?.confirmation
            ?.assigned_time_slot?.documentId,
          slotId,
        );
      assert.deepEqual(snapshot.violations, []);
    }
  } finally {
    await backend.close();
  }
});

for (const restriction of [
  'role',
  'deadline',
  'capacity',
  'invalid capacity',
  'negative capacity',
  'fractional capacity',
  'missing capacity',
] as const) {
  test(`Assignment_TeamSelection_${restriction}_Expect_ExistingMutationGate`, async () => {
    // Arrange
    const scenario = teamAssignmentScenario();
    if (restriction === 'role') scenario.role = 'authenticated';
    if (restriction === 'deadline')
      scenario.config.route_planning_deadline = '2100-01-01T00:00:00.000Z';
    if (restriction === 'capacity') scenario.timeSlots[2].max_bookings = 1;
    if (restriction === 'invalid capacity') scenario.timeSlots[2].max_bookings = 0;
    if (restriction === 'negative capacity') scenario.timeSlots[2].max_bookings = -1;
    if (restriction === 'fractional capacity') scenario.timeSlots[2].max_bookings = 1.5;
    if (restriction === 'missing capacity')
      delete (scenario.timeSlots[2] as Partial<(typeof scenario.timeSlots)[number]>).max_bookings;
    const backend = await startAdminHttpBackend(scenario, 0);
    try {
      const client = await emailClient(backend);

      // Act
      const response = await client.post('', {
        data: {
          booking: 'admin-booking-grace',
          assigned_time_slot: 'admin-slot-3',
          assigned_team: 'admin-team-2',
        },
      });

      // Assert
      assert.equal(
        response.status,
        restriction === 'capacity'
          ? 409
          : restriction === 'role' || restriction === 'deadline'
            ? 403
            : 400,
      );
      const snapshot = backend.command({ action: 'snapshot' });
      assert.deepEqual(snapshot.bookings, scenario.bookings);
      assert.deepEqual(snapshot.violations, []);
      if (restriction !== 'capacity') {
        // Act
        const overridden = await client.post('', {
          data: {
            booking: 'admin-booking-grace',
            assigned_time_slot: 'admin-slot-3',
            assigned_team: 'admin-team-2',
            allow_capacity_override: true,
          },
        });
        // Assert
        assert.equal(
          overridden.status,
          restriction === 'role' || restriction === 'deadline' ? 403 : 400,
        );
        assert.deepEqual(backend.command({ action: 'snapshot' }).bookings, scenario.bookings);
        assert.deepEqual(backend.command({ action: 'snapshot' }).violations, []);
      }
      if (restriction === 'role' || restriction === 'deadline' || restriction === 'capacity')
        return;

      // Arrange
      const previous = scenario.bookings[0].confirmation!;
      const slot = scenario.timeSlots[2];
      for (const [patch, assignedSlot, assignedTeam, overwrite] of [
        [
          {
            assigned_time_slot: slot.documentId,
            assigned_time_slot_overwrite: appointmentTimestamp,
          },
          slot,
          scenario.teams[0],
          appointmentTimestamp,
        ],
        [{ assigned_team: 'admin-team-2' }, slot, scenario.teams[1], appointmentTimestamp],
        [{ assigned_time_slot: null, assigned_time_slot_overwrite: null }, null, null, null],
      ] as const) {
        // Act
        const edited = await client.post('', {
          data: { booking: 'admin-booking-ada', ...patch },
        });

        // Assert
        assert.equal(edited.status, 201);
        const { data } = await edited.json();
        assert.deepEqual(data, {
          documentId: previous.documentId,
          assigned_time_slot: assignedSlot
            ? {
                documentId: assignedSlot.documentId,
                start: assignedSlot.start,
                end: assignedSlot.end,
              }
            : null,
          assigned_team: assignedTeam
            ? {
                documentId: assignedTeam.documentId,
                name: assignedTeam.name,
                date: assignedTeam.date,
              }
            : null,
          assigned_time_slot_overwrite: overwrite,
          assigned_visit_duration_ms: null,
          additional_hint_text: previous.additional_hint_text,
          confirmation_sent: false,
        });
        const saved = backend.command({ action: 'snapshot' });
        assert.deepEqual(
          saved.bookings,
          scenario.bookings.map((booking, index) =>
            index === 0
              ? {
                  ...booking,
                  confirmation: {
                    ...previous,
                    assigned_time_slot: assignedSlot,
                    assigned_team: assignedTeam,
                    assigned_time_slot_overwrite: overwrite,
                    confirmation_sent: false,
                  },
                }
              : booking,
          ),
        );
        assert.deepEqual(saved.violations, []);
      }
    } finally {
      await backend.close();
    }
  });
}

test('TeamRename_JsonRoundTrippedMembership_Expect_CanonicalBookingPopulationWithoutAppointmentOrSentChanges', async () => {
  // Arrange
  // HTTP resets serialize populated memberships independently from the team catalog.
  const scenario = JSON.parse(JSON.stringify(teamAssignmentScenario())) as ReturnType<
    typeof createAdminScenario
  >;
  const before = structuredClone(scenario.bookings[0].confirmation!);
  const team = scenario.teams[0];
  const backend = await startAdminHttpBackend(scenario, 0);
  try {
    const client = await emailClient(backend);

    // Act
    const renamed = await fetch(`${backend.baseUrl}/api/teams/${team.documentId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${client.jwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: { name: 'Renamed North' } }),
    });
    const bookings = await fetch(
      `${backend.baseUrl}/api/bookings?${new URLSearchParams(bookingReadQuery)}`,
      {
        headers: { Authorization: `Bearer ${client.jwt}` },
      },
    );

    // Assert
    assert.equal(renamed.status, 200);
    assert.equal(bookings.status, 200);
    const { data } = await bookings.json();
    assert.equal(data[0].documentId, scenario.bookings[0].documentId);
    assert.deepEqual(data[0].confirmation, {
      ...before,
      assigned_team: { ...team, name: 'Renamed North' },
    });
    assert.deepEqual(backend.command({ action: 'snapshot' }).violations, []);
  } finally {
    await backend.close();
  }
});

test('BookingRead_DocumentFilter_Expect_CanonicalMembershipAndFilteredPaginationWithoutMutation', async () => {
  // Arrange
  const scenario = teamAssignmentScenario();
  const target = scenario.bookings[3];
  target.confirmation = structuredClone(scenario.bookings[0].confirmation);
  scenario.teams[0].name = 'Current canonical team';
  const backend = await startAdminHttpBackend(scenario, 0);
  try {
    const client = await emailClient(backend);
    const before = backend.command({ action: 'snapshot' }).bookings;
    for (const [bookingId, currentPage, expectedCount, total] of [
      [target.documentId, 1, 1, 1],
      [target.documentId, 2, 0, 1],
      ['missing-booking', 1, 0, 0],
    ] as const) {
      const query = new URLSearchParams({
        ...bookingReadQuery,
        'filters[documentId][$eq]': bookingId,
        'pagination[page]': String(currentPage),
      });

      // Act
      const response = await fetch(`${backend.baseUrl}/api/bookings?${query}`, {
        headers: { Authorization: `Bearer ${client.jwt}` },
      });

      // Assert
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.equal(result.data.length, expectedCount);
      assert.deepEqual(result.meta.pagination, {
        page: currentPage,
        pageSize: 2,
        pageCount: total,
        total,
      });
      if (expectedCount) {
        assert.equal(result.data[0].documentId, target.documentId);
        assert.deepEqual(result.data[0].confirmation, {
          ...target.confirmation,
          assigned_team: scenario.teams[0],
        });
      }
    }
    const snapshot = backend.command({ action: 'snapshot' });
    assert.deepEqual(snapshot.bookings, before);
    assert.deepEqual(snapshot.violations, []);
    assert.deepEqual(
      snapshot.requests.filter(({ method }) => method !== 'GET').map(({ path }) => path),
      ['/api/auth/local'],
    );
  } finally {
    await backend.close();
  }
});

test('TeamDelete_LinkedBooking_Expect_ConflictUntilSlotCleanupRemovesMembership', async () => {
  // Arrange
  const scenario = teamAssignmentScenario();
  const backend = await startAdminHttpBackend(scenario, 0);
  try {
    const client = await emailClient(backend);
    const remove = () =>
      fetch(`${backend.baseUrl}/api/teams/admin-team-1`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${client.jwt}` },
      });

    // Act
    const occupied = await remove();

    // Assert
    assert.equal(occupied.status, 409);
    assert.deepEqual(backend.command({ action: 'snapshot' }).teams, scenario.teams);

    // Act
    const cleared = await client.post('', {
      data: { booking: 'admin-booking-ada', assigned_time_slot: null },
    });
    const empty = await remove();

    // Assert
    assert.equal(cleared.status, 201);
    assert.equal(empty.status, 204);
    assert.equal(await empty.text(), '');
    const snapshot = backend.command({ action: 'snapshot' });
    assert.deepEqual(snapshot.teams, scenario.teams.slice(1));
    assert.deepEqual(snapshot.violations, []);
  } finally {
    await backend.close();
  }
});

test('Assignment_NewConfirmation_Expect_AtomicSlotTeamCreationBeforeAcknowledgment', async () => {
  // Arrange
  const scenario = teamAssignmentScenario();
  const backend = await startAdminHttpBackend(scenario, 0);
  try {
    const client = await emailClient(backend);
    backend.command({ action: 'hold-assignment' });

    // Act
    const pending = client.post('', {
      data: {
        booking: 'admin-booking-grace',
        assigned_time_slot: 'admin-slot-1',
        assigned_team: 'admin-team-3',
        assigned_time_slot_overwrite: '2030-12-06T18:00:00+01:00',
      },
    });
    await waitForHeldResponse(backend, 'heldAssignments');

    // Assert
    const saved = backend.command({ action: 'snapshot' }).bookings[1].confirmation!;
    assert.equal(saved.assigned_time_slot?.documentId, 'admin-slot-1');
    assert.equal(saved.assigned_team?.documentId, 'admin-team-3');
    assert.equal(saved.assigned_time_slot_overwrite, '2030-12-06T17:00:00.000Z');
    assert.equal(saved.confirmation_sent, false);
    backend.command({ action: 'release-assignment' });
    const response = await pending;
    assert.equal(response.status, 201);
    const { data } = await response.json();
    assert.deepEqual(data.assigned_team, {
      documentId: 'admin-team-3',
      name: 'Team 3',
      date: '2030-12-06',
    });
    assert.equal(data.assigned_time_slot_overwrite, saved.assigned_time_slot_overwrite);
    assert.deepEqual(backend.command({ action: 'snapshot' }).violations, []);
  } finally {
    await backend.close();
  }
});

test('customization fixture requires a native JWT and rejects malformed patches and unowned fields', async () => {
  // Arrange
  const scenario = createAdminScenario();
  scenario.config.route_planning_deadline = '2000-01-01T00:00:00.000Z';
  const backend = await startAdminHttpBackend(scenario, 0);
  try {
    const client = await emailClient(backend);
    const data = { booking: 'admin-booking-grace', additional_hint_text: 'Draft hint' };
    for (const intent of [data, { ...data, allow_capacity_override: true }]) {
      // Act
      const unauthorized = await fetch(`${backend.baseUrl}/api/booking-confirmations`, {
        method: 'POST',
        headers: { Authorization: 'Bearer public-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: intent }),
      });
      // Assert
      assert.equal(unauthorized.status, 401);
    }
    const invalid = [
      { data, extra: true },
      { data: [] },
      { data: { ...data, booking: 802 } },
      { data: { ...data, assigned_time_slot: 301 } },
      { data: { ...data, assigned_team: 1101 } },
      { data: { ...data, assigned_team: '' } },
      { data: { ...data, assigned_team: { documentId: 'admin-team-1' } } },
      ...[null, 0, 1, 'false', 'true', {}, []].map((allowCapacityOverride) => ({
        data: { ...data, allow_capacity_override: allowCapacityOverride },
      })),
      { data: { ...data, assigned_time_slot_overwrite: '' } },
      { data: { ...data, assigned_time_slot_overwrite: 'Reviewed slot' } },
      { data: { ...data, additional_hint_text: 3 } },
      { data: { ...data, customization: { additional_hint_text: 'Nested patch' } } },
      { data: { ...data, actor: { id: 41 } } },
      { data: { ...data, confirmation_sent: false } },
      { data: { ...data, jwt: client.jwt } },
    ];
    for (const payload of invalid) assert.equal((await client.post('', payload)).status, 400);
    assert.equal(backend.command({ action: 'snapshot' }).violations.length, invalid.length);
    assert.deepEqual(backend.command({ action: 'snapshot' }).bookings, scenario.bookings);
    backend.command({ action: 'expire-access' });
    assert.equal((await client.post('', { data })).status, 401);
    assert.equal(
      (await client.post('', { data: { ...data, allow_capacity_override: true } })).status,
      401,
    );
    assert.deepEqual(backend.command({ action: 'snapshot' }).bookings, scenario.bookings);
  } finally {
    await backend.close();
  }
});

for (const rejection of ['role', 'deadline'] as const) {
  test(`customization fixture enforces ${rejection} restrictions for patch-only saves`, async () => {
    // Arrange
    const scenario = createAdminScenario();
    scenario.role = rejection === 'role' ? 'authenticated' : 'admin';
    scenario.config.route_planning_deadline =
      rejection === 'deadline' ? '2100-01-01T00:00:00.000Z' : '2000-01-01T00:00:00.000Z';
    const backend = await startAdminHttpBackend(scenario, 0);
    try {
      const client = await emailClient(backend);
      // Act
      const response = await client.post('', {
        data: { booking: 'admin-booking-grace', additional_hint_text: 'Rejected hint' },
      });
      // Assert
      assert.equal(response.status, 403);
      assert.deepEqual(backend.command({ action: 'snapshot' }).bookings, scenario.bookings);
      assert.deepEqual(backend.command({ action: 'snapshot' }).violations, []);
    } finally {
      await backend.close();
    }
  });
}

test('email fixture returns rich-text configuration and canned canonical triples without changing bookings', async () => {
  // Arrange
  const scenario = createAdminScenario();
  scenario.config.time_zone = 'Asia/Tokyo';
  scenario.config.registration_start = '2030-11-01T10:00:00Z';
  scenario.bookings[1].confirmation = {
    ...scenario.bookings[0].confirmation!,
    id: 902,
    documentId: 'admin-confirmation-grace',
    confirmation_sent: false,
    assigned_time_slot_overwrite: null,
    additional_hint_text: 'A\nB',
  };
  scenario.sendResults['admin-booking-grace'] = {
    success: false,
    error: 'Canned delivery failure',
  };
  const backend = await startAdminHttpBackend(scenario, 0);
  try {
    const client = await emailClient(backend);
    const customization = { assigned_time_slot_overwrite: null, additional_hint_text: 'A\nB' };
    // Act
    const config = await fetch(
      `${backend.baseUrl}/api/config?fields[0]=max_time_slots&fields[1]=route_planning_deadline&fields[2]=final_deadline&fields[3]=confirmation_email_subject_template&fields[4]=confirmation_email_body_template&fields[5]=time_zone&fields[6]=registration_start`,
      { headers: { Authorization: `Bearer ${client.jwt}` } },
    );
    const preview = await client.post('preview-email', {
      bookingId: 'admin-booking-grace',
      customization,
      timeZone: 'Asia/Tokyo',
    });
    // Assert
    assert.equal(config.status, 200);
    assert.deepEqual((await config.json()).data, scenario.config);
    assert.equal(preview.status, 200);
    assert.deepEqual(await preview.json(), scenario.previews['admin-booking-grace']);
    assert.deepEqual(backend.command({ action: 'snapshot' }).bookings, scenario.bookings);
    backend.command({ action: 'fail', failure: { stage: 'preview', outcome: 503, once: true } });
    const inputs = { bookingId: 'admin-booking-linus', timeZone: scenario.config.time_zone };
    assert.equal((await client.post('preview-email', inputs)).status, 503);
    assert.deepEqual(
      await (await client.post('preview-email', inputs)).json(),
      scenario.previews[inputs.bookingId],
    );
    const sent = await client.post('send-emails', {
      bookingIds: ['admin-booking-grace', 'admin-booking-zoe'],
      customizations: { 'admin-booking-grace': customization },
      timeZone: 'Asia/Tokyo',
    });
    assert.equal(sent.status, 200);
    assert.deepEqual(await sent.json(), {
      results: {
        'admin-booking-grace': scenario.sendResults['admin-booking-grace'],
        'admin-booking-zoe': { success: true },
      },
    });
    const trap = await fetch(`${backend.baseUrl}/__preview-trap/probe`);
    assert.equal(trap.status, 200);
    assert.deepEqual(await trap.json(), { trap: '/__preview-trap/probe' });
    assert.equal(
      backend
        .command({ action: 'snapshot' })
        .requests.filter((request) => request.path === '/__preview-trap/probe').length,
      1,
    );
    assert.deepEqual(backend.command({ action: 'snapshot' }).violations, []);
  } finally {
    await backend.close();
  }
});

test('email fixture requires a private native JWT and rejects extra fields, numeric IDs, invalid zones and malformed customizations', async () => {
  // Arrange
  const backend = await startAdminHttpBackend(createAdminScenario(), 0);
  try {
    const client = await emailClient(backend);
    const preview = { bookingId: 'admin-booking-grace', timeZone: 'Europe/Berlin' };
    const send = {
      bookingIds: ['admin-booking-grace'],
      customizations: {},
      timeZone: 'Europe/Berlin',
    };
    // Act
    const unauthorized = await fetch(`${backend.baseUrl}/api/booking-confirmations/preview-email`, {
      method: 'POST',
      headers: { Authorization: 'Bearer public-token', 'Content-Type': 'application/json' },
      body: JSON.stringify(preview),
    });
    // Assert
    assert.equal(unauthorized.status, 401);
    const invalid: Array<[string, unknown]> = [
      ['preview-email', { ...preview, extra: true }],
      ['preview-email', { ...preview, bookingId: 802 }],
      ['preview-email', { ...preview, timeZone: '+02:00' }],
      ['preview-email', { ...preview, timeZone: 'Not/AZone' }],
      ['preview-email', { ...preview, customization: { additional_hint_text: null } }],
      ['preview-email', { ...preview, customization: { unsupported: 'value' } }],
      ['send-emails', { ...send, extra: true }],
      ['send-emails', { ...send, bookingIds: [] }],
      ['send-emails', { ...send, bookingIds: ['802'] }],
      ['send-emails', { ...send, bookingIds: ['admin-booking-grace', 'admin-booking-grace'] }],
      ['send-emails', { ...send, customizations: [] }],
      [
        'send-emails',
        { ...send, customizations: { 'admin-booking-grace': { additional_hint_text: 3 } } },
      ],
    ];
    for (const [path, body] of invalid) assert.equal((await client.post(path, body)).status, 400);
    assert.equal(backend.command({ action: 'snapshot' }).violations.length, invalid.length);
  } finally {
    await backend.close();
  }
});

test('email fixture releases held preview responses explicitly and reports and drains abandoned responses at finish', async () => {
  // Arrange
  const backend = await startAdminHttpBackend(createAdminScenario(), 0);
  try {
    const client = await emailClient(backend);
    const inputs = { bookingId: 'admin-booking-grace', timeZone: 'Europe/Berlin' };
    backend.command({ action: 'hold-preview' });
    // Act
    const first = client.post('preview-email', inputs);
    await waitForHeldResponse(backend, 'heldPreviews');
    // Assert
    assert.throws(
      () => backend.command({ action: 'reset', scenario: createAdminScenario() }),
      /Release held previews/,
    );
    backend.command({ action: 'release-preview' });
    assert.equal((await first).status, 200);
    assert.equal(backend.command({ action: 'snapshot' }).heldPreviews, 0);
    backend.command({ action: 'hold-preview' });
    const second = client.post('preview-email', inputs);
    await waitForHeldResponse(backend, 'heldPreviews');
    assert.deepEqual(backend.command({ action: 'finish' }).violations, [
      'Preview response left held at teardown',
    ]);
    assert.equal((await second).status, 200);
    assert.equal(backend.command({ action: 'snapshot' }).heldPreviews, 0);
    backend.command({ action: 'reset', scenario: createAdminScenario() });
  } finally {
    await backend.close();
  }
});

test('fixture fails closed on an occupied port, rejects unexpected traffic, and releases its listener', async () => {
  // Arrange
  const backend = await startAdminHttpBackend(createAdminScenario(), 0);
  const port = Number(new URL(backend.baseUrl).port);
  try {
    // Act
    await assert.rejects(startAdminHttpBackend(createAdminScenario(), port), {
      code: 'EADDRINUSE',
    });
    const unexpected = await fetch(`${backend.baseUrl}/unexpected`);
    // Assert
    assert.equal(unexpected.status, 400);
    assert.match(backend.command({ action: 'snapshot' }).violations[0], /Unexpected route/);
  } finally {
    await backend.close();
  }
  await assert.rejects(fetch(`${backend.baseUrl}/api/config`));
  const replacement = await startAdminHttpBackend(createAdminScenario(), port);
  await replacement.close();
});

test('fixture native contracts preserve independent logins, rotate refresh, and expose swallowed revocation failures', async () => {
  // Arrange
  const backend = await startAdminHttpBackend(createAdminScenario(), 0);
  async function sessions(
    jwt: string,
  ): Promise<{ data: Array<{ current: boolean; deviceId: string }> }> {
    const response = await fetch(`${backend.baseUrl}/api/auth/sessions`, {
      headers: { Authorization: `Bearer ${jwt}` },
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  try {
    // Act
    const firstResponse = await nativePost(
      backend,
      'local',
      { ...ADMIN_CREDENTIALS, deviceId: 'first-login' },
      null,
    );
    const secondResponse = await nativePost(
      backend,
      'local',
      { ...ADMIN_CREDENTIALS, deviceId: 'second-login' },
      null,
    );
    const first = await firstResponse.json();
    const second = await secondResponse.json();
    // Assert
    assert.equal(firstResponse.status, 200);
    assert.equal(secondResponse.status, 200);
    assert.deepEqual(Object.keys(first).sort(), ['jwt', 'refreshToken', 'user']);
    assert.equal(first.user.role, undefined);
    assert.equal(
      (await sessions(first.jwt)).data.filter((entry: { current: boolean }) => entry.current)
        .length,
      1,
    );
    backend.command({
      action: 'fail',
      failure: { stage: 'logout', outcome: 'unconfirmed', once: true },
    });
    const unconfirmed = await nativePost(backend, 'logout', { deviceId: 'first-login' }, first.jwt);
    assert.deepEqual(await unconfirmed.json(), { ok: true });
    assert.equal((await sessions(first.jwt)).data.length, 2);
    await nativePost(backend, 'logout', { deviceId: 'first-login' }, first.jwt);
    // Native access tokens deliberately remain valid after refresh-session revocation.
    assert.deepEqual(
      (await sessions(first.jwt)).data.map((entry: { deviceId: string }) => entry.deviceId),
      ['second-login'],
    );
    assert.equal(
      (await nativePost(backend, 'refresh', { refreshToken: first.refreshToken }, null)).status,
      401,
    );
    const rotationResponse = await nativePost(
      backend,
      'refresh',
      { refreshToken: second.refreshToken },
      null,
    );
    const rotation = await rotationResponse.json();
    assert.equal(rotationResponse.status, 200);
    assert.deepEqual(Object.keys(rotation).sort(), ['jwt', 'refreshToken']);
    assert.notEqual(rotation.refreshToken, second.refreshToken);
    assert.equal(
      (await nativePost(backend, 'refresh', { refreshToken: second.refreshToken }, null)).status,
      401,
    );
    assert.equal((await sessions(rotation.jwt)).data[0].current, true);
    const unsafeLogout = await nativePost(backend, 'logout', { scope: 'all' }, rotation.jwt);
    assert.equal(unsafeLogout.status, 400);
    assert.match(backend.command({ action: 'snapshot' }).violations[0], /deviceId/);
  } finally {
    await backend.close();
  }
});

test('fixture native accounts bind verified identities, refresh families and session visibility to their login credentials', async () => {
  // Arrange
  const backend = await startAdminHttpBackend(createAdminScenario(), 0);
  async function get(path: string, jwt: string): Promise<unknown> {
    const response = await fetch(`${backend.baseUrl}/api/${path}`, {
      headers: { Authorization: `Bearer ${jwt}` },
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  try {
    // Act
    const firstResponse = await nativePost(
      backend,
      'local',
      { ...ADMIN_CREDENTIALS, deviceId: 'first' },
      null,
    );
    const secondResponse = await nativePost(
      backend,
      'local',
      { ...ALTERNATE_ADMIN_CREDENTIALS, deviceId: 'second' },
      null,
    );
    // Assert
    assert.equal(firstResponse.status, 200);
    assert.equal(secondResponse.status, 200);
    const first = await firstResponse.json();
    const second = await secondResponse.json();
    const expectedUsers = [
      {
        id: 41,
        documentId: 'fixture-admin',
        username: 'admin',
        email: ADMIN_CREDENTIALS.identifier,
      },
      {
        id: 42,
        documentId: 'fixture-alternate-admin',
        username: 'alternate-admin',
        email: ALTERNATE_ADMIN_CREDENTIALS.identifier,
      },
    ];
    for (const [index, login] of [first, second].entries()) {
      assert.deepEqual(login.user, expectedUsers[index]);
      assert.deepEqual(await get('users/me?populate=role', login.jwt), {
        ...expectedUsers[index],
        role: { id: 3, type: 'admin', name: 'admin' },
      });
      const claims = JSON.parse(Buffer.from(login.jwt.split('.')[1], 'base64url').toString());
      assert.equal(claims.userId, String(expectedUsers[index].id));
      const listing = (await get('auth/sessions', login.jwt)) as {
        data: Array<{ deviceId: string; current: boolean }>;
      };
      assert.deepEqual(
        listing.data.map(({ deviceId, current }) => ({ deviceId, current })),
        [{ deviceId: index === 0 ? 'first' : 'second', current: true }],
      );
    }
    const rotatedResponse = await nativePost(
      backend,
      'refresh',
      { refreshToken: second.refreshToken },
      null,
    );
    assert.equal(rotatedResponse.status, 200);
    const rotated = await rotatedResponse.json();
    assert.deepEqual(await get('users/me?populate=role', rotated.jwt), {
      ...expectedUsers[1],
      role: { id: 3, type: 'admin', name: 'admin' },
    });
    assert.equal(
      (await nativePost(backend, 'logout', { deviceId: 'second' }, rotated.jwt)).status,
      200,
    );
    assert.deepEqual(await get('auth/sessions', rotated.jwt), { data: [] });
    const firstListing = (await get('auth/sessions', first.jwt)) as {
      data: Array<{ deviceId: string }>;
    };
    assert.deepEqual(
      firstListing.data.map(({ deviceId }) => deviceId),
      ['first'],
    );
    assert.equal(
      (await nativePost(backend, 'refresh', { refreshToken: rotated.refreshToken }, null)).status,
      401,
    );
    assert.equal(
      (await nativePost(backend, 'refresh', { refreshToken: first.refreshToken }, null)).status,
      200,
    );
    assert.equal(
      (
        await nativePost(
          backend,
          'local',
          {
            ...ALTERNATE_ADMIN_CREDENTIALS,
            password: ADMIN_CREDENTIALS.password,
            deviceId: 'invalid',
          },
          null,
        )
      ).status,
      400,
    );
    assert.deepEqual(backend.command({ action: 'snapshot' }).violations, []);
  } finally {
    await backend.close();
  }
});

test('fixture returns separate document IDs and paginated nested relations and injects request failures', async () => {
  // Arrange
  const backend = await startAdminHttpBackend(createAdminScenario(), 0);
  try {
    const loginResponse = await fetch(`${backend.baseUrl}/api/auth/local`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...ADMIN_CREDENTIALS, deviceId: 'dashboard-login' }),
    });
    const { jwt } = await loginResponse.json();
    const headers = { Authorization: `Bearer ${jwt}` };
    const query = new URLSearchParams(bookingReadQuery);
    // Act
    const first = await (
      await fetch(`${backend.baseUrl}/api/bookings?${query}`, { headers })
    ).json();
    query.set('pagination[page]', '2');
    const second = await (
      await fetch(`${backend.baseUrl}/api/bookings?${query}`, { headers })
    ).json();
    // Assert
    assert.equal(first.data.length, 2);
    assert.equal(second.data.length, 2);
    assert.deepEqual(first.meta.pagination, { page: 1, pageSize: 2, pageCount: 2, total: 4 });
    assert.notEqual(first.data[0].documentId, String(first.data[0].id));
    assert.equal(first.data[0].confirmation.assigned_time_slot.documentId, 'admin-slot-3');
    assert.equal(first.data[0].time_slots.length, 3);
    assert.equal(first.data[0].children[0].speech, 'Very helpful');
    backend.command({
      action: 'fail',
      failure: { stage: 'bookings', page: 2, outcome: 503, once: true },
    });
    query.set('pagination[page]', '1');
    assert.equal(
      (await fetch(`${backend.baseUrl}/api/bookings?${query}`, { headers })).status,
      200,
    );
    query.set('pagination[page]', '2');
    assert.equal(
      (await fetch(`${backend.baseUrl}/api/bookings?${query}`, { headers })).status,
      503,
    );
    backend.command({ action: 'fail', failure: { stage: 'bookings', outcome: 503, once: true } });
    assert.equal(
      (await fetch(`${backend.baseUrl}/api/bookings?${query}`, { headers })).status,
      503,
    );
    assert.equal(
      (await fetch(`${backend.baseUrl}/api/bookings?${query}`, { headers })).status,
      200,
    );
    backend.command({
      action: 'fail',
      failure: { stage: 'config', outcome: 'disconnect', once: true },
    });
    const configUrl = `${backend.baseUrl}/api/config?fields[0]=max_time_slots&fields[1]=route_planning_deadline`;
    await assert.rejects(fetch(configUrl, { headers }));
    assert.equal((await fetch(configUrl, { headers })).status, 200);
    assert.deepEqual(backend.command({ action: 'snapshot' }).violations, []);
  } finally {
    await backend.close();
  }
});

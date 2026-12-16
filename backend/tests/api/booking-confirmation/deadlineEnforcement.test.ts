import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import type { Core } from '@strapi/strapi';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import createController from '../../../src/api/booking-confirmation/controllers/booking-confirmation';
import createAssignment from '../../../src/api/booking-confirmation/services/assignment';
import { createDisposableStrapi } from '../../integration/disposableStrapi';
import { withoutSetupHistory } from '../../integration/bookingPersistence';

const confirmationUid = 'api::booking-confirmation.booking-confirmation';
const bookingUid = 'api::booking.booking';
const historyUid = 'api::booking-history.booking-history';
const slotUid = 'api::time-slot.time-slot';
const configUid = 'api::config.config';
const teamUid = 'api::team.team';
const deadline = '2026-11-16T12:00:00.000Z';
const afterDeadline_ms = Date.parse(deadline) + 1;
const integrationTimeout_ms = 60000;

describe('Assignment mutation boundaries', () => {
  let fixture: Awaited<ReturnType<typeof createDisposableStrapi>>;
  let app: Core.Strapi;
  let controller: ReturnType<typeof createController>;
  let configId: string;
  let bookings: string[];
  let slots: string[];
  let teams: string[];
  let send: ReturnType<typeof vi.spyOn>;

  function context(action: 'create' | 'update', data: unknown, id?: string): any {
    const request = new IncomingMessage(new Socket());
    const ctx = app.server.app.createContext(request, new ServerResponse(request));
    ctx.state = {
      user: { id: 42, role: { type: 'admin' } },
      auth: { strategy: { name: 'users-permissions' } },
    };
    ctx.params = action === 'update' ? { id } : {};
    ctx.request.body = { data };
    return ctx;
  }

  async function invoke(action: 'create' | 'update', ctx: any): Promise<any> {
    return (await controller[action](ctx)) ?? ctx.body;
  }

  async function mutate(action: 'create' | 'update', data: unknown, id?: string): Promise<any> {
    return invoke(action, context(action, data, id));
  }

  async function readState(): Promise<any> {
    const query = { populate: '*', sort: 'id:asc' } as const;
    return {
      bookings: await app.documents(bookingUid).findMany(query),
      confirmations: await app.documents(confirmationUid).findMany(query),
      history: await app.documents(historyUid).findMany(query),
    };
  }

  async function setupUpdate(
    uid: typeof confirmationUid | typeof slotUid,
    params: { documentId: string; data: Record<string, unknown> }
  ): Promise<void> {
    await withoutSetupHistory(app, () => app.documents(uid).update(params));
  }

  async function confirmation(
    booking: string,
    assigned_time_slot: string | null,
    confirmation_sent = false
  ): Promise<string> {
    const saved = await withoutSetupHistory(app, () =>
      app.documents(confirmationUid).create({
        data: {
          booking,
          assigned_time_slot,
          confirmation_sent,
          assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z',
          additional_hint_type: 'rich',
          additional_hint_text: 'Saved plain hint',
          additional_hint_rich: [
            {
              type: 'paragraph',
              children: [{ type: 'text', text: 'Saved rich hint' }],
            },
          ],
        },
      })
    );
    return saved.documentId;
  }

  beforeAll(async () => {
    fixture = await createDisposableStrapi();
    app = await fixture.load();
    app.get('services').set('api::booking-confirmation.assignment', createAssignment);
    controller = createController({ strapi: app });
    send = vi.spyOn(app.plugin('email').provider, 'send').mockResolvedValue(undefined);
  }, integrationTimeout_ms);

  async function preparePlanningFixture(): Promise<void> {
    for (const uid of [confirmationUid, bookingUid, slotUid, teamUid, configUid] as const) {
      for (const record of await app.documents(uid).findMany()) {
        await app.documents(uid).delete({ documentId: record.documentId });
      }
    }
    const config = await app.documents(configUid).create({
      data: {
        api_token: 'synthetic-assignment-token',
        route_planning_deadline: deadline,
        final_deadline: '2026-12-31T00:00:00.000Z',
        max_time_slots: 2,
        verification_email_subject_template: 'Synthetic verification',
        verification_email_body_template: [],
        confirmation_email_subject_template: 'Synthetic confirmation',
      },
    });
    configId = config.documentId;
    slots = [];
    teams = [];
    for (const date of ['2026-12-06', '2026-12-07']) {
      const team = await app.documents(teamUid).create({ data: { name: `Team ${date}`, date } });
      teams.push(team.documentId);
    }
    for (const hour of [17, 18]) {
      const slot = await app.documents(slotUid).create({
        data: {
          start: `2026-12-06T${hour}:00:00.000Z`,
          end: `2026-12-06T${hour}:30:00.000Z`,
          max_bookings: 2,
        },
      });
      slots.push(slot.documentId);
    }
    bookings = [];
    for (const name of ['Alex', 'Sam', 'Robin']) {
      const booking = await app.documents(bookingUid).create({
        data: {
          contact_person: {
            first_name: name,
            last_name: 'Example',
            email: `${name}@example.invalid`,
          },
          time_slots: slots,
        },
      });
      bookings.push(booking.documentId);
    }
  }

  beforeEach(async () => {
    await withoutSetupHistory(app, preparePlanningFixture);
    for (const record of await app.documents(historyUid).findMany()) {
      await app.documents(historyUid).delete({ documentId: record.documentId });
    }
    send.mockClear();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(afterDeadline_ms);
  });

  afterEach(() => {
    vi.useRealTimers();
    expect(send).not.toHaveBeenCalled();
  });

  afterAll(async () => {
    await fixture?.destroy();
  });

  it.each(
    (['create', 'update'] as const).flatMap((action) =>
      [false, true].flatMap((sent) =>
        [false, true].flatMap((override) =>
          ['slot', 'team', 'remove', 'same'].map((relation) => ({
            action,
            sent,
            override,
            relation,
          }))
        )
      )
    )
  )(
    'Allocation($action)_Sent($sent)_Override($override)_Relation($relation)_Expect_KeepOverrideAndAuditChange',
    async ({ action, sent, override, relation }) => {
      // Arrange
      const id = await confirmation(bookings[0], slots[0], sent);
      const appointment = override ? '2026-12-06T18:30:00.000Z' : null;
      await setupUpdate(confirmationUid, {
        documentId: id,
        data: { assigned_team: teams[0], assigned_time_slot_overwrite: appointment },
      });
      const original = await readState();
      const patch =
        relation === 'slot'
          ? { assigned_time_slot: slots[1] }
          : { assigned_team: relation === 'remove' ? null : teams[relation === 'team' ? 1 : 0] };
      const expectedOverride =
        appointment ?? (sent && relation === 'slot' ? '2026-12-06T17:00:00.000Z' : null);
      const visibleChange = relation === 'slot' || expectedOverride !== appointment;
      // Act
      const saved = await mutate(
        action,
        { ...patch, ...(action === 'create' ? { booking: bookings[0] } : {}) },
        id
      );
      const state = await readState();
      // Assert
      expect(saved.data).toMatchObject({
        documentId: id,
        assigned_time_slot: { documentId: slots[relation === 'slot' ? 1 : 0] },
        assigned_team:
          relation === 'remove'
            ? null
            : {
                documentId: teams[relation === 'team' ? 1 : 0],
                name: `Team 2026-12-0${relation === 'team' ? 7 : 6}`,
                date: `2026-12-0${relation === 'team' ? 7 : 6}`,
              },
        assigned_time_slot_overwrite: expectedOverride,
        confirmation_sent: sent && !visibleChange,
      });
      expect(state.confirmations).toHaveLength(1);
      expect(state.confirmations[0]).toMatchObject(saved.data);
      expect(state.history).toHaveLength(relation === 'same' ? 0 : 1);
      if (relation === 'same') expect(state).toEqual(original);
      else {
        expect(state.history[0].change).toMatchObject({
          actor: { id: 42 },
          before: { assigned_team: teams[0], confirmation_sent: sent },
          after: {
            assigned_team: relation === 'remove' ? null : teams[relation === 'team' ? 1 : 0],
            assigned_time_slot_overwrite: expectedOverride,
            confirmation_sent: sent && !visibleChange,
          },
        });
      }
    }
  );

  it.each(['slot', 'team', 'remove'])(
    'Allocation_HistoricalSendThenReset_%s_Expect_KeepAppointmentAndUnsentFlag',
    async (relation) => {
      // Arrange
      const id = await confirmation(bookings[0], slots[0], true);
      await setupUpdate(confirmationUid, {
        documentId: id,
        data: { assigned_team: teams[0] },
      });
      await mutate('update', { additional_hint_text: 'Family-visible change after sending' }, id);
      // Act
      const saved = await mutate(
        'update',
        relation === 'slot'
          ? { assigned_time_slot: slots[1] }
          : { assigned_team: relation === 'remove' ? null : teams[1] },
        id
      );
      const entries = await app.documents(historyUid).findMany({ sort: 'id:asc' });
      // Assert
      expect(saved.data).toMatchObject({
        assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z',
        confirmation_sent: false,
      });
      expect(entries).toHaveLength(2);
      expect(entries[0].change).toMatchObject({
        before: { confirmation_sent: true },
        after: { confirmation_sent: false },
      });
      expect(entries[1].change).toMatchObject({
        before: {
          confirmation_sent: false,
          assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z',
        },
        after: {
          confirmation_sent: false,
          assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z',
        },
      });
    }
  );

  it.each(
    (['create', 'update'] as const).flatMap((action) =>
      [false, true].flatMap((sent) =>
        [null, '2026-12-08T19:30:00.000Z'].map((appointment) => ({ action, sent, appointment }))
      )
    )
  )(
    'Allocation($action)_Sent($sent)_ExplicitAppointment($appointment)_Expect_IndependentEditRetainedWithoutTeamDayInference',
    async ({ action, sent, appointment }) => {
      // Arrange
      const id = await confirmation(bookings[0], slots[0], sent);
      // Act
      const saved = await mutate(
        action,
        {
          ...(action === 'create' ? { booking: bookings[0] } : {}),
          assigned_time_slot: slots[1],
          assigned_team: teams[1],
          assigned_time_slot_overwrite: appointment,
        },
        id
      );
      // Assert
      expect(saved.data).toMatchObject({
        assigned_time_slot: { documentId: slots[1] },
        assigned_team: { documentId: teams[1] },
        assigned_time_slot_overwrite: appointment,
        confirmation_sent: false,
      });
    }
  );

  it.each(
    (['create', 'update'] as const).flatMap((action) =>
      [false, true].flatMap((allowCapacityOverride) =>
        [
          'slotless',
          'clearSlot',
          'removeWithClear',
          'removeWithOverride',
          'missing',
          'invalid',
        ].map((intent) => ({ action, intent, allowCapacityOverride }))
      )
    )
  )(
    'Allocation($action)_TeamIntent($intent)_CapacityOverride($allowCapacityOverride)_Expect_ValidateResultingAssignment',
    async ({ action, intent, allowCapacityOverride }) => {
      // Arrange
      const id = await confirmation(bookings[0], intent === 'slotless' ? null : slots[0], true);
      if (intent === 'slotless') {
        await setupUpdate(confirmationUid, {
          documentId: id,
          data: { assigned_time_slot_overwrite: null },
        });
      } else {
        await setupUpdate(confirmationUid, { documentId: id, data: { assigned_team: teams[1] } });
      }
      const patches = {
        slotless: { assigned_team: teams[0] },
        clearSlot: {
          assigned_time_slot: null,
          assigned_team: teams[0],
          assigned_time_slot_overwrite: null,
        },
        removeWithClear: { assigned_team: null, assigned_time_slot_overwrite: null },
        removeWithOverride: {
          assigned_team: null,
          assigned_time_slot_overwrite: '2026-12-08T19:30:00.000Z',
        },
        missing: { assigned_team: 'missing' },
        invalid: { assigned_team: {} },
      };
      const original = await readState();
      const ctx = context(
        action,
        {
          ...(action === 'create' ? { booking: bookings[0] } : {}),
          allow_capacity_override: allowCapacityOverride,
          ...patches[intent],
        },
        id
      );
      // Act
      const result = await invoke(action, ctx);
      // Assert
      if (intent === 'removeWithClear' || intent === 'removeWithOverride') {
        expect(result.data).toMatchObject({
          assigned_time_slot: { documentId: slots[0] },
          ...patches[intent],
          confirmation_sent: false,
        });
        const state = await readState();
        expect(state.confirmations[0]).toMatchObject(result.data);
        expect(state.history).toHaveLength(1);
        return;
      }
      expect(ctx.status).toBe(intent === 'missing' ? 404 : 400);
      expect(result.error.message).toMatch(/team|document ID/i);
      expect(await readState()).toEqual(original);
    }
  );

  it('Allocation_UnsentTeamSwitch_Expect_ExplicitUnchangedOverrideInAcknowledgmentAndReread', async () => {
    // Arrange
    const id = await confirmation(bookings[0], slots[0], false);
    const appointment = '2026-12-07T18:30:00.000Z';
    await setupUpdate(confirmationUid, {
      documentId: id,
      data: { assigned_team: teams[0], assigned_time_slot_overwrite: appointment },
    });

    // Act
    const saved = await mutate('create', {
      booking: bookings[0],
      assigned_team: teams[1],
      assigned_time_slot_overwrite: appointment,
    });
    const state = await readState();

    // Assert
    expect(saved.data).toMatchObject({
      documentId: id,
      assigned_time_slot: { documentId: slots[0] },
      assigned_team: { documentId: teams[1], date: '2026-12-07' },
      assigned_time_slot_overwrite: appointment,
      confirmation_sent: false,
    });
    expect(state.confirmations).toHaveLength(1);
    expect(state.confirmations[0]).toMatchObject(saved.data);
    expect(state.history).toHaveLength(1);
  });

  it('DirectVisit_FirstSave_Expect_SnapshotAndExplicitClearWithoutLosingHints', async () => {
    // Arrange
    const appointment = '2026-12-07T18:30:00.000Z';
    const id = await confirmation(bookings[0], null);
    await setupUpdate(confirmationUid, {
      documentId: id,
      data: { assigned_time_slot_overwrite: null },
    });
    await setupUpdate(slotUid, {
      documentId: slots[1],
      data: { end: '2026-12-06T18:50:00.000Z' },
    });

    // Act
    const saved = await mutate(
      'update',
      { assigned_team: teams[0], assigned_time_slot_overwrite: appointment },
      id
    );

    // Assert
    expect(saved.data).toMatchObject({
      assigned_time_slot: null,
      assigned_team: { documentId: teams[0] },
      assigned_time_slot_overwrite: appointment,
      assigned_visit_duration_ms: 2_400_000,
      additional_hint_text: 'Saved plain hint',
      confirmation_sent: false,
    });

    // Arrange
    await setupUpdate(slotUid, {
      documentId: slots[1],
      data: { end: '2026-12-06T18:10:00.000Z' },
    });
    await setupUpdate(confirmationUid, { documentId: id, data: { confirmation_sent: true } });

    // Act
    const switched = await mutate('update', { assigned_team: teams[1] }, id);
    const beforeClear = await readState();
    const incompleteClear = context('update', { assigned_time_slot_overwrite: null }, id);
    await invoke('update', incompleteClear);

    // Assert
    expect(switched.data).toMatchObject({
      ...saved.data,
      assigned_team: { documentId: teams[1] },
      confirmation_sent: true,
    });
    expect(beforeClear.confirmations[0]).toMatchObject({
      ...switched.data,
      additional_hint_type: 'rich',
      additional_hint_rich: [
        { type: 'paragraph', children: [{ type: 'text', text: 'Saved rich hint' }] },
      ],
    });
    expect(incompleteClear.status).toBe(400);
    expect(await readState()).toEqual(beforeClear);

    // Act
    const cleared = await mutate(
      'update',
      { assigned_team: null, assigned_time_slot_overwrite: null },
      id
    );

    // Assert
    expect(cleared.data).toMatchObject({
      assigned_team: null,
      assigned_time_slot_overwrite: null,
      assigned_visit_duration_ms: null,
      additional_hint_text: 'Saved plain hint',
      confirmation_sent: false,
    });
    const state = await readState();
    expect(state.confirmations[0]).toMatchObject(cleared.data);
    expect(state.history).toHaveLength(3);
    expect(send).not.toHaveBeenCalled();
  });

  it('DirectVisit_NoValidConfiguredDuration_Expect_UnknownRemainsUnknownOnLaterSaves', async () => {
    // Arrange
    for (const [index, slot] of slots.entries()) {
      await setupUpdate(slotUid, {
        documentId: slot,
        data: { end: `2026-12-06T${17 + index}:00:00.000Z` },
      });
    }

    // Act
    const saved = await mutate('create', {
      booking: bookings[0],
      assigned_time_slot_overwrite: '2026-12-07T18:30:00Z',
    });
    await setupUpdate(slotUid, {
      documentId: slots[0],
      data: { end: '2026-12-06T17:30:00.000Z' },
    });
    const edited = await mutate(
      'update',
      {
        assigned_team: teams[0],
        assigned_time_slot_overwrite: '2026-12-07T19:30:00Z',
      },
      saved.data.documentId
    );
    const afterEdit = await readState();
    const forged = context('update', { assigned_visit_duration_ms: 60_000 }, saved.data.documentId);
    await invoke('update', forged);

    // Assert
    expect(saved.data).toMatchObject({
      assigned_time_slot: null,
      assigned_team: null,
      assigned_visit_duration_ms: null,
    });
    expect(edited.data).toMatchObject({
      assigned_team: { documentId: teams[0] },
      assigned_time_slot_overwrite: '2026-12-07T19:30:00.000Z',
      assigned_visit_duration_ms: null,
    });
    expect(forged.status).toBe(400);
    expect(afterEdit.confirmations[0]).toMatchObject(edited.data);
    expect(await readState()).toEqual(afterEdit);
  });

  it.each([false, true])(
    'Create_NewConfirmation_TeamOnly(%s)_Expect_RequiredTimeAndPopulatedAcknowledgment',
    async (teamOnly) => {
      // Arrange
      const original = await readState();
      const ctx = context('create', {
        booking: bookings[0],
        assigned_team: teams[0],
        ...(teamOnly ? {} : { assigned_time_slot: slots[0] }),
      });
      // Act
      const saved = await invoke('create', ctx);
      // Assert
      if (teamOnly) {
        expect(ctx.status).toBe(400);
        expect(await readState()).toEqual(original);
      } else {
        expect(saved.data).toMatchObject({
          assigned_time_slot: { documentId: slots[0] },
          assigned_team: { documentId: teams[0], name: 'Team 2026-12-06', date: '2026-12-06' },
          assigned_time_slot_overwrite: null,
          confirmation_sent: false,
        });
      }
    }
  );

  it.each(['create', 'update'] as const)(
    '%s_UnauthenticatedOrNonAdmin_Expect_RejectionBeforeBodyAndDatabaseWork',
    async (action) => {
      // Arrange
      const id = await confirmation(bookings[0], slots[0], true);
      const original = await readState();
      for (const [user, strategy, status] of [
        [undefined, 'users-permissions', 401],
        [{ id: 42, role: { type: 'authenticated' } }, 'users-permissions', 403],
        [{ id: 42, role: { type: 'editor' } }, 'users-permissions', 403],
        [{ id: 42 }, 'users-permissions', 403],
        [undefined, 'api-token', 401],
        [{ id: 42, role: { type: 'admin' } }, 'admin', 401],
      ] as const) {
        const ctx = context(action, { allow_capacity_override: true }, id);
        ctx.state = { user, auth: { strategy: { name: strategy } } };
        const body = vi.fn(() => {
          throw new Error('Protected body read');
        });
        Object.defineProperty(ctx.request, 'body', { get: body });
        // Act
        const result = await invoke(action, ctx);
        // Assert
        expect(ctx.status).toBe(status);
        expect(result.error.message).toMatch(/sign in|admin/i);
        expect(body).not.toHaveBeenCalled();
      }
      expect(await readState()).toEqual(original);
    }
  );

  it.each(
    (['create', 'update'] as const).flatMap((action) =>
      [false, true].flatMap((customization) =>
        [false, true].map((allowCapacityOverride) => ({
          action,
          customization,
          allowCapacityOverride,
        }))
      )
    )
  )(
    'Assignment($action)_DeadlineBoundary_Customization($customization)_CapacityOverride($allowCapacityOverride)_Expect_StrictlyAfterDeadlineOnly',
    async ({ action, customization, allowCapacityOverride }) => {
      // Arrange
      const id = await confirmation(bookings[0], null);
      const patch = customization
        ? { additional_hint_text: 'Updated hint' }
        : { assigned_time_slot: slots[0] };
      const data = {
        ...patch,
        ...(action === 'create' ? { booking: bookings[0] } : {}),
        allow_capacity_override: allowCapacityOverride,
      };
      const original = await readState();
      for (const offset_ms of [-86400000, -1, 0, 1]) {
        vi.setSystemTime(Date.parse(deadline) + offset_ms);
        const ctx = context(action, data, id);
        // Act
        const result = await invoke(action, ctx);
        // Assert
        if (offset_ms <= 0) {
          expect(ctx.status).toBe(403);
          expect(result.error.message).toMatch(/after.*deadline/i);
          expect(await readState()).toEqual(original);
        } else {
          expect(result.data).toMatchObject({
            documentId: id,
            assigned_time_slot: customization ? null : { documentId: slots[0] },
            additional_hint_text: customization ? 'Updated hint' : 'Saved plain hint',
            confirmation_sent: false,
          });
        }
      }
    }
  );

  it.each([null, 'invalid', '2026-11-16T13:00:00.000Z'])(
    'Create_InvalidOrFutureDeadline_%s_Expect_FailClosed',
    async (route_planning_deadline) => {
      // Arrange
      await app.db
        .connection('configs')
        .where({ document_id: configId })
        .update({ route_planning_deadline });
      const original = await readState();
      const ctx = context('create', {
        booking: bookings[0],
        assigned_time_slot: slots[0],
      });
      // Act
      const result = await invoke('create', ctx);
      // Assert
      expect(ctx.status).toBe(403);
      expect(result.error.message).toMatch(/deadline/i);
      expect(await readState()).toEqual(original);
    }
  );

  it.each(['2024-12-05T18:00:00Z', '2024-12-05T19:30:00+01:00', '2024-03-31T02:00:00+02:00'])(
    'Create_PastTimezoneDeadline_%s_Expect_PersistedAssignment',
    async (route_planning_deadline) => {
      // Arrange
      await app
        .documents(configUid)
        .update({ documentId: configId, data: { route_planning_deadline } });
      // Act
      const result = await mutate('create', {
        booking: bookings[0],
        assigned_time_slot: slots[0],
      });
      // Assert
      expect(result.data).toMatchObject({
        assigned_time_slot: { documentId: slots[0] },
      });
    }
  );

  it.each([
    ['missing', undefined, undefined],
    ['failure', new Error('SQL secret JWT body'), 'Error'],
    ['invalidPreferenceLimit', undefined, undefined],
  ] as const)(
    'Create_Config_%s_Expect_SafeOutcomeIndependentOfPreferenceLimit',
    async (scenario, error, classification) => {
      // Arrange
      let failure: ReturnType<typeof vi.spyOn> | undefined;
      const logError = vi.spyOn(app.log, 'error');
      let original: any;
      let ctx: any;
      let result: any;
      let logCalls: typeof logError.mock.calls;
      try {
        if (scenario === 'missing') await app.documents(configUid).delete({ documentId: configId });
        if (scenario === 'invalidPreferenceLimit')
          await app.db.query(configUid).update({
            where: { documentId: configId },
            data: { max_time_slots: 0 },
          });
        if (scenario === 'failure')
          failure = vi.spyOn(app.documents(configUid), 'findFirst').mockRejectedValueOnce(error);
        original = await readState();
        ctx = context('create', {
          booking: bookings[0],
          assigned_time_slot: slots[0],
        });
        // Act
        result = await invoke('create', ctx);
      } finally {
        failure?.mockRestore();
        logCalls = logError.mock.calls.slice();
        logError.mockRestore();
      }
      // Assert
      if (scenario === 'invalidPreferenceLimit') {
        expect(ctx.status).toBe(201);
        expect(result.data.assigned_time_slot.documentId).toBe(slots[0]);
        expect(await app.documents(historyUid).count()).toBe(1);
      } else {
        expect(ctx.status).toBe(scenario === 'failure' ? 500 : 400);
        expect(result.error.message).toMatch(/configuration|reload.*retry/i);
        expect(await readState()).toEqual(original);
      }
      expect(JSON.stringify(result)).not.toMatch(/SQL|secret|JWT|body/);
      if (classification) {
        expect(logCalls).toEqual([['Admin assignment failed: create/Error']]);
        expect(JSON.stringify(logCalls)).not.toMatch(/SQL|secret|JWT|body/);
      } else {
        expect(logCalls).toEqual([]);
      }
    }
  );

  it.each([
    ['create', new TypeError('SQL secret JWT body'), 'TypeError'],
    ['update', { message: 'SQL secret JWT body' }, 'unknown'],
  ] as const)(
    '%s_UnexpectedAssignmentFailure_Expect_BoundedDiagnosticAndGenericResponse',
    async (action, error, classification) => {
      // Arrange
      const id = action === 'update' ? await confirmation(bookings[0], slots[0]) : undefined;
      const original = await readState();
      const failure = vi.spyOn(app.documents(configUid), 'findFirst').mockRejectedValueOnce(error);
      const logError = vi.spyOn(app.log, 'error');
      const ctx = context(
        action,
        action === 'create'
          ? { booking: bookings[0], assigned_time_slot: slots[1] }
          : { assigned_time_slot: slots[1] },
        id
      );

      // Act
      let result: any;
      let logCalls: typeof logError.mock.calls;
      try {
        result = await invoke(action, ctx);
      } finally {
        failure.mockRestore();
        logCalls = logError.mock.calls.slice();
        logError.mockRestore();
      }

      // Assert
      expect(ctx.status).toBe(500);
      expect(result.error.message).toMatch(/reload.*retry/i);
      expect(JSON.stringify(result)).not.toMatch(/SQL|secret|JWT|body/);
      const formatted = app.log.format.transform(
        {
          level: 'error',
          message: logCalls[0][0],
          [Symbol.for('level')]: 'error',
        },
        app.log.format.options
      );
      const emittedMessage = formatted[Symbol.for('message')];
      expect(emittedMessage).toContain(`${action}/${classification}`);
      expect(emittedMessage).not.toMatch(/SQL|secret|JWT|body/);
      const logMessage = `Admin assignment failed: ${action}/${classification}`;
      expect(logCalls).toEqual([[logMessage]]);
      expect(JSON.stringify(logCalls)).not.toMatch(/SQL|secret|JWT|body/);
      expect(await readState()).toEqual(original);
    }
  );

  it('Create_SharedSlotsReassignmentUnassignment_Expect_BookingCapacityAndFreedSlots', async () => {
    // Arrange
    const first = await mutate('create', {
      booking: bookings[0],
      assigned_time_slot: slots[0],
    });
    const second = await mutate('create', {
      booking: bookings[1],
      assigned_time_slot: slots[0],
    });
    const beforeFull = await readState();
    const ctx = context('create', {
      booking: bookings[2],
      assigned_time_slot: slots[0],
      additional_hint_text: 'Must not persist at capacity',
    });
    // Act
    const full = await invoke('create', ctx);
    expect(await readState()).toEqual(beforeFull);
    await mutate('update', { assigned_time_slot: slots[1] }, first.data.documentId);
    const third = await mutate('create', {
      booking: bookings[2],
      assigned_time_slot: slots[0],
    });
    const unassigned = await mutate('update', { assigned_time_slot: null }, second.data.documentId);
    const movedBack = await mutate(
      'update',
      { assigned_time_slot: slots[0] },
      first.data.documentId
    );
    // Assert
    expect(ctx.status).toBe(409);
    expect(full.error.message).toMatch(/full.*another slot/i);
    expect(third.data.assigned_time_slot.documentId).toBe(slots[0]);
    expect(unassigned.data.assigned_time_slot).toBeNull();
    expect(movedBack.data.assigned_time_slot.documentId).toBe(slots[0]);
    expect(await app.documents(historyUid).count()).toBe(6);
  });

  it.each(
    (['create', 'update'] as const).flatMap((action) =>
      [1, 3].map((preferenceCount) => ({ action, preferenceCount }))
    )
  )(
    'Assignment($action)_DifferentSlotCapacities_PreferenceCount($preferenceCount)_Expect_DestinationLimitOnly',
    async ({ action, preferenceCount }) => {
      // Arrange
      await app.documents(configUid).update({
        documentId: configId,
        data: { max_time_slots: preferenceCount },
      });
      for (const [index, capacity] of [3, 1].entries()) {
        await setupUpdate(slotUid, {
          documentId: slots[index],
          data: { max_bookings: capacity },
        });
      }
      await confirmation(bookings[0], slots[0]);
      await confirmation(bookings[1], slots[1]);
      const id = action === 'update' ? await confirmation(bookings[2], null) : undefined;
      const identity = action === 'create' ? { booking: bookings[2] } : {};
      const original = await readState();
      const ctx = context(action, { ...identity, assigned_time_slot: slots[1] }, id);
      // Act
      const rejected = await invoke(action, ctx);
      const afterRejection = await readState();
      const saved = await mutate(action, { ...identity, assigned_time_slot: slots[0] }, id);
      // Assert
      expect(ctx.status).toBe(409);
      expect(rejected.error.message).toMatch(/full.*another slot/i);
      expect(afterRejection).toEqual(original);
      expect(saved.data).toMatchObject({ assigned_time_slot: { documentId: slots[0] } });
      expect(
        await app.documents(bookingUid).count({
          filters: { confirmation: { assigned_time_slot: { documentId: slots[0] } } },
        })
      ).toBe(2);
      expect(await app.documents(historyUid).count()).toBe(1);
    }
  );

  it.each(
    (['create', 'update'] as const).flatMap((action) =>
      [1, 2, null, 0, -1].map((capacity) => ({ action, capacity }))
    )
  )(
    'Assignment($action)_FullOverfullOrInvalidSlot_Capacity($capacity)_Expect_UnchangedSlotEditsAndUnassignment',
    async ({ action, capacity }) => {
      // Arrange
      await app.db
        .connection('time_slots')
        .where({ document_id: slots[0] })
        .update({ max_bookings: capacity });
      const id = await confirmation(bookings[0], slots[0], true);
      await confirmation(bookings[1], slots[0]);
      const identity = action === 'create' ? { booking: bookings[0] } : {};
      const original = await readState();
      // Act
      const unchanged = await mutate(action, { ...identity, assigned_time_slot: slots[0] }, id);
      const afterUnchanged = await readState();
      const edited = await mutate(
        action,
        {
          ...identity,
          assigned_team: teams[0],
          assigned_time_slot_overwrite: '2026-12-08T19:30:00.000Z',
          additional_hint_text: 'Updated at capacity',
        },
        id
      );
      const removed = await mutate(
        action,
        { ...identity, assigned_time_slot: null, assigned_time_slot_overwrite: null },
        id
      );
      const state = await readState();
      // Assert
      expect(unchanged.data).toMatchObject({
        assigned_time_slot: { documentId: slots[0] },
        confirmation_sent: true,
      });
      expect(afterUnchanged).toEqual(original);
      expect(edited.data).toMatchObject({
        assigned_time_slot: { documentId: slots[0] },
        assigned_team: { documentId: teams[0] },
        assigned_time_slot_overwrite: '2026-12-08T19:30:00.000Z',
        additional_hint_text: 'Updated at capacity',
        confirmation_sent: false,
      });
      expect(removed.data).toMatchObject({
        assigned_time_slot: null,
        assigned_team: null,
        assigned_time_slot_overwrite: null,
      });
      expect(state.history).toHaveLength(2);
      expect(state.confirmations.find((record) => record.documentId !== id)).toEqual(
        original.confirmations.find((record) => record.documentId !== id)
      );
    }
  );

  it.each(
    (['create', 'update'] as const).flatMap((action) =>
      [false, true].flatMap((allowCapacityOverride) =>
        [null, 0].map((capacity) => ({
          action,
          capacity,
          allowCapacityOverride,
        }))
      )
    )
  )(
    'Assignment($action)_PersistedInvalidDestinationCapacity($capacity)_CapacityOverride($allowCapacityOverride)_Expect_UnavailableInventoryWithoutWrites',
    async ({ action, capacity, allowCapacityOverride }) => {
      // Arrange
      const id = action === 'update' ? await confirmation(bookings[0], slots[0], true) : undefined;
      await app.db
        .connection('time_slots')
        .where({ document_id: slots[1] })
        .update({ max_bookings: capacity });
      expect(
        await app.db.connection('time_slots').where({ document_id: slots[1] }).first('max_bookings')
      ).toEqual({ max_bookings: capacity });
      const original = await readState();
      const ctx = context(
        action,
        {
          ...(action === 'create' ? { booking: bookings[0] } : {}),
          assigned_time_slot: slots[1],
          allow_capacity_override: allowCapacityOverride,
          additional_hint_text: 'Must not persist',
        },
        id
      );
      // Act
      const result = await invoke(action, ctx);
      // Assert
      expect(ctx.status).toBe(400);
      expect(result.error.message).toMatch(/capacity.*unavailable.*administrator/i);
      expect(await readState()).toEqual(original);
    }
  );

  it.each(
    (['create', 'update'] as const).flatMap((action) =>
      [undefined, false, true].map((allowCapacityOverride) => ({ action, allowCapacityOverride }))
    )
  )(
    'Assignment($action)_ExplicitCapacityOverride($allowCapacityOverride)_Expect_RequestOnlyDestinationException',
    async ({ action, allowCapacityOverride }) => {
      // Arrange
      for (const slot of slots) {
        await setupUpdate(slotUid, { documentId: slot, data: { max_bookings: 1 } });
      }
      await confirmation(bookings[0], slots[0]);
      await confirmation(bookings[1], slots[1]);
      const id = action === 'update' ? await confirmation(bookings[2], null) : undefined;
      const identity = action === 'create' ? { booking: bookings[2] } : {};
      const original = await readState();
      const limits = await app.documents(slotUid).findMany({ sort: 'id:asc' });
      const write = vi.spyOn(app.documents(confirmationUid), action);
      const ctx = context(
        action,
        {
          ...identity,
          assigned_time_slot: slots[0],
          ...(allowCapacityOverride === undefined
            ? {}
            : { allow_capacity_override: allowCapacityOverride }),
        },
        id
      );
      // Act
      let saved: any;
      let writes: typeof write.mock.calls;
      try {
        saved = await invoke(action, ctx);
      } finally {
        writes = write.mock.calls.slice();
        write.mockRestore();
      }
      const state = await readState();
      // Assert
      if (allowCapacityOverride !== true) {
        expect(ctx.status).toBe(409);
        expect(saved.error.message).toMatch(/full.*another slot/i);
        expect(state).toEqual(original);
        expect(writes).toHaveLength(0);
      } else {
        expect(ctx.status).toBe(action === 'create' ? 201 : 200);
        expect(saved.data).toMatchObject({ assigned_time_slot: { documentId: slots[0] } });
        expect(saved.data).not.toHaveProperty('allow_capacity_override');
        expect(writes).toHaveLength(1);
        expect(writes[0][0].data).not.toHaveProperty('allow_capacity_override');
        expect(state.history).toHaveLength(1);
        expect(state.history[0].change.before).not.toHaveProperty('allow_capacity_override');
        expect(state.history[0].change.after).not.toHaveProperty('allow_capacity_override');
        expect(state.confirmations.every((record) => !('allow_capacity_override' in record))).toBe(
          true
        );
        expect(await app.documents(slotUid).findMany({ sort: 'id:asc' })).toEqual(limits);
        // Act
        const repeated = await mutate(
          'update',
          { assigned_time_slot: slots[0], allow_capacity_override: true },
          saved.data.documentId
        );
        // Assert
        expect(repeated).toEqual(saved);
        expect(await readState()).toEqual(state);
        const otherSlot = context(
          'update',
          { assigned_time_slot: slots[1] },
          saved.data.documentId
        );
        // Act
        const rejected = await invoke('update', otherSlot);
        // Assert
        expect(otherSlot.status).toBe(409);
        expect(rejected.error.message).toMatch(/full.*another slot/i);
        expect(await readState()).toEqual(state);
      }
    }
  );

  it('Create_DetachedNativeConfirmation_Expect_NotCountedAsBookingOccupancy', async () => {
    // Arrange
    await confirmation(bookings[0], slots[0]);
    const active = await confirmation(bookings[0], slots[0]);
    expect(await app.documents(confirmationUid).count()).toBe(2);
    // Act
    const shared = await mutate('create', {
      booking: bookings[1],
      assigned_time_slot: slots[0],
    });
    const reused = await mutate('create', {
      booking: bookings[0],
      assigned_time_slot: slots[1],
    });
    // Assert
    expect(shared.data.assigned_time_slot.documentId).toBe(slots[0]);
    expect(reused.data.documentId).toBe(active);
    expect(await app.documents(confirmationUid).count()).toBe(3);
  });

  it.each(['create', 'update'] as const)(
    '%s_RealChangeAndNoOp_Expect_AtomicResetActorAuditAndSavedCustomization',
    async (action) => {
      // Arrange
      const id = await confirmation(bookings[0], slots[0], true);
      const data = {
        assigned_time_slot: slots[1],
        ...(action === 'create' ? { booking: bookings[0] } : {}),
      };
      // Act
      const saved = await mutate(action, data, id);
      const repeated = await mutate(action, data, id);
      const entries = await app.documents(historyUid).findMany({ populate: '*' });
      const reloaded = await app
        .documents(confirmationUid)
        .findOne({ documentId: id, populate: '*' });
      // Assert
      expect(saved.data).toMatchObject({
        documentId: id,
        confirmation_sent: false,
        assigned_time_slot: { documentId: slots[1] },
        assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z',
        additional_hint_text: 'Saved plain hint',
      });
      expect(saved.data.assigned_time_slot).toMatchObject({
        documentId: slots[1],
        start: '2026-12-06T18:00:00.000Z',
        end: '2026-12-06T18:30:00.000Z',
      });
      expect(repeated).toEqual(saved);
      expect(await app.documents(confirmationUid).count()).toBe(1);
      expect(reloaded).toMatchObject({
        documentId: id,
        confirmation_sent: false,
        booking: { documentId: bookings[0] },
        assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z',
        additional_hint_type: 'rich',
        additional_hint_text: 'Saved plain hint',
        additional_hint_rich: [
          {
            type: 'paragraph',
            children: [{ type: 'text', text: 'Saved rich hint' }],
          },
        ],
      });
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        booking: { documentId: bookings[0] },
        timestamp: new Date(afterDeadline_ms).toISOString(),
      });
      expect(entries[0].change).toEqual({
        actor: { id: 42 },
        before: {
          assigned_time_slot: slots[0],
          assigned_team: null,
          confirmation_sent: true,
          assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z',
          additional_hint_text: 'Saved plain hint',
        },
        after: {
          assigned_time_slot: slots[1],
          assigned_team: null,
          confirmation_sent: false,
          assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z',
          additional_hint_text: 'Saved plain hint',
        },
      });
      const raw = await app.db.connection('booking_histories').first();
      expect(JSON.parse(raw.change)).toEqual(entries[0].change);
      expect(JSON.parse(raw.state).confirmation).toMatchObject({
        documentId: id,
        confirmation_sent: false,
      });
    }
  );

  it.each(
    (['create', 'update'] as const).flatMap((action) =>
      [false, true].flatMap((assigned) =>
        (assigned ? [false, true] : [true]).flatMap((hadOverride) =>
          [false, true].flatMap((sent) =>
            [false, true].map((explicitOverrideClear) => ({
              action,
              assigned,
              hadOverride,
              sent,
              explicitOverrideClear,
            }))
          )
        )
      )
    )
  )(
    'ClearSlot($action)_Assigned($assigned)_Override($hadOverride)_Sent($sent)_ExplicitClear($explicitOverrideClear)_Expect_AtomicCleanupOrKeepDirectVisit',
    async ({ action, assigned, hadOverride, sent, explicitOverrideClear }) => {
      // Arrange
      const slotId = assigned ? slots[0] : null;
      const id = await confirmation(bookings[0], slotId, sent);
      const team = assigned ? teams[0] : null;
      const appointment = hadOverride ? '2026-12-06T18:30:00.000Z' : null;
      const retained = !explicitOverrideClear && hadOverride;
      await setupUpdate(confirmationUid, {
        documentId: id,
        data: { assigned_team: team, assigned_time_slot_overwrite: appointment },
      });
      const original = await readState();
      const patch = {
        assigned_time_slot: null,
        ...(explicitOverrideClear ? { assigned_time_slot_overwrite: null } : {}),
        ...(action === 'create' ? { booking: bookings[0] } : {}),
      };
      // Act
      const saved = await mutate(action, patch, id);
      const state = await readState();
      await setupUpdate(confirmationUid, { documentId: id, data: { confirmation_sent: true } });
      const beforeNoOp = await readState();
      const repeated = await mutate(action, patch, id);
      // Assert
      if (!assigned && !explicitOverrideClear) {
        expect(saved.data).toMatchObject({
          assigned_time_slot: null,
          assigned_team: null,
          assigned_time_slot_overwrite: appointment,
          confirmation_sent: sent,
        });
        expect(state).toEqual(original);
        expect(repeated.data).toEqual({ ...saved.data, confirmation_sent: true });
        expect(await readState()).toEqual(beforeNoOp);
        return;
      }
      expect(saved.data).toMatchObject({
        documentId: id,
        assigned_time_slot: null,
        assigned_team: retained ? { documentId: team } : null,
        assigned_time_slot_overwrite: retained ? appointment : null,
        assigned_visit_duration_ms: retained ? 1_800_000 : null,
        additional_hint_text: 'Saved plain hint',
        confirmation_sent: false,
      });
      expect(state.confirmations).toHaveLength(1);
      expect(state.confirmations[0]).toMatchObject(saved.data);
      expect(state.history).toHaveLength(1);
      expect(state.history[0].change).toEqual({
        actor: { id: 42 },
        before: {
          assigned_time_slot: slotId,
          assigned_team: team,
          assigned_time_slot_overwrite: appointment,
          ...(retained ? { assigned_visit_duration_ms: null } : {}),
          additional_hint_text: 'Saved plain hint',
          confirmation_sent: sent,
        },
        after: {
          assigned_time_slot: null,
          assigned_team: retained ? team : null,
          assigned_time_slot_overwrite: retained ? appointment : null,
          ...(retained ? { assigned_visit_duration_ms: 1_800_000 } : {}),
          additional_hint_text: 'Saved plain hint',
          confirmation_sent: false,
        },
      });
      expect(repeated.data).toEqual({ ...saved.data, confirmation_sent: true });
      expect(await readState()).toEqual(beforeNoOp);
    }
  );

  it.each([
    { action: 'create' as const, existing: false, retain: false },
    { action: 'create' as const, existing: true, retain: false },
    { action: 'update' as const, existing: true, retain: false },
    { action: 'update' as const, existing: true, retain: true },
  ])(
    'ClearSlotWithOverride($action)_Existing($existing)_Retain($retain)_Expect_DirectVisitSnapshot',
    async ({ action, existing, retain }) => {
      // Arrange
      const id = existing ? await confirmation(bookings[0], slots[0], true) : undefined;
      if (existing) {
        await setupUpdate(confirmationUid, { documentId: id, data: { assigned_team: teams[0] } });
      }
      const ctx = context(
        action,
        {
          assigned_time_slot: null,
          ...(retain
            ? { assigned_team: teams[1] }
            : { assigned_time_slot_overwrite: '2026-12-07T19:30:00+01:00' }),
          ...(!existing ? { assigned_team: teams[0] } : {}),
          ...(action === 'create' ? { booking: bookings[0] } : {}),
        },
        id
      );
      // Act
      const result = await invoke(action, ctx);
      // Assert
      expect(result.data).toMatchObject({
        assigned_time_slot: null,
        assigned_team: { documentId: teams[retain ? 1 : 0] },
        assigned_time_slot_overwrite: retain
          ? '2026-12-06T18:30:00.000Z'
          : '2026-12-07T18:30:00.000Z',
        assigned_visit_duration_ms: 1_800_000,
        additional_hint_text: existing ? 'Saved plain hint' : null,
        confirmation_sent: false,
      });
      const state = await readState();
      expect(state.confirmations[0]).toMatchObject(result.data);
      expect(state.history).toHaveLength(1);
    }
  );

  it.each(
    (['create', 'update'] as const).flatMap((action) =>
      [false, true].map((sent) => ({ action, sent }))
    )
  )(
    'IdenticalAssignment($action)_Sent($sent)_Expect_RetainedAllocationOverrideAndNoAudit',
    async ({ action, sent }) => {
      // Arrange
      await setupUpdate(slotUid, { documentId: slots[0], data: { max_bookings: 1 } });
      const id = await confirmation(bookings[0], slots[0], sent);
      await setupUpdate(confirmationUid, {
        documentId: id,
        data: { assigned_team: teams[0] },
      });
      const original = await readState();
      const data = {
        assigned_time_slot: slots[0],
        ...(action === 'create' ? { booking: bookings[0] } : {}),
      };
      // Act
      const result = await mutate(action, data, id);
      const saved = await readState();
      // Assert
      expect(result.data).toMatchObject({
        documentId: id,
        assigned_time_slot: { documentId: slots[0] },
        assigned_team: { documentId: teams[0] },
        assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z',
        confirmation_sent: sent,
      });
      expect(saved).toEqual(original);
      expect(saved.history).toHaveLength(0);
    }
  );

  it.each(
    (['create', 'update'] as const).flatMap((action) =>
      ['assignment', 'customization', 'unassignment', 'team', 'teamRemoval'].map((change) => ({
        action,
        change,
      }))
    )
  )(
    'HistoryWriteFailure($action)_Change($change)_Expect_AllStateIncludingResetRolledBack',
    async ({ action, change }) => {
      // Arrange
      const id =
        action === 'update' || ['unassignment', 'team', 'teamRemoval'].includes(change)
          ? await confirmation(bookings[0], slots[0], true)
          : undefined;
      if (change === 'teamRemoval') {
        await setupUpdate(confirmationUid, {
          documentId: id,
          data: { assigned_team: teams[0] },
        });
      }
      const original = await readState();
      const history = vi
        .spyOn(app.documents(historyUid), 'create')
        .mockRejectedValueOnce(new Error('SQL secret JWT body'));
      const ctx = context(
        action,
        {
          ...(change === 'customization'
            ? {
                additional_hint_text: 'Must roll back',
                assigned_time_slot_overwrite: '2026-12-07T18:30:00.000Z',
              }
            : change === 'team' || change === 'teamRemoval'
              ? { assigned_team: change === 'teamRemoval' ? null : teams[0] }
              : { assigned_time_slot: change === 'unassignment' ? null : slots[1] }),
          ...(action === 'create' ? { booking: bookings[0] } : {}),
        },
        id
      );
      // Act
      const result = await invoke(action, ctx);
      history.mockRestore();
      // Assert
      expect(ctx.status).toBe(500);
      expect(result.error.message).toMatch(/reload.*retry/i);
      expect(JSON.stringify(result)).not.toMatch(/SQL|secret|JWT|body/);
      expect(await readState()).toEqual(original);
    }
  );

  it.each(['create', 'update'] as const)(
    '%s_ConfirmationWriteFailure_Expect_NoHistoryOrDatabaseChange',
    async (action) => {
      // Arrange
      const id = action === 'update' ? await confirmation(bookings[0], slots[0], true) : undefined;
      const original = await readState();
      const write = vi
        .spyOn(app.documents(confirmationUid), action)
        .mockRejectedValueOnce(new Error('Synthetic confirmation failure'));
      const ctx = context(
        action,
        {
          assigned_time_slot: slots[1],
          additional_hint_text: 'Must not persist',
          ...(action === 'create' ? { booking: bookings[0] } : {}),
        },
        id
      );
      // Act
      await controller[action](ctx);
      write.mockRestore();
      // Assert
      expect(ctx.status).toBe(500);
      expect(await readState()).toEqual(original);
    }
  );

  it.each([
    ['create', {}, 400],
    ['create', { booking: 'missing', assigned_time_slot: null }, 404],
    ['update', { assigned_time_slot: null }, 404],
    ['create', { booking: 1, assigned_time_slot: null }, 400],
    ['create', { booking: 'booking', assigned_time_slot: {} }, 400],
    ['create', null, 400],
    ['create', undefined, 400],
    ['create', [], 400],
    ['create', { booking: 'booking', assigned_time_slot: ' ' }, 400],
  ] as const)('%s_InvalidInput_%j_Expect_%sWithoutWrites', async (action, data, status) => {
    // Arrange
    const original = await readState();
    const ctx = context(action, data, 'missing');
    // Act
    const result = await invoke(action, ctx);
    // Assert
    expect(ctx.status).toBe(status);
    expect(result.error.message).toBeTruthy();
    expect(await readState()).toEqual(original);
  });

  it.each([
    ...(['create', 'update'] as const).flatMap((action) =>
      (
        [
          ['actor', { id: 999 }],
          ['confirmation_sent', false],
          ['confirmation_sent', true],
          ['additional_hint_text', { rich: 'not plain text' }],
          ['assigned_time_slot_overwrite', ['not plain text']],
          ['additional_hint_text', null],
          ['assigned_time_slot_overwrite', 42],
          ['assigned_time_slot_overwrite', ''],
          ['assigned_time_slot_overwrite', 'After sunset'],
          ['assigned_time_slot_overwrite', '2026-12-06T18:30'],
          ['assigned_time_slot_overwrite', '2026-02-30T18:30:00Z'],
          ...[undefined, null, 0, 1, 'true', 'false', {}, []].map(
            (value) => ['allow_capacity_override', value] as const
          ),
        ] as const
      ).map(([field, value]) => ({ action, field, value }))
    ),
    { action: 'update' as const, field: 'booking', value: 'another-booking' },
  ])(
    'Assignment($action)_InvalidField($field)_Expect_NoRetargetSpoofOrCustomizationBypass',
    async ({ action, field, value }) => {
      // Arrange
      const id = await confirmation(bookings[0], slots[0], true);
      const original = await readState();
      const ctx = context(
        action,
        {
          assigned_time_slot: slots[1],
          allow_capacity_override: true,
          ...(action === 'create' ? { booking: bookings[0] } : {}),
          [field]: field === 'booking' ? bookings[1] : value,
        },
        id
      );
      // Act
      await controller[action](ctx);
      // Assert
      expect(ctx.status).toBe(400);
      expect(await readState()).toEqual(original);
    }
  );

  it('Update_DetachedConfirmation_Expect_RejectionWithoutWrites', async () => {
    // Arrange
    const id = await confirmation(bookings[0], slots[0]);
    await confirmation(bookings[0], slots[1]);
    const original = await readState();
    const ctx = context('update', { assigned_time_slot: null }, id);
    // Act
    await controller.update(ctx);
    // Assert
    expect(ctx.status).toBe(404);
    expect(await readState()).toEqual(original);
  });

  it('Create_MissingSlot_Expect_NotFoundWithoutWrites', async () => {
    // Arrange
    const original = await readState();
    const ctx = context('create', {
      booking: bookings[0],
      assigned_time_slot: 'missing',
    });
    // Act
    await controller.create(ctx);
    // Assert
    expect(ctx.status).toBe(404);
    expect(await readState()).toEqual(original);
  });

  it('Create_UnassignedMissingConfirmation_Expect_PersistedIdentityWithoutChangeAudit', async () => {
    // Arrange
    const data = { booking: bookings[0], assigned_time_slot: null };
    // Act
    const first = await mutate('create', data);
    const repeated = await mutate('create', data);
    // Assert
    expect(first.data).toMatchObject({
      documentId: expect.any(String),
      assigned_time_slot: null,
      confirmation_sent: false,
    });
    expect(repeated).toEqual(first);
    expect(await app.documents(historyUid).count()).toBe(0);
  });

  it.each(
    (['create', 'update'] as const).flatMap((action) =>
      [false, true].map((nullable) => ({ action, nullable }))
    )
  )(
    '$action_CustomizationPatch_Nullable_$nullable_Expect_OmittedValuesRetainedNullClearedAndAtomicAudit',
    async ({ action, nullable }) => {
      // Arrange
      await setupUpdate(slotUid, { documentId: slots[0], data: { max_bookings: 1 } });
      const id = await confirmation(bookings[0], slots[0], true);
      if (nullable) {
        await setupUpdate(confirmationUid, {
          documentId: id,
          data: { assigned_time_slot_overwrite: null, additional_hint_text: null },
        });
      }
      const original = await readState();
      const before = original.confirmations[0];
      const patch = { additional_hint_text: '  Plain <script>text</script>\nNext line  ' };
      const identity = action === 'create' ? { booking: bookings[0] } : {};
      // Act
      const unchanged = await mutate(action, { ...identity, assigned_time_slot: slots[0] }, id);
      const afterUnchanged = await readState();
      const saved = await mutate(action, { ...identity, ...patch }, id);
      const afterHint = await readState();
      await setupUpdate(confirmationUid, { documentId: id, data: { confirmation_sent: true } });
      const beforeNoOp = await readState();
      const repeated = await mutate(action, { ...identity, ...patch }, id);
      const afterNoOp = await readState();
      const cleared = await mutate(action, { ...identity, assigned_time_slot_overwrite: null }, id);
      const clearedHint = await mutate(action, { ...identity, additional_hint_text: '' }, id);
      const reloaded = await app
        .documents(confirmationUid)
        .findOne({ documentId: id, populate: '*' });
      const entries = await app.documents(historyUid).findMany({ sort: 'id:asc', populate: '*' });
      // Assert
      expect(unchanged.data).toMatchObject({
        documentId: id,
        assigned_time_slot_overwrite: before.assigned_time_slot_overwrite,
        additional_hint_text: before.additional_hint_text,
        confirmation_sent: true,
      });
      expect(afterUnchanged).toEqual(original);
      expect(saved.data).toMatchObject({
        documentId: id,
        assigned_time_slot: { documentId: slots[0] },
        assigned_time_slot_overwrite: before.assigned_time_slot_overwrite,
        ...patch,
        confirmation_sent: false,
      });
      expect(afterHint.confirmations[0]).toEqual({ ...before, ...patch, confirmation_sent: false });
      expect(repeated.data).toEqual({ ...saved.data, confirmation_sent: true });
      expect(afterNoOp).toEqual(beforeNoOp);
      expect(cleared.data).toMatchObject({
        assigned_time_slot_overwrite: null,
        ...patch,
        confirmation_sent: nullable,
      });
      expect(clearedHint.data).toMatchObject({
        assigned_time_slot_overwrite: null,
        additional_hint_text: '',
      });
      expect(reloaded).toMatchObject({
        assigned_time_slot_overwrite: null,
        additional_hint_text: '',
        assigned_time_slot: { documentId: slots[0] },
        additional_hint_type: before.additional_hint_type,
        additional_hint_rich: before.additional_hint_rich,
      });
      expect(await app.documents(confirmationUid).count()).toBe(1);
      expect(entries).toHaveLength(nullable ? 2 : 3);
      expect(entries[0]).toMatchObject({
        booking: { documentId: bookings[0] },
        timestamp: new Date(afterDeadline_ms).toISOString(),
        change: {
          actor: { id: 42 },
          before: {
            assigned_time_slot: slots[0],
            assigned_team: null,
            assigned_time_slot_overwrite: before.assigned_time_slot_overwrite,
            additional_hint_text: before.additional_hint_text,
            confirmation_sent: true,
          },
          after: {
            assigned_time_slot: slots[0],
            assigned_team: null,
            assigned_time_slot_overwrite: before.assigned_time_slot_overwrite,
            ...patch,
            confirmation_sent: false,
          },
        },
      });
    }
  );

  it.each([false, true])(
    'Create_CustomizationWithoutConfirmation_Assignment_%s_Expect_PersistedFieldsAndReusableIdentity',
    async (assigned) => {
      // Arrange
      const patch = {
        assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z',
        additional_hint_text: 'Ring twice\nSide door',
      };
      const data = {
        booking: bookings[0],
        ...patch,
        ...(assigned ? { assigned_time_slot: slots[0] } : {}),
      };
      // Act
      const first = await mutate('create', data);
      const repeated = await mutate('create', data);
      const reloaded = await app
        .documents(confirmationUid)
        .findOne({ documentId: first.data?.documentId, populate: '*' });
      // Assert
      expect(first.data).toMatchObject({
        documentId: expect.any(String),
        ...patch,
        confirmation_sent: false,
        assigned_time_slot: assigned ? { documentId: slots[0] } : null,
      });
      expect(repeated).toEqual(first);
      expect(reloaded).toMatchObject({
        ...patch,
        booking: { documentId: bookings[0] },
        additional_hint_type: 'text',
      });
      expect(await app.documents(confirmationUid).count()).toBe(1);
      expect(await app.documents(historyUid).count()).toBe(1);
    }
  );

  it.each(['create', 'update'] as const)(
    '%s_ClearOverrideEqualToSlotStart_Expect_RetainedTeamResetSentFlagAndAudit',
    async (action) => {
      // Arrange
      const id = await confirmation(bookings[0], slots[0], true);
      const appointment = '2026-12-06T17:00:00.000Z';
      await setupUpdate(confirmationUid, {
        documentId: id,
        data: { assigned_team: teams[0], assigned_time_slot_overwrite: appointment },
      });
      // Act
      const saved = await mutate(
        action,
        {
          ...(action === 'create' ? { booking: bookings[0] } : {}),
          assigned_time_slot_overwrite: null,
        },
        id
      );
      const entries = await app.documents(historyUid).findMany();
      // Assert
      expect(saved.data).toMatchObject({
        assigned_time_slot: { documentId: slots[0], start: appointment },
        assigned_team: { documentId: teams[0] },
        assigned_time_slot_overwrite: null,
        confirmation_sent: false,
      });
      expect(entries).toHaveLength(1);
      expect(entries[0].change).toMatchObject({
        before: {
          assigned_time_slot: slots[0],
          assigned_team: teams[0],
          assigned_time_slot_overwrite: appointment,
          confirmation_sent: true,
        },
        after: {
          assigned_time_slot: slots[0],
          assigned_team: teams[0],
          assigned_time_slot_overwrite: null,
          confirmation_sent: false,
        },
      });
    }
  );

  it.each(
    (['create', 'update'] as const).flatMap((action) =>
      [false, true].map((assigned) => ({ action, assigned }))
    )
  )(
    'AppointmentTimestamp($action)_Assigned($assigned)_Expect_CanonicalPersistenceInstantNoOpAndAudit',
    async ({ action, assigned }) => {
      // Arrange
      const id = await confirmation(bookings[0], assigned ? slots[0] : null, true);
      const identity = action === 'create' ? { booking: bookings[0] } : {};
      const original = await readState();
      // Act
      const unchanged = await mutate(
        action,
        {
          ...identity,
          assigned_time_slot_overwrite: '2026-12-06T19:30:00+01:00',
        },
        id
      );
      const afterNoOp = await readState();
      const saved = await mutate(
        action,
        {
          ...identity,
          assigned_time_slot_overwrite: '2026-12-07T19:30:00+01:00',
        },
        id
      );
      const reloaded = await readState();
      // Assert
      expect(unchanged.data.confirmation_sent).toBe(true);
      expect(afterNoOp).toEqual(original);
      expect(saved.data).toMatchObject({
        assigned_time_slot_overwrite: '2026-12-07T18:30:00.000Z',
        assigned_time_slot: assigned
          ? {
              documentId: slots[0],
              start: '2026-12-06T17:00:00.000Z',
              end: '2026-12-06T17:30:00.000Z',
            }
          : null,
        confirmation_sent: false,
      });
      expect(reloaded.confirmations[0]).toMatchObject(saved.data);
      expect(reloaded.history).toHaveLength(1);
      expect(reloaded.history[0].change).toMatchObject({
        before: { assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z' },
        after: { assigned_time_slot_overwrite: '2026-12-07T18:30:00.000Z' },
      });
    }
  );

  it.each([false, true])(
    'Create_ConcurrentSameBooking_%s_Expect_SerializedIdentityAndCapacity',
    async (sameBooking) => {
      // Arrange
      await setupUpdate(slotUid, { documentId: slots[0], data: { max_bookings: 1 } });
      // Act
      const results = await Promise.all([
        mutate('create', {
          booking: bookings[0],
          assigned_time_slot: slots[0],
          assigned_team: teams[0],
        }),
        mutate('create', {
          booking: sameBooking ? bookings[0] : bookings[1],
          assigned_time_slot: sameBooking ? slots[1] : slots[0],
          assigned_team: teams[1],
        }),
      ]);
      // Assert
      expect(await app.documents(confirmationUid).count()).toBe(1);
      expect(await app.documents(historyUid).count()).toBe(sameBooking ? 2 : 1);
      if (sameBooking) {
        expect(results[0].data.documentId).toBe(results[1].data.documentId);
        const state = await readState();
        expect(state.confirmations[0]).toMatchObject({
          assigned_time_slot: { documentId: slots[1] },
          assigned_team: { documentId: teams[1] },
        });
      } else {
        expect(results.filter((result) => result.data)).toHaveLength(1);
        expect(results.find((result) => result.error).error.status).toBe(409);
      }
    }
  );

  it(
    'Assignment_RestartWithNativeRegistrations_Expect_CommittedStateAndRollbackPersist',
    async () => {
      // Arrange
      const first = await mutate('create', {
        booking: bookings[0],
        assigned_time_slot: slots[0],
        assigned_team: teams[0],
      });
      await mutate('update', { assigned_time_slot: slots[1] }, first.data.documentId);
      const committed = await readState();
      vi.useRealTimers();
      // Act
      app = await fixture.load();
      controller = app.controller(confirmationUid) as typeof controller;
      send = vi.spyOn(app.plugin('email').provider, 'send').mockResolvedValue(undefined);
      expect(await readState()).toEqual(committed);
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(afterDeadline_ms);
      const saved = await mutate('create', {
        booking: bookings[0],
        assigned_time_slot: slots[1],
      });
      const failure = vi
        .spyOn(app.documents(historyUid), 'create')
        .mockRejectedValueOnce(new Error('Synthetic rollback after restart'));
      const ctx = context('update', { assigned_time_slot: null }, first.data.documentId);
      await invoke('update', ctx);
      failure.mockRestore();
      vi.useRealTimers();
      app = await fixture.load();
      controller = createController({ strapi: app });
      app.get('services').set('api::booking-confirmation.assignment', createAssignment);
      send = vi.spyOn(app.plugin('email').provider, 'send').mockResolvedValue(undefined);
      // Assert
      expect(saved.data.documentId).toBe(first.data.documentId);
      expect(ctx.status).toBe(500);
      expect(await readState()).toEqual(committed);
    },
    integrationTimeout_ms
  );
});

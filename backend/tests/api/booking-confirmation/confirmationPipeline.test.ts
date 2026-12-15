import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import createController from '../../../src/api/booking-confirmation/controllers/booking-confirmation';
import createService from '../../../src/api/booking-confirmation/services/booking-confirmation';
import createConfigService from '../../../src/api/config/services/config';
import routes from '../../../src/api/booking-confirmation/routes/01-custom-routes';
import schema from '../../../src/api/booking-confirmation/content-types/booking-confirmation/schema.json';
import configSchema from '../../../src/api/config/content-types/config/schema.json';
import defaults from '../../../src/locales/de.json';
import { hasMissingConfirmationTemplates } from '@kjg/booking-completion/email';
import {
  ConfirmationInputError,
  renderConfirmationEmail,
} from '../../../src/utils/ConfirmationEmail';

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, existsSync: vi.fn(fs.existsSync), readFileSync: vi.fn(fs.readFileSync) };
});

const timeZone = 'Europe/Berlin';
const confirmationUid = 'api::booking-confirmation.booking-confirmation';
const bookingUid = 'api::booking.booking';

function paragraph(text: string): any {
  return { type: 'paragraph', children: [{ type: 'text', text }] };
}

function setup(): any {
  vi.stubEnv('EXTERNAL_FRONTEND_URL', 'https://booking.example.invalid///');
  const booking = {
    documentId: 'booking',
    contact_person: {
      first_name: ' \u00adAlex ',
      last_name: ' Example ',
      email: ' alex@example.invalid ',
      phone_number: ' 01234 ',
    },
    location: {
      street: ' Main ',
      house_number: ' 7 ',
      zip_code: ' 12345 ',
      place: ' Town ',
    },
    present_location: ' Hall ',
    additional_notes: ' Dog\nRing bell ',
    children: [
      {
        name: ' Sam ',
        identification_trait: ' Red hat ',
        speech: ' Hello\nWorld ',
      },
    ],
    time_slots: [{ documentId: 'slot1' }, { documentId: 'slot2' }],
    confirmation: {
      documentId: 'confirmation',
      assigned_time_slot: { start: '2026-12-05T23:30:00.000Z' },
      assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z',
      additional_hint_text: 'Saved hint\nSecond line',
      confirmation_sent: true,
    },
  };
  const config = {
    time_zone: timeZone,
    max_time_slots: 2,
    route_planning_deadline: '2026-03-29T01:30:00.000Z',
    final_deadline: '2026-10-25T01:30:00.000Z',
    confirmation_email_subject_template: 'Confirmation {{first_name}} <plain>',
    confirmation_email_body_template: [
      paragraph(
        '{{subject}}|{{first_name}}|{{last_name}}|{{email}}|{{phone_number}}|' +
          '{{street}}|{{house_number}}|{{zip_code}}|{{place}}|{{present_location}}|' +
          '{{assigned_time_slot}}|{{assigned_time_slot_original}}|{{assigned_time_slot_overwrite}}|' +
          '{{children_count}}|{{children_names}}|{{children_list}}|{{additional_hint}}|' +
          '{{booking_status}}|{{missing_info_warning}}|{{route_planning_deadline}}|{{final_deadline}}|' +
          "{{booking_url}}|{{booking_summary}}|{{warnings_list}}|{{todo_list}}|{{button('Open booking')}}"
      ),
    ],
  };
  const bookings = new Map([['booking', booking]]);
  const findOne = vi.fn(async ({ documentId }) => bookings.get(documentId) ?? null);
  const findFirst = vi.fn(async () => config);
  const update = vi.fn().mockResolvedValue({ confirmation_sent: true });
  const acquirePlanningLock = vi.fn().mockResolvedValue({ id: 1 });
  const send = vi.fn().mockResolvedValue({});
  const log = { error: vi.fn(), warn: vi.fn() };
  let service;
  const strapi = {
    contentType: (uid) => (uid === 'api::config.config' ? configSchema : schema),
    documents: vi.fn((uid) => {
      if (uid === bookingUid) return { findOne };
      if (uid === 'api::config.config') return { findFirst };
      if (uid === confirmationUid) return { update };
      throw new Error(`Unexpected document access: ${uid}`);
    }),
    db: {
      transaction: async (run) =>
        run({
          trx: () => ({
            select: () => ({
              orderBy: () => ({ forUpdate: () => ({ first: acquirePlanningLock }) }),
            }),
          }),
        }),
      metadata: { get: () => ({ tableName: 'configs' }) },
    },
    service: vi.fn((uid) => {
      return uid === 'api::config.config' ? configService : service;
    }),
    plugins: { email: { services: { email: { send } } } },
    log,
  };
  const configService = createConfigService({ strapi: strapi as any });
  service = createService({ strapi: strapi as any });
  const controller = createController({ strapi: strapi as any });
  function context(body: unknown): any {
    return {
      state: {
        user: { id: 42, role: { type: 'admin' } },
        auth: { strategy: { name: 'users-permissions' } },
      },
      request: { body },
      body: undefined,
      unauthorized: vi.fn(),
      forbidden: vi.fn(),
      badRequest: vi.fn(),
      notFound: vi.fn(),
      internalServerError: vi.fn(),
    };
  }
  return {
    booking,
    bookings,
    config,
    findOne,
    findFirst,
    update,
    acquirePlanningLock,
    send,
    strapi,
    service,
    controller,
    context,
    log,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function expectNoProtectedWork(fixture: ReturnType<typeof setup>): void {
  // No document access also excludes configuration reads and history writes.
  expect(fixture.strapi.documents).not.toHaveBeenCalled();
  expect(fixture.send).not.toHaveBeenCalled();
  expect(fixture.update).not.toHaveBeenCalled();
}

describe('Canonical confirmation pipeline', () => {
  it('PreviewAndSend_EqualInputs_Expect_IdenticalContentWithoutPreviewEffects', async () => {
    // Arrange
    const f = setup();
    f.config.confirmation_email_body_template.push(
      paragraph('See {{missing_info_warning!}}\t\n your booking details.')
    );
    const original = structuredClone(f.booking);
    const ctx = f.context({ bookingId: 'booking', timeZone });
    // Act
    await f.controller.previewEmail(ctx);
    // Assert
    expect(Object.keys(ctx.body).sort()).toEqual(['html', 'subject', 'text']);
    expect(f.send).not.toHaveBeenCalled();
    expect(f.update).not.toHaveBeenCalled();
    expect(f.booking).toEqual(original);
    // Act
    const sent = await f.service.sendConfirmationEmails({
      bookingIds: ['booking'],
      timeZone,
    });
    // Assert
    expect(sent).toEqual({ results: { booking: { success: true } } });
    expect(f.send).toHaveBeenCalledExactlyOnceWith({
      to: 'alex@example.invalid',
      ...ctx.body,
    });
    expect(f.update).toHaveBeenCalledExactlyOnceWith({
      documentId: 'confirmation',
      data: { confirmation_sent: true },
    });
    for (const value of [
      'Alex',
      'Example',
      '01234',
      'Main',
      '12345',
      'Town',
      'Hall',
      'Sam',
      'Red hat',
      'Hello',
      'World',
      'Dog',
      'Ring bell',
      'Sonntag 06.12.2026 um 19:30 Uhr',
      'Saved hint',
      'Sonntag 6.12. um 00:30 Uhr',
      '29.03.2026 03:30 Uhr',
      '25.10.2026 02:30 Uhr',
      'https://booking.example.invalid/?id=booking',
      'Vollständig und bestätigt',
      'Alle Informationen sind vollständig.',
      'Keine offenen Aufgaben.',
      'Open booking',
    ]) {
      expect(ctx.body.html).toContain(value);
      expect(ctx.body.text).toContain(value);
    }
    expect(ctx.body.subject).toBe('Confirmation Alex <plain>');
    expect(ctx.body.html).toContain('<title>Confirmation Alex &lt;plain&gt;</title>');
    expect(ctx.body.html).toContain('<br />');
    expect(ctx.body.html).toContain('<ul');
    expect(ctx.body.text).not.toMatch(/<\/?(?:br|ul|ol|li|div|p|h[1-6])\b/);
    expect(ctx.body.text).toContain('Saved hint\nSecond line');
    expect(ctx.body.html).toContain('Saved hint<br />Second line');
    expect(ctx.body.html).not.toContain('Zusätzlicher Hinweis:');
    expect(ctx.body.text).not.toContain('Zusätzlicher Hinweis:');
    expect(ctx.body.html).toContain('<p class="mb-4">See your booking details.</p>');
    expect(ctx.body.text).toContain('\r\nSee your booking details.\r\n');
  });

  it.each([
    [undefined, 'Sonntag 06.12.2026 um 19:30 Uhr', 'Saved hint'],
    [{ additional_hint_text: '' }, 'Sonntag 06.12.2026 um 19:30 Uhr', null],
    [{ assigned_time_slot_overwrite: null }, 'Sonntag 6.12. um 00:30 Uhr', 'Saved hint'],
    [
      {
        assigned_time_slot_overwrite: '2026-12-07T19:00:00.000Z',
        additional_hint_text: 'Draft\nHint',
      },
      'Montag 07.12.2026 um 20:00 Uhr',
      'Draft',
    ],
  ])(
    'Preview_Customization_%j_Expect_PresenceOverlayWithoutMutation',
    async (customization, slot, hint) => {
      // Arrange
      const f = setup();
      f.config.confirmation_email_body_template = [
        paragraph('{{assigned_time_slot}}|{{additional_hint}}'),
      ];
      const original = structuredClone(f.booking);
      const ctx = f.context({ bookingId: 'booking', customization, timeZone });
      // Act
      await f.controller.previewEmail(ctx);
      // Assert
      expect(ctx.body.html).toContain(slot);
      if (hint) expect(ctx.body.html).toContain(hint);
      else expect(ctx.body.html).not.toContain('Saved hint');
      expect(f.booking).toEqual(original);
      Object.assign(f.booking.confirmation, customization);
      // Act
      await f.service.sendConfirmationEmails({
        bookingIds: ['booking'],
        timeZone,
        customizations: customization === undefined ? {} : { booking: customization },
      });
      // Assert
      expect(f.send).toHaveBeenCalledExactlyOnceWith({
        to: 'alex@example.invalid',
        ...ctx.body,
      });
    }
  );

  it.each(['confirmation', 'assignment', 'relations'])(
    'Preview_Missing%s_Expect_SafeContentAndNoWrites',
    async (missing) => {
      // Arrange
      const f = setup();
      if (missing === 'confirmation') f.booking.confirmation = null;
      if (missing === 'assignment') {
        f.booking.confirmation.assigned_time_slot = null;
        f.booking.confirmation.assigned_time_slot_overwrite = null;
      }
      if (missing === 'relations')
        Object.assign(f.booking, {
          contact_person: null,
          location: null,
          children: null,
          time_slots: null,
          present_location: null,
        });
      const ctx = f.context({ bookingId: 'booking', timeZone });
      // Act
      await f.controller.previewEmail(ctx);
      // Assert
      expect(ctx.body.html).not.toMatch(/undefined|Invalid Date|NaN/);
      expect(f.send).not.toHaveBeenCalled();
      expect(f.update).not.toHaveBeenCalled();
      if (missing !== 'relations') {
        // Act
        const result = await f.service.sendConfirmationEmails({
          bookingIds: ['booking'],
          timeZone,
        });
        // Assert
        expect(result.results.booking).toEqual({
          success: false,
          error:
            missing === 'confirmation'
              ? 'Booking confirmation not found'
              : 'No valid appointment assigned',
        });
        expect(f.send).not.toHaveBeenCalled();
      }
    }
  );

  it.each([null, { documentId: 'team' }])(
    'PreviewAndSend_DirectVisitWithTeam%j_Expect_SamePersonalizedEmail',
    async (team) => {
      // Arrange
      const f = setup();
      Object.assign(f.booking.confirmation, {
        assigned_time_slot: null,
        assigned_team: team,
        assigned_visit_duration_ms: null,
        confirmation_sent: false,
      });
      // Act
      const preview = await f.service.previewConfirmation({ bookingId: 'booking', timeZone });
      const result = await f.service.sendConfirmationEmails({ bookingIds: ['booking'], timeZone });
      // Assert
      expect(preview.text).toContain('Sonntag 06.12.2026 um 19:30 Uhr');
      expect(preview.text).toContain('Saved hint');
      expect(f.send).toHaveBeenCalledExactlyOnceWith({ to: 'alex@example.invalid', ...preview });
      expect(result.results.booking).toEqual({ success: true });
      expect(f.update).toHaveBeenCalledExactlyOnceWith({
        documentId: 'confirmation',
        data: { confirmation_sent: true },
      });
    }
  );

  it('Send_DirectVisitWithUnsavedOverride_Expect_RejectBeforeTransport', async () => {
    // Arrange
    const f = setup();
    f.booking.confirmation.assigned_time_slot = null;
    // Act
    const result = await f.service.sendConfirmationEmails({
      bookingIds: ['booking'],
      timeZone,
      customizations: { booking: { assigned_time_slot_overwrite: '2026-12-07T18:30:00.000Z' } },
    });
    // Assert
    expect(result.results.booking).toEqual({
      success: false,
      error: expect.stringMatching(/differs from saved values/),
    });
    expect(f.send).not.toHaveBeenCalled();
    expect(f.update).not.toHaveBeenCalled();
  });

  it.each([undefined, null, '', ' Europe/Berlin ', 'Europe/Zurich', 12])(
    'PreviewAndSend_InvalidConfiguredZone%j_Expect_ActionableFailureBeforeBookingReads',
    async (zone) => {
      // Arrange
      const f = setup();
      f.config.time_zone = zone;
      const preview = f.context({ bookingId: 'booking', timeZone });
      // Act
      await f.controller.previewEmail(preview);
      const sent = await f.service.sendConfirmationEmails({
        bookingIds: ['booking', 'other'],
        timeZone,
      });
      // Assert
      const error = expect.stringMatching(/Config.time_zone.*Content Manager.*Config/);
      expect(preview.badRequest).toHaveBeenCalledWith(error);
      expect(sent.results).toEqual({
        booking: { success: false, error },
        other: { success: false, error },
      });
      expect(f.findOne).not.toHaveBeenCalled();
      expect(f.send).not.toHaveBeenCalled();
      expect(f.update).not.toHaveBeenCalled();
    }
  );

  it.each(['Europe/Berlin', 'Asia/Tokyo'])(
    'PreviewAndSend_RuntimeUnsupportedConfiguredZoneRequest%s_Expect_ActionableFailureWithoutTransport',
    async (requestZone) => {
      // Arrange
      const f = setup();
      f.config.time_zone = 'Asia/Tokyo';
      const NativeDateTimeFormat = Intl.DateTimeFormat;
      vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locale, options) {
        if (options?.timeZone === 'Asia/Tokyo') throw new RangeError('Unsupported zone');
        return new NativeDateTimeFormat(locale, options);
      } as typeof Intl.DateTimeFormat);
      // Act
      const preview = f.service.previewConfirmation({
        bookingId: 'booking',
        timeZone: requestZone,
      });
      // Assert
      await expect(preview).rejects.toThrow(/Config.time_zone.*runtime.*supported/i);
      // Act
      const sent = f.service.sendConfirmationEmails({
        bookingIds: ['booking'],
        timeZone: requestZone,
      });
      // Assert
      if (requestZone === 'Asia/Tokyo')
        await expect(sent).rejects.toThrow(/Config.time_zone.*runtime.*supported/i);
      else
        expect((await sent).results.booking).toEqual({
          success: false,
          error: expect.stringMatching(/Config.time_zone.*runtime.*supported/i),
        });
      expect(f.findOne).not.toHaveBeenCalled();
      expect(f.send).not.toHaveBeenCalled();
      expect(f.update).not.toHaveBeenCalled();
    }
  );

  it('PreviewAndSend_ZoneChangedAfterPreview_Expect_RefreshRequiredWithoutEffectsUntilMatchingRequest', async () => {
    // Arrange
    const f = setup();
    await f.service.previewConfirmation({ bookingId: 'booking', timeZone });
    const original = structuredClone(f.booking);
    f.config.time_zone = 'Asia/Tokyo';
    f.findOne.mockClear();
    // Act
    const stalePreview = f.service.previewConfirmation({ bookingId: 'booking', timeZone });
    const staleSend = await f.service.sendConfirmationEmails({
      bookingIds: ['booking'],
      timeZone,
    });
    // Assert
    await expect(stalePreview).rejects.toThrow(/timeZone.*Config.time_zone.*refresh.*preview/i);
    expect(staleSend.results.booking).toEqual({
      success: false,
      error: expect.stringMatching(/timeZone.*Config.time_zone.*refresh.*preview/i),
    });
    expect(f.findOne).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
    expect(f.update).not.toHaveBeenCalled();
    expect(f.booking).toEqual(original);
    // Act
    const refreshed = await f.service.previewConfirmation({
      bookingId: 'booking',
      timeZone: f.config.time_zone,
    });
    const sent = await f.service.sendConfirmationEmails({
      bookingIds: ['booking'],
      timeZone: f.config.time_zone,
    });
    // Assert
    expect(sent.results.booking).toEqual({ success: true });
    expect(refreshed.text).toContain('Montag 07.12.2026 um 03:30 Uhr');
    expect(f.send).toHaveBeenCalledExactlyOnceWith({
      to: 'alex@example.invalid',
      ...refreshed,
    });
    expect(f.booking).toEqual(original);
  });

  it.each(
    ['After sunset', '', '2026-02-30T18:30:00Z', '2026-12-06T18:30'].flatMap((value) =>
      [
        undefined,
        { assigned_time_slot_overwrite: null },
        { assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z' },
      ].map((customization) => ({ value, customization }))
    )
  )(
    'PreviewAndSend_MalformedStoredOverride_%j_Expect_ActionableFailureWithoutDelivery',
    async ({ value, customization }) => {
      // Arrange
      const f = setup();
      const confirmationId = 'damaged-confirmation';
      const repairMessage = expect.stringMatching(
        new RegExp(`appointment.*${confirmationId}.*repair`, 'i')
      );
      f.booking.confirmation.documentId = confirmationId;
      f.booking.confirmation.assigned_time_slot_overwrite = value;
      const ctx = f.context({ bookingId: 'booking', timeZone });
      // Act
      await f.controller.previewEmail(ctx);
      const sent = await f.service.sendConfirmationEmails({
        bookingIds: ['booking'],
        timeZone,
        customizations: customization === undefined ? undefined : { booking: customization },
      });
      // Assert
      expect(ctx.badRequest).toHaveBeenCalledWith(repairMessage);
      expect(sent.results.booking).toMatchObject({
        success: false,
        error: repairMessage,
      });
      expect(f.send).not.toHaveBeenCalled();
      expect(f.update).not.toHaveBeenCalled();
    }
  );

  it.each(['previewEmail', 'sendEmails'])(
    '%s_NonAdmin_Expect_AuthorizationBeforeBodyAccess',
    async (action) => {
      // Arrange
      const f = setup();
      for (const [user, strategy, response] of [
        [undefined, 'users-permissions', 'unauthorized'],
        [{ id: 42, role: { type: 'admin' } }, 'api-token', 'unauthorized'],
        [{ id: 42, role: { type: 'authenticated' } }, 'users-permissions', 'forbidden'],
        [{ id: 42, role: { type: 'editor' } }, 'users-permissions', 'forbidden'],
      ] as const) {
        const ctx = f.context(undefined);
        ctx.state = { user, auth: { strategy: { name: strategy } } };
        Object.defineProperty(ctx.request, 'body', {
          get: () => {
            throw new Error('Body read before guard');
          },
        });
        // Act
        await f.controller[action](ctx);
        // Assert
        expect(ctx[response]).toHaveBeenCalledOnce();
        expect(f.strapi.documents).not.toHaveBeenCalled();
        expect(f.strapi.service).not.toHaveBeenCalled();
      }
    }
  );

  it.each([undefined, '', 'Not/AZone', '+03:00', 12])(
    'PreviewAndSend_InvalidZone_%j_Expect_RejectionBeforeReads',
    async (zone) => {
      // Arrange
      const f = setup();
      // Act
      for (const [action, input] of [
        ['previewEmail', { bookingId: 'booking' }],
        ['sendEmails', { bookingIds: ['booking'] }],
      ] as const) {
        const ctx = f.context({ ...input, timeZone: zone });
        await f.controller[action](ctx);
        // Assert
        expect(ctx.badRequest).toHaveBeenCalledOnce();
      }
      for (const [method, input] of [
        ['previewConfirmation', { bookingId: 'booking' }],
        ['sendConfirmationEmails', { bookingIds: ['booking'] }],
      ] as const) {
        // Act / Assert
        await expect(f.service[method]({ ...input, timeZone: zone })).rejects.toThrow(
          ConfirmationInputError
        );
      }
      expectNoProtectedWork(f);
    }
  );

  it.each([
    ['empty booking identifier', '', {}],
    ['malformed booking identifier', 'bad id', {}],
    ['non-text booking identifier', 12, {}],
    ['unsupported assignment field', 'booking', { assigned_time_slot: 'slot-a' }],
    ['unsupported rich hint field', 'booking', { additional_hint_rich: [] }],
    ['null customization value', 'booking', { additional_hint_text: null }],
    ['numeric customization value', 'booking', { assigned_time_slot_overwrite: 12 }],
    ['empty timestamp', 'booking', { assigned_time_slot_overwrite: '' }],
    ['free-text timestamp', 'booking', { assigned_time_slot_overwrite: 'After sunset' }],
    ['local timestamp', 'booking', { assigned_time_slot_overwrite: '2026-12-06T18:30' }],
    ['impossible date', 'booking', { assigned_time_slot_overwrite: '2026-02-30T18:30:00Z' }],
    ['object customization value', 'booking', { additional_hint_text: { text: 'Hint' } }],
  ])(
    'PreviewAndSend_%s_Expect_ServiceRejectionBeforeProtectedWork',
    async (_, bookingId, customization) => {
      // Arrange
      const f = setup();
      // Act / Assert
      await expect(
        f.service.previewConfirmation({ bookingId, customization, timeZone })
      ).rejects.toThrow(ConfirmationInputError);
      await expect(
        f.service.sendConfirmationEmails({
          bookingIds: [bookingId],
          customizations: { [String(bookingId)]: customization },
          timeZone,
        })
      ).rejects.toThrow(ConfirmationInputError);
      expectNoProtectedWork(f);
    }
  );

  it('PreviewRoute_Registered_Expect_NativeProtectedCustomAction', () => {
    // Arrange
    const preview = routes.routes.find(
      (route) => route.path === '/booking-confirmations/preview-email'
    );
    // Act / Assert
    expect(preview).toEqual({
      method: 'POST',
      path: '/booking-confirmations/preview-email',
      handler: 'booking-confirmation.previewEmail',
    });
  });

  it.each([
    ['contact_person.first_name', 'Kontaktdaten unvollständig', 'Kontaktdaten vervollständigen'],
    ['contact_person.last_name', 'Kontaktdaten unvollständig', 'Kontaktdaten vervollständigen'],
    ['contact_person.email', 'Kontaktdaten unvollständig', 'Kontaktdaten vervollständigen'],
    ['contact_person.phone_number', 'Kontaktdaten unvollständig', 'Kontaktdaten vervollständigen'],
    ['location.street', 'Adresse fehlt oder ist unvollständig', 'Adresse angeben'],
    ['location.house_number', 'Adresse fehlt oder ist unvollständig', 'Adresse angeben'],
    ['location.zip_code', 'Adresse fehlt oder ist unvollständig', 'Adresse angeben'],
    ['location.place', 'Adresse fehlt oder ist unvollständig', 'Adresse angeben'],
    [
      'children.0.name',
      'Bitte ergänze noch fehlende Kinder-Details',
      'Fehlende Kinder-Details vervollständigen',
    ],
    [
      'children.0.identification_trait',
      'Bitte ergänze noch fehlende Kinder-Details',
      'Fehlende Kinder-Details vervollständigen',
    ],
    [
      'children.0.speech',
      'Bitte ergänze noch fehlende Kinder-Details',
      'Fehlende Kinder-Details vervollständigen',
    ],
    ['present_location', 'Ort für Geschenke fehlt', 'Ort für Geschenke angeben'],
  ])('PreviewAndSend_Incomplete%s_Expect_SharedFieldCompletion', async (path, warning, todo) => {
    // Arrange
    const f = setup();
    const keys = path.split('.');
    const owner = keys.slice(0, -1).reduce((value, key) => value[key], f.booking);
    owner[keys.at(-1)!] = ' \u00ad ';
    const ctx = f.context({ bookingId: 'booking', timeZone });
    // Act
    await f.controller.previewEmail(ctx);
    await f.service.sendConfirmationEmails({
      bookingIds: ['booking'],
      timeZone,
    });
    // Assert
    expect(ctx.body.html).toContain(warning);
    expect(ctx.body.html).toContain(todo);
    expect(ctx.body.text).toContain(warning);
    expect(ctx.body.text).toContain(todo);
    expect(ctx.body.text).toContain('Unvollständig - Aktion erforderlich');
    expect(ctx.body.html).toContain('Hinweis: Es sind noch Informationen erforderlich');
    expect(f.send.mock.calls[0][0]).toMatchObject(ctx.body);
  });

  it('PreviewAndSend_CompleteBooking_Expect_EmptyWarningParagraphOmitted', async () => {
    // Arrange
    const f = setup();
    f.config.confirmation_email_body_template = [
      paragraph('Before'),
      paragraph('{{missing_info_warning}}'),
      paragraph('After'),
    ];
    const ctx = f.context({ bookingId: 'booking', timeZone });
    // Act
    await f.controller.previewEmail(ctx);
    await f.service.sendConfirmationEmails({ bookingIds: ['booking'], timeZone });
    // Assert
    expect(ctx.body.html).toContain('<p class="mb-4">Before</p><p class="mb-4">After</p>');
    expect(ctx.body.text).toBe('\r\nBefore\r\n\r\nAfter\r\n');
    expect(f.send).toHaveBeenCalledExactlyOnceWith({ to: 'alex@example.invalid', ...ctx.body });
  });

  it.each([
    [0, 2],
    [1, 2],
    [2, 1],
    [2, 2],
    [2, 3],
  ])(
    'Preview_PreferenceCount%sMaximum%s_Expect_ConfiguredCompletionThreshold',
    async (count, maximum) => {
      // Arrange
      const f = setup();
      f.booking.time_slots = f.booking.time_slots.slice(0, count);
      f.config.max_time_slots = maximum;
      const ctx = f.context({ bookingId: 'booking', timeZone });
      // Act
      await f.controller.previewEmail(ctx);
      // Assert
      expect(ctx.body.text.includes('Zeitslot-Präferenzen fehlen')).toBe(count < maximum);
      expect(ctx.body.text.includes('Zeitslot-Präferenzen wählen')).toBe(count < maximum);
      expect(ctx.body.text.includes('Unvollständig - Aktion erforderlich')).toBe(count < maximum);
    }
  );

  it.each([undefined, null, [], [null]])(
    'Preview_Children%j_Expect_SafeMissingDetails',
    async (children) => {
      // Arrange
      const f = setup();
      f.booking.children = children;
      const ctx = f.context({ bookingId: 'booking', timeZone });
      // Act
      await f.controller.previewEmail(ctx);
      // Assert
      expect(ctx.body.text).toContain(
        children?.length ? 'Bitte ergänze noch fehlende Kinder-Details' : 'Keine Kinder angegeben'
      );
      expect(ctx.body.text).not.toMatch(/undefined|\[object Object\]/);
    }
  );

  it.each(
    [
      { source: 'missing', body: undefined },
      { source: 'null', body: null },
      { source: 'empty', body: [] },
      { source: 'blank', body: [paragraph(' \n ')] },
      { source: 'missing without hint', body: undefined },
      { source: 'saved', body: defaults.confirmation_email_body_template },
    ].flatMap(({ source, body }) =>
      [
        {
          zone: 'Europe/Berlin',
          original: 'Sonntag 6.12. um 00:30 Uhr',
          override: 'Sonntag 06.12.2026 um 19:30 Uhr',
          end: '01:00 Uhr',
        },
        {
          zone: 'America/New_York',
          original: 'Samstag 5.12. um 18:30 Uhr',
          override: 'Sonntag 06.12.2026 um 13:30 Uhr',
          end: '19:00 Uhr',
        },
      ].flatMap(({ zone, original, override, end }) =>
        [null, '2026-12-06T18:30:00.000Z'].map((appointment) => ({
          source,
          body,
          zone,
          appointment,
          expected: appointment ? override : original,
          end,
        }))
      )
    )
  )(
    'PreviewAndSend_DefaultTemplates($source)_Zone($zone)_Override($appointment)_Expect_ApproximateArrivalWithoutDurationOrConfigMutation',
    async ({ source, body, zone, appointment, expected, end }) => {
      // Arrange
      const f = setup();
      f.config.time_zone = zone;
      f.config.confirmation_email_subject_template =
        source === 'saved' ? defaults.confirmation_email_subject_template : ' ';
      f.config.confirmation_email_body_template = body;
      f.booking.confirmation.assigned_time_slot.end = '2026-12-06T00:00:00.000Z';
      f.booking.confirmation.assigned_time_slot_overwrite = appointment;
      const hasHint = source !== 'missing without hint';
      if (!hasHint) delete f.booking.confirmation.additional_hint_text;
      const original = structuredClone(f.config);
      const ctx = f.context({ bookingId: 'booking', timeZone: zone });
      // Act
      await f.controller.previewEmail(ctx);
      await f.service.sendConfirmationEmails({
        bookingIds: ['booking'],
        timeZone: zone,
      });
      // Assert
      expect(ctx.body.subject).toBe('Buchungsbestätigung - Geplante Ankunft des Nikolaus');
      for (const message of [
        'Buchung bestätigt!',
        'Hallo Alex Example,',
        'vielen Dank für deine Buchung. Die geplante Ankunft des Nikolaus ist ungefähr:',
        expected,
        defaults.confirmation_email_body_template.at(-1)!.children[0].text,
      ]) {
        expect(ctx.body.html).toContain(message);
        expect(ctx.body.text).toContain(message);
      }
      for (const output of [ctx.body.html, ctx.body.text]) {
        expect(output).not.toMatch(/\b(?:Minuten|Dauer|Besuchsdauer)\b|\d{4}-\d{2}-\d{2}T/);
        expect(output).not.toContain(end);
      }
      if (source === 'saved') expect(f.log.warn).not.toHaveBeenCalled();
      else
        expect(f.log.warn).toHaveBeenCalledWith(
          'Confirmation email templates missing; using default content.'
        );
      expect(f.send).toHaveBeenCalledExactlyOnceWith({
        to: 'alex@example.invalid',
        ...ctx.body,
      });
      expect(f.config).toEqual(original);
      const uncertainty =
        'Die Uhrzeit ist keine feste Zusage. Die tatsächliche Ankunft kann abweichen.';
      const reminder =
        'Bitte stelle sicher, dass du alle erforderlichen Felder für eine erfolgreiche Buchung ausfüllst.';
      const hint = 'Zusätzlicher Hinweis: Saved hint';
      expect(ctx.body.html).toContain(
        `<p class="mb-4">${uncertainty}</p>` +
          (hasHint ? `<p class="mb-4">${hint}<br />Second line</p>` : '') +
          `<p class="mb-4">${reminder}</p>`
      );
      expect(ctx.body.text).toContain(
        `${uncertainty}\r\n\r\n${hasHint ? `${hint}\nSecond line\r\n\r\n` : ''}${reminder}`
      );
      expect(ctx.body.html).toMatch(
        /<a\b[^>]*href="https:\/\/booking\.example\.invalid\/\?id=booking"[^>]*>Buchung ansehen<\/a>/
      );
      expect(ctx.body.text).toContain(
        '[Buchung ansehen](https://booking.example.invalid/?id=booking)'
      );
      expect(ctx.body.html).not.toContain('{{');
      expect(ctx.body.text).not.toContain('{{');
    }
  );

  it.each([' /uploads/custom.png ', ' \t '])(
    'Preview_ImageUrl%s_Expect_SelectionAndWarningMatchNativePayload',
    async (url) => {
      // Arrange
      const f = setup();
      f.config.confirmation_email_subject_template = ' Custom {{first_name}} ';
      f.config.confirmation_email_body_template = [
        { type: 'image', image: { url }, children: [{ type: 'text', text: '' }] },
      ];
      const original = structuredClone(f.config);
      const ctx = f.context({ bookingId: 'booking', timeZone });

      // Act
      await f.controller.previewEmail(ctx);

      // Assert
      expect(ctx.body.subject).toBe(' Custom Alex ');
      for (const output of [ctx.body.html, ctx.body.text])
        expect(output.includes('Hallo Alex Example,')).toBe(!url.trim());
      expect(f.log.warn).toHaveBeenCalledTimes(url.trim() ? 0 : 1);
      expect(hasMissingConfirmationTemplates(f.config)).toBe(!url.trim());
      expect(f.config).toEqual(original);
      expect(f.findFirst).toHaveBeenCalledOnce();
      expect(f.update).not.toHaveBeenCalled();
    }
  );

  it('PreviewAndSend_MaliciousText_Expect_EscapedScalarsTemplatesAndSafeStructure', async () => {
    // Arrange
    const f = setup();
    const attack = '<img src=x onerror="alert(1)">';
    f.booking.contact_person.first_name = attack;
    f.booking.children[0].name = attack;
    f.booking.additional_notes = attack;
    f.booking.confirmation.additional_hint_text = `${attack}\nNext`;
    f.config.confirmation_email_subject_template = '{{first_name}}';
    f.config.confirmation_email_body_template.unshift(
      paragraph(`${attack} {{button(\'<script>bad</script>\')}}`)
    );
    f.config.confirmation_email_body_template.push(
      {
        type: 'link',
        url: 'javascript:alert(1)',
        children: [{ type: 'text', text: 'Unsafe link' }],
      },
      {
        type: 'heading',
        level: '1 onclick="alert(1)"',
        children: [{ type: 'text', text: 'Safe heading text' }],
      },
      {
        type: 'link',
        url: 'https://example.invalid/?q=" autofocus onfocus="bad',
        children: [{ type: 'text', text: 'Quoted URL' }],
      }
    );
    const ctx = f.context({ bookingId: 'booking', timeZone });
    // Act
    await f.controller.previewEmail(ctx);
    await f.service.sendConfirmationEmails({
      bookingIds: ['booking'],
      timeZone,
    });
    // Assert
    expect(ctx.body.subject).toBe(attack);
    expect(ctx.body.html).toContain('&lt;img');
    expect(ctx.body.html).toContain('&lt;script&gt;bad&lt;/script&gt;');
    expect(ctx.body.html).not.toMatch(/<img|<script|href="javascript:|<h1 onclick/);
    expect(ctx.body.html).toContain('Safe heading text');
    expect(ctx.body.html).toContain('&quot; autofocus onfocus=&quot;');
    expect(ctx.body.text).toContain(attack);
    expect(f.send.mock.calls[0][0]).toMatchObject(ctx.body);
  });

  it.each(['', 'javascript:alert(1)', 'data:text/html,<script>bad</script>', 'not a URL'])(
    'PreviewAndSend_UnusableBaseUrl%s_Expect_RejectionWithoutDelivery',
    async (baseUrl) => {
      // Arrange
      const f = setup();
      vi.stubEnv('EXTERNAL_FRONTEND_URL', baseUrl);
      // Act
      const preview = () => f.service.previewConfirmation({ bookingId: 'booking', timeZone });
      const sent = await f.service.sendConfirmationEmails({ bookingIds: ['booking'], timeZone });
      // Assert
      await expect(preview()).rejects.toThrow(
        'Set EXTERNAL_FRONTEND_URL to a valid public HTTP(S) URL in the backend environment, then restart'
      );
      expect(sent).toEqual({
        results: {
          booking: { success: false, error: 'Confirmation operation failed. Reload and retry.' },
        },
      });
      expect(f.send).not.toHaveBeenCalled();
      expect(f.update).not.toHaveBeenCalled();
    }
  );

  it.each(
    [
      [
        'Asia/Tokyo',
        '2026-12-05T23:30:00.000Z',
        'Sonntag 6.12. um 08:30 Uhr',
        '29.03.2026 10:30 Uhr',
        'Montag 07.12.2026 um 03:30 Uhr',
      ],
      [
        'America/New_York',
        '2026-03-08T07:30:00.000Z',
        'Sonntag 8.3. um 03:30 Uhr',
        '28.03.2026 21:30 Uhr',
        'Sonntag 06.12.2026 um 13:30 Uhr',
      ],
      [
        'Europe/Berlin',
        '2026-03-29T01:30:00.000Z',
        'Sonntag 29.3. um 03:30 Uhr',
        '29.03.2026 03:30 Uhr',
        'Sonntag 06.12.2026 um 19:30 Uhr',
      ],
    ].flatMap(([zone, start, slot, deadline, overwrite]) =>
      ['UTC', 'America/Los_Angeles', 'Asia/Tokyo'].flatMap((serverZone) =>
        [null, '2026-12-06T18:30:00.000Z'].map((appointment) => ({
          zone,
          start,
          slot,
          deadline,
          serverZone,
          appointment,
          expected: appointment ? overwrite : slot,
        }))
      )
    )
  )(
    'PreviewAndSend_ConfiguredZone$zoneServer$serverZoneOverride$appointment_Expect_InstantAgreement',
    async ({ zone, start, slot, deadline, serverZone, appointment, expected }) => {
      // Arrange
      const f = setup();
      vi.stubEnv('TZ', serverZone);
      f.config.time_zone = zone;
      f.booking.confirmation.assigned_time_slot.start = start;
      f.booking.confirmation.assigned_time_slot_overwrite = appointment;
      const original = structuredClone(f.booking);
      const ctx = f.context({
        bookingId: 'booking',
        timeZone: zone,
        customization: { assigned_time_slot_overwrite: appointment },
      });
      // Act
      await f.controller.previewEmail(ctx);
      await f.controller.sendEmails(
        f.context({
          bookingIds: ['booking'],
          timeZone: zone,
          customizations: { booking: { assigned_time_slot_overwrite: appointment } },
        })
      );
      // Assert
      expect(ctx.body.text).toContain(slot);
      expect(ctx.body.text).toContain(expected);
      expect(ctx.body.text).toContain(deadline);
      expect(f.send.mock.calls[0][0]).toMatchObject(ctx.body);
      expect(f.booking).toEqual(original);
    }
  );

  it.each(['', null, 'bad date'])(
    'Preview_InvalidStoredDate%j_Expect_NoInvalidDateText',
    async (date) => {
      // Arrange
      const f = setup();
      f.config.route_planning_deadline = date;
      f.config.final_deadline = date;
      f.booking.confirmation.assigned_time_slot.start = date;
      const ctx = f.context({ bookingId: 'booking', timeZone });
      // Act
      await f.controller.previewEmail(ctx);
      // Assert
      expect(ctx.body.text).not.toMatch(/Invalid Date|NaN|bad date|1970/);
    }
  );

  it.each([
    null,
    [],
    {},
    { bookingId: '' },
    { bookingId: 1 },
    { bookingId: 'bad id' },
    { bookingId: 'booking', extra: true },
    { bookingId: 'booking', customization: null },
    { bookingId: 'booking', customization: [] },
    { bookingId: 'booking', customization: { additional_hint_text: 1 } },
    { bookingId: 'booking', customization: { additional_hint_rich: [] } },
  ])('Preview_InvalidInput%j_Expect_NoProtectedWork', async (input) => {
    // Arrange
    const f = setup();
    const ctx = f.context(input === null || Array.isArray(input) ? input : { ...input, timeZone });
    // Act
    await f.controller.previewEmail(ctx);
    // Assert
    expect(ctx.badRequest).toHaveBeenCalledOnce();
    expect(f.strapi.service).not.toHaveBeenCalled();
    expect(f.strapi.documents).not.toHaveBeenCalled();
  });

  it.each([
    null,
    [],
    {},
    { bookingIds: [] },
    { bookingIds: [1] },
    { bookingIds: [''] },
    { bookingIds: ['booking'], extra: true },
    { bookingIds: ['booking'], customizations: null },
    { bookingIds: ['booking'], customizations: [] },
    { bookingIds: ['booking'], customizations: { 'bad id': {} } },
    {
      bookingIds: ['booking'],
      customizations: { booking: { additional_hint_text: null } },
    },
    {
      bookingIds: ['booking'],
      customizations: { booking: { assigned_time_slot: 'slot' } },
    },
  ])('SendEmails_InvalidInput%j_Expect_NoProtectedWork', async (input) => {
    // Arrange
    const f = setup();
    const ctx = f.context(input === null || Array.isArray(input) ? input : { ...input, timeZone });
    // Act
    await f.controller.sendEmails(ctx);
    // Assert
    expect(ctx.badRequest).toHaveBeenCalledOnce();
    expect(f.strapi.service).not.toHaveBeenCalled();
    expect(f.strapi.documents).not.toHaveBeenCalled();
  });

  it('PreviewAndSend_UnknownBooking_Expect_404AndPerBookingFailure', async () => {
    // Arrange
    const f = setup();
    const ctx = f.context({ bookingId: 'missing', timeZone });
    // Act
    await f.controller.previewEmail(ctx);
    const result = await f.service.sendConfirmationEmails({
      bookingIds: ['missing', 'booking'],
      timeZone,
    });
    // Assert
    expect(ctx.notFound).toHaveBeenCalledExactlyOnceWith('Booking not found');
    expect(result.results).toEqual({
      missing: { success: false, error: 'Booking not found' },
      booking: { success: true },
    });
    expect(f.send).toHaveBeenCalledOnce();
  });

  it.each(['previewEmail', 'sendEmails'])(
    '%s_ReadFailure_Expect_FixedSafeErrorAndBoundedDiagnostics',
    async (action) => {
      // Arrange
      const f = setup();
      const secret = 'Bearer secret-token https://private.invalid personal@example.invalid';
      f.findFirst.mockRejectedValue(new TypeError(secret));
      const ctx = f.context(
        action === 'previewEmail'
          ? { bookingId: 'booking', timeZone }
          : { bookingIds: ['booking', 'other'], timeZone }
      );
      // Act
      await f.controller[action](ctx);
      // Assert
      if (action === 'previewEmail') {
        expect(ctx.internalServerError).toHaveBeenCalledExactlyOnceWith(
          'Confirmation operation failed. Reload and retry.'
        );
        expect(f.log.error).toHaveBeenCalledExactlyOnceWith(
          'Admin confirmation failed: preview/TypeError'
        );
      } else {
        expect(ctx.body).toEqual({
          results: {
            booking: {
              success: false,
              error: 'Confirmation operation failed. Reload and retry.',
            },
            other: {
              success: false,
              error: 'Confirmation operation failed. Reload and retry.',
            },
          },
        });
        expect(f.log.error).toHaveBeenCalledExactlyOnceWith(
          'Confirmation email processing failed.'
        );
      }
      expect(f.send).not.toHaveBeenCalled();
      expect(f.update).not.toHaveBeenCalled();
      expect(f.findOne).not.toHaveBeenCalled();
    }
  );

  it.each([
    'read',
    'render',
    'transport-lookup',
    'dispatch',
    'dispatch-sync',
    'write',
    'write-missing',
    'write-unconfirmed',
  ])('SendEmails_%sFailure_Expect_PerBookingFailureWithoutReplayOrSecrets', async (failure) => {
    // Arrange
    const f = setup();
    const error = new Error('SMTP secret-token personal@example.invalid');
    const beforeTransport = ['read', 'render', 'transport-lookup'].includes(failure);
    const other = structuredClone(f.booking);
    other.documentId = 'other';
    other.confirmation.documentId = 'other-confirmation';
    f.bookings.set('other', other);
    if (failure === 'read') f.findOne.mockRejectedValueOnce(error);
    if (failure === 'render')
      Object.defineProperty(f.booking, 'children', {
        get: () => {
          throw error;
        },
      });
    if (failure === 'transport-lookup')
      Object.defineProperty(f.strapi.plugins.email.services, 'email', {
        get: vi
          .fn()
          .mockImplementationOnce(() => {
            throw error;
          })
          .mockReturnValue({ send: f.send }),
      });
    if (failure === 'dispatch') f.send.mockRejectedValueOnce(error);
    if (failure === 'dispatch-sync')
      f.send.mockImplementationOnce(() => {
        throw error;
      });
    if (failure === 'write') f.update.mockRejectedValueOnce(error);
    if (failure === 'write-missing') f.update.mockResolvedValueOnce(null);
    if (failure === 'write-unconfirmed')
      f.update.mockResolvedValueOnce({ confirmation_sent: false });
    // Act
    const result = await f.service.sendConfirmationEmails({
      bookingIds: ['booking', 'missing', 'other'],
      timeZone,
    });
    // Assert
    expect(result.results.booking).toEqual({
      success: false,
      ...(beforeTransport
        ? { error: 'Confirmation operation failed. Reload and retry.' }
        : {
            error: 'Email delivery could not be confirmed. Check sent status before retrying.',
            deliveryUncertain: true,
          }),
    });
    expect(result.results.missing).toEqual({
      success: false,
      error: 'Booking not found',
    });
    expect(result.results.other).toEqual({ success: true });
    expect(f.send).toHaveBeenCalledTimes(beforeTransport ? 1 : 2);
    expect(f.update).toHaveBeenCalledTimes(failure.startsWith('write') ? 2 : 1);
    expect(f.update.mock.calls.at(-1)[0]).toEqual({
      documentId: 'other-confirmation',
      data: { confirmation_sent: true },
    });
    expect(f.log.error).toHaveBeenCalledExactlyOnceWith('Confirmation email processing failed.');
  });

  it('SendEmails_DuplicateBookingId_Expect_SingleTransportAndFirstUncertainResult', async () => {
    // Arrange
    const f = setup();
    f.send.mockRejectedValueOnce(new Error('SMTP accepted before connection closed'));
    // Act
    const result = await f.service.sendConfirmationEmails({
      bookingIds: ['booking', 'booking'],
      timeZone,
    });
    // Assert
    expect(result.results.booking).toEqual({
      success: false,
      error: 'Email delivery could not be confirmed. Check sent status before retrying.',
      deliveryUncertain: true,
    });
    expect(f.send).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ to: 'alex@example.invalid' })
    );
    expect(f.update).not.toHaveBeenCalled();
  });

  it('RenderConfirmationEmail_FrozenInputs_Expect_DeterministicOutputWithoutIOOrMutation', () => {
    // Arrange
    const f = setup();
    function freeze(value: any): any {
      if (value && typeof value === 'object') {
        Object.values(value).forEach(freeze);
        Object.freeze(value);
      }
      return value;
    }
    freeze(f.booking);
    freeze(f.config);
    const customization = freeze({ additional_hint_text: 'Draft\nHint' });
    // Act
    const first = renderConfirmationEmail(
      f.booking,
      customization,
      f.config,
      'body { color: blue }',
      'https://booking.example.invalid/?id=booking'
    );
    const otherZone = renderConfirmationEmail(
      f.booking,
      customization,
      freeze({ ...f.config, time_zone: 'Asia/Tokyo' }),
      'body { color: blue }',
      'https://booking.example.invalid/?id=booking'
    );
    const second = renderConfirmationEmail(
      f.booking,
      customization,
      f.config,
      'body { color: blue }',
      'https://booking.example.invalid/?id=booking'
    );
    // Assert
    expect(second).toEqual(first);
    expect(otherZone.text).toContain('Montag 07.12.2026 um 03:30 Uhr');
    expect(first.text).toContain('Sonntag 06.12.2026 um 19:30 Uhr');
    expect(first.html).toContain('body { color: blue }');
    expect(f.strapi.documents).not.toHaveBeenCalled();
    expect(f.send).not.toHaveBeenCalled();
    expect(f.update).not.toHaveBeenCalled();
    expect(f.booking.confirmation.additional_hint_text).toBe('Saved hint\nSecond line');
  });

  it.each(['subject', 'body'])(
    'Preview_Missing%sTemplate_Expect_IndependentDefaultsAndWarning',
    async (missing) => {
      // Arrange
      const f = setup();
      f.config[
        missing === 'subject'
          ? 'confirmation_email_subject_template'
          : 'confirmation_email_body_template'
      ] = null;
      const ctx = f.context({ bookingId: 'booking', timeZone });
      // Act
      await f.controller.previewEmail(ctx);
      // Assert
      expect(f.log.warn).toHaveBeenCalledWith(
        'Confirmation email templates missing; using default content.'
      );
      expect(ctx.body.subject).toBe(
        missing === 'subject'
          ? defaults.confirmation_email_subject_template
          : 'Confirmation Alex <plain>'
      );
      expect(ctx.body.text).toContain(missing === 'body' ? 'Hallo Alex Example,' : 'Saved hint');
    }
  );

  it.each(['missing', 'invalidCompletion'])(
    'PreviewAndSend_%sConfiguration_Expect_SafeFailureWithoutDispatch',
    async (problem) => {
      // Arrange
      const f = setup();
      if (problem === 'missing') f.findFirst.mockResolvedValue(null);
      else f.config.max_time_slots = 0;
      // Act
      for (const [action, input] of [
        ['previewEmail', { bookingId: 'booking' }],
        ['sendEmails', { bookingIds: ['booking'] }],
      ] as const) {
        const ctx = f.context({ ...input, timeZone });
        await f.controller[action](ctx);
        // Assert
        if (action === 'sendEmails') {
          expect(ctx.body).toEqual({
            results: {
              booking: {
                success: false,
                error: 'Confirmation operation failed. Reload and retry.',
              },
            },
          });
        } else {
          expect(ctx.internalServerError).toHaveBeenCalledExactlyOnceWith(
            'Confirmation operation failed. Reload and retry.'
          );
        }
      }
      expect(f.send).not.toHaveBeenCalled();
      expect(f.update).not.toHaveBeenCalled();
    }
  );

  it('Preview_CssUnavailable_Expect_RenderedContentAndSafeWarning', async () => {
    // Arrange
    const f = setup();
    vi.mocked(existsSync).mockReturnValueOnce(false);
    vi.mocked(readFileSync).mockImplementationOnce(() => {
      throw new Error('Sensitive filesystem path');
    });
    const ctx = f.context({ bookingId: 'booking', timeZone });
    // Act
    await f.controller.previewEmail(ctx);
    // Assert
    expect(ctx.body.text).toContain('Saved hint');
    expect(ctx.body.html).toContain('<title>Confirmation Alex &lt;plain&gt;</title>');
    expect(f.log.warn).toHaveBeenCalledExactlyOnceWith('Mail CSS not found, using inline styles');
    expect(f.send).not.toHaveBeenCalled();
    expect(f.update).not.toHaveBeenCalled();
  });

  it('PreviewAndSend_FormattedHint_Expect_TemplateFormattingAndIndependentNewlines', async () => {
    // Arrange
    const f = setup();
    f.booking.confirmation.additional_hint_text = ' \tSaved hint\nSecond line\t ';
    f.config.confirmation_email_body_template = [
      {
        type: 'paragraph',
        children: [{ type: 'text', text: '{{additional_hint}}', bold: true }],
      },
    ];
    const ctx = f.context({ bookingId: 'booking', timeZone });
    // Act
    await f.controller.previewEmail(ctx);
    await f.service.sendConfirmationEmails({ bookingIds: ['booking'], timeZone });
    // Assert
    expect(ctx.body.html).toContain(
      '<strong class="font-bold"> \tSaved hint<br />Second line\t </strong>'
    );
    expect(ctx.body.text).toContain('** \tSaved hint\nSecond line\t **');
    expect(f.send.mock.calls[0][0]).toMatchObject(ctx.body);
  });

  it.each([
    {
      state: 'right trim within one node',
      children: [{ text: 'Before{{missing!}}\t{{unused}}\n{{additional_hint}}After', bold: true }],
      expectedHtml: '<strong class="font-bold">Before<br />First<br />Second<br />After</strong>',
      expectedText: '**Before\nFirst\nSecond\nAfter**',
    },
    {
      state: 'left trim within one node',
      children: [{ text: 'Before{{additional_hint}}\n{{unused}}\t{{!missing}}After', bold: true }],
      expectedHtml: '<strong class="font-bold">Before<br />First<br />Second<br />After</strong>',
      expectedText: '**Before\nFirst\nSecond\nAfter**',
    },
    {
      state: 'right trim across formatted nodes',
      children: [
        { text: 'Before{{missing!}}\t' },
        { text: '{{unused}}\n', italic: true },
        { text: '\t{{additional_hint}}\tAfter', bold: true },
      ],
      expectedHtml: 'Before<strong class="font-bold"><br />First<br />Second<br />\tAfter</strong>',
      expectedText: 'Before**\nFirst\nSecond\n\tAfter**',
    },
    {
      state: 'left trim across formatted nodes',
      children: [
        { text: 'Before\t{{additional_hint}}\t', bold: true },
        { text: '\n{{unused}}', italic: true },
        { text: '\t{{!missing}}After' },
      ],
      expectedHtml: '<strong class="font-bold">Before\t<br />First<br />Second<br /></strong>After',
      expectedText: '**Before\t\nFirst\nSecond\n**After',
    },
  ])(
    'RenderConfirmationEmail_BareMultilineHintWith($state)_Expect_OnlyAuthoredWhitespaceTrimmed',
    ({ children, expectedHtml, expectedText }) => {
      // Arrange
      const f = setup();
      f.config.confirmation_email_body_template = [{ type: 'paragraph', children }];
      // Act
      const result = renderConfirmationEmail(
        f.booking,
        { additional_hint_text: '\nFirst\nSecond\n' },
        f.config,
        '',
        'https://booking.example.invalid/'
      );
      // Assert
      expect.soft(result.html).toContain(`<p class="mb-4">${expectedHtml}</p>`);
      expect(result.text).toBe(`\r\n${expectedText}\r\n`);
    }
  );

  it.each([
    {
      state: 'nonblank multiline hint',
      label: '<Note>:\t\n',
      hint: '\n\tR&D {{first_name}}\n`Second` line',
      expectedHtml: 'Before \t&lt;Note&gt;: R&amp;D {{first_name}}<br />`Second` line<br /> After',
      expectedText: 'Before \t<Note>: R&D {{first_name}}\n\\`Second\\` line\n After',
    },
    {
      state: 'empty label',
      label: '',
      hint: 'First\nSecond',
      expectedHtml: 'Before \tFirst<br />Second<br /> After',
      expectedText: 'Before \tFirst\nSecond\n After',
    },
    {
      state: 'whitespace-only hint',
      label: 'Note:',
      hint: '\n\t ',
      expectedHtml: 'BeforeAfter',
      expectedText: 'BeforeAfter',
    },
    {
      state: 'soft-hyphen-only hint',
      label: 'Note:',
      hint: ' \u00ad ',
      expectedHtml: 'BeforeAfter',
      expectedText: 'BeforeAfter',
    },
  ])(
    'RenderConfirmationEmail_LabeledHintWith($state)_Expect_LiteralBodyTextWithModifiers',
    ({ label, hint, expectedHtml, expectedText }) => {
      // Arrange
      const f = setup();
      f.config.confirmation_email_body_template = [
        paragraph(`Before \t{{!additional_hint('${label}')!}}\n After`),
      ];
      // Act
      const result = renderConfirmationEmail(
        f.booking,
        { additional_hint_text: hint },
        f.config,
        '',
        'https://booking.example.invalid/'
      );
      // Assert
      expect(result.html).toContain(`<p class="mb-4">${expectedHtml}</p>`);
      expect(result.text).toBe(`\r\n${expectedText}\r\n`);
    }
  );

  it('RenderConfirmationEmail_HintArgumentsInSubjectAndUrl_Expect_ExistingScalarSubstitution', () => {
    // Arrange
    const f = setup();
    const hint = "{{additional_hint('Note:')}}";
    f.config.confirmation_email_subject_template = `Subject ${hint}`;
    f.config.confirmation_email_body_template = [
      {
        type: 'paragraph',
        children: [
          { type: 'link', url: `https://example.invalid/${hint}`, children: [{ text: hint }] },
        ],
      },
    ];
    // Act
    const result = renderConfirmationEmail(
      f.booking,
      { additional_hint_text: 'Draft' },
      f.config,
      '',
      'https://booking.example.invalid/'
    );
    // Assert
    expect(result.subject).toBe('Subject Draft');
    expect(result.html).toMatch(/href="https:\/\/example\.invalid\/Draft"[^>]*>Note: Draft<\/a>/);
    expect(result.text).toBe('\r\n[Note: Draft](https://example.invalid/Draft)\r\n');
  });

  it.each([
    ['first_name', 'Alex'],
    ['last_name', 'Example'],
    ['email', 'alex@example.invalid'],
    ['phone_number', '01234'],
    ['street', 'Main'],
    ['house_number', '7'],
    ['zip_code', '12345'],
    ['place', 'Town'],
    ['present_location', 'Hall'],
    ['assigned_time_slot', 'Sonntag 06.12.2026 um 19:30 Uhr'],
    ['assigned_time_slot_overwrite', 'Sonntag 06.12.2026 um 19:30 Uhr'],
    ['assigned_time_slot_original', 'Sonntag 6.12. um 00:30 Uhr'],
    ['children_count', '1'],
    ['children_names', 'Sam'],
    ['booking_status', 'Vollständig und bestätigt'],
    ['route_planning_deadline', '29.03.2026 03:30 Uhr'],
    ['final_deadline', '25.10.2026 02:30 Uhr'],
    ['booking_url', 'https://booking.example.invalid/?id=booking'],
  ])('PreviewAndSend_IsolatedPlaceholder%s_Expect_IndependentBinding', async (key, expected) => {
    // Arrange
    const f = setup();
    f.config.confirmation_email_body_template = [paragraph(`before|{{${key}}}|after`)];
    const ctx = f.context({ bookingId: 'booking', timeZone });
    // Act
    await f.controller.previewEmail(ctx);
    await f.service.sendConfirmationEmails({ bookingIds: ['booking'], timeZone });
    // Assert
    expect(ctx.body.html).toContain(`before|${expected}|after`);
    expect(ctx.body.text).toContain(`before|${expected}|after`);
    expect(f.send.mock.calls[0][0]).toMatchObject(ctx.body);
  });

  it('PreviewAndSend_IsolatedChildrenList_Expect_NameOnlyStructuredContent', async () => {
    // Arrange
    const f = setup();
    f.booking.children.push({ ...f.booking.children[0], name: ' Robin ' });
    f.config.confirmation_email_body_template = [paragraph('{{children_list}}')];
    const ctx = f.context({ bookingId: 'booking', timeZone });
    // Act
    await f.controller.previewEmail(ctx);
    const result = await f.service.sendConfirmationEmails({ bookingIds: ['booking'], timeZone });
    // Assert
    expect(ctx.body.html).toMatch(/<ul\b[^>]*><li\b[^>]*>Sam<\/li><li\b[^>]*>Robin<\/li><\/ul>/);
    expect(ctx.body.text.trim()).toBe('- Sam\r\n- Robin');
    expect(result).toEqual({ results: { booking: { success: true } } });
    expect(f.send).toHaveBeenCalledExactlyOnceWith({ to: 'alex@example.invalid', ...ctx.body });
  });

  it('SendEmails_DistinctBookingsAroundTransportFailure_Expect_IndependentContentAndContinuedDelivery', async () => {
    // Arrange
    const f = setup();
    const ids = ['booking', 'second', 'third'];
    for (const id of ids.slice(1)) {
      const booking = structuredClone(f.booking);
      booking.documentId = id;
      booking.contact_person.first_name = id;
      booking.contact_person.email = `${id}@example.invalid`;
      booking.confirmation.documentId = `confirmation-${id}`;
      f.bookings.set(id, booking);
    }
    f.send.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('Sensitive SMTP error'));
    const customizations = Object.fromEntries(
      ids.map((id, index) => [
        id,
        {
          additional_hint_text: `Hint ${id}`,
          assigned_time_slot_overwrite: `2026-12-0${index + 6}T18:30:00.000Z`,
        },
      ])
    );
    for (const id of ids) Object.assign(f.bookings.get(id).confirmation, customizations[id]);
    // Act
    const result = await f.service.sendConfirmationEmails({
      bookingIds: ids,
      timeZone,
      customizations,
    });
    // Assert
    expect(result.results).toEqual({
      booking: { success: true },
      second: {
        success: false,
        error: 'Email delivery could not be confirmed. Check sent status before retrying.',
        deliveryUncertain: true,
      },
      third: { success: true },
    });
    expect(f.send).toHaveBeenCalledTimes(3);
    for (const [index, id] of ids.entries()) {
      const email = f.send.mock.calls[index][0];
      expect(email.to).toBe(id === 'booking' ? 'alex@example.invalid' : `${id}@example.invalid`);
      expect(email.subject).toBe(`Confirmation ${id === 'booking' ? 'Alex' : id} <plain>`);
      expect(email.html).toContain(`Hint ${id}`);
      expect(email.html).toContain(`0${index + 6}.12.2026 um 19:30 Uhr`);
      expect(email.text).toContain(`Hint ${id}`);
      expect(email.text).toContain(`0${index + 6}.12.2026 um 19:30 Uhr`);
    }
    expect(f.update.mock.calls.map(([input]) => input.documentId)).toEqual([
      'confirmation',
      'confirmation-third',
    ]);
  });

  it('SendEmails_FiftyBookings_Expect_IndependentResultsRecipientsAndSentFlagWrites', async () => {
    // Arrange
    const f = setup();
    const bookingIds = Array.from({ length: 50 }, (_, index) => `batch-${index}`);
    f.bookings.clear();
    for (const id of bookingIds) {
      const booking = structuredClone(f.booking);
      booking.documentId = id;
      booking.contact_person.email = `${id}@example.invalid`;
      booking.confirmation.documentId = `confirmation-${id}`;
      booking.confirmation.confirmation_sent = false;
      f.bookings.set(id, booking);
    }
    // Act
    const result = await f.service.sendConfirmationEmails({ bookingIds, timeZone });
    // Assert
    expect(result.results).toEqual(
      Object.fromEntries(bookingIds.map((id) => [id, { success: true }]))
    );
    expect(f.send).toHaveBeenCalledTimes(50);
    expect(new Set(f.send.mock.calls.map(([email]) => email.to))).toEqual(
      new Set(bookingIds.map((id) => `${id}@example.invalid`))
    );
    expect(f.update).toHaveBeenCalledTimes(50);
    for (const id of bookingIds) {
      expect(f.update).toHaveBeenCalledWith({
        documentId: `confirmation-${id}`,
        data: { confirmation_sent: true },
      });
    }
  });

  it('SendEmails_SavedInputsChangedAfterPreview_Expect_CurrentDataWinsWithoutChangingPreview', async () => {
    // Arrange
    const f = setup();
    const preview = f.context({ bookingId: 'booking', timeZone });
    await f.controller.previewEmail(preview);
    const reviewed = { ...preview.body };
    const savedBooking = structuredClone(f.booking);
    const savedConfig = structuredClone(f.config);
    savedBooking.confirmation.assigned_time_slot.start = '2026-12-07T18:00:00.000Z';
    savedBooking.confirmation.assigned_time_slot_overwrite = null;
    savedBooking.confirmation.additional_hint_text = 'Latest saved hint';
    savedConfig.confirmation_email_subject_template = 'Latest template {{first_name}}';
    savedConfig.confirmation_email_body_template = [
      paragraph('Latest {{assigned_time_slot}} / {{additional_hint}}'),
    ];
    f.findOne.mockResolvedValueOnce(savedBooking);
    f.findFirst.mockResolvedValueOnce(savedConfig);
    // Act
    await f.controller.sendEmails(f.context({ bookingIds: ['booking'], timeZone }));
    // Assert
    const sent = f.send.mock.calls[0][0];
    expect(sent.subject).toBe('Latest template Alex');
    expect(sent.html).toContain('Latest Montag 7.12. um 19:00 Uhr / Latest saved hint');
    expect(sent.text).toContain('Latest Montag 7.12. um 19:00 Uhr / Latest saved hint');
    expect(sent.html).not.toContain('Sonntag 06.12.2026 um 19:30 Uhr');
    expect(sent.html).not.toContain('Saved hint');
    expect(preview.body).toEqual(reviewed);
    expect(reviewed.html).toContain('Sonntag 06.12.2026 um 19:30 Uhr');
    expect(reviewed.html).toContain('Saved hint');
  });

  it('SendEmails_RetryWithFullCustomizationMap_Expect_OnlyRequestedBookingDispatched', async () => {
    // Arrange
    const f = setup();
    f.booking.confirmation.additional_hint_text = 'Retry hint';
    const ctx = f.context({
      bookingIds: ['booking'],
      timeZone,
      customizations: {
        booking: { additional_hint_text: 'Retry hint' },
        previouslySent: { additional_hint_text: 'Do not resend' },
      },
    });
    // Act
    await f.controller.sendEmails(ctx);
    // Assert
    expect(ctx.badRequest).not.toHaveBeenCalled();
    expect(ctx.body).toEqual({ results: { booking: { success: true } } });
    expect(f.send).toHaveBeenCalledOnce();
    expect(f.send.mock.calls[0][0].text).toContain('Retry hint');
    expect(f.send.mock.calls[0][0].text).not.toContain('Do not resend');
    expect(f.update).toHaveBeenCalledOnce();
  });

  it.each([
    [{}, undefined, true, false],
    [{}, {}, true, false],
    [{}, { additional_hint_text: 'Saved hint\nSecond line' }, true, false],
    [
      {},
      {
        assigned_time_slot_overwrite: '2026-12-06T18:30:00.000Z',
        additional_hint_text: 'Saved hint\nSecond line',
      },
      true,
      false,
    ],
    [
      { assigned_time_slot_overwrite: null, additional_hint_text: null },
      { assigned_time_slot_overwrite: null, additional_hint_text: '' },
      true,
      false,
    ],
    [
      { assigned_time_slot_overwrite: undefined, additional_hint_text: undefined },
      { assigned_time_slot_overwrite: null, additional_hint_text: '' },
      true,
      false,
    ],
    [
      { assigned_time_slot_overwrite: null, additional_hint_text: '' },
      { assigned_time_slot_overwrite: null, additional_hint_text: '' },
      true,
      false,
    ],
    [
      { assigned_time_slot_overwrite: null, additional_hint_text: ' \n ' },
      { assigned_time_slot_overwrite: null, additional_hint_text: ' \n ' },
      true,
      false,
    ],
    [{}, { assigned_time_slot_overwrite: '2026-12-06T19:30:00+01:00' }, true, false],
    [{}, { assigned_time_slot_overwrite: '2026-12-06T19:30:00.000Z' }, false, false],
    [{}, { assigned_time_slot_overwrite: null }, false, false],
    [{}, { additional_hint_text: 'Unsaved hint' }, false, false],
    [{}, { additional_hint_text: '' }, false, false],
    [{ additional_hint_text: null }, { additional_hint_text: 'Stale hint' }, false, true],
  ])(
    'SendEmails_SavedFields%jSupplied%j_Expect_Agreement%sBeforeEffects',
    async (saved, customization, agrees, batchStaleHint) => {
      // Arrange
      const f = setup();
      Object.assign(f.booking.confirmation, saved);
      const original = structuredClone(f.booking);
      const preview = f.context({ bookingId: 'booking', timeZone });
      await f.controller.previewEmail(preview);
      const ctx = f.context({
        bookingIds: ['booking'],
        timeZone,
        ...(customization === undefined ? {} : { customizations: { booking: customization } }),
      });
      // Act
      await f.controller.sendEmails(ctx);
      // Assert
      expect(f.booking).toEqual(original);
      if (agrees) {
        expect(ctx.body).toEqual({ results: { booking: { success: true } } });
        expect(f.send).toHaveBeenCalledExactlyOnceWith({
          to: 'alex@example.invalid',
          ...preview.body,
        });
        expect(f.update).toHaveBeenCalledExactlyOnceWith({
          documentId: 'confirmation',
          data: { confirmation_sent: true },
        });
      } else {
        expect(ctx.body).toEqual({
          results: {
            booking: {
              success: false,
              error:
                'Customization differs from saved values. Save changes and refresh the preview before sending.',
            },
          },
        });
        expect(f.send).not.toHaveBeenCalled();
        expect(f.update).not.toHaveBeenCalled();
        if (batchStaleHint) {
          // Arrange
          const second = structuredClone(f.booking);
          second.documentId = 'second';
          second.contact_person.email = 'second@example.invalid';
          second.confirmation.documentId = 'confirmation-second';
          second.confirmation.confirmation_sent = false;
          f.bookings.set('second', second);
          const batch = f.context({
            ...ctx.request.body,
            bookingIds: ['booking', 'second'],
          });
          // Act
          await f.controller.sendEmails(batch);
          // Assert
          expect(batch.body).toEqual({
            results: { ...ctx.body.results, second: { success: true } },
          });
          expect(f.send).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
              to: 'second@example.invalid',
              text: expect.stringContaining('https://booking.example.invalid/?id=second'),
            })
          );
          expect(f.update).toHaveBeenCalledExactlyOnceWith({
            documentId: 'confirmation-second',
            data: { confirmation_sent: true },
          });
          expect(f.log.error).not.toHaveBeenCalled();
          expect(f.booking).toEqual(original);
        }
      }
    }
  );

  it.each([
    ['confirmation identity', { documentId: 'replacement' }],
    ['slot identity', { assigned_time_slot: { documentId: 'new-slot' } }],
    ['appointment override', { assigned_time_slot_overwrite: null }],
    ['direct appointment', { assigned_time_slot_overwrite: '2026-12-07T18:30:00.000Z' }],
    ['hint text', { additional_hint_text: 'New hint' }],
  ])('SendEmails_%sChangedBeforePlanningLock_Expect_UncertainWithoutWrites', async (scenario, patch) => {
    // Arrange
    const f = setup();
    if (scenario === 'direct appointment') f.booking.confirmation.assigned_time_slot = null;
    let finishSend!: () => void;
    let grantPlanningLock!: () => void;
    f.send.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishSend = resolve;
        })
    );
    f.acquirePlanningLock.mockImplementationOnce(
      () =>
        new Promise<{ id: number }>((resolve) => {
          grantPlanningLock = () => resolve({ id: 1 });
        })
    );

    // Act
    const pending = f.service.sendConfirmationEmails({ bookingIds: ['booking'], timeZone });
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledOnce());
    finishSend();
    await vi.waitFor(() => expect(f.acquirePlanningLock).toHaveBeenCalledOnce());
    const current = { ...f.booking.confirmation, ...patch, confirmation_sent: false };
    f.bookings.set('booking', { ...f.booking, confirmation: current });
    grantPlanningLock();

    // Assert
    await expect(pending).resolves.toEqual({
      results: {
        booking: {
          success: false,
          error: 'Email delivery could not be confirmed. Check sent status before retrying.',
          deliveryUncertain: true,
        },
      },
    });
    expect(current.confirmation_sent).toBe(false);
    expect(f.send).toHaveBeenCalledOnce();
    expect(f.update).not.toHaveBeenCalled();
  });

  it('SendEmails_PersistencePending_Expect_NoSuccessUntilFlagWriteCompletes', async () => {
    // Arrange
    const f = setup();
    f.booking.confirmation.confirmation_sent = false;
    let finishSend!: () => void;
    let finishWrite!: () => void;
    f.update.mockImplementationOnce(
      () =>
        new Promise<{ confirmation_sent: boolean }>((resolve) => {
          finishWrite = () => resolve({ confirmation_sent: true });
        })
    );
    f.send.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishSend = resolve;
        })
    );
    let completed = false;
    // Act
    const pending = f.service
      .sendConfirmationEmails({ bookingIds: ['booking'], timeZone })
      .then((result) => {
        completed = true;
        return result;
      });
    await vi.waitFor(() => expect(f.send).toHaveBeenCalledOnce());
    // Assert
    expect(f.update).not.toHaveBeenCalled();
    expect(completed).toBe(false);
    // Act
    // Equivalent timestamp spelling or a team-only change does not reset sent status.
    Object.assign(f.booking.confirmation, {
      assigned_team: { documentId: 'another-team' },
      assigned_time_slot_overwrite: '2026-12-06T19:30:00+01:00',
    });
    finishSend();
    await vi.waitFor(() => expect(f.update).toHaveBeenCalledOnce());
    // Assert
    expect(completed).toBe(false);
    // Act
    finishWrite();
    // Assert
    await expect(pending).resolves.toEqual({ results: { booking: { success: true } } });
    expect(f.send).toHaveBeenCalledOnce();
  });
});

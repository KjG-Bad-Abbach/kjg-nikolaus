const hour_ms = 60 * 60 * 1000;

/** @returns {object} */
export function scenarioDates(phase, now_ms) {
  if (!['booking', 'assignment', 'closed'].includes(phase)) throw new Error('Unknown phase');
  return {
    route_planning_deadline: new Date(
      now_ms + (phase === 'booking' ? 24 : -24) * hour_ms,
    ).toISOString(),
    final_deadline: new Date(now_ms + (phase === 'closed' ? -12 : 48) * hour_ms).toISOString(),
    slotStart: new Date(now_ms + 72 * hour_ms).toISOString(),
  };
}

/** @returns {Promise<object[]>} */
export async function seed(app, options) {
  const dates = scenarioDates(options.phase, options.now_ms);
  const configs = app.documents('api::config.config');
  const config = await configs.findFirst();
  if (!config?.api_token) throw new Error('Native provisioning did not create Config/token');
  await configs.update({
    documentId: config.documentId,
    data: {
      route_planning_deadline: dates.route_planning_deadline,
      final_deadline: dates.final_deadline,
      privacy_policy_link: `${options.mailboxUrl}/privacy`,
      legal_notice_link: `${options.mailboxUrl}/legal`,
    },
  });
  for (const [name, roleType] of [
    ['bookingAdmin', 'admin'],
    ['nonAdmin', 'authenticated'],
  ]) {
    const role = await app.db
      .query('plugin::users-permissions.role')
      .findOne({ where: { type: roleType } });
    if (!role) throw new Error(`Native role missing: ${roleType}`);
    const account = options.accounts[name];
    await app
      .plugin('users-permissions')
      .service('user')
      .add({
        username: `synthetic-${name}`,
        email: account.identifier,
        password: account.password,
        provider: 'local',
        confirmed: true,
        blocked: false,
        role: role.id,
      });
  }
  const slots = [];
  for (let index = 0; index <= config.max_time_slots; index++) {
    const start_ms = Date.parse(dates.slotStart) + index * hour_ms;
    slots.push(
      await app.documents('api::time-slot.time-slot').create({
        data: {
          start: new Date(start_ms).toISOString(),
          end: new Date(start_ms + hour_ms / 2).toISOString(),
          max_bookings: index === 0 ? 1 : 10,
        },
      }),
    );
  }
  const bookings = [];
  // Fill one native reservation capacity; the other slots remain usable for a new complete booking.
  const cases = [
    ...Array.from({ length: config.max_time_slots }, (_, index) => ({
      label: `full-slot-${index + 1}`,
      level: 'complete',
      full: true,
    })),
    { label: 'assigned-unsent', level: 'complete', assigned: true },
    { label: 'assigned-sent', level: 'complete', assigned: true, sent: true },
    { label: 'partial', level: 'partial' },
    { label: 'contact-only', level: 'contact-only' },
  ];
  for (const item of cases) {
    const data = {
      contact_person: {
        first_name: 'Synthetic',
        last_name: item.label,
        email: `${item.label}@example.invalid`,
        phone_number: '+49 000 123456',
      },
      additional_notes: 'SYNTHETIC REVIEW DATA — not a real family',
    };
    if (item.level !== 'contact-only')
      data.location = {
        street: 'Synthetic Street',
        house_number: '12',
        zip_code: '12345',
        place: 'Synthetic Town',
      };
    if (item.level === 'complete') {
      data.children = [
        {
          name: 'Synthetic Robin',
          identification_trait: 'Dummy blue hat',
          speech: 'Synthetic greeting',
        },
      ];
      data.present_location = 'Synthetic parcel behind the door';
      data.time_slots = (
        item.full ? [slots[0], ...slots.slice(1, config.max_time_slots)] : slots.slice(1)
      ).map((slot) => slot.documentId);
    }
    const booking = await app.documents('api::booking.booking').create({ data });
    if (item.assigned)
      await app.documents('api::booking-confirmation.booking-confirmation').create({
        data: {
          booking: booking.documentId,
          assigned_time_slot: slots[1].documentId,
          additional_hint_text: 'Synthetic review hint',
          confirmation_sent: false,
        },
      });
    if (item.sent) {
      const result = await app
        .service('api::booking-confirmation.booking-confirmation')
        .sendConfirmationEmails({
          bookingIds: [booking.documentId],
          timeZone: 'Europe/Berlin',
        });
      if (!result.results[booking.documentId]?.success)
        throw new Error('Native seed confirmation capture failed');
    }
    bookings.push({
      label: item.label,
      documentId: booking.documentId,
      completeness: item.level,
      assigned: Boolean(item.assigned),
      confirmationSent: Boolean(item.sent),
      url: app.service('api::config.config').getBookingUrl(booking.documentId),
    });
  }
  const enhanced = await app.service('api::time-slot.time-slot').enhanceTimeSlots(slots);
  if (
    enhanced[0].available_reservations !== 0 ||
    enhanced.slice(1).filter((slot) => slot.available_reservations > 0).length <
      config.max_time_slots
  )
    throw new Error('Native capacity seed did not produce full and available slots');
  return bookings;
}

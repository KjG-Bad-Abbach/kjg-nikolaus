import type { Core, Data } from "@strapi/strapi";
import { vi } from "vitest";

const historyUid = "api::booking-history.booking-history";

// Some regression fixtures model pre-audit state. Only suppress synthetic setup
// writes, never the operation or failure being tested.
export async function withoutSetupHistory<T>(
  app: Core.Strapi,
  setup: () => Promise<T>,
): Promise<T> {
  const writer = vi
    .spyOn(app.documents(historyUid), "create")
    .mockResolvedValue(null);
  try {
    return await setup();
  } finally {
    writer.mockRestore();
  }
}

export async function insertLegacyHistory(
  app: Core.Strapi,
  booking: string,
  change: Record<string, unknown>,
): Promise<void> {
  const state = await app.documents("api::booking.booking").findOne({
    documentId: booking,
    populate: "*",
  });
  if (!state) throw new Error("Missing synthetic booking");
  await app.documents(historyUid).create({
    data: {
      timestamp: new Date(),
      booking,
      state: JSON.stringify(state),
      change: JSON.stringify(change),
    },
  });
}

interface Records {
  bookings: Data.ContentType<"api::booking.booking">[];
  confirmations: Data.ContentType<"api::booking-confirmation.booking-confirmation">[];
  history: Data.ContentType<"api::booking-history.booking-history">[];
  rawHistory: { id: number; state: string; change: string }[];
  slots: Data.ContentType<"api::time-slot.time-slot">[];
}

export async function readRecords(app: Core.Strapi): Promise<Records> {
  const query = { populate: "*", sort: "id:asc" } as const;
  return {
    bookings: await app.documents("api::booking.booking").findMany(query),
    confirmations: await app
      .documents("api::booking-confirmation.booking-confirmation")
      .findMany(query),
    history: await app
      .documents("api::booking-history.booking-history")
      .findMany(query),
    rawHistory: await app.db
      .connection(
        app.db.metadata.get("api::booking-history.booking-history").tableName,
      )
      .select("*")
      .orderBy("id"),
    slots: await app.documents("api::time-slot.time-slot").findMany(query),
  };
}

export async function seedRecords(app: Core.Strapi): Promise<void> {
  const config = await app.documents("api::config.config").findFirst();
  await app.documents("api::config.config").update({
    documentId: config.documentId,
    data: {
      api_token: "synthetic-transition-token",
      max_time_slots: 1,
      show_search_for_time_slots: false,
      route_planning_deadline: "2026-01-01T00:00:00.000Z",
      final_deadline: "2026-12-31T00:00:00.000Z",
      verification_email_subject_template: "Transition verification",
      verification_email_body_template: [],
      confirmation_email_subject_template: "Transition confirmation",
    },
  });
  vi.spyOn(app.plugin("email").provider, "send").mockResolvedValue(undefined);
  const slots: Records["slots"] = [];
  for (const start of ["17:00", "18:00"]) {
    slots.push(
      await app.documents("api::time-slot.time-slot").create({
        data: {
          start: `2026-12-06T${start}:00.000Z`,
          end: `2026-12-06T${start.replace(":00", ":30")}:00.000Z`,
          max_bookings: 2,
        },
      }),
    );
  }
  for (const [index, firstName] of ["Alex", "Sam"].entries()) {
    const booking = await withoutSetupHistory(app, async () => {
      const saved = await app.documents("api::booking.booking").create({
        data: {
          contact_person: {
            first_name: firstName,
            last_name: "Example",
            email: `${firstName.toLowerCase()}@example.invalid`,
            phone_number: "+49 123 456789",
          },
          location: {
            street: "Example Street",
            house_number: "12a",
            zip_code: "12345",
            place: "Example Town",
          },
          children: [
            {
              name: "Robin",
              identification_trait: "Blue hat",
              speech: "Hello",
            },
            {
              name: "Taylor",
              identification_trait: "Red hat",
              speech: "Welcome",
            },
          ],
          present_location: "Behind the door",
          additional_notes: `${firstName}'s preserved notes`,
          time_slots: slots.map((slot) => slot.documentId),
        },
      });
      await app
        .documents("api::booking-confirmation.booking-confirmation")
        .create({
          data: {
            booking: saved.documentId,
            assigned_time_slot: slots[0].documentId,
            assigned_time_slot_overwrite: "2026-12-06T18:30:00.000Z",
            additional_hint_type: index === 0 ? "text" : "rich",
            additional_hint_text: "Ring twice\nUse the side entrance",
            additional_hint_rich: [
              {
                type: "paragraph",
                children: [{ type: "text", text: "Preserved rich hint" }],
              },
            ],
            confirmation_sent: index === 0,
          },
        });
      return saved;
    });
    for (const reason of ["created", "reviewed"]) {
      await insertLegacyHistory(app, booking.documentId, {
        reason,
        previousAssignment: null,
        assignedSlot: slots[0].documentId,
      });
    }
  }
}

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Core } from "@strapi/strapi";
import { describe, expect, it } from "vitest";
import { createDisposableStrapi } from "./disposableStrapi";
import { readRecords, seedRecords } from "./bookingPersistence";

const integrationTimeout_ms = 60000;
const changedRelations = [
  {
    api: "booking-confirmation",
    uid: "api::booking-confirmation.booking-confirmation",
    attribute: "assigned_time_slot",
  },
  {
    api: "booking-history",
    uid: "api::booking-history.booking-history",
    attribute: "booking",
  },
] as const;

type PhysicalSchema = Core.Strapi["db"]["schema"]["schema"];

function normalizeSchema(schema: PhysicalSchema): PhysicalSchema {
  return {
    ...schema,
    tables: [...schema.tables].sort((left, right) =>
      left.name.localeCompare(right.name),
    ),
  };
}

describe("Relation schema transition", () => {
  it(
    "Relations_OldSchemaThenRestart_Expect_RepresentativeDataAndSharedLinksPreserved",
    async () => {
      // Arrange
      const fixture = await createDisposableStrapi();
      try {
        const currentSchemas = [];
        for (const relation of changedRelations) {
          const file = path.join(
            fixture.directory,
            "src/api",
            relation.api,
            "content-types",
            relation.api,
            "schema.json",
          );
          const contents = await readFile(file, "utf8");
          currentSchemas.push({ file, contents });
          const schema = JSON.parse(contents);
          schema.attributes[relation.attribute].relation = "oneToOne";
          await writeFile(file, JSON.stringify(schema));
        }
        let app = await fixture.load();
        await seedRecords(app);
        const original = await readRecords(app);
        const physicalSchema = normalizeSchema(app.db.schema.schema);
        expect(original.bookings).toHaveLength(2);
        expect(original.confirmations).toHaveLength(2);
        expect(original.history).toHaveLength(4);
        expect(original.slots).toHaveLength(2);
        for (const booking of original.bookings) {
          expect(booking).toMatchObject({
            contact_person: { last_name: "Example" },
            location: { zip_code: "12345" },
            children: [{ name: "Robin" }, { name: "Taylor" }],
            time_slots: original.slots.map(({ documentId }) => ({
              documentId,
            })),
            confirmation: {
              assigned_time_slot_overwrite: "2026-12-06T18:30:00.000Z",
            },
          });
          const history = original.history.filter(
            (entry) => entry.booking?.documentId === booking.documentId,
          );
          expect(history).toHaveLength(2);
          expect(
            history.map((entry) => (entry.change as { reason: string }).reason),
          ).toEqual(["created", "reviewed"]);
          for (const entry of history) {
            expect(entry.state).toMatchObject({
              id: booking.id,
              documentId: booking.documentId,
              contact_person: booking.contact_person,
              children: booking.children,
              location: booking.location,
              time_slots: booking.time_slots,
            });
          }
        }
        for (const entry of original.rawHistory) {
          const history = original.history.find(
            (record) => record.id === entry.id,
          );
          expect(JSON.parse(entry.state)).toEqual(history.state);
          expect(JSON.parse(entry.change)).toEqual(history.change);
        }
        for (const [index, confirmation] of original.confirmations.entries()) {
          expect(confirmation).toMatchObject({
            assigned_time_slot: { documentId: original.slots[0].documentId },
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
          });
        }

        // Act
        app = await fixture.load();
        expect(await readRecords(app)).toEqual(original);
        for (const { file, contents } of currentSchemas) {
          await writeFile(file, contents);
        }
        app = await fixture.load();

        // Assert
        for (const relation of changedRelations) {
          expect(
            app.getModel(relation.uid).attributes[relation.attribute],
          ).toMatchObject({
            relation: "manyToOne",
          });
        }
        expect(await readRecords(app)).toEqual(original);
        expect(normalizeSchema(app.db.schema.schema)).toEqual(physicalSchema);
        const booking = original.bookings[0];
        await app.documents("api::booking.booking").update({
          documentId: booking.documentId,
          data: { additional_notes: "Updated after transition" },
        });
        const afterWrite = await readRecords(app);
        expect(afterWrite.history).toHaveLength(5);
        expect(
          afterWrite.history.filter(
            (entry) => entry.booking?.documentId === booking.documentId,
          ),
        ).toHaveLength(3);
        expect(afterWrite.rawHistory.slice(0, 4)).toEqual(original.rawHistory);
        expect(afterWrite.history.at(-1)?.state).toMatchObject({
          additional_notes: "Updated after transition",
        });
        app = await fixture.load();
        expect(await readRecords(app)).toEqual(afterWrite);

        // A bidirectional one-to-one replaces the link, not the confirmation record.
        const replacement = await app
          .documents("api::booking-confirmation.booking-confirmation")
          .create({
            data: {
              booking: booking.documentId,
              assigned_time_slot: original.slots[0].documentId,
            },
          });
        app = await fixture.load();
        const confirmations = await app
          .documents("api::booking-confirmation.booking-confirmation")
          .findMany({ populate: "*", sort: "id:asc" });
        expect(confirmations).toHaveLength(3);
        expect(
          confirmations
            .filter((entry) => entry.booking?.documentId === booking.documentId)
            .map((entry) => entry.documentId),
        ).toEqual([replacement.documentId]);
        expect(confirmations[0].booking).toBeNull();
        for (const confirmation of confirmations.slice(1)) {
          expect(confirmation.assigned_time_slot?.documentId).toBe(
            original.slots[0].documentId,
          );
        }
        expect(
          await app.documents("api::booking.booking").findOne({
            documentId: booking.documentId,
            populate: "confirmation",
          }),
        ).toMatchObject({
          confirmation: { documentId: replacement.documentId },
        });
      } finally {
        await fixture.destroy();
      }
    },
    integrationTimeout_ms,
  );
});

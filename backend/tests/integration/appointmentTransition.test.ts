import { cp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDisposableStrapi } from './disposableStrapi';
import { readRecords, seedRecords } from './bookingPersistence';

vi.mock('node:fs/promises', async (importOriginal) => {
  const fileSystem = await importOriginal<typeof import('node:fs/promises')>();
  return { ...fileSystem, stat: vi.fn(fileSystem.stat) };
});

const confirmationUid = 'api::booking-confirmation.booking-confirmation';
const integrationTimeout_ms = 60000;

function legacyConfirmationSchema(contents: string): string {
  const schema = JSON.parse(contents);
  schema.attributes.assigned_time_slot_overwrite.type = 'string';
  delete schema.attributes.assigned_visit_duration_ms;
  return JSON.stringify(schema);
}

async function legacyFixture(): Promise<{
  fixture: Awaited<ReturnType<typeof createDisposableStrapi>>;
  restoreSchema(): Promise<void>;
}> {
  const fixture = await createDisposableStrapi();
  const schemaPath = path.join(
    fixture.directory,
    'src/api/booking-confirmation/content-types/booking-confirmation/schema.json'
  );
  const contents = await readFile(schemaPath, 'utf8');
  await writeFile(schemaPath, legacyConfirmationSchema(contents));
  const migrationsPath = path.join(fixture.directory, 'database/migrations');
  await rm(migrationsPath, { recursive: true, force: true });
  return {
    fixture,
    async restoreSchema(): Promise<void> {
      await writeFile(schemaPath, contents);
      await cp(path.resolve(__dirname, '../../database/migrations'), migrationsPath, {
        recursive: true,
      });
    },
  };
}

describe('Appointment schema transition', () => {
  describe('Migration directory failures', () => {
    let creation: ReturnType<typeof createDisposableStrapi>;

    // A watchdog timeout does not cancel creation; drain it before restoring shared mocks.
    afterEach(async () => {
      try {
        const fixture = await creation.catch(() => undefined);
        await fixture?.destroy();
      } finally {
        vi.mocked(stat).mockReset();
      }
    }, integrationTimeout_ms);

    it.each(['EACCES', 'ENOTDIR'])(
      'CreateDisposableStrapi_MigrationDirectory%s_Expect_OriginalFailure',
      async (code) => {
        // Arrange
        const failure = Object.assign(new Error('Migration directory unavailable'), { code });
        vi.mocked(stat).mockRejectedValueOnce(failure);
        // Act
        creation = createDisposableStrapi();
        // Assert
        await expect(creation).rejects.toBe(failure);
      },
      integrationTimeout_ms
    );
  });

  it(
    'Startup_LegacyOverrides_Expect_NullConversionInstantAndPopulatedRestartPreservation',
    async () => {
      // Arrange
      const { fixture, restoreSchema } = await legacyFixture();
      try {
        let app = await fixture.load();
        await seedRecords(app);
        const table = app.db.metadata.get(confirmationUid).tableName;
        const originals = await app.documents(confirmationUid).findMany({ sort: 'id:asc' });
        const values = [null, '', ' \t ', '2026-12-06T19:30:00.123+01:00'];
        for (const value of values.slice(2)) {
          await app.documents(confirmationUid).create({
            data: {
              assigned_time_slot_overwrite: value,
              confirmation_sent: true,
              additional_hint_text: 'Detached confirmation',
            },
          });
        }
        const confirmations = await app.documents(confirmationUid).findMany({ sort: 'id:asc' });
        for (const [index, confirmation] of confirmations.entries()) {
          await app.db.connection(table).where({ id: confirmation.id }).update({
            assigned_time_slot_overwrite: values[index],
          });
        }
        const original = await readRecords(app);
        const expected = structuredClone(original);
        for (const confirmation of expected.confirmations) {
          confirmation.assigned_time_slot_overwrite =
            confirmation.id === confirmations[3].id ? '2026-12-06T18:30:00.123Z' : null;
          confirmation.assigned_visit_duration_ms = null;
        }
        for (const booking of expected.bookings) {
          booking.confirmation.assigned_time_slot_overwrite = null;
          booking.confirmation.assigned_visit_duration_ms = null;
        }
        await fixture.stop();
        await restoreSchema();
        // Act
        app = await fixture.load();
        const transitioned = await readRecords(app);
        app = await fixture.load();
        const restarted = await readRecords(app);
        // Assert
        expect(app.getModel(confirmationUid).attributes.assigned_time_slot_overwrite).toMatchObject(
          {
            type: 'datetime',
          }
        );
        expect(transitioned).toEqual(expected);
        expect(restarted).toEqual(expected);
        expect(originals.map(({ id }) => id)).toEqual(
          restarted.bookings.map(({ confirmation }) => confirmation.id)
        );
        const raw = await app.db
          .connection(table)
          .select('assigned_time_slot_overwrite')
          .orderBy('id');
        expect(raw.slice(0, 3)).toEqual(
          values.slice(0, 3).map(() => ({ assigned_time_slot_overwrite: null }))
        );
        expect(new Date(raw[3].assigned_time_slot_overwrite).getTime()).toBe(
          Date.parse('2026-12-06T18:30:00.123Z')
        );
      } finally {
        await fixture.destroy();
      }
    },
    integrationTimeout_ms
  );

  it(
    'Startup_NonTimestampOverride_Expect_RecordIdentificationAndNoPartialConversion',
    async () => {
      // Arrange
      const { fixture, restoreSchema } = await legacyFixture();
      try {
        const app = await fixture.load();
        await seedRecords(app);
        const table = app.db.metadata.get(confirmationUid).tableName;
        const confirmations = await app.documents(confirmationUid).findMany({ sort: 'id:asc' });
        await app.db.connection(table).where({ id: confirmations[0].id }).update({
          assigned_time_slot_overwrite: '',
        });
        await app.db.connection(table).where({ id: confirmations[1].id }).update({
          assigned_time_slot_overwrite: 'After sunset',
        });
        const original = await readRecords(app);
        await fixture.stop();
        await restoreSchema();
        // Act / Assert
        await expect(fixture.load()).rejects.toThrow(
          new RegExp(
            `booking_confirmations.*${confirmations[1].id}.*${confirmations[1].documentId}`
          )
        );
        await fixture.stop();
        // Reopen the original string schema without the pending migration to inspect rollback.
        const schemaPath = path.join(
          fixture.directory,
          'src/api/booking-confirmation/content-types/booking-confirmation/schema.json'
        );
        await writeFile(schemaPath, legacyConfirmationSchema(await readFile(schemaPath, 'utf8')));
        await rm(path.join(fixture.directory, 'database/migrations'), { recursive: true });
        const recovered = await fixture.load();
        expect(await readRecords(recovered)).toEqual(original);
      } finally {
        await fixture.destroy();
      }
    },
    integrationTimeout_ms
  );
});

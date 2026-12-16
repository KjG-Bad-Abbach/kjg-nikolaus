'use strict';

// eslint-disable-next-line @typescript-eslint/no-require-imports -- Strapi loads JavaScript migrations through CommonJS.
const { normalizeAppointmentTimestamp } = require('@kjg/booking-completion/appointment');

module.exports = {
  async up(knex) {
    const table = 'booking_confirmations';
    const column = 'assigned_time_slot_overwrite';
    if (!(await knex.schema.hasTable(table)) || !(await knex.schema.hasColumn(table, column)))
      return;
    const rows = await knex(table).select('id', 'document_id', column);
    const updates = rows.map((row) => {
      const value = row[column];
      try {
        return {
          id: row.id,
          value: normalizeAppointmentTimestamp(
            value === null || (typeof value === 'string' && !value.trim()) ? null : value
          ),
        };
      } catch {
        throw new Error(
          `Invalid appointment timestamp in ${table}: id=${row.id}, documentId=${row.document_id}. Repair assigned_time_slot_overwrite with a timestamp or NULL, then restart.`
        );
      }
    });
    // Canonical UTC text preserves offsets when schema sync casts to a timezone-less datetime.
    for (const { id, value } of updates) {
      await knex(table)
        .where({ id })
        .update({ [column]: value });
    }
  },
};

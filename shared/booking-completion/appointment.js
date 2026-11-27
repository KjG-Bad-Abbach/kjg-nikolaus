function isAppointmentTimestamp(value) {
  if (typeof value !== 'string') return false;
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-](\d{2}):(\d{2}))$/.exec(
      value,
    );
  if (!match || !Number.isFinite(Date.parse(value))) return false;
  const [, year, month, day, hour, minute, second, , offsetHour, offsetMinute] = match;
  const calendar = new Date(`${year}-${month}-${day}T00:00:00.000Z`);
  return (
    calendar.getUTCFullYear() === Number(year) &&
    calendar.getUTCMonth() + 1 === Number(month) &&
    calendar.getUTCDate() === Number(day) &&
    Number(hour) < 24 &&
    Number(minute) < 60 &&
    Number(second) < 60 &&
    (!offsetHour || (Number(offsetHour) < 24 && Number(offsetMinute) < 60))
  );
}

function normalizeAppointmentTimestamp(value) {
  if (value === null) return null;
  if (!isAppointmentTimestamp(value)) {
    throw new TypeError(
      'Provide an appointment timestamp with an explicit UTC offset or null to clear it.',
    );
  }
  return new Date(value).toISOString();
}

function formatAppointmentTimestamp(value, timeZone) {
  const timestamp = normalizeAppointmentTimestamp(value);
  if (timestamp === null) return '';
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('de-DE', {
      timeZone,
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(timestamp))
      .map(({ type, value: part }) => [type, part]),
  );
  return `${parts.weekday} ${parts.day}.${parts.month}.${parts.year} um ${parts.hour}:${parts.minute} Uhr`;
}

exports.isAppointmentTimestamp = isAppointmentTimestamp;
exports.normalizeAppointmentTimestamp = normalizeAppointmentTimestamp;
exports.formatAppointmentTimestamp = formatAppointmentTimestamp;

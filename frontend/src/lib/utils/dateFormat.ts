/**
 * Date formatting utilities
 * German locale date/time formatting with timezone awareness
 */

const currentYear = new Date().getFullYear();

/**
 * Format date as "Fr 5.12." or "Fr 5.12.2025" if not current year
 * Example: "Fr 5.12." or "Sa 31.12.2025"
 */
export function formatDate(date: Date): string {
  const day = date.toLocaleDateString('de-DE', {
    weekday: 'short',
  });
  const dateNum = date.getDate();
  const month = date.getMonth() + 1;
  const year = date.getFullYear() !== currentYear ? `${date.getFullYear()}` : '';
  return `${day} ${dateNum}.${month}.${year}`;
}

/**
 * Format time as "19:30"
 * Example: "19:30"
 */
export function formatTime(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/**
 * Format date and time as "Fr 5.12. 19:30 Uhr"
 * Example: "Fr 5.12. 19:30 Uhr"
 */
export function formatDateTime(date: Date | null): string {
  if (date === null) return 'noch nicht festgelegt';
  return `${formatDate(date)} ${formatTime(date)} Uhr`;
}

/**
 * Format date/time range as "Fr 5.12. 19:30 - 20:30 Uhr"
 * If dates differ, includes end date: "Fr 5.12. 19:30 - Sa 6.12. 20:30 Uhr"
 * Example: "Fr 5.12. 19:30 - 20:30 Uhr"
 */
export function formatDateTimeRange(start: Date, end: Date): string {
  const startStr = `${formatDate(start)} ${formatTime(start)}`;
  const endStr = formatTime(end);

  const endDateStr =
    start.getDate() !== end.getDate() ||
    start.getMonth() !== end.getMonth() ||
    start.getFullYear() !== end.getFullYear()
      ? `${formatDate(end)} `
      : '';

  return `${startStr} - ${endDateStr}${endStr} Uhr`;
}

/**
 * Format date for time slot grouping
 * Example: "Fr 5.12."
 */
export function formatTimeSlotGroup(date: Date): string {
  return formatDate(date);
}

export function formatAdminCalendarDate(date: string): string {
  const [year, month, day] = date.split('-');
  return `${day}.${month}.${year}`;
}

function adminDateTimeParts(
  timestamp: string | number,
  timeZone: string,
): { date: string; time: string } | null {
  const instant = new Date(timestamp);
  if (!Number.isFinite(instant.getTime())) return null;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('de-DE', {
      timeZone,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(instant)
      .map(({ type, value }) => [type, value]),
  );
  return {
    date: `${parts.day}.${parts.month}.${parts.year}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}

export function formatAdminDate(timestamp: string, timeZone: string): string {
  return adminDateTimeParts(timestamp, timeZone)?.date ?? 'Datum nicht verfügbar';
}

export function formatAdminDateTime(timestamp: string | number, timeZone: string): string {
  const parts = adminDateTimeParts(timestamp, timeZone);
  return parts ? `${parts.date} ${parts.time} Uhr` : 'Zeit nicht verfügbar';
}

export function formatAdminDateTimeRange(
  start: string | number,
  end: string | number,
  timeZone: string,
): string {
  const from = adminDateTimeParts(start, timeZone);
  const to = adminDateTimeParts(end, timeZone);
  if (!from || !to) return 'Zeit nicht verfügbar';
  const endDate = from.date === to.date ? '' : `${to.date} `;
  return `${from.date} ${from.time} - ${endDate}${to.time} Uhr`;
}

import { formatTimeSlotGroup } from './dateFormat';

export function withDocumentIdentity<T extends { documentId: string }>(
  value: T,
): Omit<T, 'id'> & { id: string } {
  return { ...value, id: value.documentId };
}

export function compareTimeSlotStarts(a: { start: string }, b: { start: string }): number {
  return Date.parse(a.start) - Date.parse(b.start);
}

export function groupTimeSlotsByDay<T extends { start: string }>(slots: T[]): Record<string, T[]> {
  const groups: Record<string, T[]> = {};
  for (const slot of slots) {
    const dateKey = formatTimeSlotGroup(new Date(slot.start));
    if (!groups[dateKey]) groups[dateKey] = [];
    groups[dateKey].push(slot);
  }
  return groups;
}

export function isTimeSlotFull(slot: { available_reservations?: number }): boolean {
  return slot.available_reservations! <= 0;
}

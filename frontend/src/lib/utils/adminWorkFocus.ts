import type { AdminBusinessConfig } from '$lib/server/adminBookingReads';
import type { AdminBooking } from '$lib/types/admin';
import {
  canAdminAssignSlots,
  isReadyForConfirmation,
} from '$lib/stores/derivedBookingStores.svelte';
import {
  getBookingCompletionCounts,
  getDeadlineState,
  type CompletionCounts,
} from './adminOverview';

interface WorkHint {
  tone: 'neutral' | 'complete' | 'recommended' | 'warning';
  messages: string[];
}

interface AdminWorkFocus {
  bookings: WorkHint;
  assignment: WorkHint;
  email: WorkHint;
}

interface WorkData {
  bookings: AdminBooking[];
  bookingsError: string | null;
  config: AdminBusinessConfig | null;
}

function bookingCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'Buchung' : 'Buchungen'}`;
}

function bookingHint(
  counts: { planning: CompletionCounts; final: CompletionCounts },
  config: AdminBusinessConfig,
  timestamp_ms: number | undefined,
): WorkHint {
  const planningMissing = counts.planning.partial + counts.planning.empty;
  const finalMissing = counts.final.partial + counts.final.empty;
  if (finalMissing === 0) return { tone: 'complete', messages: ['Angaben vollständig'] };

  const planningState = getDeadlineState(config.route_planning_deadline, timestamp_ms);
  const finalState = getDeadlineState(config.final_deadline, timestamp_ms);
  const messages: string[] = [];
  if (planningMissing > 0) {
    if (planningState === 'elapsed') {
      messages.push(
        `${bookingCountLabel(planningMissing)}: Adresse oder Zeitfenster fehlen nach der Routenplanungsfrist. Angaben nachfassen.`,
      );
    } else if (planningState === 'upcoming') {
      messages.push(
        `${bookingCountLabel(planningMissing)}: Adresse oder Zeitfenster noch ausstehend.`,
      );
    } else {
      messages.push(
        `Routenplanungsfrist nicht verfügbar; ${bookingCountLabel(planningMissing)} mit fehlenden Planungsangaben.`,
      );
    }
  }
  if (finalState === 'elapsed') {
    messages.push(
      `${bookingCountLabel(finalMissing)} mit unvollständigen Angaben nach der endgültigen Änderungsfrist. Fehlende Angaben nachfassen.`,
    );
  } else if (finalState === 'upcoming') {
    messages.push(
      `${bookingCountLabel(finalMissing)} mit unvollständigen Angaben. Weitere Familienangaben können bis zur endgültigen Änderungsfrist ergänzt werden.`,
    );
  } else {
    messages.push(
      `Endgültige Änderungsfrist nicht verfügbar; ${bookingCountLabel(finalMissing)} mit unvollständigen Angaben.`,
    );
  }
  return {
    tone:
      (planningMissing > 0 && planningState === 'elapsed') || finalState === 'elapsed'
        ? 'warning'
        : 'neutral',
    messages,
  };
}

function assignmentHint(
  bookings: AdminBooking[],
  config: AdminBusinessConfig,
  timestamp_ms: number | undefined,
): WorkHint {
  if (getDeadlineState(config.route_planning_deadline, timestamp_ms) === 'unavailable') {
    return { tone: 'neutral', messages: ['Freigabe der Zuweisung nicht verfügbar. Frist prüfen.'] };
  }
  if (!canAdminAssignSlots(config.route_planning_deadline, timestamp_ms)) {
    return {
      tone: 'neutral',
      messages: ['Zuweisung ist erst nach der Routenplanungsfrist freigegeben.'],
    };
  }
  const unassigned = bookings.filter(
    (booking) => booking.confirmation?.assigned_time_slot == null,
  ).length;
  return unassigned > 0
    ? {
        tone: 'recommended',
        messages: [`Zeitslots zuweisen: ${bookingCountLabel(unassigned)} ohne Zuweisung.`],
      }
    : { tone: 'complete', messages: ['Alle Zeitslots zugewiesen'] };
}

function emailHint(bookings: AdminBooking[]): WorkHint {
  const ready = bookings.filter(isReadyForConfirmation).length;
  if (ready > 0) {
    return {
      tone: 'recommended',
      messages: [`${bookingCountLabel(ready)} mit Zeitslot: Bestätigungen versenden.`],
    };
  }
  return bookings.every((booking) => booking.confirmation?.confirmation_sent === true)
    ? { tone: 'complete', messages: ['Alle Bestätigungen versendet'] }
    : {
        tone: 'neutral',
        messages: ['Bestätigungen nach der Zeitslot-Zuweisung versenden.'],
      };
}

export function getAdminWorkFocus(
  data: WorkData,
  timestamp_ms: number | undefined,
): AdminWorkFocus {
  if (data.bookingsError || !data.config || data.bookings.length === 0) {
    const hint: WorkHint = {
      tone: 'neutral',
      messages: [
        data.bookingsError || !data.config
          ? 'Arbeitsstand nicht verfügbar. Daten neu laden.'
          : 'Keine Buchungen vorhanden.',
      ],
    };
    return { bookings: hint, assignment: hint, email: hint };
  }
  return {
    bookings: bookingHint(
      getBookingCompletionCounts(data.bookings, data.config.max_time_slots),
      data.config,
      timestamp_ms,
    ),
    assignment: assignmentHint(data.bookings, data.config, timestamp_ms),
    email: emailHint(data.bookings),
  };
}

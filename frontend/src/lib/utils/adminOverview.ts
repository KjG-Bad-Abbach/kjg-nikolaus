import type { AdminBooking } from '$lib/types/admin';
import { getBookingStatus } from '$lib/stores/derivedBookingStores.svelte';
import { isAppointmentTimestamp } from '@kjg/booking-completion/appointment';
import { getPlanningAppointment, hasPlannedVisit } from './bookingPlanning';
import {
  areChildrenAnyFilled,
  areChildrenComplete,
  areTimeSlotsAnyFilled,
  areTimeSlotsComplete,
  calculateStepCompletionStatus,
  isContactAnyFilled,
  isContactComplete,
  isStreetAddressAnyFilled,
  isStreetAddressComplete,
} from './stepNavigation';
import { isFilled, trim } from './string';

export interface CompletionCounts {
  complete: number;
  partial: number;
  empty: number;
}

export const COMPLETION_CHOICES = ['empty', 'partial', 'complete'] as const;
export const GIFT_CHOICES = ['empty', 'filled'] as const;
export const ASSIGNMENT_CHOICES = ['unassigned', 'assigned'] as const;
export const DELIVERY_CHOICES = ['notSent', 'sent'] as const;
export const EMAIL_DELIVERY_CHOICES = ['ready', 'teamless', 'unassigned', 'sent'] as const;
export const DELIVERY_LABELS = {
  notSent: 'Nicht versendet',
  ready: 'Termin und Team zugewiesen',
  teamless: 'Termin ohne Team',
  unassigned: 'Nicht zugewiesen',
  sent: 'Versendet',
} satisfies Record<Delivery | EmailDelivery, string>;
export const HINT_PRESENCE_CHOICES = ['withoutHint', 'withHint'] as const;

export type Completion = (typeof COMPLETION_CHOICES)[number];
type Gift = (typeof GIFT_CHOICES)[number];
type Assignment = (typeof ASSIGNMENT_CHOICES)[number];
type Delivery = (typeof DELIVERY_CHOICES)[number];
export type EmailDelivery = (typeof EMAIL_DELIVERY_CHOICES)[number];
type HintPresence = (typeof HINT_PRESENCE_CHOICES)[number];
export type BookingFilterChoice =
  Completion | Gift | Assignment | Delivery | EmailDelivery | HintPresence;

export function getEmailDelivery(booking: AdminBooking): EmailDelivery {
  if (booking.confirmation?.confirmation_sent === true) return 'sent';
  if (!isAppointmentTimestamp(getPlanningAppointment(booking))) return 'unassigned';
  return hasPlannedVisit(booking) ? 'ready' : 'teamless';
}

export interface BookingSearches {
  name: string;
  email: string;
  hint: string;
}

export interface BookingFilters extends BookingSearches {
  address: Completion[];
  timeSlots: Completion[];
  contact: Completion[];
  gift: Gift[];
  children: Completion[];
  planning: Completion[];
  details: Completion[];
  assignment: Assignment[];
  delivery: Delivery[];
  hintPresence: HintPresence[];
}

function createHintFilters(): Pick<BookingFilters, 'hint' | 'hintPresence'> {
  return { hint: '', hintPresence: [...HINT_PRESENCE_CHOICES] };
}

export function createBookingFilters(): BookingFilters {
  return {
    name: '',
    email: '',
    address: [...COMPLETION_CHOICES],
    timeSlots: [...COMPLETION_CHOICES],
    contact: [...COMPLETION_CHOICES],
    gift: [...GIFT_CHOICES],
    children: [...COMPLETION_CHOICES],
    planning: [...COMPLETION_CHOICES],
    details: [...COMPLETION_CHOICES],
    assignment: [...ASSIGNMENT_CHOICES],
    delivery: [...DELIVERY_CHOICES],
    ...createHintFilters(),
  };
}

function isBookingFilterRecord(value: object): value is BookingFilters {
  const record = value as Record<string, unknown>;
  const defaults = Object.entries(createBookingFilters());
  return (
    Object.keys(record).length === defaults.length &&
    defaults.every(([key, defaultValue]: [string, string | readonly string[]]) => {
      if (!Object.hasOwn(record, key)) return false;
      const field = record[key];
      if (typeof defaultValue === 'string') return typeof field === 'string';
      return (
        Array.isArray(field) &&
        new Set(field).size === field.length &&
        field.every(
          (choice: unknown) => typeof choice === 'string' && defaultValue.includes(choice),
        )
      );
    })
  );
}

export function parseStoredBookingFilters(raw: string | null): BookingFilters | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    // Only the pre-hint shape is migrated; partially missing or malformed current records stay invalid.
    const record =
      !Object.hasOwn(value, 'hint') && !Object.hasOwn(value, 'hintPresence')
        ? { ...value, ...createHintFilters() }
        : value;
    return isBookingFilterRecord(record) ? record : null;
  } catch {
    return null;
  }
}

const SORT_COLUMNS = [
  'address',
  'timeSlots',
  'name',
  'email',
  'contact',
  'gift',
  'children',
  'status',
  'assignment',
  'delivery',
  'hint',
] as const;

export type BookingSortColumn = (typeof SORT_COLUMNS)[number];
type BookingSortRule = Readonly<{ column: BookingSortColumn; direction: 'asc' | 'desc' }>;
export type BookingSortOrder = readonly [BookingSortRule, ...BookingSortRule[]];

export function createBookingSortOrder(): BookingSortOrder {
  return [{ column: 'name', direction: 'asc' }];
}

function isBookingSortRule(value: unknown): value is BookingSortRule {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.keys(value).length === 2 &&
    'column' in value &&
    'direction' in value &&
    SORT_COLUMNS.some((column) => column === value.column) &&
    (value.direction === 'asc' || value.direction === 'desc')
  );
}

export function parseStoredBookingSortOrder(raw: string | null): BookingSortOrder | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value) || !value.every(isBookingSortRule)) return null;
    const [primary, ...ties] = value;
    const uniqueColumns = new Set(value.map(({ column }) => column));
    return primary && uniqueColumns.size === value.length ? [primary, ...ties] : null;
  } catch {
    return null;
  }
}

function completion(anyFilled: boolean, allFilled: boolean): Completion {
  return !anyFilled ? 'empty' : allFilled ? 'complete' : 'partial';
}

function combineCompletion(states: Completion[]): Completion {
  return completion(
    states.some((state) => state !== 'empty'),
    states.every((state) => state === 'complete'),
  );
}

function getPlanningColumns(
  booking: AdminBooking,
  maxTimeSlots: number,
): { address: Completion; timeSlots: Completion } {
  return {
    address: completion(
      isStreetAddressAnyFilled(booking.location),
      isStreetAddressComplete(booking.location),
    ),
    timeSlots: completion(
      areTimeSlotsAnyFilled(booking.time_slots),
      areTimeSlotsComplete(booking.time_slots, maxTimeSlots),
    ),
  };
}

function getPlanningCompletion({
  address,
  timeSlots,
}: ReturnType<typeof getPlanningColumns>): Completion {
  return combineCompletion([address, timeSlots]);
}

interface BookingColumns extends ReturnType<typeof getPlanningColumns> {
  contact: Completion;
  gift: Gift;
  children: Completion;
  planning: Completion;
  details: Completion;
  assignment: Assignment;
  delivery: Delivery;
  hint: string;
}

export function getBookingColumns(booking: AdminBooking, maxTimeSlots: number): BookingColumns {
  const planningColumns = getPlanningColumns(booking, maxTimeSlots);
  const contact = completion(
    isContactAnyFilled(booking.contact_person),
    isContactComplete(booking.contact_person),
  );
  const gift = isFilled(booking.present_location) ? 'filled' : 'empty';
  const children = completion(
    areChildrenAnyFilled(booking.children, booking.additional_notes),
    areChildrenComplete(booking.children),
  );
  const hint = booking.confirmation?.additional_hint_text;
  return {
    ...planningColumns,
    contact,
    gift,
    children,
    planning: getPlanningCompletion(planningColumns),
    details: combineCompletion([contact, gift === 'filled' ? 'complete' : 'empty', children]),
    assignment: hasPlannedVisit(booking) ? 'assigned' : 'unassigned',
    delivery: booking.confirmation?.confirmation_sent ? 'sent' : 'notSent',
    hint: hint != null && isFilled(hint) ? hint : '',
  };
}

export function restrictedChoiceCount(
  selection: readonly string[],
  choices: readonly string[],
): number {
  return selection.length === choices.length ? 0 : selection.length;
}

function matchesChoice<T extends string>(
  value: T,
  selection: readonly T[],
  choices: readonly T[],
): boolean {
  return restrictedChoiceCount(selection, choices) === 0 || selection.includes(value);
}

export function getOverviewBookingName(booking: AdminBooking): string {
  const { first_name, last_name } = booking.contact_person ?? {};
  return `${first_name ?? ''} ${last_name ?? ''}`.replace(/[ \t\r\n]+/g, ' ').replace(/^ | $/g, '');
}

export function normalizeBookingSearch(query: string): string {
  return trim(query).toLowerCase();
}

export function flattenHintLineBreaks(hint: string): string {
  return hint.replace(/\r\n|[\n\r\u2028\u2029]/g, ' ');
}

export function normalizeHintSearch(hint: string): string {
  return normalizeBookingSearch(flattenHintLineBreaks(hint)).replace(/\s+/g, ' ');
}

export function matchesBookingFilters(
  booking: AdminBooking,
  columns: BookingColumns,
  filters: BookingFilters,
  searches: BookingSearches,
  emailDelivery?: readonly EmailDelivery[],
): boolean {
  return (
    getOverviewBookingName(booking).toLowerCase().includes(searches.name) &&
    (booking.contact_person?.email ?? '').toLowerCase().includes(searches.email) &&
    (!searches.hint || normalizeHintSearch(columns.hint).includes(searches.hint)) &&
    matchesChoice(columns.address, filters.address, COMPLETION_CHOICES) &&
    matchesChoice(columns.timeSlots, filters.timeSlots, COMPLETION_CHOICES) &&
    matchesChoice(columns.contact, filters.contact, COMPLETION_CHOICES) &&
    matchesChoice(columns.gift, filters.gift, GIFT_CHOICES) &&
    matchesChoice(columns.children, filters.children, COMPLETION_CHOICES) &&
    matchesChoice(columns.planning, filters.planning, COMPLETION_CHOICES) &&
    matchesChoice(columns.details, filters.details, COMPLETION_CHOICES) &&
    matchesChoice(
      emailDelivery ? (hasPlannedVisit(booking) ? 'assigned' : 'unassigned') : columns.assignment,
      filters.assignment,
      ASSIGNMENT_CHOICES,
    ) &&
    (emailDelivery
      ? matchesChoice(getEmailDelivery(booking), emailDelivery, EMAIL_DELIVERY_CHOICES)
      : matchesChoice(columns.delivery, filters.delivery, DELIVERY_CHOICES)) &&
    matchesChoice(
      columns.hint ? 'withHint' : 'withoutHint',
      filters.hintPresence,
      HINT_PRESENCE_CHOICES,
    )
  );
}

export function getBookingCompletionCounts(
  bookings: AdminBooking[],
  maxTimeSlots: number,
): { planning: CompletionCounts; final: CompletionCounts } {
  const planning: CompletionCounts = { complete: 0, partial: 0, empty: 0 };
  const final: CompletionCounts = { complete: 0, partial: 0, empty: 0 };
  for (const booking of bookings) {
    const status = getBookingStatus(booking, maxTimeSlots);
    const finalAnyFilled = calculateStepCompletionStatus(booking, maxTimeSlots)
      .slice(0, 4)
      .some((step) => step.anyFilled);
    // Keep the legacy deadline count when zero preferences are required.
    const planningCompletion =
      maxTimeSlots === 0 && status.isRoutePlanningFilled
        ? 'complete'
        : getPlanningCompletion(getPlanningColumns(booking, maxTimeSlots));
    planning[planningCompletion]++;
    final[status.isEverythingFilled ? 'complete' : finalAnyFilled ? 'partial' : 'empty']++;
  }
  return { planning, final };
}

export function getDeadlineState(
  deadline: string | null | undefined,
  timestamp_ms: number | undefined,
): 'upcoming' | 'elapsed' | 'unavailable' {
  if (!deadline || timestamp_ms === undefined || !Number.isFinite(timestamp_ms)) {
    return 'unavailable';
  }
  const deadline_ms = Date.parse(deadline);
  if (!Number.isFinite(deadline_ms)) return 'unavailable';
  return timestamp_ms >= deadline_ms ? 'elapsed' : 'upcoming';
}

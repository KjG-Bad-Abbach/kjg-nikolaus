import type { RequestEvent } from '@sveltejs/kit';
import { hasMissingConfirmationTemplates } from '@kjg/booking-completion/email';
import { isCalendarDate } from '@kjg/booking-completion/appointment';
import { normalizePublicHttpUrl } from '@kjg/booking-completion/booking-link';
import { getServerApiConfig } from '$lib/server/config';
import { adminRequestOptions, requireAdmin } from '$lib/server/adminAuth';
import type {
  AdminBooking,
  DailyTeam,
  InventoryTimeSlot,
  PlanningTimeSlot,
  TimeSlot,
} from '$lib/types/admin';
import { compareTimeSlotStarts, withDocumentIdentity } from '$lib/utils/bookingInventory';
import { collectPages } from '$lib/utils/pagination';
import { JsonReadLimit, readBoundedJson } from '$lib/utils/readBoundedJson';
import { requirePositiveTimeSlotDuration } from '$lib/utils/timeSlotDuration';

interface AdminReadContext {
  fetch: RequestEvent['fetch'];
  internalApiBaseUrl: string;
  options: RequestInit;
}

interface CollectionPage<T> {
  data: T[];
  meta: { pagination: { pageSize: number; pageCount: number; total: number } };
}

export interface AdminBusinessConfig {
  time_zone: string;
  max_time_slots: number;
  registration_start?: string | null;
  route_planning_deadline: string | null;
  final_deadline: string | null;
  external_frontend_url: string | null;
  usesDefaultTemplates: boolean;
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid admin response');
  }
  return value as Record<string, unknown>;
}

function documentRecord(
  value: unknown,
): Record<string, unknown> & { id: string; documentId: string } {
  const entity = record(value);
  if (typeof entity.documentId !== 'string' || !entity.documentId.trim()) {
    throw new Error('Missing document identity');
  }
  return withDocumentIdentity({ ...entity, documentId: entity.documentId });
}

function validDate(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function normalizeSlot(value: unknown): TimeSlot & { id: string } {
  const slot = documentRecord(value);
  if (!validDate(slot.start) || !validDate(slot.end)) throw new Error('Invalid time slot');
  requirePositiveTimeSlotDuration(slot.start, slot.end);
  return { ...slot, start: slot.start, end: slot.end };
}

export function normalizeTeam(value: unknown): DailyTeam {
  const team = documentRecord(value);
  if (typeof team.name !== 'string' || !team.name.trim() || !isCalendarDate(team.date)) {
    throw new Error('Invalid daily team');
  }
  return { documentId: team.documentId, name: team.name.trim(), date: team.date };
}

function normalizePlanningSlot(value: unknown): PlanningTimeSlot {
  const slot = normalizeSlot(value);
  const capacity = slot.max_bookings;
  if (typeof capacity !== 'number' || !Number.isInteger(capacity) || capacity < 1) {
    throw new Error('Invalid time slot capacity');
  }
  return { ...slot, max_bookings: capacity };
}

function normalizeInventorySlot(slot: TimeSlot): InventoryTimeSlot {
  const availableReservations = record(slot).available_reservations;
  if (typeof availableReservations !== 'number' || !Number.isInteger(availableReservations)) {
    throw new Error('Invalid time slot availability');
  }
  return {
    ...slot,
    available_reservations: availableReservations,
  };
}

function textFields(value: unknown, fields: string[]): void {
  const component = record(value);
  if (fields.some((field) => component[field] != null && typeof component[field] !== 'string')) {
    throw new Error('Invalid booking fields');
  }
}

function normalizeBooking(value: unknown): AdminBooking {
  const booking = documentRecord(value);
  textFields(booking.contact_person, ['first_name', 'last_name', 'email', 'phone_number']);
  if (booking.location !== null)
    textFields(booking.location, ['street', 'house_number', 'zip_code', 'place']);
  textFields(booking, ['present_location']);
  if (!Array.isArray(booking.children) || !Array.isArray(booking.time_slots)) {
    throw new Error('Missing booking relations');
  }
  booking.children.forEach((child) =>
    textFields(child, ['name', 'identification_trait', 'speech']),
  );
  let confirmation = booking.confirmation;
  if (confirmation !== null) {
    const populated = documentRecord(confirmation);
    if (typeof populated.confirmation_sent !== 'boolean') throw new Error('Invalid confirmation');
    confirmation = {
      ...populated,
      assigned_visit_duration_ms: readVisitDuration_ms(populated.assigned_visit_duration_ms),
      assigned_time_slot:
        populated.assigned_time_slot === null ? null : normalizeSlot(populated.assigned_time_slot),
      assigned_team:
        populated.assigned_team === null ? null : normalizeTeam(populated.assigned_team),
    };
  }
  return {
    ...booking,
    time_slots: booking.time_slots.map(normalizeSlot),
    confirmation,
  } as unknown as AdminBooking;
}

export function readVisitDuration_ms(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error('Invalid direct visit duration');
  }
  return value;
}

function collectionPage<T>(
  value: unknown,
  page: number,
  normalize: (value: unknown) => T,
): CollectionPage<T> {
  const response = record(value);
  const pagination = record(record(response.meta).pagination);
  const { pageSize, pageCount, total } = pagination;
  if (
    !Array.isArray(response.data) ||
    pagination.page !== page ||
    typeof pageSize !== 'number' ||
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    typeof pageCount !== 'number' ||
    !Number.isInteger(pageCount) ||
    pageCount < 0 ||
    typeof total !== 'number' ||
    !Number.isInteger(total) ||
    total < 0 ||
    pageCount !== Math.ceil(total / pageSize)
  )
    throw new Error('Invalid admin pagination');
  return {
    data: response.data.map(normalize),
    meta: { pagination: { pageSize, pageCount, total } },
  };
}

async function readCollection<T extends { documentId: string }>(
  context: AdminReadContext,
  path: string,
  query: URLSearchParams,
  normalize: (value: unknown) => T,
  historyBudget?: { remaining_bytes: number; signal: AbortSignal },
): Promise<T[]> {
  const readPage = async (page: number, pageSize: number): Promise<CollectionPage<T>> => {
    query.set('pagination[page]', String(page));
    query.set('pagination[pageSize]', String(pageSize));
    const response = await context.fetch(
      `${context.internalApiBaseUrl}/api/${path}?${query}`,
      historyBudget ? { ...context.options, signal: historyBudget.signal } : context.options,
    );
    if (!response.ok) throw new Error('Failed to load admin collection');
    const body = historyBudget
      ? await readBoundedJson(
          response.body,
          historyBudget.remaining_bytes,
          historyBudget.signal,
          (bytes) => {
            historyBudget.remaining_bytes -= bytes;
          },
        )
      : await response.json();
    return collectionPage(body, page, normalize);
  };
  const first = await readPage(1, 100);
  if (historyBudget && first.meta.pagination.total > 2_000) throw new JsonReadLimit();
  const entries = await collectPages(first, async (page, pageSize) => {
    const next = await readPage(page, pageSize);
    const pagination = next.meta.pagination;
    const expected = first.meta.pagination;
    if (
      pagination.pageSize !== expected.pageSize ||
      pagination.pageCount !== expected.pageCount ||
      pagination.total !== expected.total
    )
      throw new Error('Admin pagination changed');
    return next;
  });
  if (
    entries.length !== first.meta.pagination.total ||
    new Set(entries.map((entry) => entry.documentId)).size !== entries.length
  ) {
    throw new Error('Incomplete admin collection');
  }
  return entries;
}

function bookingConfig(config: Record<string, unknown>): AdminBusinessConfig {
  const maxTimeSlots = config.max_time_slots;
  if (typeof maxTimeSlots !== 'number' || !Number.isInteger(maxTimeSlots) || maxTimeSlots < 1) {
    throw new Error('Invalid admin configuration');
  }
  if (typeof config.time_zone !== 'string' || !config.time_zone.trim()) {
    throw new Error('Die konfigurierte E-Mail-Zeitzone fehlt. Bitte prüfe die Konfiguration.');
  }
  return {
    time_zone: config.time_zone,
    max_time_slots: maxTimeSlots,
    registration_start: validDate(config.registration_start) ? config.registration_start : null,
    route_planning_deadline: validDate(config.route_planning_deadline)
      ? config.route_planning_deadline
      : null,
    final_deadline: validDate(config.final_deadline) ? config.final_deadline : null,
    external_frontend_url: normalizePublicHttpUrl(config.external_frontend_url),
    usesDefaultTemplates: hasMissingConfirmationTemplates(config),
  };
}

function renameOnlyName(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const { assigned_team_name: name } = value as Record<string, unknown>;
  if (Object.keys(value).length === 1 && typeof name === 'string') return name;
}

type HistoryBooking = Omit<AdminBooking, 'confirmation'> & {
  confirmation?: AdminBooking['confirmation'] | null;
};

export async function readBookingHistory(
  context: AdminReadContext,
  scope: { bookingId: string; signal: AbortSignal } | null,
) {
  const query = new URLSearchParams({
    'fields[0]': 'state',
    'fields[1]': 'timestamp',
    'fields[2]': 'change',
    'sort[0]': 'timestamp:asc',
    'sort[1]': 'id:asc',
  });
  const normalize = (value: unknown) => {
    const entry = documentRecord(value);
    if (!validDate(entry.timestamp)) throw new Error('Invalid booking history timestamp');
    const state = record(typeof entry.state === 'string' ? JSON.parse(entry.state) : entry.state);
    if (typeof state.documentId !== 'string') throw new Error('Missing booking identity');
    const change = typeof entry.change === 'string' ? JSON.parse(entry.change) : entry.change;
    const oldName = renameOnlyName(change?.before);
    const newName = renameOnlyName(change?.after);
    return {
      documentId: entry.documentId,
      at: new Date(entry.timestamp).toISOString(),
      state: state as unknown as HistoryBooking,
      assignment: change?.after?.assigned_time_slot as string | null | undefined,
      ...(change?.operation === 'delete' ? { deleted: true as const } : {}),
      renameOnly:
        change?.kind === 'team-rename' ||
        (oldName !== undefined &&
          newName !== undefined &&
          oldName !== newName &&
          Number.isInteger(change.actor?.id) &&
          Object.keys(change).length === 3),
    };
  };
  if (scope) query.set('filters[booking][documentId][$eq]', scope.bookingId);
  const entries = await readCollection(
    context,
    'booking-histories',
    query,
    normalize,
    scope ? { remaining_bytes: 32 * 1024 * 1024, signal: scope.signal } : undefined,
  );
  if (scope && entries.some(({ state }) => state.documentId !== scope.bookingId))
    throw new Error('Invalid selected history');
  // An audit-only snapshot can contain older unrecorded changes; it is not a visible baseline.
  return entries.flatMap(({ renameOnly, ...version }) => (renameOnly ? [] : [version]));
}

export async function createAdminReadContext(
  event: Pick<RequestEvent, 'cookies' | 'fetch' | 'locals'>,
): Promise<AdminReadContext> {
  const { jwt } = await requireAdmin(event);
  const config = getServerApiConfig();
  return {
    fetch: event.fetch,
    internalApiBaseUrl: config.internalApiBaseUrl,
    options: adminRequestOptions(jwt),
  };
}

export async function readAdminBookings(
  context: AdminReadContext,
  bookingId: string | null,
): Promise<AdminBooking[]> {
  // Fetch bookings with full population of relations
  const query = new URLSearchParams({
    'populate[contact_person]': 'true',
    'populate[location]': 'true',
    'populate[children]': 'true',
    'populate[time_slots]': 'true',
    'populate[confirmation][populate][assigned_time_slot]': 'true',
    'populate[confirmation][populate][assigned_team]': 'true',
    sort: 'documentId:asc',
  });
  if (bookingId !== null) query.set('filters[documentId][$eq]', bookingId);
  return readCollection(context, 'bookings', query, normalizeBooking);
}

export async function readAdminConfig(context: AdminReadContext): Promise<AdminBusinessConfig> {
  // Fetch only the Config fields used by the booking admin portal.
  const response = await context.fetch(
    `${context.internalApiBaseUrl}/api/config?fields[0]=max_time_slots&fields[1]=route_planning_deadline&fields[2]=final_deadline&fields[3]=confirmation_email_subject_template&fields[4]=confirmation_email_body_template&fields[5]=time_zone&fields[6]=registration_start`,
    context.options,
  );
  if (!response.ok) throw new Error('Failed to load configuration');
  const configData = record(record(await response.json()).data);
  return bookingConfig(configData);
}

export async function readAdminTimeSlots(context: AdminReadContext): Promise<PlanningTimeSlot[]> {
  const slots = await readCollection(
    context,
    'time-slots',
    new URLSearchParams({ sort: 'documentId:asc' }),
    normalizePlanningSlot,
  );
  return slots.sort(compareTimeSlotStarts);
}

export async function readAdminTeams(context: AdminReadContext): Promise<DailyTeam[]> {
  return readCollection(
    context,
    'teams',
    new URLSearchParams({ sort: 'documentId:asc' }),
    normalizeTeam,
  );
}

export async function readAdminTimeSlotInventory(
  context: AdminReadContext,
): Promise<InventoryTimeSlot[]> {
  return (await readAdminTimeSlots(context)).map(normalizeInventorySlot);
}

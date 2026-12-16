import { cdp, page, userEvent, type Locator } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { flushSync } from 'svelte';
import { beforeNavigate } from '$app/navigation';
import type { BeforeNavigate } from '@sveltejs/kit';
import type { PageData } from './$types';
import AssignmentPage from './+page.svelte';
import LayoutEditorHarness from '../__mocks__/LayoutEditorHarness.svelte';
import type { ContactPerson, DailyTeam, TimeSlot } from '$lib/types/admin';
import type { SavedAssignment } from '$lib/stores/emailSelectionStore.svelte';
import TimeSlotGrid from '$lib/components/admin/TimeSlotGrid.svelte';
import { formatPlanningSlot } from '$lib/utils/bookingPlanning';
import {
  formatAdminCalendarDate,
  formatAdminDate,
  formatAdminDateTime,
  formatAdminDateTimeRange,
} from '$lib/utils/dateFormat';

vi.mock('$lib/components/admin/TimeSlotGrid.svelte', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('$lib/components/admin/TimeSlotGrid.svelte')>();
  return { ...original, default: vi.fn(original.default) };
});

vi.mock('$app/state', () => ({
  navigating: { to: null },
  page: { route: { id: '/admin/assign-slots' } },
}));

// Component tests do not run SvelteKit's client startup; retain the real action decoder.
vi.mock('../../../../node_modules/@sveltejs/kit/src/runtime/client/client.js', () => ({
  app: { decoders: {} },
  applyAction: vi.fn(),
  afterNavigate: vi.fn(),
  beforeNavigate: vi.fn(),
  disableScrollHandling: vi.fn(),
  get_navigation_intent: vi.fn(),
  goto: vi.fn(),
  invalidate: vi.fn(),
  invalidateAll: vi.fn(),
  refreshAll: vi.fn(),
  onNavigate: vi.fn(),
  preloadCode: vi.fn(),
  preloadData: vi.fn(),
  pushState: vi.fn(),
  replaceState: vi.fn(),
}));

const slot = {
  id: 'numeric-slot',
  documentId: 'slot-a',
  start: '2026-12-06T17:00:00Z',
  end: '2026-12-06T17:30:00Z',
  max_bookings: 1,
};
const secondSlot = {
  ...slot,
  documentId: 'slot-b',
  start: '2026-12-06T18:00:00Z',
  end: '2026-12-06T18:30:00Z',
};
const thirdSlot = {
  ...slot,
  documentId: 'slot-c',
  start: '2026-12-07T17:00:00Z',
  end: '2026-12-07T17:30:00Z',
};
const fourthSlot = {
  ...thirdSlot,
  documentId: 'slot-d',
  start: '2026-12-07T18:00:00Z',
  end: '2026-12-07T18:30:00Z',
};
const user = {
  id: 1,
  username: 'Administrator',
  email: 'admin@example.com',
  role: { id: 1, name: 'Administrator', type: 'admin' },
};
const requestData: PageData = {
  publicConfig: { externalApiBaseUrl: 'https://api.example.test', externalApiToken: '' },
  user,
  logoutUnconfirmed: false,
  bookings: [
    {
      id: 'numeric-booking',
      documentId: 'booking-a',
      contact_person: { first_name: 'Alex', last_name: 'Family', email: 'alex@example.com' },
      time_slots: [slot, secondSlot],
    },
  ],
  timeSlots: [slot, secondSlot],
  teams: [],
  teamsError: null,
  config: {
    time_zone: 'Europe/Berlin',
    max_time_slots: 1,
    route_planning_deadline: '2026-11-15T00:00:00Z',
    final_deadline: null,
    external_frontend_url: null,
    usesDefaultTemplates: false,
  },
  bookingsError: null,
  configError: null,
  error: null,
};
const recoveryMessage = 'Assignment could not be saved. Please retry.';
const immediateSaveDelay_ms = 0;
const browserTimeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
const routeExitWarning =
  'Nicht gespeicherte Zuweisungs- oder Teamänderungen können verloren gehen. Möchtest du diese Seite verlassen? Ausstehende Speichervorgänge können noch beginnen oder abgeschlossen werden, bevor der Seitenwechsel abgeschlossen ist.';

const compactAddress = {
  street: 'Main Street',
  house_number: '1',
  zip_code: '93077',
  place: 'Bad Abbach',
};
const alignmentTolerance_px = 1;
const assignmentViewportHeight_px = 900;

async function withAssignmentViewport(
  width_px: number,
  height_px: number,
  run: () => Promise<void>,
): Promise<void> {
  const originalViewport = { width_px: window.innerWidth, height_px: window.innerHeight };
  await page.viewport(width_px, height_px);
  try {
    expect(window.innerWidth).toBe(width_px);
    expect(window.innerHeight).toBe(height_px);
    await run();
  } finally {
    await page.viewport(originalViewport.width_px, originalViewport.height_px);
  }
}

function internalExit(): BeforeNavigate {
  return {
    type: 'goto',
    from: {
      params: {},
      route: { id: '/admin/assign-slots' },
      url: new URL('https://example.com/admin/assign-slots'),
      scroll: null,
    },
    to: {
      params: {},
      route: { id: '/admin' },
      url: new URL('https://example.com/admin'),
      scroll: null,
    },
    willUnload: false,
    complete: Promise.resolve(),
    cancel: vi.fn(),
  };
}

function followMountedLink(
  link: Locator,
  routeId: '/admin' | '/admin/send-emails',
): BeforeNavigate {
  const anchor = link.element() as HTMLAnchorElement;
  const exit = internalExit();
  const navigation: BeforeNavigate = {
    ...exit,
    type: 'link',
    event: new PointerEvent('click'),
    delta: undefined,
    to: { ...exit.to!, route: { id: routeId }, url: new URL(anchor.href) },
  };
  for (const [guard] of vi.mocked(beforeNavigate).mock.calls) guard(navigation);
  return navigation;
}

function savedAssignment(assignment: SavedAssignment): Response {
  const { assigned_time_slot: assignedSlot, assigned_team: team } = assignment;
  const durationIndex = 9 + (assignedSlot ? 3 : 0) + (team ? 3 : 0);
  return new Response(
    JSON.stringify({
      type: 'success',
      status: 200,
      data: JSON.stringify([
        { assignment: 1 },
        {
          documentId: 2,
          bookingId: 3,
          assigned_time_slot: 4,
          assigned_time_slot_overwrite: 5,
          additional_hint_text: 6,
          confirmationSent: 7,
          assigned_team: assignedSlot ? 11 : 8,
          assigned_visit_duration_ms: durationIndex,
        },
        assignment.documentId,
        assignment.bookingId,
        assignedSlot ? { documentId: 8, start: 9, end: 10 } : null,
        assignment.assigned_time_slot_overwrite,
        assignment.additional_hint_text,
        assignment.confirmationSent,
        ...(assignedSlot ? [assignedSlot.documentId, assignedSlot.start, assignedSlot.end] : []),
        team
          ? {
              documentId: assignedSlot ? 12 : 9,
              name: assignedSlot ? 13 : 10,
              date: assignedSlot ? 14 : 11,
            }
          : null,
        ...(team ? [team.documentId, team.name, team.date] : []),
        assignment.assigned_visit_duration_ms ?? null,
      ]),
    }),
  );
}

function saved(
  team: DailyTeam | null,
  timeSlotId: string | TimeSlot | null,
  bookingId = 'booking-a',
  confirmationSent = false,
  override: string | null = null,
): Response {
  const assignedSlot =
    typeof timeSlotId === 'string'
      ? [slot, secondSlot, thirdSlot, fourthSlot].find(
          (candidate) => candidate.documentId === timeSlotId,
        )
      : timeSlotId;
  return savedAssignment({
    documentId: 'confirmation-a',
    bookingId,
    assigned_time_slot: assignedSlot ?? null,
    assigned_team: team,
    assigned_time_slot_overwrite: override,
    additional_hint_text: null,
    confirmationSent,
  });
}

function failed(): Response {
  return new Response(
    JSON.stringify({
      type: 'failure',
      status: 503,
      data: JSON.stringify([{ error: 1 }, recoveryMessage]),
    }),
    { status: 503 },
  );
}

function savedTeam(name: string, documentId: string, date: string): Response {
  return new Response(
    JSON.stringify({
      type: 'success',
      status: 200,
      data: JSON.stringify([
        { team: 1 },
        { documentId: 2, name: 3, date: 4 },
        documentId,
        name,
        date,
      ]),
    }),
  );
}

function unloadPrevented(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

function expectActiveAssignmentCopies(bookingId: string): void {
  const activeRows = document.querySelectorAll('[data-booking-id].bg-blue-50');
  const copies = document.querySelectorAll(`[data-booking-id="${bookingId}"]`);
  expect(copies.length).toBeGreaterThanOrEqual(2);
  expect([...activeRows]).toEqual([...copies]);
  expect(document.querySelector('[data-testid="team-route-visit"].bg-blue-50')).toBeNull();
}

function expectAssignmentControlsLocked(): void {
  const selectors = ['[data-testid="booking-details"]', '[data-booking-id="booking-a"]'];
  for (const selector of selectors) {
    const controls = document.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
      `${selector} input, ${selector} select`,
    );
    expect(controls.length).toBeGreaterThan(0);
    for (const control of controls) expect(control.disabled).toBe(true);
  }
}

function confirmedData(): PageData {
  const data = structuredClone(requestData);
  data.bookings[0].confirmation = {
    id: 'numeric-confirmation',
    documentId: 'confirmation-a',
    assigned_time_slot: slot,
    confirmation_sent: true,
  };
  return data;
}

function setSlotCapacity(data: PageData, maxBookings: number): void {
  data.timeSlots = data.timeSlots.map((slot) => ({ ...slot, max_bookings: maxBookings }));
}

function capacityOverrideData(): PageData {
  const data = confirmedData();
  data.bookings[0].confirmation!.confirmation_sent = false;
  data.teams = [{ documentId: 'team-a', name: 'North', date: '2026-12-06' }];
  for (const firstName of ['Robin', 'Charlie', 'Other']) {
    data.bookings.push({
      ...structuredClone(requestData.bookings[0]),
      documentId: `booking-${firstName}`,
      contact_person: {
        first_name: firstName,
        last_name: 'Family',
        email: `${firstName.toLowerCase()}@example.test`,
      },
      ...(firstName === 'Other'
        ? {
            confirmation: {
              id: 'confirmation-other',
              assigned_time_slot: secondSlot,
              confirmation_sent: false,
            },
          }
        : {}),
    });
  }
  return data;
}

function teamAssignedData(sent: boolean, override: string | null): PageData {
  const data = confirmedData();
  const team = { documentId: 'team-a', name: 'North', date: '2026-12-07' };
  data.teams = [team];
  Object.assign(data.bookings[0].confirmation!, {
    assigned_team: team,
    assigned_time_slot_overwrite: override,
    confirmation_sent: sent,
  });
  return data;
}

function teamRemovalOption(select: Locator): Locator {
  return select.getByRole('option', {
    name: 'Team entfernen · Termin und Zeitslot bleiben erhalten',
    exact: true,
  });
}

async function chooseTeamRemoval(select: Locator): Promise<void> {
  const option = teamRemovalOption(select);
  await expect.element(option).toBeEnabled();
  await select.selectOptions(option);
}

function expectRowSchedulingLocked(name: string): void {
  const rows = page.getByRole('group', { name, exact: true }).all();
  expect(rows.length).toBeGreaterThan(1);
  for (const row of rows) {
    const controls = row
      .element()
      .querySelectorAll('input[type="checkbox"], input[type="time"], select');
    expect(controls).toHaveLength(3);
    for (const control of controls) expect(control).toBeDisabled();
  }
}

function assignedOnlyData(sent: boolean, preferredSlots: TimeSlot[]): PageData {
  const data = confirmedData();
  data.timeSlots = [slot, secondSlot, thirdSlot, fourthSlot];
  data.bookings[0].time_slots = preferredSlots;
  data.bookings[0].confirmation!.assigned_time_slot = thirdSlot;
  data.bookings[0].confirmation!.confirmation_sent = sent;
  return data;
}

function overlapData(mode: 'team' | 'time' | 'slot'): PageData {
  const data = confirmedData();
  const team = { documentId: 'team-a', name: 'North', date: '2026-12-06' };
  data.teams = [team];
  Object.assign(data.bookings[0].confirmation!, {
    confirmation_sent: false,
    assigned_time_slot: mode === 'slot' ? secondSlot : slot,
    assigned_team: mode === 'team' ? null : team,
    assigned_time_slot_overwrite: mode === 'time' ? '2026-12-06T16:00:00.000Z' : null,
  });
  data.bookings.push({
    ...structuredClone(data.bookings[0]),
    documentId: 'optional-conflict',
    contact_person: {
      first_name: 'Optional',
      last_name: 'Conflict',
      email: 'optional@example.test',
    },
    time_slots: [],
    confirmation: {
      id: 'confirmation-optional',
      confirmation_sent: false,
      assigned_time_slot: secondSlot,
      assigned_team: team,
      assigned_time_slot_overwrite: '2026-12-06T17:15:00.000Z',
    },
  });
  return data;
}

function localClock(timestamp: string): string {
  const date = new Date(timestamp);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function appointmentLabel(timestamp: string): string {
  return formatAdminDateTime(timestamp, browserTimeZone);
}

function slotVisitLabel(slot: TimeSlot, start: string): string {
  const duration_ms = Date.parse(slot.end) - Date.parse(slot.start);
  return formatAdminDateTimeRange(start, Date.parse(start) + duration_ms, browserTimeZone);
}

function optionalConflictLabel(start: string, end: string): string {
  const startDate = formatAdminDate(start, browserTimeZone);
  const endDate = formatAdminDate(end, browserTimeZone);
  const endPrefix = endDate === startDate ? '' : `${endDate} `;
  return `Optional Conflict: ${startDate} ${localClock(start)} - ${endPrefix}${localClock(end)} Uhr`;
}

const overlapLabel = optionalConflictLabel('2026-12-06T17:15:00.000Z', '2026-12-06T17:45:00.000Z');

function changeTime(input: HTMLInputElement, value: string, event: 'input' | 'change'): void {
  input.value = value;
  input.dispatchEvent(new Event(event, { bubbles: true }));
}

function expectAssignmentForms(forms: Record<string, string>[]): void {
  expect(
    vi.mocked(fetch).mock.calls.map(([url, options]) => {
      expect(url).toBe('?/saveAssignment');
      expect(options!.method).toBe('POST');
      expect(new Headers(options!.headers).has('Authorization')).toBe(false);
      return [...(options!.body as FormData).entries()].sort(([a], [b]) => a.localeCompare(b));
    }),
  ).toEqual(
    forms.map((fields) =>
      Object.entries({ bookingId: 'booking-a', ...fields }).sort(([a], [b]) => a.localeCompare(b)),
    ),
  );
}

async function expandBookingCopies(): Promise<void> {
  await expect.element(page.getByTestId('time-slot-cell').nth(0)).toBeVisible();
  // This is setup only; the disclosure and focus tests use native browser actions.
  for (const button of page.getByRole('button', { name: /^Aufklappen:/ }).elements()) {
    flushSync(() => (button as HTMLButtonElement).click());
  }
}

async function getSlotCell(slotId: string): Promise<ReturnType<typeof page.getByTestId>> {
  // Keep the locator independent of the cell text, which changes when a copy expands.
  const cells = page.getByTestId('time-slot-cell');
  const findCellIndex = () =>
    cells.elements().findIndex((cell) => cell.getAttribute('data-slot-id') === slotId);
  await expect.poll(findCellIndex).toBeGreaterThanOrEqual(0);
  return cells.nth(findCellIndex());
}

async function expandSlotBookingCopy(slotId: string, name: string): Promise<void> {
  const row = (await getSlotCell(slotId)).getByRole('group', { name, exact: true });
  await row.getByRole('button', { name: `Aufklappen: ${name}`, exact: true }).click();
  await expect.element(row.getByRole('checkbox')).toBeVisible();
}

async function openBookingDetails(
  name: string,
  rowIndex: number,
): Promise<ReturnType<typeof page.getByTestId>> {
  await page
    .getByRole('group', { name, exact: true })
    .nth(rowIndex)
    .getByRole('button', { name: `Details: ${name}`, exact: true })
    .click();
  const details = page.getByTestId('booking-details');
  await expect.element(details).toBeVisible();
  return details;
}

async function withBookingDetails(
  name: string,
  assertion: (details: ReturnType<typeof page.getByTestId>) => Promise<void>,
): Promise<void> {
  const details = await openBookingDetails(name, 0);
  await assertion(details);
  await details.getByRole('button', { name: 'Schließen', exact: true }).click();
}

function detailValue(details: ReturnType<typeof page.getByTestId>, label: string): Element {
  const term = Array.from(details.element().querySelectorAll('dt')).find(
    (term) => term.textContent === label,
  );
  return term!.nextElementSibling!;
}

async function expectVisibleAppointmentAndTeam(
  details: Locator,
  expectedAppointment: string,
  expectedTeam: string,
): Promise<void> {
  const appointment = details.getByTestId('effective-appointment');
  const team = detailValue(details, 'Team');
  await expect.element(appointment).toBeVisible();
  await expect.element(page.elementLocator(team)).toBeVisible();
  expect(appointment.element().textContent).toBe(expectedAppointment);
  expect(team.textContent).toBe(expectedTeam);
}

async function expectOverlapDetails(details: ReturnType<typeof page.getByTestId>): Promise<void> {
  const conflicts = details.getByTestId('booking-conflicts');
  await expect.element(conflicts).toHaveTextContent(overlapLabel);
  await expect.element(conflicts).toHaveTextContent('ursprünglichen Zeitslots');
  await expect.element(conflicts).toHaveTextContent('nicht geprüft');
  expect(details.element().scrollWidth).toBeLessThanOrEqual(window.innerWidth);
}

describe('AssignmentPage', () => {
  it.each([false, true])(
    'AssignmentPage_Details_Expect_ReadOnlySavedConfirmationHintWithEditing%s',
    async (editingAllowed) => {
      // Arrange
      const hint = `  Use the  side entrance\n ${'EntranceCode'.repeat(12)}  `;
      const booking = {
        ...requestData.bookings[0],
        confirmation: {
          id: 'confirmation',
          assigned_time_slot: slot,
          confirmation_sent: true,
          additional_hint_text: hint,
        },
      };
      const data = { ...requestData, bookings: [booking] };

      await withAssignmentViewport(375, assignmentViewportHeight_px, async () => {
        if (editingAllowed) {
          render(LayoutEditorHarness, { data, wizardProps: null, assignmentProps: { data } });
        } else {
          render(AssignmentPage, { data });
        }

        // Act
        const details = await openBookingDetails('Alex Family', 0);

        // Assert
        await expect
          .element(details.getByText('Bestätigungshinweis', { exact: true }))
          .toBeVisible();
        const value = detailValue(details, 'Bestätigungshinweis');
        const row = page.elementLocator(value);
        await expect.element(row).toBeVisible();
        const pencil = row.getByRole('button', { name: 'Nachricht an die Familie bearbeiten' });
        if (editingAllowed) {
          await expect.element(pencil).toBeVisible();
        } else {
          await expect.element(pencil).not.toBeInTheDocument();
        }
        await expect.element(row.getByRole('textbox')).not.toBeInTheDocument();
        expect(value.textContent).toBe(hint);
        const lineHeight_px = parseFloat(getComputedStyle(value).lineHeight);
        expect(value.clientHeight).toBeGreaterThan(2 * lineHeight_px);
        expect(value.scrollWidth).toBe(value.clientWidth);
      });
    },
  );

  it('AssignmentPage_OverlapRetryAfterOtherAcknowledgment_Expect_CurrentInventoryReevaluationWithoutStaleApproval', async () => {
    // Arrange
    const data = overlapData('team');
    vi.mocked(fetch)
      .mockResolvedValueOnce(failed())
      .mockResolvedValueOnce(saved(null, secondSlot, 'optional-conflict'))
      .mockResolvedValueOnce(saved(data.teams![0], slot));
    render(AssignmentPage, { data });
    const approval = page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true });

    // Act
    await page
      .getByRole('combobox', { name: 'Team: Alex Family', exact: true })
      .nth(0)
      .selectOptions('team-a');
    await approval.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
    await vi.advanceTimersByTimeAsync(0);

    // Assert
    const pending = page.getByRole('group', {
      name: 'Nicht gespeichert: Alex Family',
      exact: true,
    });
    await expect.element(pending).toHaveTextContent(recoveryMessage);

    // Act
    const optionalTeam = page
      .getByTestId('time-slot-cell')
      .nth(1)
      .getByRole('combobox', { name: 'Team: Optional Conflict', exact: true });
    await chooseTeamRemoval(optionalTeam);
    await vi.advanceTimersByTimeAsync(0);
    await pending.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
    await vi.advanceTimersByTimeAsync(0);

    // Assert
    await expect.element(pending).not.toBeInTheDocument();
    await expect.element(approval).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(3);
    await expect
      .element(page.getByRole('button', { name: /Auffällige Zuweisungen:/ }))
      .toHaveTextContent(': 0');
    await expect
      .element(page.getByRole('combobox', { name: 'Team: Alex Family', exact: true }).nth(0))
      .toHaveValue('team-a');
  });

  it('AssignmentPage_OverlapAndFullDestination_Expect_IndependentExplicitCapacityOverrideBeforeApproval', async () => {
    // Arrange
    const data = overlapData('slot');
    data.bookings[1].confirmation!.assigned_time_slot = slot;
    vi.mocked(fetch).mockResolvedValueOnce(saved(data.teams![0], slot));
    render(AssignmentPage, { data });
    const details = await openBookingDetails('Alex Family', 1);
    const chooser = details.getByRole('combobox', { name: 'Zeitslot: Alex Family', exact: true });

    // Assert
    await expect
      .element(chooser.getByRole('option', { name: new RegExp(localClock(slot.start)) }))
      .toBeDisabled();
    expect(fetch).not.toHaveBeenCalled();

    // Act
    await details.getByRole('button', { name: 'Schließen', exact: true }).click();
    await page
      .getByTestId('time-slot-cell')
      .nth(0)
      .getByRole('checkbox', { name: 'Zusätzliche Buchungen erlauben', exact: true })
      .click();
    await openBookingDetails('Alex Family', 1);
    await chooser.selectOptions('slot-a');

    // Assert
    const approval = page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true });
    await expect.element(approval).toHaveTextContent('Zeitkonflikt');
    expect(fetch).not.toHaveBeenCalled();

    // Act
    await approval.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
    await vi.advanceTimersByTimeAsync(0);

    // Assert
    expect(fetch).toHaveBeenCalledOnce();
    expect(
      (vi.mocked(fetch).mock.calls[0][1]!.body as FormData).get('allow_capacity_override'),
    ).toBe('true');
    await expect.element(chooser).toHaveValue('slot-a');
    await expect
      .element(page.getByRole('button', { name: /Auffällige Zuweisungen:/ }))
      .toHaveTextContent(': 2');
  });

  it.each(
    (['row team', 'popup team', 'row time', 'popup time', 'chooser'] as const).map(
      (source) =>
        [
          source,
          source === 'row team'
            ? 'AdvisoryApprovalSavedFlagsFailureRetryAndReload'
            : 'CancelAndApproveBeforeSharedAcknowledgment',
        ] as const,
    ),
  )('AssignmentPage_OverlapFrom%s_Expect_%s', async (source) => {
    // Arrange
    const fullJourney = source === 'row team';
    await page.viewport(source === 'popup team' ? 375 : 1280, 900);
    const timeEdit = source.endsWith('time');
    const choosingSlot = source === 'chooser';
    const data = overlapData(timeEdit ? 'time' : choosingSlot ? 'slot' : 'team');
    const team = data.teams![0];
    let complete!: (response: Response) => void;
    vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => (complete = resolve)));
    const view = render(AssignmentPage, { data });
    await expandBookingCopies();
    const popup =
      source.startsWith('popup') || choosingSlot
        ? await openBookingDetails('Alex Family', 1)
        : null;
    const container = popup ?? page.getByTestId('time-slot-cell').nth(0);
    const teamSelect = container.getByRole('combobox', {
      name: 'Team: Alex Family',
      exact: true,
    });
    const time = container.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true });
    const chooser = container.getByRole('combobox', {
      name: 'Zeitslot: Alex Family',
      exact: true,
    });
    const origin = choosingSlot ? chooser : timeEdit ? time : teamSelect;
    const edit = async (): Promise<void> => {
      (origin.element() as HTMLInputElement | HTMLSelectElement).focus();
      if (choosingSlot) await chooser.selectOptions(slot.documentId);
      else if (timeEdit)
        changeTime(time.element() as HTMLInputElement, localClock(slot.start), 'change');
      else await teamSelect.selectOptions(team.documentId);
    };
    const flagged = page.getByRole('button', { name: /Auffällige Zuweisungen:/ });
    const approval = page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true });

    // Assert
    await expect.element(flagged).toHaveTextContent(': 0');
    if (source.endsWith('team'))
      await expect.element(teamSelect).toHaveTextContent('Zeitkonflikte: 1');

    // Act
    await edit();

    // Assert
    await expect.element(approval).toHaveTextContent('Zeitkonflikt');
    await expect.element(approval).toHaveTextContent(overlapLabel);
    await expect.element(approval).toHaveTextContent('ursprünglichen Zeitslots');
    await expect.element(approval).toHaveTextContent('Fahrtzeiten, Verfügbarkeit und Pausen');
    expect(fetch).not.toHaveBeenCalled();
    await expect.element(flagged).toHaveTextContent(': 0');

    // Act
    await approval.getByRole('button', { name: 'Abbrechen', exact: true }).click();

    // Assert
    expect(fetch).not.toHaveBeenCalled();
    await expect.element(flagged).toHaveTextContent(': 0');
    await expect.element(origin).toHaveFocus();
    if (!fullJourney) {
      await expect
        .element(origin)
        .toHaveValue(
          choosingSlot
            ? secondSlot.documentId
            : timeEdit
              ? localClock('2026-12-06T16:00:00.000Z')
              : '',
        );
    }

    // Act
    await edit();
    await approval.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
    await vi.advanceTimersByTimeAsync(0);

    // Assert
    expect(fetch).toHaveBeenCalledOnce();
    await expect.element(flagged).toHaveTextContent(': 0');

    if (!fullJourney) {
      const [url, options] = vi.mocked(fetch).mock.calls[0];
      const entries = [...(options!.body as FormData).entries()];
      expect(url).toBe('?/saveAssignment');
      expect(entries).toHaveLength(2);
      expect(entries).toEqual(
        expect.arrayContaining([
          ['bookingId', 'booking-a'],
          choosingSlot
            ? ['timeSlotId', slot.documentId]
            : timeEdit
              ? ['assigned_time_slot_overwrite', 'null']
              : ['teamId', team.documentId],
        ]),
      );

      // Act
      complete(saved(team, slot));

      // Assert
      await expect.element(flagged).toHaveTextContent(': 2');
      await expect.element(origin).toHaveFocus();
      const row = page.getByTestId('time-slot-cell').nth(0);
      await expect
        .element(row.getByRole('checkbox', { name: 'Alex Family', exact: true }))
        .toBeChecked();
      await expect
        .element(row.getByRole('combobox', { name: 'Team: Alex Family', exact: true }))
        .toHaveValue(team.documentId);
      await expect
        .element(row.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true }))
        .toHaveValue(localClock(slot.start));
      const details = popup ?? (await openBookingDetails('Alex Family', 0));
      await expect
        .element(details.getByRole('combobox', { name: 'Zeitslot: Alex Family', exact: true }))
        .toHaveValue(slot.documentId);
      await expect
        .element(details.getByRole('combobox', { name: 'Team: Alex Family', exact: true }))
        .toHaveValue(team.documentId);
      await expect
        .element(details.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true }))
        .toHaveValue(localClock(slot.start));
      if (source === 'popup team') await expectOverlapDetails(details);
      if (choosingSlot) {
        // Moving the assignment collapses the former slot's preference copy.
        await details.getByRole('button', { name: 'Schließen', exact: true }).click();
        await expandBookingCopies();
        await expect
          .element(
            page
              .getByTestId('time-slot-cell')
              .nth(1)
              .getByRole('checkbox', { name: 'Alex Family', exact: true }),
          )
          .not.toBeChecked();
      }
      expect(fetch).toHaveBeenCalledOnce();
      return;
    }

    // Act
    complete(failed());

    // Assert
    const pending = page.getByRole('group', {
      name: 'Nicht gespeichert: Alex Family',
      exact: true,
    });
    await expect.element(pending).toHaveTextContent(recoveryMessage);
    await expect.element(flagged).toHaveTextContent(': 0');

    // Act
    vi.mocked(fetch).mockResolvedValueOnce(saved(team, slot));
    await pending.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();

    // Assert
    await expect.element(approval).toHaveTextContent('Optional Conflict');
    expect(fetch).toHaveBeenCalledOnce();

    // Act
    await approval.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
    await vi.advanceTimersByTimeAsync(0);

    // Assert
    await expect.element(flagged).toHaveTextContent(': 2');
    await expect
      .element(page.getByTestId('team-card'))
      .toHaveTextContent('Besuche mit Zeitkonflikt: 2');
    await expect.element(page.getByTestId('remaining-bookings')).toHaveTextContent('(0)');
    await expect.element(page.getByTestId('teamless-bookings')).toHaveTextContent('(0)');

    // Act
    await page.getByTestId('team-route').getByText('Besuche: 2', { exact: true }).click();
    await page
      .getByTestId('team-route-visit')
      .nth(0)
      .getByRole('button', { name: 'Details: Alex Family', exact: true })
      .click();

    // Assert
    const details = page.getByTestId('booking-details');
    await expectOverlapDetails(details);

    // Act
    const sameTeam = details
      .getByRole('combobox', { name: 'Team: Alex Family', exact: true })
      .element() as HTMLSelectElement;
    sameTeam.dispatchEvent(new Event('change', { bubbles: true }));
    changeTime(
      details
        .getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true })
        .element() as HTMLInputElement,
      localClock(slot.start),
      'change',
    );
    await vi.advanceTimersByTimeAsync(0);

    // Assert
    expect(fetch).toHaveBeenCalledTimes(2);
    await expect.element(approval).not.toBeInTheDocument();

    // Act
    await view.unmount();
    Object.assign(data.bookings[0].confirmation!, {
      assigned_time_slot: slot,
      assigned_team: team,
      assigned_time_slot_overwrite: null,
    });
    render(AssignmentPage, { data });
    await flagged.click();

    // Assert
    await expect.element(flagged).toHaveTextContent(': 2');
    expect(document.activeElement?.getAttribute('data-booking-id')).toBe('booking-a');
  });

  it('AssignmentPage_PopupFromOtherDay_Expect_SavedSlotOptionsCountsAndExactOccupancyMatchCurrentRow', async () => {
    // Arrange
    const data = confirmedData();
    const teams = ['Zebra', 'Änne', 'Busy', 'Free'].map((name) => ({
      documentId: `team-${name}`,
      name,
      date: '2026-12-06',
    }));
    const tomorrow = { documentId: 'team-tomorrow', name: 'Tomorrow', date: '2026-12-07' };
    data.teams = [tomorrow, ...teams];
    data.timeSlots.push(thirdSlot);
    data.bookings[0].time_slots!.push(thirdSlot);
    data.bookings[0].confirmation!.assigned_team = teams[0];
    for (const [documentId, assignedSlot, team] of [
      ['optional-busy', slot, teams[2]],
      ['other-slot', secondSlot, teams[3]],
    ] as const) {
      data.bookings.push({
        ...structuredClone(data.bookings[0]),
        documentId,
        time_slots: [],
        confirmation: {
          id: `confirmation-${documentId}`,
          assigned_time_slot: assignedSlot,
          assigned_team: team,
          confirmation_sent: false,
        },
      });
    }
    render(AssignmentPage, { data });
    await expandBookingCopies();
    const rowSelects = page.getByRole('combobox', { name: 'Team: Alex Family', exact: true });
    const options = (select: HTMLSelectElement): unknown =>
      [...select.options].map((option) => ({
        value: option.value,
        label: option.textContent?.trim(),
        disabled: option.disabled,
        day: option.closest('optgroup')?.label,
      }));
    const expected = options(rowSelects.nth(0).element() as HTMLSelectElement);

    // Act
    const details = await openBookingDetails('Alex Family', 2);
    const popup = details.getByRole('combobox', { name: 'Team: Alex Family', exact: true });

    // Assert
    expect(options(popup.element() as HTMLSelectElement)).toEqual(expected);
    expect(options(rowSelects.nth(2).element() as HTMLSelectElement)).not.toEqual(expected);
    expect(
      [...(popup.element() as HTMLSelectElement).querySelectorAll('optgroup')].map(
        (group) => group.label,
      ),
    ).toEqual(['06.12.2026', '07.12.2026']);
    expect(
      [...(popup.element() as HTMLSelectElement).querySelectorAll('optgroup option')].map(
        (option) => option.getAttribute('value'),
      ),
    ).toEqual(['team-Änne', 'team-Busy', 'team-Free', 'team-Zebra', 'team-tomorrow']);
    await expect.element(popup).toHaveTextContent('Busy · Besuche: 1 · Belegt in diesem Zeitslot');
    await expect.element(popup).toHaveTextContent('Free · Besuche: 1 · Frei in diesem Zeitslot');
    await expect.element(popup).toHaveTextContent('Anderer Tag: Tomorrow · Besuche: 0');
    await expect.element(popup).toHaveTextContent('Zebra · Besuche: 1 · Aktuelles Team');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(
    (
      [
        { operation: 'team', sent: false },
        { operation: 'time', sent: true },
        { operation: 'removal', sent: true },
        { operation: 'removal', sent: false },
      ] as const
    ).flatMap((scenario) =>
      (['retry', 'restore'] as const).map((recovery) => ({ ...scenario, recovery })),
    ),
  )(
    'AssignmentPage_PopupScheduling($operation,sent$sent,$recovery)_Expect_SharedSavedTargetLocksRecoveryAndReload',
    async ({ operation, sent, recovery }) => {
      // Arrange
      await page.viewport(operation === 'team' ? 375 : 1280, 900);
      const data = confirmedData();
      const north = { documentId: 'team-north', name: 'North', date: '2026-12-06' };
      const south = { documentId: 'team-south', name: 'South', date: '2026-12-07' };
      data.teams = [south, north];
      const initialOverride = operation === 'removal' ? '2026-12-06T18:45:00.000Z' : null;
      Object.assign(data.bookings[0].confirmation!, {
        assigned_team: north,
        assigned_time_slot_overwrite: initialOverride,
        confirmation_sent: sent,
      });
      let complete!: (response: Response) => void;
      vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => (complete = resolve)));
      const view = render(AssignmentPage, { data });
      await expandBookingCopies();
      const details = await openBookingDetails('Alex Family', 1);
      const team = details.getByRole('combobox', { name: 'Team: Alex Family', exact: true });
      const time = details.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true });
      const chooser = details.getByRole('combobox', { name: 'Zeitslot: Alex Family', exact: true });
      const approval = page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true });
      const edit = async (): Promise<void> => {
        if (operation === 'team') {
          (team.element() as HTMLSelectElement).focus();
          await team.selectOptions(south.documentId);
        } else if (operation === 'time') {
          (time.element() as HTMLInputElement).focus();
          changeTime(time.element() as HTMLInputElement, '19:15', 'change');
        } else {
          (team.element() as HTMLSelectElement).focus();
          await chooseTeamRemoval(team);
        }
      };
      const changedOverride =
        operation === 'time' ? new Date(2026, 11, 6, 19, 15).toISOString() : initialOverride;
      const changedTeam = operation === 'team' ? south : operation === 'removal' ? null : north;

      // Assert
      expect(
        page.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true }).all(),
      ).toHaveLength(3);
      expect(
        page.getByRole('combobox', { name: 'Team: Alex Family', exact: true }).all(),
      ).toHaveLength(3);
      await expect.element(team).toHaveValue(north.documentId);
      await expect.element(time).toHaveValue(localClock(initialOverride ?? slot.start));
      expect(details.element().scrollWidth).toBeLessThanOrEqual(window.innerWidth);

      // Act
      await edit();
      if (operation !== 'removal') {
        // Assert
        await expect
          .element(approval)
          .toHaveTextContent(operation === 'team' ? 'nicht am Teamtag' : 'als gesendet markiert');
        expect(page.getByRole('dialog').all()).toHaveLength(2);
        expect(fetch).not.toHaveBeenCalled();

        // Act
        await approval.getByRole('button', { name: 'Abbrechen', exact: true }).click();

        // Assert
        await expect.element(operation === 'team' ? team : time).toHaveFocus();
        await expect.element(team).toHaveValue(north.documentId);
        await expect.element(time).toHaveValue(localClock(initialOverride ?? slot.start));

        // Act
        await edit();
        await approval.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
      }
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      expect(fetch).toHaveBeenCalledOnce();
      const patch = Object.fromEntries(vi.mocked(fetch).mock.calls[0][1]!.body as FormData);
      expect(patch).toEqual({
        bookingId: 'booking-a',
        ...(operation !== 'time'
          ? { teamId: operation === 'removal' ? '' : south.documentId }
          : {}),
        ...(operation === 'time'
          ? { assigned_time_slot_overwrite: JSON.stringify(changedOverride) }
          : {}),
      });
      for (const control of [
        ...page.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true }).all(),
        ...page.getByRole('combobox', { name: 'Team: Alex Family', exact: true }).all(),
      ]) {
        await expect.element(control).toBeDisabled();
      }
      await expect.element(chooser).toBeDisabled();
      await expect
        .element(details.getByTestId('effective-appointment'))
        .toHaveTextContent(appointmentLabel(initialOverride ?? slot.start));
      await expect.element(team).toHaveValue(north.documentId);
      expect(unloadPrevented()).toBe(true);

      // Act
      complete(failed());

      // Assert
      const pending = details.getByRole('group', {
        name: 'Nicht gespeichert: Alex Family',
        exact: true,
      });
      await expect.element(pending).toHaveTextContent(recoveryMessage);
      await expect.element(team).toBeDisabled();
      await expect.element(time).toBeDisabled();
      if (operation === 'time') {
        for (const copy of page
          .getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true })
          .all()) {
          await expect.element(copy).toHaveValue('19:15');
        }
      }

      // Act
      if (recovery === 'retry') {
        if (operation === 'removal')
          vi.mocked(fetch).mockResolvedValueOnce(
            saved(north, slot, 'booking-a', sent, initialOverride),
          );
        vi.mocked(fetch).mockResolvedValueOnce(
          saved(changedTeam, slot, 'booking-a', operation === 'removal' && sent, changedOverride),
        );
        await pending.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
        if (operation !== 'removal') {
          await approval.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
        }
      } else {
        await pending
          .getByRole('button', { name: 'Gespeicherten Wert wiederherstellen', exact: true })
          .click();
      }
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      await expect.element(pending).not.toBeInTheDocument();
      await expect.element(team).toBeEnabled();
      await expect.element(time).toBeEnabled();
      const finalTeam = recovery === 'retry' ? changedTeam : north;
      const finalOverride = recovery === 'retry' ? changedOverride : initialOverride;
      await expect.element(team).toHaveValue(finalTeam?.documentId ?? '');
      for (const input of page
        .getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true })
        .all()) {
        await expect.element(input).toHaveValue(localClock(finalOverride ?? slot.start));
      }
      await expect.element(chooser).toHaveValue(slot.documentId);
      expect(unloadPrevented()).toBe(false);

      // Act
      await view.unmount();
      Object.assign(data.bookings[0].confirmation!, {
        assigned_team: finalTeam,
        assigned_time_slot_overwrite: finalOverride,
      });
      render(AssignmentPage, { data });
      await expandSlotBookingCopy(secondSlot.documentId, 'Alex Family');
      const reloaded = await openBookingDetails('Alex Family', 1);

      // Assert
      await expect
        .element(reloaded.getByRole('combobox', { name: 'Team: Alex Family', exact: true }))
        .toHaveValue(finalTeam?.documentId ?? '');
      await expect
        .element(reloaded.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true }))
        .toHaveValue(localClock(finalOverride ?? slot.start));
    },
  );

  it.each(
    (
      ['first assignment', 'sent retained', 'already team day', 'same-team other row'] as const
    ).flatMap((state) =>
      (['cancel', 'retry', 'restore'] as const).map((recovery) => ({ state, recovery })),
    ),
  )(
    'AssignmentPage_CrossDayTeam($state,$recovery)_Expect_ApprovalParityAndAcknowledgedStateOnly',
    async ({ state, recovery }) => {
      // Arrange
      const data = state === 'first assignment' ? structuredClone(requestData) : confirmedData();
      const team = { documentId: 'team-a', name: 'North', date: '2026-12-07' };
      data.teams = [team];
      const target = state === 'same-team other row' ? secondSlot : slot;
      const composed = new Date(target.start);
      composed.setFullYear(2026, 11, 7);
      composed.setSeconds(0, 0);
      const override =
        state === 'sent retained' ? '2026-12-07T20:45:00.000Z' : composed.toISOString();
      if (data.bookings[0].confirmation) {
        Object.assign(data.bookings[0].confirmation, {
          confirmation_sent: state === 'sent retained',
          assigned_time_slot_overwrite: override,
          assigned_team: state === 'same-team other row' ? team : null,
        });
      }
      const before = structuredClone(data);
      vi.mocked(fetch)
        .mockResolvedValueOnce(failed())
        .mockResolvedValueOnce(
          saved(team, target, 'booking-a', state === 'sent retained', override),
        );
      render(AssignmentPage, { data });
      if (state === 'same-team other row')
        await expandSlotBookingCopy(target.documentId, 'Alex Family');
      const cell = page.getByTestId('time-slot-cell').nth(state === 'same-team other row' ? 1 : 0);
      const select = cell.getByRole('combobox', { name: 'Team: Alex Family', exact: true });
      const dialog = page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true });
      const initialRemainingCount = state === 'first assignment' ? 1 : 0;
      const initialTeamlessCount =
        state === 'sent retained' || state === 'already team day' ? 1 : 0;
      const remainingWork = page.getByTestId('remaining-bookings');
      const teamlessWork = page.getByTestId('teamless-bookings');

      // Act
      await select.selectOptions(team.documentId);

      // Assert
      await expect
        .element(dialog)
        .toHaveTextContent(`Teamtag ${formatAdminCalendarDate(team.date)}`);
      await expect.element(remainingWork).toHaveTextContent(`(${initialRemainingCount})`);
      await expect.element(teamlessWork).toHaveTextContent(`(${initialTeamlessCount})`);
      const message = dialog.element().textContent;
      expect(fetch).not.toHaveBeenCalled();
      await expect.element(select).toBeDisabled();
      expect(unloadPrevented()).toBe(false);

      // Act
      await dialog
        .getByRole('button', {
          name: recovery === 'cancel' ? 'Abbrechen' : 'Ja, fortfahren',
          exact: true,
        })
        .click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      if (recovery === 'cancel') {
        expect(fetch).not.toHaveBeenCalled();
      } else {
        const pending = page.getByRole('group', {
          name: 'Nicht gespeichert: Alex Family',
          exact: true,
        });
        await expect.element(pending).toHaveTextContent(recoveryMessage);
        await expect.element(remainingWork).toHaveTextContent(`(${initialRemainingCount})`);
        await expect.element(teamlessWork).toHaveTextContent(`(${initialTeamlessCount})`);
        await expect.element(select).toBeDisabled();
        expect(unloadPrevented()).toBe(true);

        // Act
        if (recovery === 'retry') {
          await pending.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();

          // Assert
          await expect
            .element(dialog)
            .toHaveTextContent(`Teamtag ${formatAdminCalendarDate(team.date)}`);
          expect(dialog.element().textContent).toBe(message);
          expect(fetch).toHaveBeenCalledOnce();

          // Act
          await dialog.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
          await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
        } else {
          await pending
            .getByRole('button', { name: 'Gespeicherten Wert wiederherstellen', exact: true })
            .click();
        }

        // Assert
        const expectedPatch = {
          bookingId: 'booking-a',
          ...(state === 'first assignment' || state === 'same-team other row'
            ? { timeSlotId: target.documentId }
            : {}),
          ...(state !== 'same-team other row' ? { teamId: team.documentId } : {}),
          ...(state === 'first assignment' || state === 'same-team other row'
            ? { assigned_time_slot_overwrite: JSON.stringify(override) }
            : {}),
        };
        expect(
          vi
            .mocked(fetch)
            .mock.calls.map(([, options]) => Object.fromEntries(options!.body as FormData)),
        ).toEqual(recovery === 'retry' ? [expectedPatch, expectedPatch] : [expectedPatch]);
        await expect.element(pending).not.toBeInTheDocument();
      }
      await expandBookingCopies();
      await expect.element(select).toBeEnabled();
      await expect.element(select).toHaveValue(recovery === 'retry' ? team.documentId : '');
      await expect
        .element(remainingWork)
        .toHaveTextContent(`(${recovery === 'retry' ? 0 : initialRemainingCount})`);
      await expect
        .element(teamlessWork)
        .toHaveTextContent(`(${recovery === 'retry' ? 0 : initialTeamlessCount})`);
      await withBookingDetails('Alex Family', async (details) => {
        if (recovery === 'retry' || state !== 'first assignment') {
          expect(details.getByTestId('effective-appointment').element()).toHaveTextContent(
            appointmentLabel(override),
          );
        } else {
          expect(detailValue(details, 'Termin')).toHaveTextContent(/^—$/);
        }
        expect(detailValue(details, 'Team').textContent).toBe(
          recovery === 'retry' || state === 'same-team other row' ? 'North (07.12.2026)' : '—',
        );
        await expect
          .element(details.getByTestId('confirmation-status'))
          .toHaveTextContent(
            state === 'sent retained'
              ? 'Als gesendet markiert'
              : recovery === 'retry' || state === 'same-team other row'
                ? 'Bestätigung ausstehend'
                : state === 'already team day'
                  ? 'Besuchstermin ohne Team'
                  : 'Vor einer Bestätigung ist ein gültiger Besuchstermin nötig',
          );
      });
      expect(unloadPrevented()).toBe(false);
      expect(data).toEqual(before);
    },
  );

  it.each(['cancel', 'acknowledge', 'retry', 'restore', 'acknowledge moved focus'] as const)(
    'AssignmentPage_PopupChooser%s_Expect_StackedApprovalSavedMetadataRecoveryAndFocus',
    async (recovery) => {
      // Arrange
      const data = confirmedData();
      data.timeSlots.push(thirdSlot);
      const team = { documentId: 'team-a', name: 'North', date: '2026-12-06' };
      data.teams = [team];
      data.bookings[0].confirmation!.assigned_team = team;
      if (recovery === 'cancel' || recovery === 'restore') {
        data.bookings[0].time_slots!.push(thirdSlot);
      }
      if (recovery === 'restore') {
        data.bookings.push({
          ...structuredClone(data.bookings[0]),
          documentId: 'booking-b',
          contact_person: { first_name: 'Robin', last_name: 'Family', email: 'robin@example.test' },
          time_slots: [secondSlot],
          confirmation: {
            id: 'confirmation-b',
            assigned_time_slot: secondSlot,
            confirmation_sent: false,
          },
        });
      }
      const savedData = recovery === 'restore' ? structuredClone(data) : null;
      const restoreFailureMessage =
        'Die Zuweisung konnte nicht gespeichert werden. Versuche es erneut oder wähle einen anderen Zeitslot.';
      const movesFocus = recovery === 'acknowledge moved focus';
      const acknowledgeFirst = recovery === 'acknowledge' || movesFocus;
      let complete!: (response: Response) => void;
      vi.mocked(fetch)
        .mockReturnValueOnce(new Promise((resolve) => (complete = resolve)))
        .mockResolvedValueOnce(saved(team, thirdSlot, 'booking-a', false, slot.start));
      const view = render(AssignmentPage, { data });
      const trigger =
        recovery === 'restore'
          ? page
              .getByTestId('time-slot-cell')
              .all()
              .find((cell) => cell.element().getAttribute('data-slot-id') === slot.documentId)!
              .getByRole('button', { name: 'Details: Alex Family', exact: true })
              .element()
          : null;
      const details = trigger
        ? page.getByTestId('booking-details')
        : await openBookingDetails('Alex Family', 0);
      if (trigger) {
        await userEvent.click(trigger);
        await expect.element(details).toBeVisible();
      }
      const chooser = details.getByRole('combobox', { name: 'Zeitslot: Alex Family', exact: true });
      const closeButton = details.getByRole('button', { name: 'Schließen', exact: true });
      const dialog = page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true });
      const detailsDialog = page.getByRole('dialog', {
        name: 'Buchungsdetails: Alex Family',
        exact: true,
      });
      const savedAppointment = appointmentLabel(slot.start);
      await expect.element(chooser).toHaveValue(slot.documentId);
      if (recovery === 'restore') {
        const options = (chooser.element() as HTMLSelectElement).options;
        const full = [...options].find((option) => option.value === secondSlot.documentId)!;
        const admissible = [...options].find((option) => option.value === thirdSlot.documentId)!;
        expect(full.disabled).toBe(true);
        expect(full.textContent).toContain('Voll');
        expect(admissible.disabled).toBe(false);
      }
      (chooser.element() as HTMLSelectElement).focus();
      await expect.element(chooser).toHaveFocus();

      // Act
      await chooser.selectOptions(thirdSlot.documentId);

      // Assert
      await expect.element(dialog).toBeVisible();
      await expect.element(dialog).toHaveTextContent('Bestätigung als gesendet markiert');
      expect(page.getByRole('dialog').all()).toHaveLength(2);
      await expect.element(chooser).toHaveValue(slot.documentId);
      await expect.element(chooser).toBeDisabled();
      await expect
        .element(details.getByTestId('effective-appointment'))
        .toHaveTextContent(appointmentLabel(slot.start));
      await expect
        .element(details.getByTestId('confirmation-status'))
        .toHaveTextContent('Als gesendet markiert');
      expect(
        details.getByRole('link', { name: 'Bestätigung vorbereiten', exact: true }).all(),
      ).toHaveLength(0);
      expect(fetch).not.toHaveBeenCalled();
      const message = dialog.element().textContent;

      // Act
      if (recovery === 'cancel') await userEvent.keyboard('{Escape}');
      else {
        await dialog.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
        await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

        // Assert
        await expect.element(chooser).toBeDisabled();
        await expect.element(chooser).toHaveValue(slot.documentId);
        await expect
          .element(details.getByTestId('effective-appointment'))
          .toHaveTextContent(appointmentLabel(slot.start));
        await expect
          .element(details.getByTestId('confirmation-status'))
          .toHaveTextContent('Als gesendet markiert');
        expect(unloadPrevented()).toBe(true);

        // Act
        if (movesFocus) {
          await expect.element(dialog).not.toBeInTheDocument();
          (closeButton.element() as HTMLButtonElement).focus();

          // Assert
          await expect.element(closeButton).toHaveFocus();
        }

        // Act
        complete(
          acknowledgeFirst
            ? saved(team, thirdSlot, 'booking-a', false, slot.start)
            : recovery === 'restore'
              ? Response.json(
                  {
                    type: 'failure',
                    status: 502,
                    data: JSON.stringify([{ error: 1 }, restoreFailureMessage]),
                  },
                  { status: 502 },
                )
              : failed(),
        );
      }

      // Assert
      await expect.element(dialog).not.toBeInTheDocument();
      await expect.element(detailsDialog).toBeVisible();
      if (recovery === 'retry' || recovery === 'restore') {
        const pending = details.getByRole('group', {
          name: 'Nicht gespeichert: Alex Family',
          exact: true,
        });
        if (recovery === 'restore')
          await expect
            .element(pending.getByText(restoreFailureMessage, { exact: true }))
            .toBeVisible();
        else await expect.element(pending).toHaveTextContent(recoveryMessage);
        await expect
          .element(pending.getByRole('button', { name: 'Erneut versuchen', exact: true }))
          .toBeVisible();
        await expect.element(chooser).toBeDisabled();
        await expect.element(chooser).toHaveValue(slot.documentId);
        await expect
          .element(details.getByTestId('effective-appointment'))
          .toHaveTextContent(savedAppointment);
        expect(
          view.container.querySelector(
            '[data-booking-id="booking-a"] [data-testid="effective-appointment"]',
          ),
        ).toBeNull();
        await expect
          .element(details.getByTestId('confirmation-status'))
          .toHaveTextContent('Als gesendet markiert');
        expect(fetch).toHaveBeenCalledOnce();
        if (recovery === 'restore') {
          const [url, options] = vi.mocked(fetch).mock.calls[0];
          expect(url).toBe('?/saveAssignment');
          expect(options?.method).toBe('POST');
          const body = options?.body as FormData;
          expect(body.get('bookingId')).toBe('booking-a');
          expect(body.get('timeSlotId')).toBe(thirdSlot.documentId);
          expect(unloadPrevented()).toBe(true);
        }

        // Act
        if (recovery === 'retry') {
          await pending.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();

          // Assert
          await expect.element(dialog).toBeVisible();
          expect(dialog.element().textContent).toBe(message);
          expect(fetch).toHaveBeenCalledOnce();

          // Act
          await dialog.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
          await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
        } else
          await pending
            .getByRole('button', { name: 'Gespeicherten Wert wiederherstellen', exact: true })
            .click();
        if (recovery === 'restore') await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

        // Assert
        await expect.element(pending).not.toBeInTheDocument();
      }
      const acknowledged = acknowledgeFirst || recovery === 'retry';
      await expect.element(chooser).toBeEnabled();
      if (movesFocus) {
        await expect.element(closeButton).toHaveFocus();
        await expect.element(chooser).not.toHaveFocus();
      } else await expect.element(chooser).toHaveFocus();
      await expect
        .element(chooser)
        .toHaveValue(acknowledged ? thirdSlot.documentId : slot.documentId);
      await expect
        .element(details.getByTestId('effective-appointment'))
        .toHaveTextContent(appointmentLabel(slot.start));
      await expect
        .element(details.getByTestId('confirmation-status'))
        .toHaveTextContent(acknowledged ? 'Bestätigung ausstehend' : 'Als gesendet markiert');
      if (acknowledged) {
        await expect
          .element(details.getByRole('link', { name: 'Bestätigung vorbereiten', exact: true }))
          .toHaveAttribute('href', '/admin/send-emails?bookingId=booking-a');
      } else
        expect(
          details.getByRole('link', { name: 'Bestätigung vorbereiten', exact: true }).all(),
        ).toHaveLength(0);
      expect(fetch).toHaveBeenCalledTimes(recovery === 'cancel' ? 0 : recovery === 'retry' ? 2 : 1);
      expect(unloadPrevented()).toBe(false);

      if (savedData) {
        // Act
        await userEvent.keyboard('{Escape}');

        // Assert
        await expect.element(details).not.toBeVisible();
        await expect.element(trigger!).toHaveFocus();
        expect(data).toEqual(savedData);

        // Act
        await view.unmount();
        render(AssignmentPage, { data: savedData });
        const reloaded = await openBookingDetails('Alex Family', 0);

        // Assert
        await expect
          .element(reloaded.getByRole('combobox', { name: 'Zeitslot: Alex Family', exact: true }))
          .toHaveValue(slot.documentId);
        await expect
          .element(reloaded.getByTestId('effective-appointment'))
          .toHaveTextContent(savedAppointment);
        await expect
          .element(reloaded.getByTestId('confirmation-status'))
          .toHaveTextContent('Als gesendet markiert');
        expect(fetch).toHaveBeenCalledOnce();
      }
    },
  );

  it('AssignmentPage_SavedTeamRouteTimeFailureAndRetry_Expect_NoPendingProjectionAndCanonicalAckResort', async () => {
    // Arrange
    const data = teamAssignedData(false, null);
    const team = data.teams![0];
    team.date = '2026-12-06';
    setSlotCapacity(data, 2);
    data.bookings.push({
      ...structuredClone(data.bookings[0]),
      documentId: 'booking-b',
      contact_person: { first_name: 'Robin', last_name: 'Family', email: 'robin@example.test' },
      confirmation: {
        ...data.bookings[0].confirmation!,
        id: 'confirmation-b',
        assigned_time_slot: secondSlot,
      },
    });
    let complete!: (response: Response) => void;
    let acknowledge!: (response: Response) => void;
    vi.mocked(fetch)
      .mockReturnValueOnce(new Promise((resolve) => (complete = resolve)))
      .mockReturnValueOnce(new Promise((resolve) => (acknowledge = resolve)));
    render(AssignmentPage, { data });
    const route = page.getByTestId('team-route');
    await expect.element(route.getByText('Besuche: 2', { exact: true })).toBeVisible();
    await route.getByText('Besuche: 2', { exact: true }).click();
    const routeIds = (): (string | null)[] =>
      route
        .getByTestId('team-route-visit')
        .all()
        .map((visit) => visit.element().getAttribute('data-route-booking-id'));
    const clock = page
      .getByRole('group', { name: 'Alex Family', exact: true })
      .nth(0)
      .element()
      .querySelector<HTMLInputElement>('input[type="time"]')!;
    const canonical = new Date(slot.start);
    canonical.setMinutes(canonical.getMinutes() + 90);
    const proposed = new Date(slot.start);
    proposed.setHours(proposed.getHours() + 2);

    // Act
    changeTime(clock, localClock(proposed.toISOString()), 'change');
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(clock.disabled).toBe(true);
    expect(routeIds()).toEqual(['booking-a', 'booking-b']);
    await expect.element(route).toHaveTextContent(slotVisitLabel(slot, slot.start));
    await expect.element(route.getByText('Besuche: 2', { exact: true })).toBeVisible();

    // Act
    complete(failed());
    await expect.element(page.getByTestId('autosave-error')).toHaveTextContent(recoveryMessage);

    // Assert
    expect(routeIds()).toEqual(['booking-a', 'booking-b']);
    await expect.element(route).toHaveTextContent(slotVisitLabel(slot, slot.start));

    // Act
    await page
      .getByRole('group', { name: 'Nicht gespeichert: Alex Family', exact: true })
      .getByRole('button', { name: 'Erneut versuchen', exact: true })
      .click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
    acknowledge(saved(team, slot, 'booking-a', false, canonical.toISOString()));

    // Assert
    await expect
      .element(route.getByTestId('team-route-visit').nth(1))
      .toHaveAttribute('data-route-booking-id', 'booking-a');
    expect(routeIds()).toEqual(['booking-b', 'booking-a']);
    await expect.element(route).toHaveTextContent(slotVisitLabel(slot, canonical.toISOString()));
    await expect.element(route).toHaveAttribute('open');
    await expect.element(route.getByText('Besuche: 2', { exact: true })).toBeVisible();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('AssignmentPage_HeldRouteTimeAndTeamMove_Expect_SavedOrderAndMembershipThroughRemount', async () => {
    // Arrange
    const data = teamAssignedData(false, null);
    const today = data.teams![0];
    today.date = '2026-12-06';
    const otherTeam = { documentId: 'team-b', name: 'South', date: today.date };
    data.teams!.push(otherTeam);
    const localInstant = (time: string): string => new Date(`${today.date}T${time}`).toISOString();
    data.timeSlots = [slot, secondSlot, thirdSlot].map((candidate, index) => ({
      ...candidate,
      start: localInstant(`${18 + index}:00:00`),
      end: localInstant(`${18 + index}:30:00`),
    }));
    const [originalSlot] = data.timeSlots;
    const original = data.bookings[0].confirmation!;
    original.assigned_time_slot = originalSlot;
    data.bookings[0].time_slots = [originalSlot];
    for (const [index, assignedSlot] of data.timeSlots.slice(1).entries()) {
      data.bookings.push({
        ...structuredClone(data.bookings[0]),
        documentId: `visit-${index}`,
        contact_person: { ...data.bookings[0].contact_person, first_name: `Visit ${index}` },
        time_slots: [assignedSlot],
        confirmation: {
          ...original,
          id: `confirmation-${index}`,
          assigned_time_slot: assignedSlot,
        },
      });
    }
    const override = localInstant('21:00:00');
    let acknowledgeTime!: (response: Response) => void;
    let acknowledgeMove!: (response: Response) => void;
    vi.mocked(fetch)
      .mockReturnValueOnce(new Promise((resolve) => (acknowledgeTime = resolve)))
      .mockReturnValueOnce(new Promise((resolve) => (acknowledgeMove = resolve)));
    let view = render(AssignmentPage, { data });
    const route = page.getByLabelText('Route: North', { exact: true });
    const destination = page.getByLabelText('Route: South', { exact: true });
    const initialOrder = ['booking-a', 'visit-0', 'visit-1'];
    const savedOrder = ['visit-0', 'visit-1', 'booking-a'];
    const expectRoute = async (target: Locator, ids: string[]): Promise<void> => {
      await expect
        .element(target.getByText(`Besuche: ${ids.length}`, { exact: true }))
        .toBeVisible();
      expect(
        target
          .getByTestId('team-route-visit')
          .all()
          .map((visit) => visit.element().getAttribute('data-route-booking-id')),
      ).toEqual(ids);
    };
    const alexAppointment = route
      .getByTestId('team-route-visit')
      .filter({ hasText: 'Alex Family' })
      .getByTestId('route-appointment');
    await route.getByText('Besuche: 3', { exact: true }).click();
    await expectRoute(route, initialOrder);
    await expandBookingCopies();
    const alex = page.getByTestId('time-slot-cell').nth(0).getByRole('group', {
      name: 'Alex Family',
      exact: true,
    });

    // Act
    await alex
      .getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true })
      .fill(localClock(override));
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    const controls = Array.from(
      document.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
        '[data-booking-id="booking-a"] input, [data-booking-id="booking-a"] select',
      ),
    );
    expect(controls.length).toBeGreaterThan(0);
    expect(controls.every((control) => control.disabled)).toBe(true);
    const timeForm = { assigned_time_slot_overwrite: JSON.stringify(override) };
    expectAssignmentForms([timeForm]);
    await expectRoute(route, initialOrder);
    await expectRoute(destination, []);
    await expect
      .element(alexAppointment)
      .toHaveTextContent(slotVisitLabel(originalSlot, originalSlot.start));

    // Act
    acknowledgeTime(saved(today, originalSlot, 'booking-a', false, override));

    // Assert
    await expect.element(alexAppointment).toHaveTextContent(slotVisitLabel(originalSlot, override));
    await expectRoute(route, savedOrder);

    // Act
    const reloaded = structuredClone(data);
    reloaded.bookings[0].confirmation!.assigned_time_slot_overwrite = override;
    await view.unmount();
    view = render(AssignmentPage, { data: reloaded });
    await route.getByText('Besuche: 3', { exact: true }).click();
    await expectRoute(route, savedOrder);
    await expect.element(alexAppointment).toHaveTextContent(slotVisitLabel(originalSlot, override));
    await expandBookingCopies();
    await alex
      .getByRole('combobox', { name: 'Team: Alex Family', exact: true })
      .selectOptions(otherTeam.documentId);
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    const moveForm = { teamId: otherTeam.documentId };
    expectAssignmentForms([timeForm, moveForm]);
    await expectRoute(route, savedOrder);
    await expectRoute(destination, []);

    // Act
    acknowledgeMove(saved(otherTeam, originalSlot, 'booking-a', false, override));

    // Assert
    await expectRoute(route, ['visit-0', 'visit-1']);
    await expectRoute(destination, ['booking-a']);

    // Act
    const moved = structuredClone(reloaded);
    Object.assign(moved.bookings[0].confirmation!, {
      assigned_team: otherTeam,
      assigned_time_slot_overwrite: override,
    });
    await view.unmount();
    render(AssignmentPage, { data: moved });

    // Assert
    await expectRoute(route, ['visit-0', 'visit-1']);
    await expectRoute(destination, ['booking-a']);
    expectAssignmentForms([timeForm, moveForm]);
  });

  it.each([false, true])(
    'AssignmentPage_RemoveTeamSent%s_Expect_PreservedAppointmentOneFieldPatchAndScopedLocks',
    async (sent) => {
      // Arrange
      const override = '2026-12-07T20:45:00.000Z';
      const removedAppointment = appointmentLabel(override);
      const data = teamAssignedData(sent, override);
      setSlotCapacity(data, 2);
      data.bookings.push({
        ...structuredClone(requestData.bookings[0]),
        documentId: 'booking-b',
        contact_person: { first_name: 'Robin', last_name: 'Family', email: 'robin@example.test' },
      });
      let acknowledge!: (response: Response) => void;
      vi.mocked(fetch)
        .mockReturnValueOnce(new Promise((resolve) => (acknowledge = resolve)))
        .mockResolvedValueOnce(saved(null, secondSlot, 'booking-b'));
      const view = render(AssignmentPage, { data });
      await expandBookingCopies();
      const teamSelect = (slotIndex: number): Locator =>
        page
          .getByTestId('time-slot-cell')
          .nth(slotIndex)
          .getByRole('combobox', { name: 'Team: Alex Family', exact: true });
      const select = teamSelect(0);
      const alternate = teamSelect(1);
      const checkbox = page
        .getByTestId('time-slot-cell')
        .nth(0)
        .getByRole('checkbox', { name: 'Alex Family', exact: true });
      await expect.element(select).toBeEnabled();
      for (const copy of [select, alternate]) {
        await expect.element(teamRemovalOption(copy)).toBeInTheDocument();
      }

      // Act
      await alternate.selectOptions(
        alternate.getByRole('option', { name: 'Team zuweisen …', exact: true }),
      );
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      expect(fetch).not.toHaveBeenCalled();
      expect(page.getByRole('dialog').all()).toHaveLength(0);
      await expect.element(alternate).toBeEnabled();
      await expect.element(select).toHaveValue('team-a');

      // Act
      await chooseTeamRemoval(select);

      // Assert
      await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      await expect.element(select).toHaveValue('team-a');
      await expect.element(alternate).toHaveValue('');
      await expect.element(checkbox).toBeChecked();
      await expect.element(select.getByRole('option', { name: /Besuche: 1/ })).toBeInTheDocument();
      expect(Object.fromEntries(vi.mocked(fetch).mock.calls[0][1]!.body as FormData)).toEqual({
        bookingId: 'booking-a',
        teamId: '',
      });
      expectRowSchedulingLocked('Alex Family');
      await withBookingDetails('Alex Family', async (details) => {
        await expectVisibleAppointmentAndTeam(
          details,
          appointmentLabel(override),
          'North (07.12.2026)',
        );
        await expect.element(details.getByRole('combobox', { name: /^Zeitslot:/ })).toBeDisabled();
        await expect
          .element(details.getByRole('combobox', { name: /^Zeitslot:/ }))
          .toHaveValue(slot.documentId);
        await expect
          .element(details.getByTestId('confirmation-status'))
          .toHaveTextContent(sent ? 'Als gesendet markiert' : 'Bestätigung ausstehend');
      });
      await expect
        .element(page.getByRole('checkbox', { name: 'Robin Family', exact: true }).nth(0))
        .toBeEnabled();
      await expect.element(page.getByLabelText('Teamname: North', { exact: true })).toBeEnabled();
      expect(unloadPrevented()).toBe(true);

      // Act
      await page.getByRole('checkbox', { name: 'Robin Family', exact: true }).nth(1).click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      expect(fetch).toHaveBeenCalledTimes(2);
      expect((vi.mocked(fetch).mock.calls[1][1]!.body as FormData).get('bookingId')).toBe(
        'booking-b',
      );
      await expect.element(select).toBeDisabled();
      await expect
        .element(page.getByTestId('teamless-bookings'))
        .not.toHaveTextContent('Alex Family');

      // Act
      acknowledge(saved(null, slot, 'booking-a', sent, override));

      // Assert
      await expect.element(select).toHaveValue('');
      await expect.element(select).toBeEnabled();
      await expect.element(alternate).toHaveValue('');
      await expect.element(checkbox).toBeChecked();
      await expect.element(select.getByRole('option', { name: /Besuche: 0/ })).toBeInTheDocument();
      for (const copy of [select, alternate]) {
        expect(copy.element().querySelector('option[data-remove-team]')).toBeNull();
      }
      await expect.element(page.getByTestId('teamless-bookings')).toHaveTextContent('Alex Family');
      await withBookingDetails('Alex Family', async (details) => {
        await expectVisibleAppointmentAndTeam(details, removedAppointment, '—');
        await expect
          .element(details.getByRole('combobox', { name: 'Zeitslot: Alex Family', exact: true }))
          .toHaveValue(slot.documentId);
        await expect
          .element(details.getByTestId('confirmation-status'))
          .toHaveTextContent(sent ? 'Als gesendet markiert' : 'Besuchstermin ohne Team');
      });
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(unloadPrevented()).toBe(false);

      // Act
      await view.unmount();
      Object.assign(data.bookings[0].confirmation!, {
        assigned_team: null,
        assigned_time_slot_overwrite: override,
      });
      render(AssignmentPage, { data });

      // Assert
      await expect.element(checkbox).toBeChecked();
      await expect.element(select).toHaveValue('');
      await withBookingDetails('Alex Family', (details) =>
        expectVisibleAppointmentAndTeam(details, removedAppointment, '—'),
      );
      expect(fetch).toHaveBeenCalledTimes(2);
    },
  );

  it('AssignmentPage_SwitchTeamDayApprovalCancelled_Expect_NoMutationAndUnchangedCopies', async () => {
    // Arrange
    const override = '2026-12-07T20:45:00.000Z';
    const data = teamAssignedData(false, override);
    const otherTeam = { documentId: 'team-other', name: 'South', date: '2026-12-08' };
    data.teams!.push(otherTeam);
    render(AssignmentPage, { data });
    await expandBookingCopies();
    const copies = page.getByRole('combobox', { name: 'Team: Alex Family', exact: true });
    const select = copies.nth(0);
    const alternate = copies.nth(1);
    await expect.element(select).toBeEnabled();

    // Act
    (select.element() as HTMLSelectElement).focus();
    await select.selectOptions(otherTeam.documentId);
    const approval = page.getByRole('dialog');
    await expect.element(approval).toHaveTextContent('nicht am Teamtag');
    await expect
      .element(approval)
      .toHaveTextContent('Team: North (07.12.2026) → South (08.12.2026)');
    await expect.element(approval).not.toHaveTextContent('Besuchstermin:');
    await expect.element(approval).not.toHaveTextContent('Bestätigung als gesendet markiert');
    expectRowSchedulingLocked('Alex Family');
    expect(fetch).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');

    // Assert
    await expect.element(approval).not.toBeInTheDocument();
    await expect.element(select).toHaveValue('team-a');
    await expect.element(alternate).toHaveValue('');
    await expect.element(select).toBeEnabled();
    await expect.element(alternate).toBeEnabled();
    await expect.element(select).toHaveFocus();
    await withBookingDetails('Alex Family', (details) =>
      expectVisibleAppointmentAndTeam(details, appointmentLabel(override), 'North (07.12.2026)'),
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(unloadPrevented()).toBe(false);
  });

  it.each(['retry', 'restore'] as const)(
    'AssignmentPage_FailedRemovalFailedRetryThen%s_Expect_FreshFlagRetainedIntentAndNoOverrideReplay',
    async (recovery) => {
      // Arrange
      const override = '2026-12-07T20:45:00.000Z';
      const freshOverride = '2026-12-08T21:15:00.000Z';
      const freshAppointment = appointmentLabel(freshOverride);
      const data = teamAssignedData(true, override);
      const team = data.teams![0];
      const fresh = {
        bookingId: 'booking-a',
        documentId: 'confirmation-a',
        assigned_time_slot: slot,
        assigned_team: team,
        assigned_time_slot_overwrite: freshOverride,
        additional_hint_text: 'Independently saved hint',
        confirmationSent: false,
      };
      vi.mocked(fetch)
        .mockResolvedValueOnce(failed())
        .mockResolvedValueOnce(savedAssignment(fresh))
        .mockResolvedValueOnce(failed())
        .mockResolvedValueOnce(savedAssignment(fresh))
        .mockResolvedValueOnce(savedAssignment({ ...fresh, assigned_team: null }));
      vi.mocked(TimeSlotGrid).mockClear();
      const view = render(AssignmentPage, { data });
      const grid = vi.mocked(TimeSlotGrid).mock.calls.at(-1)![1];
      await expandBookingCopies();
      const select = page.getByRole('combobox', { name: 'Team: Alex Family', exact: true }).nth(0);
      await expect.element(select).toBeEnabled();
      const pending = page.getByRole('group', {
        name: 'Nicht gespeichert: Alex Family',
        exact: true,
      });

      // Act
      await chooseTeamRemoval(select);
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
      await expect.element(pending).toHaveTextContent(recoveryMessage);

      // Assert
      expect(fetch).toHaveBeenCalledOnce();
      expect(unloadPrevented()).toBe(true);
      expect(grid.bookings[0].confirmation?.confirmation_sent).toBe(true);
      expectRowSchedulingLocked('Alex Family');

      // Act
      await pending.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      const approval = page.getByRole('dialog');
      await expect.element(approval).not.toBeInTheDocument();
      await expect
        .element(pending)
        .toHaveTextContent('Team: North (07.12.2026) → Nicht zugewiesen');
      await expect.element(pending).not.toHaveTextContent('Besuchstermin:');
      expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
        '?/saveAssignment',
        '?/refreshAssignment',
        '?/saveAssignment',
      ]);
      expectRowSchedulingLocked('Alex Family');
      const clock = page.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true }).nth(1);
      changeTime(clock.element() as HTMLInputElement, '22:45', 'change');

      // Assert
      await expect.element(pending).toBeVisible();
      expectRowSchedulingLocked('Alex Family');
      expect(fetch).toHaveBeenCalledTimes(3);
      await expect.element(teamRemovalOption(select)).toBeInTheDocument();
      expect(grid.bookings[0].confirmation).toMatchObject({
        assigned_team: team,
        additional_hint_text: fresh.additional_hint_text,
        confirmation_sent: false,
      });
      await withBookingDetails('Alex Family', (details) =>
        expectVisibleAppointmentAndTeam(details, freshAppointment, 'North (07.12.2026)'),
      );
      expect(unloadPrevented()).toBe(true);

      // Act
      if (recovery === 'retry') {
        await pending.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
        await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
        await expect.element(approval).not.toBeInTheDocument();
      } else {
        await pending
          .getByRole('button', { name: 'Gespeicherten Wert wiederherstellen', exact: true })
          .click();
      }

      // Assert
      await expect.element(select).toBeEnabled();
      await expect.element(select).toHaveValue(recovery === 'retry' ? '' : team.documentId);
      await expect.element(pending).not.toBeInTheDocument();
      expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
        '?/saveAssignment',
        '?/refreshAssignment',
        '?/saveAssignment',
        ...(recovery === 'retry' ? ['?/refreshAssignment', '?/saveAssignment'] : []),
      ]);
      for (const [url, options] of vi.mocked(fetch).mock.calls) {
        expect(options!.method).toBe('POST');
        expect(Object.fromEntries(options!.body as FormData)).toEqual(
          url === '?/refreshAssignment'
            ? { bookingId: 'booking-a' }
            : { bookingId: 'booking-a', teamId: '' },
        );
      }
      expect(grid.bookings[0].confirmation).toMatchObject({
        assigned_team: recovery === 'retry' ? null : team,
        assigned_time_slot_overwrite: freshOverride,
        additional_hint_text: fresh.additional_hint_text,
        confirmation_sent: false,
      });
      await withBookingDetails('Alex Family', (details) =>
        expectVisibleAppointmentAndTeam(
          details,
          freshAppointment,
          recovery === 'retry' ? '—' : 'North (07.12.2026)',
        ),
      );
      expect(unloadPrevented()).toBe(false);

      if (recovery === 'retry') {
        // Act
        Object.assign(data.bookings[0].confirmation!, {
          assigned_team: null,
          assigned_time_slot_overwrite: freshOverride,
          additional_hint_text: fresh.additional_hint_text,
          confirmation_sent: false,
        });
        await view.unmount();
        render(AssignmentPage, { data });

        // Assert
        await expect.element(select).toHaveValue('');
        await expect
          .element(page.getByRole('checkbox', { name: 'Alex Family', exact: true }).nth(0))
          .toBeChecked();
        await withBookingDetails('Alex Family', (details) =>
          expectVisibleAppointmentAndTeam(details, freshAppointment, '—'),
        );
        expect(fetch).toHaveBeenCalledTimes(5);
      }
    },
  );

  it('AssignmentPage_RealLayoutTeamRemovalRetry_Expect_SameOwnerForSaveAndRefresh', async () => {
    // Arrange
    const data = teamAssignedData(true, '2026-12-07T20:45:00.000Z');
    const accountChanged = 'Das Konto hat sich geändert. Lade diese Seite neu.';
    vi.mocked(fetch)
      .mockResolvedValueOnce(failed())
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            type: 'failure',
            status: 409,
            data: JSON.stringify([{ error: 1 }, accountChanged]),
          }),
          { status: 409 },
        ),
      );
    render(LayoutEditorHarness, { data, wizardProps: null, assignmentProps: { data } });
    const select = page.getByRole('combobox', { name: 'Team: Alex Family', exact: true }).nth(0);

    // Act
    await chooseTeamRemoval(select);
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
    await page.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();

    // Assert
    await expect.element(page.getByTestId('autosave-error')).toHaveTextContent(accountChanged);
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
      '?/saveAssignment',
      '?/refreshAssignment',
    ]);
    expect(
      vi
        .mocked(fetch)
        .mock.calls.map(([, options]) => Object.fromEntries(options!.body as FormData)),
    ).toEqual([
      { bookingId: 'booking-a', teamId: '', expectedOwnerId: String(user.id) },
      { bookingId: 'booking-a', expectedOwnerId: String(user.id) },
    ]);
    await expect.element(select).toHaveValue('team-a');
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
  });

  it('AssignmentPage_RemovalRetryReadFailureThenAlreadyRemoved_Expect_ExplicitReadRetryAndCanonicalNoWriteResolution', async () => {
    // Arrange
    const data = teamAssignedData(true, '2026-12-07T20:45:00.000Z');
    const freshOverride = '2026-12-08T21:15:00.000Z';
    vi.mocked(fetch)
      .mockResolvedValueOnce(failed())
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            type: 'failure',
            status: 502,
            data: JSON.stringify([
              { error: 1 },
              'Aktueller Buchungsstand konnte nicht geladen werden. Erneut versuchen oder den gespeicherten Wert wiederherstellen.',
            ]),
          }),
        ),
      )
      .mockResolvedValueOnce(saved(null, slot, 'booking-a', false, freshOverride));
    render(AssignmentPage, { data });
    const select = page.getByRole('combobox', { name: 'Team: Alex Family', exact: true }).nth(0);
    await expect.element(select).toBeEnabled();
    const pending = page.getByRole('group', {
      name: 'Nicht gespeichert: Alex Family',
      exact: true,
    });

    // Act
    await chooseTeamRemoval(select);
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
    await expect.element(pending).toHaveTextContent(recoveryMessage);
    await pending.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();

    // Assert
    await expect.element(pending).toHaveTextContent('Buchungsstand konnte nicht geladen werden');
    expect(fetch).toHaveBeenCalledTimes(2);
    await expect.element(select).toBeDisabled();
    expect(unloadPrevented()).toBe(true);

    // Act
    await pending.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();

    // Assert
    await expect.element(pending).not.toBeInTheDocument();
    await expect.element(select).toHaveValue('');
    await withBookingDetails('Alex Family', async (details) => {
      await expect
        .element(details.getByTestId('effective-appointment'))
        .toHaveTextContent(appointmentLabel(freshOverride));
    });
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
      '?/saveAssignment',
      '?/refreshAssignment',
      '?/refreshAssignment',
    ]);
    await expect.element(page.getByTestId('autosave-success')).not.toBeInTheDocument();
    expect(unloadPrevented()).toBe(false);
  });

  it('AssignmentPage_RemovalReadCompletesAfterUnmount_Expect_NoWriteAndRetiredNavigationGuard', async () => {
    // Arrange
    const data = teamAssignedData(true, '2026-12-07T20:45:00.000Z');
    let acknowledge!: (response: Response) => void;
    vi.mocked(fetch)
      .mockResolvedValueOnce(failed())
      .mockReturnValueOnce(new Promise((resolve) => (acknowledge = resolve)));
    const view = render(AssignmentPage, { data });
    const select = page.getByRole('combobox', { name: 'Team: Alex Family', exact: true }).nth(0);
    await expect.element(select).toBeEnabled();

    // Act
    await chooseTeamRemoval(select);
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
    const pending = page.getByRole('group', {
      name: 'Nicht gespeichert: Alex Family',
      exact: true,
    });
    await expect.element(pending).toHaveTextContent(recoveryMessage);
    await pending.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();

    // Assert
    await expect.element(pending).toHaveTextContent('Aktueller Stand wird geladen');
    await expect.element(select).toBeDisabled();
    expect(unloadPrevented()).toBe(true);

    // Act
    await view.unmount();
    acknowledge(saved(data.teams![0], slot, 'booking-a', true, '2026-12-07T20:45:00.000Z'));
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
      '?/saveAssignment',
      '?/refreshAssignment',
    ]);
    expect(unloadPrevented()).toBe(false);
  });

  it.each([
    ['confirm', true],
    ['cancel', true],
    ['confirm', false],
  ] as const)(
    'AssignmentPage_HeldRemovalRefreshDuringOtherApproval%sSent%s_Expect_PreservedDialogAndIndependentRecovery',
    async (outcome, refreshedSent) => {
      // Arrange
      const override = '2026-12-07T20:45:00.000Z';
      const refreshedOverride = '2026-12-08T21:15:00.000Z';
      const editedOverride = new Date(2026, 11, 7, 19, 15).toISOString();
      const data = teamAssignedData(true, override);
      const team = data.teams![0];
      setSlotCapacity(data, 2);
      data.bookings.push({
        ...structuredClone(data.bookings[0]),
        id: 'booking-b',
        documentId: 'booking-b',
        contact_person: { first_name: 'Robin', last_name: 'Family', email: 'robin@example.test' },
      });
      let refresh!: (response: Response) => void;
      vi.mocked(fetch)
        .mockResolvedValueOnce(failed())
        .mockReturnValueOnce(new Promise((resolve) => (refresh = resolve)))
        .mockResolvedValueOnce(saved(null, slot, 'booking-b', refreshedSent, refreshedOverride));
      if (outcome === 'confirm') {
        vi.mocked(fetch).mockResolvedValueOnce(
          saved(team, slot, 'booking-a', false, editedOverride),
        );
      }
      render(AssignmentPage, { data });
      const removalSelect = page
        .getByRole('combobox', { name: 'Team: Robin Family', exact: true })
        .nth(0);
      await expect.element(removalSelect).toBeEnabled();
      const failedRemoval = page.getByRole('group', {
        name: 'Nicht gespeichert: Robin Family',
        exact: true,
      });
      const clock = page.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true }).nth(0);
      const dialog = page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true });

      // Act
      await chooseTeamRemoval(removalSelect);
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
      await expect.element(failedRemoval).toHaveTextContent(recoveryMessage);
      await failedRemoval.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
      await expect.element(failedRemoval).toHaveTextContent('Aktueller Stand wird geladen');
      changeTime(clock.element() as HTMLInputElement, '19:15', 'change');

      // Assert
      await expect.element(dialog).toHaveTextContent('Name: Alex Family');
      expect(fetch).toHaveBeenCalledTimes(2);

      // Act
      refresh(saved(team, slot, 'booking-b', refreshedSent, refreshedOverride));
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      await expect.element(failedRemoval).not.toBeInTheDocument();
      await expect.element(removalSelect).toHaveValue('');
      await expect.element(removalSelect).toBeEnabled();
      expect(fetch).toHaveBeenCalledTimes(3);
      await expect.element(dialog).toHaveTextContent('Name: Alex Family');
      await expect.element(dialog).not.toHaveTextContent('Name: Robin Family');

      // Act
      await dialog
        .getByRole('button', {
          name: outcome === 'confirm' ? 'Ja, fortfahren' : 'Abbrechen',
          exact: true,
        })
        .click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      await expect.element(dialog).not.toBeInTheDocument();
      await expect.element(clock).toBeEnabled();
      await expect.element(clock).toHaveValue(outcome === 'confirm' ? '19:15' : '20:45');
      expect(
        page.getByRole('group', { name: 'Nicht gespeichert: Alex Family', exact: true }).all(),
      ).toHaveLength(0);
      const writes = vi
        .mocked(fetch)
        .mock.calls.filter(([url]) => url === '?/saveAssignment')
        .map(([, options]) => Object.fromEntries(options!.body as FormData));
      expect(writes).toEqual([
        { bookingId: 'booking-b', teamId: '' },
        { bookingId: 'booking-b', teamId: '' },
        ...(outcome === 'confirm'
          ? [
              {
                bookingId: 'booking-a',
                assigned_time_slot_overwrite: JSON.stringify(editedOverride),
              },
            ]
          : []),
      ]);
      const reads = vi
        .mocked(fetch)
        .mock.calls.filter(([url]) => url === '?/refreshAssignment')
        .map(([, options]) => Object.fromEntries(options!.body as FormData));
      expect(reads).toEqual([{ bookingId: 'booking-b' }]);
      await expect.element(clock).toHaveValue(outcome === 'confirm' ? '19:15' : '20:45');
      expect(unloadPrevented()).toBe(false);
    },
  );

  it.each([
    { control: 'chooser', globalLimit: 3, capacity: 1, available: false },
    ...['checkbox', 'chooser', 'team'].map((control) => ({
      control,
      globalLimit: 1,
      capacity: 3,
      available: true,
    })),
  ])(
    'AssignmentPage_Limits%j_Expect_DestinationCapacityAndRetry',
    async ({ control, globalLimit, capacity, available }) => {
      // Arrange
      const data = confirmedData();
      data.config!.max_time_slots = globalLimit;
      data.timeSlots[0] = { ...slot, max_bookings: capacity };
      data.timeSlots[1] = { ...secondSlot, max_bookings: 2 };
      data.bookings[0].confirmation!.confirmation_sent = false;
      data.bookings.push({
        ...structuredClone(data.bookings[0]),
        documentId: 'booking-b',
        confirmation: undefined,
        contact_person: { first_name: 'Robin', last_name: 'Family', email: 'robin@example.com' },
      });
      const team = { documentId: 'team-a', name: 'North', date: '2026-12-06' };
      data.teams = [team];
      vi.mocked(fetch)
        .mockResolvedValueOnce(failed())
        .mockResolvedValueOnce(saved(control === 'team' ? team : null, slot, 'booking-b'));
      render(AssignmentPage, { data });
      const firstCell = page.getByTestId('time-slot-cell').nth(0);
      const secondCell = page.getByTestId('time-slot-cell').nth(1);
      const robin = firstCell.getByRole('group', { name: 'Robin Family', exact: true });
      const checkbox = robin.getByRole('checkbox');
      const teamSelect = robin.getByRole('combobox', { name: 'Team: Robin Family', exact: true });

      // Assert
      if (available) {
        await expect.element(checkbox).toBeEnabled();
        await expect.element(teamSelect).toBeEnabled();
        await expect.element(firstCell.getByTestId('capacity-warning')).not.toBeInTheDocument();
      } else {
        await expect.element(checkbox).toBeDisabled();
        await expect.element(teamSelect).toBeDisabled();
        await expect.element(firstCell.getByTestId('capacity-warning')).toHaveTextContent('(1/1)');
      }
      await expect
        .element(secondCell.getByRole('checkbox', { name: 'Robin Family' }))
        .toBeEnabled();
      await expect.element(firstCell.getByRole('checkbox', { name: 'Alex Family' })).toBeEnabled();
      const details = await openBookingDetails('Robin Family', 0);
      const chooser = details.getByRole('combobox', {
        name: 'Zeitslot: Robin Family',
        exact: true,
      });
      const options = (chooser.element() as HTMLSelectElement).options;
      expect(options[1].disabled).toBe(!available);
      expect(options[2].disabled).toBe(false);

      // Act
      if (control === 'chooser') {
        const select = chooser.element() as HTMLSelectElement;
        select.value = slot.documentId;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        await details.getByRole('button', { name: 'Schließen', exact: true }).click();
        if (control === 'checkbox') await checkbox.click();
        else await teamSelect.selectOptions(team.documentId);
      }
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      if (!available) {
        expect(fetch).not.toHaveBeenCalled();
        return;
      }
      await expect.element(page.getByTestId('autosave-error')).toHaveTextContent(recoveryMessage);

      // Act
      await (control === 'chooser' ? details : page)
        .getByRole('button', { name: 'Erneut versuchen', exact: true })
        .click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      expect(fetch).toHaveBeenCalledTimes(2);
      for (const [, options] of vi.mocked(fetch).mock.calls) {
        const body = options!.body as FormData;
        expect(body.get('timeSlotId')).toBe(slot.documentId);
        expect(body.get('teamId')).toBe(control === 'team' ? team.documentId : null);
      }
      if (control === 'chooser') {
        await expect.element(chooser).toHaveValue(slot.documentId);
      } else {
        await expect.element(checkbox).toBeChecked();
      }
    },
  );

  it('AssignmentPage_IndependentCapacities_Expect_AcknowledgedTeamAssignmentAndChooserMovesOnRemount', async () => {
    // Arrange
    const data = capacityOverrideData();
    const team = data.teams![0];
    const middleSlot = { ...secondSlot, max_bookings: 3 };
    const wideSlot = {
      ...thirdSlot,
      start: '2026-12-06T19:00:00Z',
      end: '2026-12-06T19:30:00Z',
      max_bookings: 2,
    };
    data.config!.max_time_slots = 1;
    data.timeSlots = [slot, middleSlot, wideSlot];
    for (const booking of data.bookings) {
      booking.time_slots = [...data.timeSlots];
      if (booking.documentId === 'booking-Other')
        booking.confirmation!.assigned_time_slot = wideSlot;
    }
    let acknowledgeMove!: (response: Response) => void;
    vi.mocked(fetch)
      .mockResolvedValueOnce(saved(team, wideSlot))
      .mockReturnValueOnce(
        new Promise((resolve) => {
          acknowledgeMove = resolve;
        }),
      )
      .mockResolvedValueOnce(saved(null, wideSlot, 'booking-Robin'));
    const view = render(AssignmentPage, { data });
    const first = await getSlotCell(slot.documentId);
    const middle = await getSlotCell(middleSlot.documentId);
    const wide = await getSlotCell(wideSlot.documentId);
    const alexTeam = wide.getByRole('combobox', { name: 'Team: Alex Family', exact: true });
    const charlie = { name: 'Charlie Family', exact: true };
    const charlieFirst = first.getByRole('checkbox', charlie);
    const charlieMiddle = middle.getByRole('checkbox', charlie);
    const charlieWide = wide.getByRole('checkbox', charlie);
    const firstWarning = first.getByTestId('capacity-warning');
    const middleWarning = middle.getByTestId('capacity-warning');
    const wideWarning = wide.getByTestId('capacity-warning');
    await expandBookingCopies();
    await expect.element(firstWarning).toHaveTextContent('(1/1)');
    await expect.element(charlieFirst).toBeDisabled();
    await expect.element(middleWarning).not.toBeInTheDocument();
    await expect.element(wideWarning).not.toBeInTheDocument();
    await expect.element(alexTeam).toBeEnabled();

    // Act
    await alexTeam.selectOptions(team.documentId);
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(alexTeam).toHaveValue(team.documentId);
    await expect.element(wideWarning).toHaveTextContent('(2/2)');
    await expect.element(charlieWide).toBeDisabled();
    await expect.element(firstWarning).not.toBeInTheDocument();
    await expect.element(charlieFirst).toBeEnabled();

    // Act
    await expandBookingCopies();
    const details = await openBookingDetails('Alex Family', 0);
    const chooser = details.getByRole('combobox', { name: 'Zeitslot: Alex Family', exact: true });
    const options = [...(chooser.element() as HTMLSelectElement).options];
    expect(options.find(({ value }) => value === wideSlot.documentId)).toHaveProperty(
      'disabled',
      false,
    );
    expect(options.find(({ value }) => value === middleSlot.documentId)).toHaveProperty(
      'disabled',
      false,
    );
    await chooser.selectOptions(middleSlot.documentId);
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    expect(fetch).toHaveBeenCalledTimes(2);
    await expect.element(chooser).toHaveValue(wideSlot.documentId);
    expectAssignmentControlsLocked();
    await details.getByRole('button', { name: 'Schließen', exact: true }).click();
    await expect.element(firstWarning).not.toBeInTheDocument();
    await expect.element(wideWarning).toHaveTextContent('(2/2)');
    await expect.element(charlieFirst).toBeEnabled();
    await expect.element(charlieWide).toBeDisabled();
    await expect.element(middleWarning).not.toBeInTheDocument();
    expect(unloadPrevented()).toBe(true);

    // Act
    acknowledgeMove(saved(team, middleSlot));

    // Assert
    await expect.element(firstWarning).not.toBeInTheDocument();
    await expect.element(middleWarning).not.toBeInTheDocument();
    await expect.element(wideWarning).not.toBeInTheDocument();
    await expect.element(charlieFirst).toBeEnabled();
    await expect.element(charlieMiddle).toBeEnabled();
    await expect.element(charlieWide).toBeEnabled();
    await expect.element(page.getByTestId('autosave-success')).toBeVisible();

    // Act
    const robinDetails = await openBookingDetails('Robin Family', 0);
    const robinChooser = robinDetails.getByRole('combobox', { name: /^Zeitslot:/ });
    const robinOptions = [...(robinChooser.element() as HTMLSelectElement).options];
    expect(robinOptions.find(({ value }) => value === wideSlot.documentId)).toHaveProperty(
      'disabled',
      false,
    );
    await robinChooser.selectOptions(wideSlot.documentId);
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
    await expect.element(robinChooser).toHaveValue(wideSlot.documentId);
    await robinDetails.getByRole('button', { name: 'Schließen', exact: true }).click();

    // Assert
    await expect.element(firstWarning).not.toBeInTheDocument();
    await expect.element(middleWarning).not.toBeInTheDocument();
    await expect.element(wideWarning).toHaveTextContent('(2/2)');
    await expect.element(charlieMiddle).toBeEnabled();
    await expect.element(charlieWide).toBeDisabled();

    expectAssignmentForms([
      { timeSlotId: wideSlot.documentId, teamId: team.documentId },
      { timeSlotId: middleSlot.documentId },
      { bookingId: 'booking-Robin', timeSlotId: wideSlot.documentId },
    ]);

    // Act: remount with the acknowledged assignments as fresh loader data.
    const fresh = structuredClone(data);
    fresh.bookings[0].confirmation = {
      ...fresh.bookings[0].confirmation!,
      assigned_time_slot: middleSlot,
      assigned_team: team,
      assigned_time_slot_overwrite: null,
    };
    fresh.bookings.find((booking) => booking.documentId === 'booking-Robin')!.confirmation = {
      id: 'confirmation-robin',
      assigned_time_slot: wideSlot,
      confirmation_sent: false,
    };
    await view.unmount();
    render(AssignmentPage, { data: fresh });

    // Assert
    await expect
      .element(middle.getByRole('checkbox', { name: 'Alex Family', exact: true }))
      .toBeChecked();
    await expect
      .element(middle.getByRole('combobox', { name: 'Team: Alex Family', exact: true }))
      .toHaveValue(team.documentId);
    await expect.element(firstWarning).not.toBeInTheDocument();
    await expect.element(middleWarning).not.toBeInTheDocument();
    await expect.element(wideWarning).toHaveTextContent('(2/2)');
    await expect
      .element(wide.getByRole('checkbox', { name: 'Robin Family', exact: true }))
      .toBeChecked();
    await expect.element(charlieWide).toBeDisabled();
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(unloadPrevented()).toBe(false);
  });

  it.each(['checkbox', 'team', 'chooser'] as const)(
    'AssignmentPage_FullSlotCapacityOverrideVia%s_Expect_ExplicitCheckboxEnablesOnlyDestinationAndFlaggedWrite',
    async (control) => {
      // Arrange
      const data = capacityOverrideData();
      const team = data.teams![0];
      vi.mocked(fetch).mockResolvedValueOnce(
        saved(control === 'team' ? team : null, slot, 'booking-Robin'),
      );
      render(AssignmentPage, { data });
      const cell = page.getByTestId('time-slot-cell').nth(0);
      const override = cell.getByRole('checkbox', {
        name: 'Zusätzliche Buchungen erlauben',
        exact: true,
      });
      const robin = cell.getByRole('checkbox', { name: 'Robin Family', exact: true });
      const robinTeam = cell.getByRole('combobox', { name: 'Team: Robin Family', exact: true });
      const otherCell = page.getByTestId('time-slot-cell').nth(1);
      const otherOverride = otherCell.getByRole('checkbox', {
        name: 'Zusätzliche Buchungen erlauben',
        exact: true,
      });

      // Assert
      await expect.element(robin).toBeDisabled();
      await expect.element(robinTeam).toBeDisabled();
      await expect.element(cell.getByTestId('capacity-warning')).toHaveTextContent('(1/1)');
      await expect.element(override).not.toBeChecked();
      await expect.element(otherOverride).not.toBeChecked();
      if (control === 'chooser') {
        await withBookingDetails('Robin Family', async (details) => {
          const options = (
            details.getByRole('combobox', { name: /^Zeitslot:/ }).element() as HTMLSelectElement
          ).options;
          expect(options[1].disabled).toBe(true);
          expect(options[2].disabled).toBe(true);
        });
      }

      // Act
      await override.click();

      // Assert
      await expect.element(robin).toBeEnabled();
      await expect.element(robinTeam).toBeEnabled();
      await expect
        .element(otherCell.getByRole('checkbox', { name: 'Robin Family', exact: true }))
        .toBeDisabled();
      await expect.element(cell.getByTestId('capacity-warning')).toHaveTextContent('(1/1)');
      expect(fetch).not.toHaveBeenCalled();
      expect(unloadPrevented()).toBe(false);

      // Act
      if (control === 'chooser') {
        const details = await openBookingDetails('Robin Family', 0);
        const chooser = details.getByRole('combobox', {
          name: 'Zeitslot: Robin Family',
          exact: true,
        });
        const options = (chooser.element() as HTMLSelectElement).options;
        expect(options[1].disabled).toBe(false);
        expect(options[2].disabled).toBe(true);
        await chooser.selectOptions(slot.documentId);
      } else if (control === 'team') {
        await robinTeam.selectOptions(team.documentId);
      } else await robin.click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      expectAssignmentForms([
        {
          bookingId: 'booking-Robin',
          timeSlotId: slot.documentId,
          allow_capacity_override: 'true',
          ...(control === 'team' ? { teamId: team.documentId } : {}),
        },
      ]);
      await expect.element(robin).toBeChecked();
      await expect.element(override).toBeChecked();
      await expect.element(cell.getByTestId('capacity-warning')).toHaveTextContent('(2/1)');
      if (control === 'team') await expect.element(robinTeam).toHaveValue(team.documentId);
      if (control === 'chooser') {
        const details = page.getByTestId('booking-details');
        await expect
          .element(details.getByRole('combobox', { name: /^Zeitslot:/ }))
          .toHaveValue(slot.documentId);
        await details.getByRole('button', { name: 'Schließen', exact: true }).click();
      }

      // Act
      await override.click();

      // Assert
      await expect.element(override).not.toBeChecked();
      await expect.element(robin).toBeChecked();
      await expect.element(robin).toBeEnabled();
      await expect
        .element(cell.getByRole('checkbox', { name: 'Charlie Family', exact: true }))
        .toBeDisabled();
      await expect.element(cell.getByTestId('capacity-warning')).toHaveTextContent('(2/1)');
      expect(fetch).toHaveBeenCalledOnce();
    },
  );

  it.each(['queued', 'approval'] as const)(
    'AssignmentPage_CapacityOverrideUncheckedDuring%s_Expect_CurrentDispatchGateAndExplicitRetry',
    async (phase) => {
      // Arrange
      const data = capacityOverrideData();
      const robinBooking = data.bookings.find((booking) => booking.documentId === 'booking-Robin')!;
      if (phase === 'approval') robinBooking.time_slots = [secondSlot];
      vi.mocked(fetch).mockResolvedValueOnce(saved(null, slot, 'booking-Robin'));
      render(AssignmentPage, { data });
      const cell = page.getByTestId('time-slot-cell').nth(0);
      const override = cell.getByRole('checkbox', {
        name: 'Zusätzliche Buchungen erlauben',
        exact: true,
      });
      await override.click();
      const overrideInput = override.element() as HTMLInputElement;
      const details = await openBookingDetails('Robin Family', 0);
      const chooser = details.getByRole('combobox', {
        name: 'Zeitslot: Robin Family',
        exact: true,
      });
      const dialog = page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true });

      // Act
      await chooser.selectOptions(slot.documentId);

      // Assert
      if (phase === 'approval') {
        await expect.element(dialog).toHaveTextContent('außerhalb der gewählten Wunschzeiten');
      }
      expect(fetch).not.toHaveBeenCalled();

      // Act
      // Exercise a changed owner value while modal approval or a queued save retains the intent.
      overrideInput.click();
      if (phase === 'approval') {
        await dialog.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
      }
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      const pending = details.getByRole('group', {
        name: 'Nicht gespeichert: Robin Family',
        exact: true,
      });
      await expect.element(pending).toHaveTextContent('Dieser Zeitslot ist voll.');
      await expect.element(chooser).toHaveValue('');
      expect(overrideInput.checked).toBe(false);
      expect(fetch).not.toHaveBeenCalled();
      expect(unloadPrevented()).toBe(true);

      // Act
      await pending.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      expect(fetch).not.toHaveBeenCalled();
      await expect.element(pending).toHaveTextContent('Dieser Zeitslot ist voll.');

      // Act
      overrideInput.click();
      await pending.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
      if (phase === 'approval') {
        await expect.element(dialog).toHaveTextContent('außerhalb der gewählten Wunschzeiten');
        await dialog.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
      }
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      expect(fetch).toHaveBeenCalledOnce();
      expect(
        (vi.mocked(fetch).mock.calls[0][1]!.body as FormData).get('allow_capacity_override'),
      ).toBe('true');
      await expect.element(chooser).toHaveValue(slot.documentId);
      await expect.element(pending).not.toBeInTheDocument();
      expect(unloadPrevented()).toBe(false);
    },
  );

  it('AssignmentPage_CapacityOverrideDisabledAfterWriteFailure_Expect_NoStaleRetryAndCurrentDestinationFlag', async () => {
    // Arrange
    const data = capacityOverrideData();
    vi.mocked(fetch)
      .mockResolvedValueOnce(failed())
      .mockResolvedValueOnce(saved(null, slot, 'booking-Robin'));
    render(AssignmentPage, { data });
    const cell = page.getByTestId('time-slot-cell').nth(0);
    const override = cell.getByRole('checkbox', {
      name: 'Zusätzliche Buchungen erlauben',
      exact: true,
    });
    const robin = cell.getByRole('checkbox', { name: 'Robin Family', exact: true });
    const pending = page.getByRole('group', {
      name: 'Nicht gespeichert: Robin Family',
      exact: true,
    });

    // Act
    await override.click();
    await robin.click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(pending).toHaveTextContent(recoveryMessage);
    expect(
      (vi.mocked(fetch).mock.calls[0][1]!.body as FormData).get('allow_capacity_override'),
    ).toBe('true');

    // Act
    await override.click();
    await pending.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(pending).toHaveTextContent('Dieser Zeitslot ist voll.');
    expect(fetch).toHaveBeenCalledOnce();
    await expect.element(robin).not.toBeChecked();

    // Act
    await override.click();
    await pending.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(
      (vi.mocked(fetch).mock.calls[1][1]!.body as FormData).get('allow_capacity_override'),
    ).toBe('true');
    await expect.element(robin).toBeChecked();
    await expect.element(cell.getByTestId('capacity-warning')).toHaveTextContent('(2/1)');
  });

  it.each(['keep checked', 'uncheck'] as const)(
    'AssignmentPage_CapacityOverrideAfterOccupancyDropsWith%s_Expect_ActiveControlRetainedAndRefillUsesCurrentOptIn',
    async (optIn) => {
      // Arrange
      const data = capacityOverrideData();
      const keepChecked = optIn === 'keep checked';
      if (keepChecked) {
        data.bookings.find(({ documentId }) => documentId === 'booking-Robin')!.confirmation = {
          id: 'confirmation-robin',
          assigned_time_slot: slot,
          confirmation_sent: false,
        };
        vi.mocked(fetch).mockResolvedValueOnce(saved(null, null, 'booking-Robin'));
      }
      vi.mocked(fetch)
        .mockResolvedValueOnce(saved(null, null))
        .mockResolvedValueOnce(saved(null, slot));
      if (keepChecked) {
        vi.mocked(fetch).mockResolvedValueOnce(saved(null, slot, 'booking-Robin'));
      }
      render(AssignmentPage, { data });
      const cell = page.getByTestId('time-slot-cell').nth(0);
      const override = cell.getByRole('checkbox', {
        name: 'Zusätzliche Buchungen erlauben',
        exact: true,
      });
      const alex = cell.getByRole('checkbox', { name: 'Alex Family', exact: true });
      const robin = cell.getByRole('checkbox', { name: 'Robin Family', exact: true });
      const warning = cell.getByTestId('capacity-warning');
      const overfullClear = { bookingId: 'booking-Robin', timeSlotId: '' };

      // Act
      await override.click();
      if (keepChecked) {
        const charlie = cell.getByRole('checkbox', { name: 'Charlie Family', exact: true });
        await expect.element(charlie).toBeEnabled();
        await override.click();

        // Assert
        await expect.element(override).not.toBeChecked();
        await expect.element(warning).toHaveTextContent('(2/1)');
        await expect.element(alex).toBeChecked();
        await expect.element(robin).toBeChecked();
        await expect.element(charlie).toBeDisabled();
        expect(fetch).not.toHaveBeenCalled();

        // Act
        await override.click();
        await expect.element(robin).toBeChecked();
        await expect.element(robin).toBeEnabled();
        await robin.click();
        await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

        // Assert
        expectAssignmentForms([overfullClear]);
        await expect.element(alex).toBeChecked();
        await expect.element(robin).not.toBeChecked();
        await expect.element(warning).toHaveTextContent('(1/1)');
        await expect.element(override).toBeChecked();
      }

      // Act
      await alex.click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      await expect.element(alex).not.toBeChecked();
      await expect.element(override).toBeChecked();
      await expect.element(override).toBeEnabled();
      expect(warning.all()).toHaveLength(0);
      expectAssignmentForms([...(keepChecked ? [overfullClear] : []), { timeSlotId: '' }]);

      if (optIn === 'uncheck') {
        // Act
        await override.click();

        // Assert
        expect(override.all()).toHaveLength(0);
        await expect.element(alex).toBeEnabled();
      }
      // Act
      await alex.click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      await expect.element(alex).toBeChecked();
      await expect.element(warning).toHaveTextContent('(1/1)');
      if (optIn === 'uncheck') {
        await expect.element(override).not.toBeChecked();
        expectAssignmentForms([{ timeSlotId: '' }, { timeSlotId: slot.documentId }]);
        return;
      }
      await expect.element(override).toBeChecked();
      await expect.element(robin).toBeEnabled();

      // Act
      await robin.click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      expectAssignmentForms([
        overfullClear,
        { timeSlotId: '' },
        { timeSlotId: slot.documentId, allow_capacity_override: 'true' },
        {
          bookingId: 'booking-Robin',
          timeSlotId: slot.documentId,
          allow_capacity_override: 'true',
        },
      ]);
      await expect.element(alex).toBeChecked();
      await expect.element(robin).toBeChecked();
      await expect.element(override).toBeChecked();
      await expect.element(warning).toHaveTextContent('(2/1)');
    },
  );

  it.each(['other destination', 'team only', 'time only'] as const)(
    'AssignmentPage_ActiveCapacityOverrideWith%s_Expect_RequestFlagOmittedOutsideChangedOverriddenDestination',
    async (change) => {
      // Arrange
      const data = capacityOverrideData();
      data.timeSlots[1].max_bookings = 2;
      const team = data.teams![0];
      const editedAppointment = new Date(slot.start);
      editedAppointment.setHours(19, 15, 0, 0);
      vi.mocked(fetch).mockResolvedValueOnce(
        change === 'other destination'
          ? saved(null, secondSlot, 'booking-Robin')
          : saved(
              change === 'team only' ? team : null,
              slot,
              'booking-a',
              false,
              change === 'time only' ? editedAppointment.toISOString() : null,
            ),
      );
      render(AssignmentPage, { data });
      const cell = page.getByTestId('time-slot-cell').nth(0);
      const override = cell.getByRole('checkbox', {
        name: 'Zusätzliche Buchungen erlauben',
        exact: true,
      });
      await override.click();

      // Act
      if (change === 'other destination') {
        await page
          .getByTestId('time-slot-cell')
          .nth(1)
          .getByRole('checkbox', { name: 'Robin Family', exact: true })
          .click();
      } else if (change === 'team only') {
        await cell
          .getByRole('combobox', { name: 'Team: Alex Family', exact: true })
          .selectOptions(team.documentId);
      } else {
        changeTime(
          cell
            .getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true })
            .element() as HTMLInputElement,
          '19:15',
          'change',
        );
      }
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      expect(fetch).toHaveBeenCalledOnce();
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      const body = vi.mocked(fetch).mock.calls[0][1]!.body as FormData;
      expect(body.has('allow_capacity_override')).toBe(false);
      await expect.element(override).toBeChecked();
      if (change === 'other destination') {
        expect(body.get('timeSlotId')).toBe(secondSlot.documentId);
        await expect
          .element(
            page
              .getByTestId('time-slot-cell')
              .nth(1)
              .getByRole('checkbox', { name: 'Robin Family', exact: true }),
          )
          .toBeChecked();
      } else {
        expect(body.has('timeSlotId')).toBe(false);
        if (change === 'team only') {
          expect(body.get('teamId')).toBe(team.documentId);
          await expect
            .element(cell.getByRole('combobox', { name: 'Team: Alex Family', exact: true }))
            .toHaveValue(team.documentId);
        } else {
          expect(body.get('assigned_time_slot_overwrite')).toBe(
            JSON.stringify(editedAppointment.toISOString()),
          );
          await expect
            .element(cell.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true }))
            .toHaveValue('19:15');
        }
      }
      expect(unloadPrevented()).toBe(false);
    },
  );

  it('AssignmentPage_CapacityOverrideRemount_Expect_UncheckedNewInstanceWithoutRemovingSavedOverCapacityBookings', async () => {
    // Arrange
    const data = capacityOverrideData();
    data.bookings.find((booking) => booking.documentId === 'booking-Robin')!.confirmation = {
      id: 'confirmation-robin',
      assigned_time_slot: slot,
      confirmation_sent: false,
    };
    const snapshot = structuredClone(data);
    const view = render(AssignmentPage, { data });
    const cell = page.getByTestId('time-slot-cell').nth(0);
    const override = cell.getByRole('checkbox', {
      name: 'Zusätzliche Buchungen erlauben',
      exact: true,
    });
    const charlie = cell.getByRole('checkbox', { name: 'Charlie Family', exact: true });

    // Act
    await override.click();

    // Assert
    await expect.element(override).toBeChecked();
    await expect.element(charlie).toBeEnabled();

    // Act
    await view.unmount();
    render(AssignmentPage, { data: structuredClone(data) });

    // Assert
    await expect.element(override).not.toBeChecked();
    await expect.element(charlie).toBeDisabled();
    for (const name of ['Alex Family', 'Robin Family']) {
      const current = cell.getByRole('checkbox', { name, exact: true });
      await expect.element(current).toBeChecked();
      await expect.element(current).toBeEnabled();
    }
    await expect.element(cell.getByTestId('capacity-warning')).toHaveTextContent('(2/1)');
    expect(data).toEqual(snapshot);
    expect(fetch).not.toHaveBeenCalled();
    expect(unloadPrevented()).toBe(false);
  });

  it.each(['deadline', 'bookings', 'slots'] as const)(
    'AssignmentPage_CapacityOverrideWith%sGate_Expect_DisabledControlAndNoBypass',
    async (gate) => {
      // Arrange
      const data = capacityOverrideData();
      if (gate === 'deadline') data.config!.route_planning_deadline = '2026-12-01T00:00:00Z';
      if (gate === 'bookings') data.bookingsError = 'Booking inventory unavailable';
      if (gate === 'slots') data.error = 'Slot inventory unavailable';
      render(AssignmentPage, { data });
      const cell = page.getByTestId('time-slot-cell').nth(0);
      const override = cell.getByRole('checkbox', {
        name: 'Zusätzliche Buchungen erlauben',
        exact: true,
      });

      // Assert
      await expect.element(override).toBeDisabled();

      // Act
      const input = override.element() as HTMLInputElement;
      input.checked = true;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      await expect.element(override).not.toBeChecked();
      await expect
        .element(cell.getByRole('checkbox', { name: 'Robin Family', exact: true }))
        .toBeDisabled();
      expect(fetch).not.toHaveBeenCalled();
      expect(unloadPrevented()).toBe(false);
    },
  );

  it('AssignmentPage_DestinationFillsBeforeRetry_Expect_RetainedFailedIntentWithoutAnotherWrite', async () => {
    // Arrange
    const data = confirmedData();
    setSlotCapacity(data, 2);
    data.bookings[0].confirmation!.confirmation_sent = false;
    for (const firstName of ['Robin', 'Charlie']) {
      data.bookings.push({
        ...structuredClone(requestData.bookings[0]),
        documentId: `booking-${firstName}`,
        contact_person: {
          first_name: firstName,
          last_name: 'Family',
          email: `${firstName}@example.test`,
        },
      });
    }
    vi.mocked(fetch)
      .mockResolvedValueOnce(failed())
      .mockResolvedValueOnce(saved(null, slot, 'booking-Charlie'))
      .mockResolvedValueOnce(saved(null, slot, 'booking-Robin'));
    render(AssignmentPage, { data });
    const cell = page.getByTestId('time-slot-cell').nth(0);
    const robin = cell.getByRole('checkbox', { name: 'Robin Family', exact: true });
    const charlie = cell.getByRole('checkbox', { name: 'Charlie Family', exact: true });

    // Act
    await robin.click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(page.getByTestId('autosave-error')).toHaveTextContent(recoveryMessage);
    await expect.element(robin).not.toBeChecked();

    // Act
    await charlie.click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(charlie).toBeChecked();
    await expect.element(cell.getByTestId('capacity-warning')).toHaveTextContent('(2/2)');

    // Act
    await page.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    expect(fetch).toHaveBeenCalledTimes(2);
    await expect.element(robin).not.toBeChecked();
    await expect.element(charlie).toBeChecked();
    await expect
      .element(page.getByRole('group', { name: 'Nicht gespeichert: Robin Family', exact: true }))
      .toHaveTextContent('Dieser Zeitslot ist voll.');
    expect(unloadPrevented()).toBe(true);

    // Act
    await cell
      .getByRole('checkbox', { name: 'Zusätzliche Buchungen erlauben', exact: true })
      .click();
    await page.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    expect(fetch).toHaveBeenCalledTimes(3);
    const writes = vi.mocked(fetch).mock.calls.map(([, options]) => options!.body as FormData);
    expect(writes.map((body) => body.get('allow_capacity_override'))).toEqual([null, null, 'true']);
    await expect.element(robin).toBeChecked();
    await expect.element(charlie).toBeChecked();
    await expect.element(cell.getByTestId('capacity-warning')).toHaveTextContent('(3/2)');
    expect(unloadPrevented()).toBe(false);
  });

  it.each([
    ['2030-12-06T18:30:00.000Z', '06.12.2030 19:30 Uhr'],
    [null, '05.12.2030 18:00 Uhr'],
  ] as const)(
    'AssignmentPage_LoadedEmailAppointment%s_Expect_ExistingSlotAndTeamWithExactDetails',
    async (override, appointment) => {
      // Arrange
      const options = new Intl.DateTimeFormat().resolvedOptions();
      vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
        ...options,
        timeZone: 'Europe/Berlin',
      });
      const data = confirmedData();
      const booking = data.bookings[0];
      booking.contact_person.first_name = 'Grace';
      booking.contact_person.last_name = 'Bravo';
      const team = { documentId: 'team-current', name: 'Current team', date: '2030-12-05' };
      const originalSlot = {
        ...slot,
        documentId: 'admin-slot-1',
        start: '2030-12-05T17:00:00.000Z',
        end: '2030-12-05T17:30:00.000Z',
      };
      data.teams = [team];
      data.timeSlots = [originalSlot];
      booking.time_slots = [originalSlot];
      Object.assign(booking.confirmation!, {
        assigned_team: team,
        assigned_time_slot: originalSlot,
        assigned_time_slot_overwrite: override,
        confirmation_sent: false,
        additional_hint_text: 'Keep current membership',
      });

      // Act
      render(AssignmentPage, { data });

      // Assert
      const cell = page.getByTestId('time-slot-cell').nth(0);
      await expect.element(cell).toHaveAttribute('data-slot-id', originalSlot.documentId);
      const row = cell.getByRole('group', { name: 'Grace Bravo', exact: true });
      await expect.element(row).toHaveAttribute('data-booking-id', booking.documentId);
      await expect
        .element(row.getByRole('combobox', { name: 'Team: Grace Bravo', exact: true }))
        .toHaveValue(team.documentId);
      await expect.element(row.getByTestId('effective-appointment')).not.toBeInTheDocument();

      // Act
      await row.getByRole('button', { name: 'Details: Grace Bravo', exact: true }).click();

      // Assert
      const details = page.getByTestId('booking-details');
      await expect.element(details).toBeVisible();
      const effectiveAppointment = details.getByTestId('effective-appointment').element();
      expect(effectiveAppointment.textContent).toBe(appointment);
      expect(effectiveAppointment.parentElement).toBe(detailValue(details, 'Termin'));
      expect(detailValue(details, 'Team').textContent).toBe('Current team (05.12.2030)');
      expect(detailValue(details, 'Bestätigungshinweis').textContent).toBe(
        'Keep current membership',
      );
      expect(detailValue(details, 'Versandstatus')).toHaveTextContent(/^Bestätigung ausstehend$/);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it.each([true, false])(
    'AssignmentPage_TimeAcknowledgmentCatalogContainsTeam%s_Expect_AuthoritativeTeamReplacementWithoutMembershipReplay',
    async (catalogContainsTeam) => {
      // Arrange
      const data = confirmedData();
      const first = { documentId: 'team-a', name: 'First', date: '2026-12-07' };
      const second = { ...first, documentId: 'team-b', name: 'Second' };
      data.teams = catalogContainsTeam ? [first, second] : [first];
      Object.assign(data.bookings[0].confirmation!, {
        assigned_team: first,
        confirmation_sent: false,
        assigned_time_slot_overwrite: new Date(2026, 11, 7, 20, 45).toISOString(),
      });
      const override = new Date(2026, 11, 7, 19, 15).toISOString();
      vi.mocked(fetch).mockResolvedValue(saved(second, slot, 'booking-a', false, override));
      render(AssignmentPage, { data });
      const input = page.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true }).nth(0);
      await expect.element(input).toBeEnabled();

      // Act
      changeTime(input.element() as HTMLInputElement, '19:15', 'change');
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      expect(Object.fromEntries(vi.mocked(fetch).mock.calls[0][1]!.body as FormData)).toEqual({
        bookingId: 'booking-a',
        assigned_time_slot_overwrite: JSON.stringify(override),
      });
      if (catalogContainsTeam) {
        await expect
          .element(page.getByRole('combobox', { name: 'Team: Alex Family', exact: true }).nth(0))
          .toHaveValue(second.documentId);
      }
      await withBookingDetails('Alex Family', async (details) => {
        const summary = details.getByTestId('effective-appointment');
        expect(detailValue(details, 'Team')).toHaveTextContent('Second (');
        await expect.element(summary).toHaveTextContent(appointmentLabel(override));
      });
    },
  );

  it('AssignmentPage_InvalidSentAppointment_Expect_ActionableFailureWithoutWriteAndExplicitRestore', async () => {
    // Arrange
    const data = confirmedData();
    data.teams = [{ documentId: 'team-a', name: 'North', date: '2026-12-07' }];
    data.bookings[0].confirmation!.assigned_time_slot_overwrite = 'Invalid appointment';
    render(AssignmentPage, { data });
    await expandBookingCopies();
    const select = page.getByRole('combobox', { name: 'Team: Alex Family', exact: true }).nth(1);

    // Act
    await select.selectOptions('team-a');

    // Assert
    const pending = page.getByRole('group', {
      name: 'Nicht gespeichert: Alex Family',
      exact: true,
    });
    await expect.element(pending).toHaveTextContent('Der gespeicherte Termin ist ungültig');
    await expect.element(select).toBeDisabled();
    expect(fetch).not.toHaveBeenCalled();
    expect(unloadPrevented()).toBe(true);

    // Act
    await pending
      .getByRole('button', { name: 'Gespeicherten Wert wiederherstellen', exact: true })
      .click();

    // Assert
    await expect.element(select).toBeEnabled();
    expect(fetch).not.toHaveBeenCalled();
    expect(unloadPrevented()).toBe(false);
  });

  it.each(['slot', 'team'] as const)(
    'AssignmentPage_SentWithoutAppointment%s_Expect_ComposedPreviewApprovalCancellationAndFailedRetryRetainFlagUntilAcknowledgment',
    async (mode) => {
      // Arrange
      const data = confirmedData();
      const team = { documentId: 'team-next', name: 'Tomorrow', date: '2026-12-07' };
      data.teams = [team];
      Object.assign(data.bookings[0].confirmation!, {
        assigned_time_slot: null,
        assigned_time_slot_overwrite: null,
      });
      const next = new Date(secondSlot.start);
      if (mode === 'team') next.setFullYear(2026, 11, 7);
      const expectedOverride = mode === 'team' ? next.toISOString() : null;
      const expectedStart = expectedOverride ?? secondSlot.start;
      let complete!: (response: Response) => void;
      vi.mocked(fetch).mockImplementation(
        () =>
          new Promise((resolve) => {
            complete = resolve;
          }),
      );
      const view = render(AssignmentPage, { data });
      await expandBookingCopies();
      const row = page.getByTestId('time-slot-cell').nth(1);
      const select = row.getByRole('combobox', { name: 'Team: Alex Family', exact: true });
      const checkbox = row.getByRole('checkbox', { name: 'Alex Family', exact: true });
      const approval = page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true });
      const pending = page.getByRole('group', {
        name: 'Nicht gespeichert: Alex Family',
        exact: true,
      });
      const expectedPatch = {
        timeSlotId: secondSlot.documentId,
        ...(mode === 'team'
          ? {
              teamId: team.documentId,
              assigned_time_slot_overwrite: JSON.stringify(expectedOverride),
            }
          : {}),
      };
      async function chooseAssignment(): Promise<void> {
        if (mode === 'team') await select.selectOptions(team.documentId);
        else await checkbox.click();
      }
      async function expectUnassignedSent(
        details: ReturnType<typeof page.getByTestId>,
        locked: boolean,
      ): Promise<void> {
        await expect.element(select).toHaveValue('');
        await expect.element(checkbox).not.toBeChecked();
        await expect
          .element(details.getByTestId('confirmation-status'))
          .toHaveTextContent('Als gesendet markiert');
        expect(detailValue(details, 'Termin')).toHaveTextContent(/^—$/);
        await expect.element(details.getByRole('combobox', { name: /^Zeitslot:/ })).toHaveValue('');
        if (locked) expectAssignmentControlsLocked();
      }
      async function expectApprovalCopy(): Promise<void> {
        await expect.element(approval).toHaveTextContent('Bestätigung als gesendet markiert');
        await expect.element(approval).toHaveTextContent('aktualisierte Bestätigung');
        await expect
          .element(approval)
          .toHaveTextContent(
            `Besuchstermin: Nicht zugewiesen → ${appointmentLabel(expectedStart)}`,
          );
        if (mode === 'team') {
          expect(approval.element().textContent).toContain(
            `\nTeam: Nicht zugewiesen → ${team.name} (${formatAdminCalendarDate(team.date)})`,
          );
        } else {
          await expect.element(approval).not.toHaveTextContent('Team:');
        }
      }
      async function expectSavedTeamAppointment(
        details: ReturnType<typeof page.getByTestId>,
      ): Promise<void> {
        await expect
          .element(details.getByTestId('confirmation-status'))
          .toHaveTextContent(
            mode === 'team' ? 'Bestätigung ausstehend' : 'Besuchstermin ohne Team',
          );
        await expect
          .element(details.getByTestId('effective-appointment'))
          .toHaveTextContent(appointmentLabel(expectedStart));
        expect(detailValue(details, 'Team').textContent).toBe(
          mode === 'team' ? `${team.name} (${formatAdminCalendarDate(team.date)})` : '—',
        );
        await expect
          .element(details.getByRole('combobox', { name: /^Zeitslot:/ }))
          .toHaveValue(secondSlot.documentId);
      }
      async function expectSavedRow(): Promise<void> {
        await expect.element(select).toHaveValue(mode === 'team' ? team.documentId : '');
        await expect.element(checkbox).toBeChecked();
        expectAssignmentForms([expectedPatch, expectedPatch]);
        expect(unloadPrevented()).toBe(false);
      }

      // Act / Assert
      await expect.element(select).not.toHaveTextContent('Konfliktprüfung nicht verfügbar');
      await withBookingDetails('Alex Family', (details) => expectUnassignedSent(details, false));
      expect(fetch).not.toHaveBeenCalled();
      expect(unloadPrevented()).toBe(false);

      // Act
      if (mode === 'team') (select.element() as HTMLSelectElement).focus();
      await chooseAssignment();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      await expect.element(approval).toBeVisible();
      await expectApprovalCopy();
      const approvalMessage = approval.element().textContent;
      expectAssignmentForms([]);
      for (const copy of page.getByRole('checkbox', { name: 'Alex Family', exact: true }).all())
        await expect.element(copy).toBeDisabled();

      // Act
      if (mode === 'team') await userEvent.keyboard('{Escape}');
      else await approval.getByRole('button', { name: 'Abbrechen', exact: true }).click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      await expect.element(approval).not.toBeInTheDocument();
      if (mode === 'team') await expect.element(select).toHaveFocus();
      await withBookingDetails('Alex Family', (details) => expectUnassignedSent(details, false));
      expect(fetch).not.toHaveBeenCalled();
      expect(unloadPrevented()).toBe(false);

      // Act
      await chooseAssignment();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      await expect.element(approval).toBeVisible();
      expectAssignmentForms([]);

      // Act
      await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      expectAssignmentForms([expectedPatch]);
      await withBookingDetails('Alex Family', (details) => expectUnassignedSent(details, true));

      // Act
      complete(failed());

      // Assert
      await expect.element(page.getByTestId('autosave-error')).toHaveTextContent(recoveryMessage);
      await expect
        .element(pending)
        .toHaveTextContent(`Besuchstermin: Nicht zugewiesen → ${appointmentLabel(expectedStart)}`);
      await withBookingDetails('Alex Family', (details) => expectUnassignedSent(details, true));
      expect(unloadPrevented()).toBe(true);

      // Act
      await pending.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      await expectApprovalCopy();
      expect(approval.element().textContent).toBe(approvalMessage);
      expectAssignmentForms([expectedPatch]);

      // Act
      await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      expectAssignmentForms([expectedPatch, expectedPatch]);
      await expect.element(page.getByTestId('autosave-loading')).toBeVisible();
      const details = await openBookingDetails('Alex Family', 0);
      const openDialog = details.element();
      await expectUnassignedSent(details, true);
      expect(unloadPrevented()).toBe(true);

      // Act
      complete(
        saved(mode === 'team' ? team : null, secondSlot, 'booking-a', false, expectedOverride),
      );

      // Assert
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      await expect.element(page.getByTestId('autosave-error')).not.toBeInTheDocument();
      await expect.element(pending).not.toBeInTheDocument();
      await expect.element(details).toBeVisible();
      expect(details.element()).toBe(openDialog);
      await expectSavedTeamAppointment(details);

      // Act
      await details.getByRole('button', { name: 'Schließen', exact: true }).click();
      await expandBookingCopies();

      // Assert
      await expectSavedRow();

      // Act
      await view.unmount();
      const reloaded = structuredClone(data);
      Object.assign(reloaded.bookings[0].confirmation!, {
        assigned_time_slot: secondSlot,
        assigned_team: mode === 'team' ? team : null,
        assigned_time_slot_overwrite: expectedOverride,
        confirmation_sent: false,
      });
      render(AssignmentPage, { data: reloaded });
      await expandBookingCopies();

      // Assert
      await withBookingDetails('Alex Family', expectSavedTeamAppointment);
      await expectSavedRow();
    },
  );

  for (const { name, sent, override: overrideCase, assignedCount } of [
    ...[false, true].map((sent) => ({
      name: `AssignmentPage_SameDayTeamSwitchSent${sent}_Expect_OnlyTeamPatchAndNoSentWarning`,
      sent,
      override: '2026-12-06T17:15:00Z',
      assignedCount: 1,
    })),
    ...[null, '2026-12-06T18:15:43.987Z'].flatMap((override) =>
      [1, 2].map((assignedCount) => ({
        name: `AssignmentPage_InternalSentTeamSwitchOverride${override}Capacity${assignedCount === 1 ? 'full' : 'overfull'}_Expect_OneTeamFieldAndUnchangedFamilyFields`,
        sent: true,
        override,
        assignedCount,
      })),
    ),
  ]) {
    it(name, async () => {
      // Arrange
      const data = confirmedData();
      const first = { documentId: 'team-a', name: 'First', date: '2026-12-06' };
      const second = { ...first, documentId: 'team-b', name: 'Second' };
      data.teams = [first, second];
      const override = overrideCase;
      const hint = 'Saved family hint';
      Object.assign(data.bookings[0].confirmation!, {
        assigned_team: first,
        confirmation_sent: sent,
        assigned_time_slot_overwrite: override,
        additional_hint_text: hint,
      });
      if (assignedCount === 2) {
        data.bookings.push({
          ...structuredClone(data.bookings[0]),
          documentId: 'booking-other',
          contact_person: {
            first_name: 'Other',
            last_name: 'Family',
            email: 'other@example.test',
          },
          confirmation: {
            id: 'confirmation-other',
            assigned_time_slot: slot,
            confirmation_sent: true,
          },
        });
      }
      let acknowledge!: (response: Response) => void;
      vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => (acknowledge = resolve)));
      vi.mocked(TimeSlotGrid).mockClear();
      const view = render(AssignmentPage, { data });
      const grid = vi.mocked(TimeSlotGrid).mock.calls.at(-1)![1];
      const select = page.getByRole('combobox', { name: 'Team: Alex Family', exact: true }).nth(0);
      const row = page.getByTestId('time-slot-cell').nth(0);

      // Assert
      await expect
        .element(row.getByTestId('capacity-warning'))
        .toHaveTextContent(`(${assignedCount}/1)`);
      await expect.element(select).toBeEnabled();
      await expect
        .element(row.getByRole('checkbox', { name: 'Alex Family', exact: true }))
        .toBeEnabled();
      await expect
        .element(row.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true }))
        .toBeEnabled();
      expect(
        select.element().querySelector<HTMLOptionElement>('option[value="team-b"]')!.disabled,
      ).toBe(false);

      // Act
      (select.element() as HTMLSelectElement).focus();
      await select.selectOptions(second.documentId);
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      expect(page.getByRole('dialog').all()).toHaveLength(0);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(Object.fromEntries(vi.mocked(fetch).mock.calls[0][1]!.body as FormData)).toEqual({
        bookingId: 'booking-a',
        teamId: second.documentId,
      });
      await expect.element(select).toHaveValue(first.documentId);
      expect(
        grid.bookings.find((booking) => booking.documentId === 'booking-a')!.confirmation
          ?.assigned_team,
      ).toEqual(first);

      // Act
      acknowledge(
        savedAssignment({
          documentId: 'confirmation-a',
          bookingId: 'booking-a',
          assigned_time_slot: slot,
          assigned_team: second,
          assigned_time_slot_overwrite: override,
          additional_hint_text: hint,
          confirmationSent: sent,
        }),
      );

      // Assert
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      await expect.element(select).toHaveValue(second.documentId);
      if (sent) await expect.element(select).toHaveFocus();
      expect(
        grid.bookings.find((booking) => booking.documentId === 'booking-a')!.confirmation,
      ).toEqual({
        id: 'confirmation-a',
        documentId: 'confirmation-a',
        assigned_time_slot: {
          documentId: slot.documentId,
          start: slot.start,
          end: slot.end,
        },
        assigned_team: second,
        assigned_time_slot_overwrite: override,
        assigned_visit_duration_ms: null,
        additional_hint_text: hint,
        confirmation_sent: sent,
      });
      await withBookingDetails('Alex Family', async (details) => {
        const summary = details.getByTestId('effective-appointment');
        await expect.element(summary).toHaveTextContent(appointmentLabel(override ?? slot.start));
        expect(detailValue(details, 'Team')).toHaveTextContent('Second (');
        await expect
          .element(details.getByTestId('confirmation-status'))
          .toHaveTextContent(sent ? 'Als gesendet markiert' : 'Bestätigung ausstehend');
        await expect
          .element(details.getByRole('combobox', { name: /^Zeitslot:/ }))
          .toHaveValue(slot.documentId);
        if (sent)
          await expect
            .element(details.getByRole('link', { name: 'Bestätigung vorbereiten', exact: true }))
            .not.toBeInTheDocument();
      });
      expect(page.getByRole('dialog').all()).toHaveLength(0);
      await expect
        .element(page.getByRole('group', { name: 'Nicht gespeichert: Alex Family', exact: true }))
        .not.toBeInTheDocument();
      expect(grid.schedulingInputs.has('booking-a')).toBe(false);
      expect(fetch).toHaveBeenCalledOnce();
      expect(unloadPrevented()).toBe(false);

      if (overrideCase !== 'composed') {
        // Act
        await view.unmount();
        data.bookings[0].confirmation!.assigned_team = second;
        render(AssignmentPage, { data });

        // Assert
        await expect.element(select).toHaveValue(second.documentId);
        await withBookingDetails('Alex Family', async (details) => {
          const summary = details.getByTestId('effective-appointment');
          await expect.element(summary).toHaveTextContent(appointmentLabel(override ?? slot.start));
          expect(detailValue(details, 'Team').textContent).toBe(
            `Second (${formatAdminCalendarDate(second.date)})`,
          );
        });
        expect(fetch).toHaveBeenCalledOnce();
      }
    });
  }

  it('AssignmentPage_CurrentTeamFromOtherRow_Expect_NoOpOnAssignedRowAndNewRowClockWithoutCheckboxFirst', async () => {
    // Arrange
    const data = confirmedData();
    const tomorrow = { documentId: 'team-a', name: 'Tomorrow', date: '2026-12-08' };
    const later = { ...tomorrow, documentId: 'team-b', name: 'Later' };
    const initialOverride = '2026-12-09T20:45:43.987Z';
    const composed = new Date(slot.start);
    composed.setFullYear(2026, 11, 8);
    const moved = new Date(secondSlot.start);
    moved.setFullYear(2026, 11, 8);
    const edited = new Date(composed);
    edited.setHours(10, 15, 0, 0);
    data.teams = [tomorrow, later];
    Object.assign(data.bookings[0].confirmation!, {
      confirmation_sent: false,
      assigned_time_slot: secondSlot,
      assigned_time_slot_overwrite: initialOverride,
    });
    vi.mocked(fetch)
      .mockResolvedValueOnce(saved(tomorrow, slot, 'booking-a', false, composed.toISOString()))
      .mockResolvedValueOnce(saved(tomorrow, slot, 'booking-a', false, edited.toISOString()))
      .mockResolvedValueOnce(saved(tomorrow, slot, 'booking-a', false, composed.toISOString()))
      .mockResolvedValueOnce(saved(later, slot, 'booking-a', false, composed.toISOString()))
      .mockResolvedValueOnce(saved(later, secondSlot, 'booking-a', false, moved.toISOString()));
    let view = render(AssignmentPage, { data });
    await expandBookingCopies();
    const sourceRow = page.getByTestId('time-slot-cell').nth(0);
    const targetRow = page.getByTestId('time-slot-cell').nth(1);
    const teamLabel = { name: 'Team: Alex Family', exact: true };
    const sourceSelect = sourceRow.getByRole('combobox', teamLabel);
    const targetSelect = targetRow.getByRole('combobox', teamLabel);
    const time = sourceRow.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true });
    const approval = page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true });
    const approve = approval.getByRole('button', { name: 'Ja, fortfahren' });
    const expectedForms: Record<string, string>[] = [
      {
        timeSlotId: 'slot-a',
        teamId: 'team-a',
        assigned_time_slot_overwrite: JSON.stringify(composed.toISOString()),
      },
      { assigned_time_slot_overwrite: JSON.stringify(edited.toISOString()) },
      { assigned_time_slot_overwrite: JSON.stringify(composed.toISOString()) },
      { teamId: 'team-b' },
      { timeSlotId: 'slot-b', assigned_time_slot_overwrite: JSON.stringify(moved.toISOString()) },
    ];

    // Act
    (sourceSelect.element() as HTMLSelectElement).focus();
    await sourceSelect.selectOptions(tomorrow.documentId);

    // Assert
    await expect.element(approval).toHaveTextContent('anderen Tag');
    await expect.element(approval).toHaveTextContent(appointmentLabel(composed.toISOString()));
    await expect.element(approval).not.toHaveTextContent('Bestätigung als gesendet markiert');
    expectAssignmentForms([]);

    // Act
    (approval.getByRole('button', { name: 'Abbrechen' }).element() as HTMLButtonElement).focus();
    await userEvent.keyboard('{Enter}');

    // Assert
    await expect.element(sourceSelect).toHaveFocus();
    await expect.element(sourceSelect).toHaveValue('');
    expectAssignmentForms([]);
    await withBookingDetails('Alex Family', async (details) => {
      await expect
        .element(details.getByTestId('effective-appointment'))
        .toHaveTextContent(appointmentLabel(initialOverride));
    });

    // Act
    (sourceSelect.element() as HTMLSelectElement).focus();
    await sourceSelect.selectOptions(tomorrow.documentId);
    (approve.element() as HTMLButtonElement).focus();
    await userEvent.keyboard('{Enter}');
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(sourceSelect).toHaveValue(tomorrow.documentId);
    await expect.element(sourceSelect).toHaveFocus();
    await expandBookingCopies();
    await expect.element(targetSelect).toHaveValue('');
    await expect.element(time).toHaveValue(localClock(slot.start));
    expectAssignmentForms(expectedForms.slice(0, 1));

    // Act
    await time.fill('10:15');
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(time).toBeEnabled();
    expectAssignmentForms(expectedForms.slice(0, 2));

    // Act
    sourceSelect.element().dispatchEvent(new Event('change', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(time).toHaveValue('10:15');
    await expect.element(approval).not.toBeInTheDocument();
    expectAssignmentForms(expectedForms.slice(0, 2));

    // Act
    await time.fill(localClock(slot.start));
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(time).toBeEnabled();
    expectAssignmentForms(expectedForms.slice(0, 3));

    for (const [select, savedTeam, requestCount] of [
      [sourceSelect, tomorrow.documentId, 3],
      [targetSelect, '', 4],
    ] as const) {
      // Act
      (select.element() as HTMLSelectElement).focus();
      await select.selectOptions(later.documentId);

      // Assert
      await expect.element(approval).toHaveTextContent('Teamtag 08.12.2026');
      await expect.element(approval).toHaveTextContent('nicht zum Tag des gewählten Zeitslots');
      expectAssignmentForms(expectedForms.slice(0, requestCount));

      // Act
      await userEvent.keyboard('{Escape}');

      // Assert
      await expect.element(select).toHaveValue(savedTeam);
      await expect.element(select).toHaveFocus();
      expectAssignmentForms(expectedForms.slice(0, requestCount));

      // Act
      await select.selectOptions(later.documentId);
      (approve.element() as HTMLButtonElement).focus();
      await userEvent.keyboard('{Enter}');
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      await expect.element(approval).not.toBeInTheDocument();
      await expect.element(select).toHaveValue(later.documentId);
      await expect.element(select).toHaveFocus();
      expectAssignmentForms(expectedForms.slice(0, requestCount + 1));
      if (requestCount === 3) {
        // Act
        await view.unmount();
        Object.assign(data.bookings[0].confirmation!, {
          assigned_time_slot: slot,
          assigned_team: later,
          assigned_time_slot_overwrite: composed.toISOString(),
        });
        view = render(AssignmentPage, { data });
        await expandBookingCopies();

        // Assert
        await expect.element(sourceSelect).toHaveValue(later.documentId);
        await expect.element(time).toHaveValue(localClock(slot.start));
        await expect
          .element(
            sourceSelect.getByRole('option', {
              name: 'Anderer Tag: Later · Besuche: 1 · Aktuelles Team',
              exact: true,
            }),
          )
          .toBeInTheDocument();
        await expect.element(targetSelect).toHaveValue('');
      }
    }

    await expandBookingCopies();
    await expect.element(sourceSelect).toHaveValue('');
    await expect
      .element(targetRow.getByRole('checkbox', { name: 'Alex Family', exact: true }))
      .toBeChecked();

    // Act
    await view.unmount();
    Object.assign(data.bookings[0].confirmation!, {
      assigned_time_slot: secondSlot,
      assigned_time_slot_overwrite: moved.toISOString(),
    });
    render(AssignmentPage, { data });
    await expandBookingCopies();

    // Assert
    await expect.element(targetSelect).toHaveValue(later.documentId);
    await expect.element(sourceSelect).toHaveValue('');
    await withBookingDetails('Alex Family', async (details) => {
      await expect
        .element(details.getByTestId('effective-appointment'))
        .toHaveTextContent(appointmentLabel(moved.toISOString()));
      expect(detailValue(details, 'Team').textContent).toBe('Later (08.12.2026)');
    });
    expectAssignmentForms(expectedForms);
  });

  it.each(
    [true, false].flatMap((sent) =>
      (['retry', 'restore'] as const).map(
        (recovery) =>
          [`${recovery}${sent ? '' : 'AbsentConfirmationUnsent'}`, recovery, sent] as const,
      ),
    ),
  )(
    'AssignmentPage_FailedTeamSelection%s_Expect_SavedCountsAndLockedIntentUntilExplicitRecovery',
    async (_name, recovery, sent) => {
      // Arrange
      const data = confirmedData();
      if (!sent) Object.assign(data.bookings[0], { confirmation: null });
      const team = {
        documentId: 'team-next',
        name: 'Tomorrow',
        date: sent ? '2026-12-07' : '2026-12-06',
      };
      data.teams = [team];
      const initialConfirmation = structuredClone(data.bookings[0].confirmation);
      const before = slot.start;
      const override = sent ? new Date(before).toISOString() : null;
      const expectedPatch = {
        timeSlotId: secondSlot.documentId,
        teamId: team.documentId,
        ...(sent ? { assigned_time_slot_overwrite: JSON.stringify(override) } : {}),
      };
      let complete!: (response: Response) => void;
      vi.mocked(fetch).mockImplementation(
        () =>
          new Promise((resolve) => {
            complete = resolve;
          }),
      );
      vi.mocked(TimeSlotGrid).mockClear();
      const view = render(AssignmentPage, { data });
      let grid = vi.mocked(TimeSlotGrid).mock.calls.at(-1)![1];
      await expandBookingCopies();
      const row = page.getByTestId('time-slot-cell').nth(1);
      const select = row.getByRole('combobox', { name: 'Team: Alex Family', exact: true });
      const checkbox = row.getByRole('checkbox', { name: 'Alex Family', exact: true });
      const pending = page.getByRole('group', {
        name: 'Nicht gespeichert: Alex Family',
        exact: true,
      });
      async function expectSavedSelection(confirmation: typeof initialConfirmation): Promise<void> {
        expect(grid.bookings[0].confirmation).toEqual(confirmation);
        const assigned = confirmation?.assigned_time_slot?.documentId === secondSlot.documentId;
        await expect
          .element(select)
          .toHaveValue(assigned ? (confirmation?.assigned_team?.documentId ?? '') : '');
        expect(select.element().textContent).toContain(
          confirmation?.assigned_team ? 'Besuche: 1' : 'Besuche: 0',
        );
        if (assigned) await expect.element(checkbox).toBeChecked();
        else {
          await expect.element(checkbox).not.toBeChecked();
          expect(
            select.element().querySelector<HTMLOptionElement>('option:checked')!.textContent,
          ).toBe('Team zuweisen …');
        }
      }

      // Act
      await select.selectOptions(team.documentId);
      if (sent) await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      expectAssignmentForms([expectedPatch]);
      expectRowSchedulingLocked('Alex Family');
      await expectSavedSelection(initialConfirmation);
      expect(unloadPrevented()).toBe(true);

      // Act
      complete(failed());

      // Assert
      await expect.element(page.getByTestId('autosave-error')).toHaveTextContent(recoveryMessage);
      expectRowSchedulingLocked('Alex Family');
      await expectSavedSelection(initialConfirmation);
      await expect
        .element(pending)
        .toHaveTextContent(
          `Team: Nicht zugewiesen → ${team.name} (${formatAdminCalendarDate(team.date)})`,
        );
      if (!sent && recovery === 'retry') {
        await expect
          .element(pending)
          .toHaveTextContent(
            `Besuchstermin: Nicht zugewiesen → ${appointmentLabel(secondSlot.start)}`,
          );
        await expect
          .element(
            select.getByRole('option', {
              name: `${team.name} · Besuche: 0 · Frei in diesem Zeitslot`,
              exact: true,
            }),
          )
          .toBeInTheDocument();
      }
      if (sent) await expect.element(pending).not.toHaveTextContent('Besuchstermin:');
      expect(fetch).toHaveBeenCalledOnce();
      expect(unloadPrevented()).toBe(true);
      await withBookingDetails('Alex Family', async (details) => {
        if (sent) {
          await expect
            .element(details.getByTestId('effective-appointment'))
            .toHaveTextContent(appointmentLabel(before));
        } else {
          expect(detailValue(details, 'Termin')).toHaveTextContent(/^—$/);
        }
        await expect.element(details.getByRole('combobox', { name: /^Zeitslot:/ })).toBeDisabled();
        await expect
          .element(details.getByTestId('confirmation-status'))
          .toHaveTextContent(
            sent
              ? 'Als gesendet markiert'
              : 'Vor einer Bestätigung ist ein gültiger Besuchstermin nötig',
          );
      });
      // Act
      if (recovery === 'retry') {
        await pending.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
        if (sent) {
          await expect
            .element(page.getByRole('dialog'))
            .toHaveTextContent('Bestätigung als gesendet markiert');
          await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
        }
        await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

        // Assert
        expectAssignmentForms([expectedPatch, expectedPatch]);
        expect(page.getByRole('dialog').all()).toHaveLength(0);
        await expectSavedSelection(initialConfirmation);
        expectRowSchedulingLocked('Alex Family');
        expect(unloadPrevented()).toBe(true);

        // Act
        complete(saved(team, secondSlot, 'booking-a', false, override));

        // Assert
        await expect.element(page.getByTestId('autosave-success')).toBeVisible();
        if (!sent) {
          await expect
            .element(
              select.getByRole('option', {
                name: `${team.name} · Besuche: 1 · Aktuelles Team`,
                exact: true,
              }),
            )
            .toBeInTheDocument();
        }
      } else {
        await pending
          .getByRole('button', { name: 'Gespeicherten Wert wiederherstellen', exact: true })
          .click();
      }
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      await expect.element(select).toBeEnabled();
      expect(fetch).toHaveBeenCalledTimes(recovery === 'retry' ? 2 : 1);
      const finalConfirmation =
        recovery === 'retry'
          ? {
              id: 'confirmation-a',
              documentId: 'confirmation-a',
              assigned_time_slot: {
                documentId: secondSlot.documentId,
                start: secondSlot.start,
                end: secondSlot.end,
              },
              assigned_team: team,
              assigned_time_slot_overwrite: override,
              assigned_visit_duration_ms: null,
              additional_hint_text: null,
              confirmation_sent: false,
            }
          : initialConfirmation;
      await expectSavedSelection(finalConfirmation);
      await expect.element(pending).not.toBeInTheDocument();
      await expect.element(page.getByTestId('autosave-error')).not.toBeInTheDocument();
      expect(unloadPrevented()).toBe(false);

      // Act
      await view.unmount();
      data.bookings[0].confirmation = finalConfirmation;
      render(AssignmentPage, { data });
      grid = vi.mocked(TimeSlotGrid).mock.calls.at(-1)![1];
      await expandBookingCopies();

      // Assert
      await expectSavedSelection(finalConfirmation);
      await expect.element(select).toBeEnabled();
      await expect.element(checkbox).toBeEnabled();
      await expect.element(pending).not.toBeInTheDocument();
      await expect.element(page.getByTestId('autosave-error')).not.toBeInTheDocument();
      expect(fetch).toHaveBeenCalledTimes(recovery === 'retry' ? 2 : 1);
      expect(unloadPrevented()).toBe(false);
    },
  );

  it('AssignmentPage_FailedTeamTargetDeletedBeforeRetry_Expect_RetainedIntentAndNoSlotOnlyWrite', async () => {
    // Arrange
    const data = structuredClone(requestData);
    const target = { documentId: 'team-a', name: 'North', date: '2026-12-06' };
    data.teams = [target, { ...target, documentId: 'team-b', name: 'South' }];
    vi.mocked(fetch)
      .mockResolvedValueOnce(failed())
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            type: 'success',
            status: 200,
            data: JSON.stringify([{ deletedTeamId: 1 }, target.documentId]),
          }),
        ),
      )
      .mockResolvedValue(saved(null, secondSlot));
    render(AssignmentPage, { data });
    const select = page.getByRole('combobox', { name: 'Team: Alex Family', exact: true }).nth(1);
    const pending = page.getByRole('group', {
      name: 'Nicht gespeichert: Alex Family',
      exact: true,
    });

    // Act
    await select.selectOptions(target.documentId);
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(pending).toHaveTextContent(recoveryMessage);
    const remove = page.getByRole('button', { name: 'Team löschen: North', exact: true });
    await expect.element(remove).toBeEnabled();

    // Act
    await remove.click();
    await expect.element(remove).not.toBeInTheDocument();
    await pending.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
      '?/saveAssignment',
      '?/deleteTeam',
    ]);
    await expect.element(pending).toHaveTextContent('Team ist nicht mehr verfügbar');
    await expect.element(pending).toHaveTextContent('wähle anschließend ein anderes Team');
    await expect.element(select).toBeDisabled();
    for (const checkbox of page.getByRole('checkbox', { name: 'Alex Family', exact: true }).all()) {
      await expect.element(checkbox).not.toBeChecked();
    }
    expect(unloadPrevented()).toBe(true);

    // Act
    await pending.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    expect(fetch).toHaveBeenCalledTimes(2);
    await expect.element(pending).toHaveTextContent('Team ist nicht mehr verfügbar');

    // Act
    await pending
      .getByRole('button', { name: 'Gespeicherten Wert wiederherstellen', exact: true })
      .click();

    // Assert
    await expect.element(select).toBeEnabled();
    await expect.element(select).toHaveValue('');
    expect(select.element().textContent).toContain('South');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(unloadPrevented()).toBe(false);
  });

  it.each([
    [false, '2026-12-08T20:45:00.000Z'],
    [true, null],
    [true, '2026-12-08T20:45:00.000Z'],
  ] as const)(
    'AssignmentPage_TeamSelectionSent%sOverride%s_Expect_AtomicRowIntentAndCurrentFlagAppointmentRule',
    async (sent, override) => {
      // Arrange
      const data = confirmedData();
      const team = { documentId: 'team-next', name: 'Tomorrow', date: '2026-12-07' };
      data.teams = [team];
      data.bookings[0].confirmation!.confirmation_sent = sent;
      data.bookings[0].confirmation!.assigned_time_slot_overwrite = override;
      const effective = override ?? slot.start;
      const next = new Date(secondSlot.start);
      next.setFullYear(2026, 11, 7);
      const expectedOverride = sent ? new Date(effective).toISOString() : next.toISOString();
      const fetchMock = vi
        .fn()
        .mockResolvedValue(saved(team, secondSlot, 'booking-a', false, expectedOverride));
      vi.stubGlobal('fetch', fetchMock);
      render(AssignmentPage, { data });
      await expandBookingCopies();
      const row = page.getByTestId('time-slot-cell').nth(1);
      const select = row.getByRole('combobox', { name: 'Team: Alex Family', exact: true });

      // Act
      await select.selectOptions(team.documentId);

      // Assert
      await expect.element(page.getByRole('dialog')).toBeVisible();
      expect(fetchMock).not.toHaveBeenCalled();
      for (const checkbox of page
        .getByRole('checkbox', { name: 'Alex Family', exact: true })
        .all()) {
        await expect.element(checkbox).toBeDisabled();
      }
      await expect.element(page.getByRole('dialog')).toHaveTextContent(/Teamtag|anderen Tag/);

      // Act
      await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();

      // Assert
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      const form = fetchMock.mock.calls[0][1].body as FormData;
      expect(Object.fromEntries(form)).toEqual({
        bookingId: 'booking-a',
        timeSlotId: secondSlot.documentId,
        teamId: team.documentId,
        ...(!sent || override === null
          ? { assigned_time_slot_overwrite: JSON.stringify(expectedOverride) }
          : {}),
      });
    },
  );

  it('AssignmentPage_TeamSelectionCancel_Expect_NoChangesAndNativePromptRestored', async () => {
    // Arrange
    const data = confirmedData();
    data.teams = [{ documentId: 'team-next', name: 'Tomorrow', date: '2026-12-07' }];
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(AssignmentPage, { data });
    await expandBookingCopies();
    const select = page.getByRole('combobox', { name: 'Team: Alex Family', exact: true }).nth(1);

    // Act
    await select.selectOptions('team-next');
    await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();

    // Assert
    await expect.element(select).toHaveValue('');
    await expect.element(select).toBeEnabled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(unloadPrevented()).toBe(false);
    await expect
      .element(page.getByRole('checkbox', { name: 'Alex Family', exact: true }).nth(0))
      .toBeChecked();
  });

  it('AssignmentPage_TeamReadFailure_Expect_VisibleErrorAndIndependentBookingSaveWithoutEmptyTeamInventory', async () => {
    // Arrange
    const data = structuredClone(requestData);
    data.teams = null;
    data.teamsError = 'Teams konnten nicht geladen werden. Lade die Seite neu.';
    render(AssignmentPage, { data });
    // Assert
    await expect.element(page.getByRole('alert')).toHaveTextContent(data.teamsError);
    await expect.element(page.getByTestId('time-slot-cell').nth(0)).toBeVisible();
    expect(page.getByRole('button', { name: /Team erstellen/ }).all()).toHaveLength(0);
    const checkbox = page.getByRole('checkbox', { name: 'Alex Family', exact: true }).nth(0);
    await expect.element(checkbox).toBeEnabled();
    // Act
    await checkbox.click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
    // Assert
    await expect.element(checkbox).toBeChecked();
    await expect.element(page.getByTestId('autosave-success')).toBeVisible();
    expect(fetch).toHaveBeenCalledOnce();
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe('?/saveAssignment');
    await expect.element(page.getByRole('alert')).toHaveTextContent(data.teamsError);
  });

  it('AssignmentPage_ReadOnlyTeamEvents_Expect_HandlerGatesPreventDirtyWorkAndWrites', async () => {
    // Arrange
    const data = structuredClone(requestData);
    data.config!.route_planning_deadline = '2026-12-01T00:00:00Z';
    data.teams = [{ documentId: 'team-a', name: 'North', date: '2026-12-06' }];
    render(AssignmentPage, { data });
    const input = page.getByLabelText('Teamname: North');
    await expect.element(input).toBeDisabled();
    const element = input.element() as HTMLInputElement;
    const create = page.getByRole('button', { name: 'Team erstellen: 06.12.2026', exact: true });
    const remove = page.getByRole('button', { name: 'Team löschen: North', exact: true });
    // Act
    element.value = 'Forbidden rename';
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
    element.dispatchEvent(new FocusEvent('blur'));
    element.form!.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    create.element().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    remove.element().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    // Assert
    expect(fetch).not.toHaveBeenCalled();
    expect(unloadPrevented()).toBe(false);
    expect(page.getByTestId('team-card').all()).toHaveLength(1);
    await expect.element(create).toBeDisabled();
    await expect.element(remove).toBeDisabled();
    await expect.element(input).toHaveAttribute('aria-label', 'Teamname: North');
    expect(page.getByLabelText('Neuer Teamname: 06.12.2026').all()).toHaveLength(0);
    expect(data.teams[0].name).toBe('North');
  });

  it.each(['create', 'delete'] as const)(
    'AssignmentPage_Team%sFailure_Expect_RetainedIntentAndAuthoritativeRetryWithoutDuplicateWrites',
    async (operation) => {
      // Arrange
      const data = structuredClone(requestData);
      data.teams = [{ documentId: 'team-a', name: 'North', date: '2026-12-06' }];
      vi.mocked(fetch).mockResolvedValueOnce(failed());
      render(AssignmentPage, { data });
      // Act
      if (operation === 'create') {
        await page.getByRole('button', { name: 'Team erstellen: 06.12.2026', exact: true }).click();
        await page.getByLabelText('Neuer Teamname: 06.12.2026').fill('South');
        await userEvent.keyboard('{Enter}');
      } else {
        await page.getByRole('button', { name: 'Team löschen: North', exact: true }).click();
      }
      // Assert
      await expect.element(page.getByRole('alert')).toHaveTextContent(recoveryMessage);
      expect(page.getByTestId('team-card').all()).toHaveLength(1);
      expect(unloadPrevented()).toBe(true);
      await expect.element(page.getByTestId('autosave-success')).not.toBeInTheDocument();
      // Act
      let acknowledge!: (response: Response) => void;
      vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => (acknowledge = resolve)));
      const retry = page.getByRole('button', { name: 'Erneut versuchen', exact: true });
      const retryElement = retry.element() as HTMLButtonElement;
      retryElement.click();
      retryElement.click();
      // Assert
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(page.getByTestId('team-card').all()).toHaveLength(1);
      // Act
      acknowledge(
        operation === 'create'
          ? savedTeam('South', 'team-b', '2026-12-06')
          : new Response(
              JSON.stringify({
                type: 'success',
                status: 200,
                data: JSON.stringify([{ deletedTeamId: 1 }, 'team-a']),
              }),
            ),
      );
      // Assert
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      expect(page.getByTestId('team-card').all()).toHaveLength(operation === 'create' ? 2 : 0);
      expect(unloadPrevented()).toBe(false);
    },
  );

  it.each(['dirty', 'running', 'failed'] as const)(
    'AssignmentPage_Team%sLogout_Expect_ExistingLayoutGuardRetainsPendingWork',
    async (phase) => {
      // Arrange
      window.localStorage.clear();
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      const data = structuredClone(requestData);
      data.teams = [{ documentId: 'team-a', name: 'North', date: '2026-12-06' }];
      let acknowledge!: (response: Response) => void;
      if (phase === 'failed') vi.mocked(fetch).mockResolvedValueOnce(failed());
      else if (phase === 'running')
        vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => (acknowledge = resolve)));
      const view = render(LayoutEditorHarness, {
        data,
        wizardProps: null,
        assignmentProps: { data },
      });
      const input = page.getByLabelText('Teamname: North');
      // Act
      await input.fill('East');
      if (phase !== 'dirty')
        (input.element() as HTMLInputElement).dispatchEvent(new Event('change', { bubbles: true }));
      if (phase === 'failed')
        await expect.element(page.getByRole('alert')).toHaveTextContent(recoveryMessage);
      // Open without completing unfinished input by moving focus.
      (
        page
          .getByRole('button', { name: user.username, exact: true })
          .element() as HTMLButtonElement
      ).click();
      const logout = page.getByRole('button', { name: 'Abmelden', exact: true });
      await expect.element(logout).toBeVisible();
      const form = (logout.element() as HTMLButtonElement).form!;
      const prevented = vi.fn();
      form.addEventListener('submit', (event) => {
        prevented(event.defaultPrevented);
        event.preventDefault();
      });
      (logout.element() as HTMLButtonElement).click();
      // Assert
      expect(confirm).toHaveBeenCalledExactlyOnceWith(
        expect.stringMatching(/nicht synchronisierte.*verwerfen/i),
      );
      expect(prevented).toHaveBeenCalledExactlyOnceWith(true);
      await expect.element(input).toHaveValue('East');
      expect(unloadPrevented()).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(phase === 'dirty' ? 0 : 1);
      // Act
      if (phase === 'running') {
        acknowledge(savedTeam('East', 'team-a', '2026-12-06'));
        // Assert
        await expect.element(page.getByLabelText('Teamname: East')).toHaveValue('East');
      } else {
        await page
          .getByRole('button', { name: 'Gespeicherten Wert wiederherstellen', exact: true })
          .click();
        // Assert
        await expect.element(input).toHaveValue('North');
        await expect.element(input).toBeEnabled();
        await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
      }
      expect(unloadPrevented()).toBe(false);
      expect(fetch).toHaveBeenCalledTimes(phase === 'dirty' ? 0 : 1);
      if (phase === 'failed') {
        expect(fetch).toHaveBeenCalledWith(
          '?/renameTeam',
          expect.objectContaining({ method: 'POST' }),
        );

        // Act
        await view.unmount();
        render(AssignmentPage, { data: structuredClone(data) });

        // Assert
        await expect.element(input).toHaveValue('North');
        expect(fetch).toHaveBeenCalledOnce();
      }
    },
  );

  it('AssignmentPage_TeamCreationCancellationAndAcknowledgment_Expect_DefaultAvailableNameNoEarlyWriteAndFixedDay', async () => {
    // Arrange
    const data = structuredClone(requestData);
    data.timeSlots.push(thirdSlot);
    const date = '2026-12-06';
    const nextDate = '2026-12-07';
    const renamed = { documentId: 'team-a', name: 'North', date };
    const second = { documentId: 'team-b', name: 'Team 2', date };
    const duplicate = { ...renamed, documentId: 'new-team' };
    data.teams = [{ documentId: 'other-day', name: 'Team 1', date: nextDate }];
    function expectCreateRequest(callIndex: number, name: string): void {
      expect(fetch).toHaveBeenCalledTimes(callIndex + 1);
      const [url, options] = vi.mocked(fetch).mock.calls[callIndex];
      expect(url).toBe('?/createTeam');
      expect(options?.method).toBe('POST');
      expect(
        [...(options!.body as FormData).entries()].sort(([a], [b]) => a.localeCompare(b)),
      ).toEqual([
        ['date', date],
        ['name', name],
      ]);
    }

    let acknowledge!: (response: Response) => void;
    vi.mocked(fetch)
      .mockResolvedValueOnce(savedTeam('Team 1', renamed.documentId, date))
      .mockResolvedValueOnce(savedTeam(second.name, second.documentId, date))
      .mockResolvedValueOnce(savedTeam(renamed.name, renamed.documentId, date))
      .mockReturnValueOnce(new Promise((resolve) => (acknowledge = resolve)));
    const view = render(AssignmentPage, { data });
    for (const [day, suggestedName, cancellation] of [
      [date, 'Team 1', 'Escape'],
      [date, 'Team 1', 'Abbrechen'],
      [nextDate, 'Team 2', 'Escape'],
    ] as const) {
      const dayLabel = formatAdminCalendarDate(day);
      const create = page.getByRole('button', { name: `Team erstellen: ${dayLabel}`, exact: true });
      // Act
      await create.click();
      const input = page.getByLabelText(`Neuer Teamname: ${dayLabel}`);
      // Assert
      await expect.element(input).toHaveValue(suggestedName);
      await expect.element(input).toHaveFocus();
      expect(fetch).not.toHaveBeenCalled();
      expect(unloadPrevented()).toBe(true);
      // Act
      await input.fill('Discarded draft');
      if (cancellation === 'Escape') await userEvent.keyboard('{Escape}');
      else await page.getByRole('button', { name: cancellation, exact: true }).click();
      // Assert
      await expect.element(input).not.toBeInTheDocument();
      expect(unloadPrevented()).toBe(false);
      expect(fetch).not.toHaveBeenCalled();
      await expect.element(create).toHaveFocus();
    }
    const dateLabel = formatAdminCalendarDate(date);
    const create = page.getByRole('button', { name: `Team erstellen: ${dateLabel}`, exact: true });
    const day = page.getByTestId('day-group').filter({ has: create });
    const cards = day.getByTestId('team-card');
    const input = day.getByLabelText(`Neuer Teamname: ${dateLabel}`);
    for (const [index, name] of ['Team 1', 'Team 2'].entries()) {
      // Act
      await create.click();
      // Assert
      await expect.element(input).toHaveValue(name);
      // Act
      await userEvent.keyboard('{Enter}');
      // Assert
      const saved = day.getByLabelText(`Teamname: ${name}`, { exact: true });
      await expect.element(saved).toHaveValue(name);
      await expect.element(saved).toHaveFocus();
      expect(cards.all()).toHaveLength(index + 1);
      expectCreateRequest(index, name);
    }
    // Act
    await day.getByLabelText('Teamname: Team 1', { exact: true }).fill(renamed.name);
    await userEvent.keyboard('{Enter}');
    // Assert
    const renamedInput = day.getByLabelText('Teamname: North', { exact: true });
    await expect.element(renamedInput).toHaveValue(renamed.name);
    await expect.element(renamedInput).toHaveFocus();
    expect(fetch).toHaveBeenCalledTimes(3);
    // Act
    await renamedInput.fill('Discarded rename');
    await userEvent.keyboard('{Escape}');
    await create.click();
    // Assert
    await expect.element(renamedInput).toHaveValue(renamed.name);
    await expect.element(input).toHaveValue('Team 1');
    expect(fetch).toHaveBeenCalledTimes(3);
    // Act
    await input.fill('  North  ');
    await day.getByRole('button', { name: 'Team erstellen', exact: true }).click();
    // Assert
    expectCreateRequest(3, 'North');
    expect(cards.all()).toHaveLength(2);
    await expect.element(input).toBeDisabled();
    // Act
    acknowledge(savedTeam(duplicate.name, duplicate.documentId, date));
    // Assert
    const duplicates = day.getByLabelText('Teamname: North', { exact: true });
    await expect.element(duplicates.nth(1)).toHaveValue('North');
    await expect.element(duplicates.nth(0)).toHaveValue('North');
    expect(duplicates.all()).toHaveLength(2);
    expect(cards.all()).toHaveLength(3);
    expect(unloadPrevented()).toBe(false);

    // Act
    await view.unmount();
    render(AssignmentPage, {
      data: { ...data, teams: [...data.teams, renamed, second, duplicate] },
    });

    // Assert
    expect(cards.all()).toHaveLength(3);
    expect(duplicates.all()).toHaveLength(2);
    for (const team of [renamed, duplicate]) {
      const card = cards
        .all()
        .find((candidate) => candidate.element().getAttribute('data-team-id') === team.documentId);
      if (!card) throw new Error(`Missing team card ${team.documentId} on ${date}`);
      await expect.element(card).toBeVisible();
      await expect
        .element(card.getByLabelText(`Teamname: ${team.name}`, { exact: true }))
        .toHaveValue(team.name);
    }
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('AssignmentPage_TeamHeldRename_Expect_OtherTeamAndBookingSaveWithoutFocusSteal', async () => {
    // Arrange
    const data = structuredClone(requestData);
    const date = '2026-12-06';
    const firstSaved = { documentId: 'team-a', name: 'First saved', date };
    const secondSaved = { documentId: 'team-b', name: 'Second saved', date };
    data.teams = [
      { ...firstSaved, name: 'North' },
      { ...secondSaved, name: 'South' },
    ];
    let acknowledgeFirst!: (response: Response) => void;
    vi.mocked(fetch)
      .mockReturnValueOnce(new Promise((resolve) => (acknowledgeFirst = resolve)))
      .mockResolvedValueOnce(savedTeam(secondSaved.name, secondSaved.documentId, date))
      .mockResolvedValueOnce(saved(null, slot));
    const view = render(AssignmentPage, { data });
    const first = page.getByLabelText('Teamname: North', { exact: true });
    const firstDelete = page.getByRole('button', { name: 'Team löschen: North', exact: true });
    const second = page.getByLabelText('Teamname: South', { exact: true });
    const secondDelete = page.getByRole('button', { name: 'Team löschen: South', exact: true });
    const checkbox = page.getByTestId('booking-checkbox').nth(0);

    // Act
    await first.fill(firstSaved.name);
    await userEvent.keyboard('{Enter}');

    // Assert
    expect(fetch).toHaveBeenCalledOnce();
    await expect.element(first).toBeDisabled();
    await expect.element(firstDelete).toBeDisabled();
    await expect.element(second).toBeEnabled();
    await expect.element(secondDelete).toBeEnabled();
    expect(unloadPrevented()).toBe(true);

    // Act
    await second.fill(secondSaved.name);
    (second.element() as HTMLInputElement).blur();
    await checkbox.click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
    (checkbox.element() as HTMLInputElement).focus();

    // Assert
    const updatedSecond = page.getByLabelText('Teamname: Second saved', { exact: true });
    await expect.element(updatedSecond).toHaveValue(secondSaved.name);
    await expect.element(updatedSecond).toBeEnabled();
    await expect.element(checkbox).toBeChecked();
    await expect.element(first).toBeDisabled();
    expect(unloadPrevented()).toBe(true);
    expect(
      vi
        .mocked(fetch)
        .mock.calls.map(([url, options]) => [
          url,
          options?.method,
          [...(options!.body as FormData).entries()].sort(([a], [b]) => a.localeCompare(b)),
        ]),
    ).toEqual([
      [
        '?/renameTeam',
        'POST',
        [
          ['name', firstSaved.name],
          ['teamId', firstSaved.documentId],
        ],
      ],
      [
        '?/renameTeam',
        'POST',
        [
          ['name', secondSaved.name],
          ['teamId', secondSaved.documentId],
        ],
      ],
      [
        '?/saveAssignment',
        'POST',
        [
          ['bookingId', 'booking-a'],
          ['timeSlotId', slot.documentId],
        ],
      ],
    ]);

    // Act
    acknowledgeFirst(savedTeam(firstSaved.name, firstSaved.documentId, date));

    // Assert
    const updatedFirst = page.getByLabelText('Teamname: First saved', { exact: true });
    await expect.element(updatedFirst).toHaveValue(firstSaved.name);
    await expect.element(updatedFirst).toBeEnabled();
    await expect.element(checkbox).toHaveFocus();
    expect(unloadPrevented()).toBe(false);

    // Act
    await view.unmount();
    const reloaded = confirmedData();
    reloaded.bookings[0].confirmation!.confirmation_sent = false;
    reloaded.teams = [firstSaved, secondSaved];
    render(AssignmentPage, { data: reloaded });

    // Assert
    await expect.element(updatedFirst).toHaveValue(firstSaved.name);
    await expect.element(updatedSecond).toHaveValue(secondSaved.name);
    await expect.element(checkbox).toBeChecked();
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(unloadPrevented()).toBe(false);
  });

  it.each([false, true])(
    'AssignmentPage_AssignedTeamRenameWithOlderBookingAck%s_Expect_CurrentMetadataAndAuthoritativeConfirmation',
    async (heldBookingAck) => {
      // Arrange
      const data = confirmedData();
      const team = { documentId: 'team-a', name: 'North', date: '2026-12-06' };
      data.teams = [team];
      data.bookings[0].confirmation!.assigned_team = team;
      const before = structuredClone(data.bookings[0].confirmation!);
      const override = new Date(2026, 11, 6, 19, 15).toISOString();
      let acknowledgeBooking!: (response: Response) => void;
      if (heldBookingAck) {
        vi.mocked(fetch).mockReturnValueOnce(
          new Promise((resolve) => (acknowledgeBooking = resolve)),
        );
      }
      let acknowledge!: (response: Response) => void;
      vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => (acknowledge = resolve)));
      render(AssignmentPage, { data });
      const input = page.getByLabelText('Teamname: North', { exact: true });

      // Act
      if (heldBookingAck) {
        const clock = page.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true }).nth(0);
        await expect.element(clock).toBeEnabled();
        changeTime(clock.element() as HTMLInputElement, '19:15', 'change');
        await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
        await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
      }

      // Act
      await input.fill('South');
      await userEvent.keyboard('{Enter}');

      // Assert
      await withBookingDetails('Alex Family', async (details) => {
        expect(detailValue(details, 'Team')).toHaveTextContent('North (');
      });

      // Act
      acknowledge(savedTeam('Authoritative South', team.documentId, team.date));

      // Assert
      await withBookingDetails('Alex Family', async (details) => {
        const summary = details.getByTestId('effective-appointment');
        expect(detailValue(details, 'Team')).toHaveTextContent('Authoritative South (');
        await expect
          .element(summary)
          .toHaveTextContent(appointmentLabel(before.assigned_time_slot!.start));
        await expect
          .element(details.getByRole('combobox', { name: 'Zeitslot: Alex Family', exact: true }))
          .toHaveValue(slot.documentId);
        await expect
          .element(details.getByTestId('confirmation-status'))
          .toHaveTextContent('Als gesendet markiert');
      });
      const select = page.getByRole('combobox', { name: 'Team: Alex Family', exact: true }).nth(0);
      await expect.element(select).toHaveValue(team.documentId);
      expect(select.element().textContent).toContain(
        'Authoritative South · Besuche: 1 · Aktuelles Team',
      );
      expect(fetch).toHaveBeenCalledTimes(heldBookingAck ? 2 : 1);
      expect(fetch).toHaveBeenLastCalledWith('?/renameTeam', expect.any(Object));
      expect(data.bookings[0].confirmation).toEqual(before);

      // Act
      if (heldBookingAck) {
        acknowledgeBooking(saved(team, slot, 'booking-a', false, override));

        // Assert
        await withBookingDetails('Alex Family', async (details) => {
          const summary = details.getByTestId('effective-appointment');
          expect(detailValue(details, 'Team')).toHaveTextContent('Authoritative South (');
          await expect.element(summary).toHaveTextContent(appointmentLabel(override));
          await expect
            .element(details.getByTestId('confirmation-status'))
            .toHaveTextContent('Bestätigung ausstehend');
        });
        await expect.element(select).toHaveValue(team.documentId);
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(unloadPrevented()).toBe(false);
      }
    },
  );

  it.each(
    (['create', 'rename'] as const).flatMap((operation) =>
      (
        ['stay', 'other team', 'other booking', 'other instance', 'unmounted instance'] as const
      ).map((movement) => ({
        operation,
        movement,
      })),
    ),
  )(
    'AssignmentPage_TeamFocus($operation,$movement)_Expect_AcknowledgedOriginRecoveryWithoutStealingFocus',
    async ({ operation, movement }) => {
      // Arrange
      const data = structuredClone(requestData);
      data.teams = [
        { documentId: 'team-a', name: 'North', date: '2026-12-06' },
        { documentId: 'team-b', name: 'South', date: '2026-12-06' },
      ];
      let acknowledge!: (response: Response) => void;
      vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => (acknowledge = resolve)));
      const first = render(AssignmentPage, { data });
      if (operation === 'create') {
        await page.getByRole('button', { name: 'Team erstellen: 06.12.2026', exact: true }).click();
      }
      const input = page.getByLabelText(
        operation === 'create' ? 'Neuer Teamname: 06.12.2026' : 'Teamname: North',
      );
      await input.fill('Completed name');
      const origin = input.element() as HTMLInputElement;
      // Act
      await userEvent.keyboard('{Enter}');
      // Assert
      expect(fetch).toHaveBeenCalledOnce();
      await expect.element(input).toBeDisabled();
      await expect.element(input).not.toHaveFocus();
      await expect.element(page.getByLabelText('Teamname: South')).toBeEnabled();
      // Act
      let other: HTMLElement | undefined;
      if (movement === 'other team')
        other = page.getByLabelText('Teamname: South').element() as HTMLInputElement;
      if (movement === 'other booking')
        other = page
          .getByRole('checkbox', { name: 'Alex Family', exact: true })
          .nth(0)
          .element() as HTMLInputElement;
      if (movement === 'other instance' || movement === 'unmounted instance') {
        if (movement === 'unmounted instance') await first.unmount();
        const otherData = structuredClone(data);
        otherData.teams = [{ documentId: 'team-a', name: 'Other instance', date: '2026-12-06' }];
        render(AssignmentPage, { data: otherData });
        const otherInput = page.getByLabelText('Teamname: Other instance');
        await expect.element(otherInput).toBeEnabled();
        other = otherInput.element() as HTMLInputElement;
      }
      if (movement !== 'unmounted instance') other?.focus();
      acknowledge(
        savedTeam(
          'Authoritative name',
          operation === 'create' ? 'created-team' : 'team-a',
          '2026-12-06',
        ),
      );
      // Assert
      const savedInput = page.getByLabelText('Teamname: Authoritative name');
      if (movement === 'unmounted instance') {
        await vi.advanceTimersByTimeAsync(0);
        expect(savedInput.all()).toHaveLength(0);
        expect(document.activeElement).toBe(document.body);
        expect(unloadPrevented()).toBe(false);
        expect(fetch).toHaveBeenCalledOnce();
        return;
      }
      await expect.element(savedInput).toHaveValue('Authoritative name');
      await expect.element(savedInput).toBeEnabled();
      if (movement === 'stay') await expect.element(savedInput).toHaveFocus();
      else {
        await expect.element(savedInput).not.toHaveFocus();
        expect(document.activeElement).toBe(other);
      }
      if (operation === 'rename') expect(savedInput.element()).toBe(origin);
      expect(fetch).toHaveBeenCalledOnce();
    },
  );

  it('AssignmentPage_TeamRenameFailure_Expect_RetainedIntentScopedLocksExplicitRetryAndPendingNavigation', async () => {
    // Arrange
    const teamRecovery =
      'Die Teamänderung konnte nicht gespeichert werden. Versuche es erneut oder verwirf die Änderung.';
    const data = structuredClone(requestData);
    data.teams = [
      { documentId: 'team-a', name: 'North', date: '2026-12-06' },
      { documentId: 'team-b', name: 'South', date: '2026-12-06' },
    ];
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    let acknowledge!: (response: Response) => void;
    vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => (acknowledge = resolve)));
    const view = render(AssignmentPage, { data });
    const input = page.getByLabelText('Teamname: North');
    // Act
    await input.fill('East');
    // Assert
    expect(fetch).not.toHaveBeenCalled();
    expect(unloadPrevented()).toBe(true);
    const navigation = internalExit();
    vi.mocked(beforeNavigate).mock.calls[0][0](navigation);
    expect(confirm).toHaveBeenCalledOnce();
    expect(navigation.cancel).toHaveBeenCalledOnce();
    // Act
    const element = input.element() as HTMLInputElement;
    element.dispatchEvent(new Event('change', { bubbles: true }));
    element.dispatchEvent(new FocusEvent('blur'));
    // Assert
    expect(fetch).toHaveBeenCalledOnce();
    await expect.element(input).toBeDisabled();
    await expect.element(page.getByLabelText('Teamname: South')).toBeEnabled();
    await expect
      .element(page.getByRole('checkbox', { name: 'Alex Family', exact: true }).nth(0))
      .toBeEnabled();
    // Act
    acknowledge(
      new Response(
        JSON.stringify({
          type: 'failure',
          status: 502,
          data: JSON.stringify([{ error: 1 }, teamRecovery]),
        }),
        { status: 200 },
      ),
    );
    // Assert
    await expect.element(page.getByRole('alert')).toHaveTextContent(teamRecovery);
    await expect.element(input).toHaveValue('East');
    await expect.element(input).toBeDisabled();
    await expect
      .element(page.getByRole('button', { name: 'Team löschen: North', exact: true }))
      .toBeDisabled();
    await expect
      .element(page.getByRole('button', { name: 'Team löschen: South', exact: true }))
      .toBeEnabled();
    await expect.element(page.getByLabelText('Teamname: South')).toBeEnabled();
    expect(unloadPrevented()).toBe(true);
    // Act
    vi.mocked(fetch).mockResolvedValueOnce(savedTeam('East', 'team-a', '2026-12-06'));
    await page.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
    // Assert
    const savedInput = page.getByLabelText('Teamname: East');
    await expect.element(savedInput).toHaveValue('East');
    await expect.element(savedInput).toBeEnabled();
    await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(2);
    for (const [url, options] of vi.mocked(fetch).mock.calls) {
      expect(url).toBe('?/renameTeam');
      expect(options?.method).toBe('POST');
      expect(
        [...(options!.body as FormData).entries()].sort(([a], [b]) => a.localeCompare(b)),
      ).toEqual([
        ['name', 'East'],
        ['teamId', 'team-a'],
      ]);
    }
    expect(unloadPrevented()).toBe(false);

    // Act
    await view.unmount();
    const reloaded = structuredClone(data);
    reloaded.teams![0].name = 'East';
    render(AssignmentPage, { data: reloaded });

    // Assert
    await expect.element(savedInput).toHaveValue('East');
    await expect.element(page.getByLabelText('Teamname: South')).toHaveValue('South');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('AssignmentPage_TeamInvalidInputAndEscape_Expect_NoRequestRestoreSavedAndIndependentInstances', async () => {
    // Arrange
    const data = structuredClone(requestData);
    data.teams = [{ documentId: 'team-a', name: 'North', date: '2026-12-06' }];
    const first = render(AssignmentPage, { data });
    const input = page.getByLabelText('Teamname: North');
    // Act
    await input.fill(' ');
    (input.element() as HTMLInputElement).dispatchEvent(new Event('change', { bubbles: true }));
    // Assert
    await expect.element(page.getByRole('alert')).toHaveTextContent('Teamnamen');
    expect(fetch).not.toHaveBeenCalled();
    // Act
    await userEvent.keyboard('{Escape}');
    // Assert
    await expect.element(input).toHaveValue('North');
    expect(unloadPrevented()).toBe(false);
    // Act
    await input.fill('Unfinished');
    render(AssignmentPage, { data });
    // Assert
    const copies = page.getByLabelText('Teamname: North');
    await expect.element(copies.nth(0)).toHaveValue('Unfinished');
    await expect.element(copies.nth(1)).toHaveValue('North');
    expect(unloadPrevented()).toBe(true);
    // Act
    await first.unmount();
    // Assert
    await expect.element(page.getByLabelText('Teamname: North')).toHaveValue('North');
    expect(unloadPrevented()).toBe(false);
    expect(data.teams[0].name).toBe('North');
  });

  it.each([
    'stay',
    'other booking during save',
    'other booking at completion',
    'other copy at completion',
    'blur completion',
  ] as const)(
    'AssignmentPage_TimeFocusWith%s_Expect_RestoreOnlyDisabledOriginWithoutStealingFocus',
    async (movement) => {
      // Arrange
      const data = confirmedData();
      data.bookings[0].confirmation!.confirmation_sent = false;
      data.bookings.push({
        ...structuredClone(data.bookings[0]),
        documentId: 'booking-b',
        contact_person: { first_name: 'Robin', last_name: 'Family', email: 'robin@example.com' },
      });
      let complete!: (response: Response) => void;
      vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => (complete = resolve)));
      render(AssignmentPage, { data });
      await expandBookingCopies();
      const copies = page.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true });
      const other = page.getByLabelText('Geplante Uhrzeit: Robin Family', { exact: true }).nth(0);
      await expect.element(copies.nth(1)).toBeInTheDocument();
      const origin = copies.nth(1).element() as HTMLInputElement;
      origin.focus();
      await expect.element(copies.nth(1)).toHaveFocus();

      // Act
      if (movement === 'blur completion') {
        origin.addEventListener('blur', () => changeTime(origin, '19:15', 'change'), {
          once: true,
        });
        origin.blur();
      } else {
        changeTime(origin, '19:15', 'change');
        if (movement === 'other booking at completion')
          (other.element() as HTMLInputElement).focus();
        if (movement === 'other copy at completion')
          (copies.nth(0).element() as HTMLInputElement).focus();
      }
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
      if (movement === 'other booking during save') (other.element() as HTMLInputElement).focus();

      // Assert
      expect(fetch).toHaveBeenCalledOnce();
      for (const copy of copies.all()) await expect.element(copy).toBeDisabled();
      await expect.element(copies.nth(1)).not.toHaveFocus();

      // Act
      complete(saved(null, 'slot-a', 'booking-a', false, '2026-12-06T19:15:00.000Z'));

      // Assert
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      for (const copy of copies.all()) await expect.element(copy).toBeEnabled();
      if (movement === 'stay') await expect.element(copies.nth(1)).toHaveFocus();
      else {
        await expect.element(copies.nth(1)).not.toHaveFocus();
        if (movement.startsWith('other booking')) await expect.element(other).toHaveFocus();
        else expect(document.activeElement).toBe(document.body);
      }
    },
  );

  it.each(['cancel', 'approve'] as const)(
    'AssignmentPage_TimeFocusApproval%s_Expect_RestoreOriginAfterCancellationOrAcknowledgment',
    async (decision) => {
      // Arrange
      let complete!: (response: Response) => void;
      vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => (complete = resolve)));
      render(AssignmentPage, { data: confirmedData() });
      await expandBookingCopies();
      const input = page.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true }).nth(1);
      await expect.element(input).toBeInTheDocument();
      const origin = input.element() as HTMLInputElement;
      origin.focus();

      // Act
      changeTime(origin, '19:15', 'change');
      await page
        .getByRole('button', {
          name: decision === 'cancel' ? 'Abbrechen' : 'Ja, fortfahren',
          exact: true,
        })
        .click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      expect(fetch).toHaveBeenCalledTimes(decision === 'cancel' ? 0 : 1);
      if (decision === 'approve') {
        await expect.element(input).toBeDisabled();
        await expect.element(input).not.toHaveFocus();

        // Act
        complete(saved(null, 'slot-a', 'booking-a', false, '2026-12-06T19:15:00.000Z'));
      }

      // Assert
      await expect.element(input).toBeEnabled();
      await expect.element(input).toHaveFocus();
      await expect
        .element(input)
        .toHaveValue(decision === 'cancel' ? localClock(slot.start) : '19:15');
    },
  );

  it.each(['2026-12-08T19:42:12.123Z'])(
    'AssignmentPage_TimeEditWithOverride%s_Expect_ImmediateMinutePatchOnEffectiveDayWithoutLoadOrFocusSave',
    async (override) => {
      // Arrange
      const data = confirmedData();
      const clockTime = localClock(slot.start);
      data.timeSlots.push(thirdSlot);
      setSlotCapacity(data, 2);
      data.bookings.push({
        ...structuredClone(requestData.bookings[0]),
        documentId: 'booking-b',
        contact_person: { first_name: 'Robin', last_name: 'Family', email: 'robin@example.com' },
      });
      Object.assign(data.bookings[0].confirmation!, {
        confirmation_sent: false,
        assigned_time_slot_overwrite: override,
      });
      const edited = new Date(override);
      const [hour_h, minute_min] = clockTime.split(':').map(Number);
      edited.setHours(hour_h, minute_min, 0, 0);
      let complete!: (response: Response) => void;
      vi.mocked(fetch)
        .mockReturnValueOnce(new Promise((resolve) => (complete = resolve)))
        .mockResolvedValueOnce(saved(null, thirdSlot))
        .mockResolvedValueOnce(saved(null, null));
      const view = render(AssignmentPage, { data });
      await expandBookingCopies();
      const rows = page.getByRole('group', { name: 'Alex Family', exact: true });
      await expect.element(rows.nth(1)).toBeInTheDocument();
      const input = rows.nth(0).element().querySelector<HTMLInputElement>('input[type="time"]')!;
      const pending = page.getByRole('group', {
        name: 'Nicht gespeichert: Alex Family',
        exact: true,
      });
      const robin = page.getByRole('group', { name: 'Robin Family', exact: true }).nth(0);

      // Act
      input.focus();
      input.blur();
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      expect(input.value).toBe(localClock(override));
      expect(input.type).toBe('time');
      expect(input.step).toBe('300');
      expect(rows.all()).toHaveLength(2);
      await expect
        .element(robin.getByLabelText('Geplante Uhrzeit: Robin Family', { exact: true }))
        .toBeDisabled();
      expect(fetch).not.toHaveBeenCalled();
      expect(unloadPrevented()).toBe(false);
      await withBookingDetails('Alex Family', async (details) => {
        await expect
          .element(details.getByTestId('effective-appointment'))
          .toHaveTextContent(appointmentLabel(override));
        const reference = details.getByTestId('original-slot-reference');
        expect(reference.all()).toHaveLength(1);
        await expect
          .element(reference)
          .toHaveTextContent(formatPlanningSlot(slot, browserTimeZone));
      });

      // Act
      changeTime(input, clockTime, 'input');
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      expect(fetch).not.toHaveBeenCalled();
      expect(unloadPrevented()).toBe(true);
      await expect
        .element(page.getByRole('group', { name: 'Nicht gespeichert: Alex Family', exact: true }))
        .toBeVisible();

      // Act
      changeTime(input, clockTime, 'change');
      input.dispatchEvent(new Event('blur'));
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      const timeForm = { assigned_time_slot_overwrite: JSON.stringify(edited.toISOString()) };
      expectAssignmentForms([timeForm]);
      await expect
        .element(pending)
        .toHaveTextContent(
          `Besuchstermin: ${appointmentLabel(override)} → ${appointmentLabel(edited.toISOString())}`,
        );
      await expect.element(pending).not.toHaveTextContent('Team:');
      await expect.element(robin.getByRole('checkbox')).toBeEnabled();
      for (const row of rows.all()) {
        expect(row.getByTestId('effective-appointment').all()).toHaveLength(0);
        for (const control of row
          .element()
          .querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select'))
          expect(control.disabled).toBe(true);
      }
      await withBookingDetails('Alex Family', async (details) => {
        await expect
          .element(details.getByTestId('effective-appointment'))
          .toHaveTextContent(appointmentLabel(override));
      });

      // Act
      complete(saved(null, slot, 'booking-a', false, edited.toISOString()));

      // Assert
      await expect.element(pending).not.toBeInTheDocument();
      expect(unloadPrevented()).toBe(false);

      // Act
      const details = await openBookingDetails('Alex Family', 0);
      const chooser = details.getByRole('combobox', { name: 'Zeitslot: Alex Family', exact: true });
      const summary = details.getByTestId('effective-appointment');
      await expect.element(summary).toHaveTextContent(appointmentLabel(edited.toISOString()));
      await chooser.selectOptions(thirdSlot.documentId);

      // Assert
      const approval = page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true });
      await expect.element(approval).toHaveTextContent('außerhalb der gewählten Wunschzeiten');
      await expect
        .element(approval)
        .toHaveTextContent(
          `Besuchstermin: ${appointmentLabel(edited.toISOString())} → ${appointmentLabel(thirdSlot.start)}`,
        );
      expect(approval.element().textContent?.match(/\b\d{2}:\d{2}\b/g)).toEqual([
        localClock(edited.toISOString()),
        localClock(thirdSlot.start),
      ]);
      for (const root of [...rows.all(), details]) {
        for (const control of root
          .element()
          .querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select'))
          expect(control.disabled).toBe(true);
      }
      expect(rows.all()).toHaveLength(2);
      expectAssignmentForms([timeForm]);

      // Act
      await approval.getByRole('button', { name: 'Ja, fortfahren' }).click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      const reassignForm = {
        timeSlotId: thirdSlot.documentId,
        assigned_time_slot_overwrite: 'null',
      };
      await expect.element(summary).toHaveTextContent(appointmentLabel(thirdSlot.start));
      expect(rows.all()).toHaveLength(3);
      expectAssignmentForms([timeForm, reassignForm]);
      expect(data.bookings[0].confirmation?.assigned_time_slot_overwrite).toBe(override);

      // Act
      await view.unmount();
      Object.assign(data.bookings[0].confirmation!, {
        assigned_time_slot: thirdSlot,
        assigned_time_slot_overwrite: null,
      });
      render(AssignmentPage, { data });
      await expandBookingCopies();
      const reloadedInput = rows
        .nth(0)
        .element()
        .querySelector<HTMLInputElement>('input[type="time"]')!;
      reloadedInput.focus();
      reloadedInput.blur();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
      await openBookingDetails('Alex Family', 0);

      // Assert
      await expect.element(summary).toHaveTextContent(appointmentLabel(thirdSlot.start));
      await expect
        .element(
          page
            .getByTestId('time-slot-cell')
            .nth(2)
            .getByRole('checkbox', { name: 'Alex Family', exact: true }),
        )
        .toBeChecked();
      expectAssignmentForms([timeForm, reassignForm]);

      // Act
      await chooser.selectOptions('');
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      await expect.poll(() => detailValue(details, 'Termin').textContent?.trim()).toBe('—');
      expect(rows.all()).toHaveLength(2);
      for (const cell of page.getByTestId('time-slot-cell').all()) {
        expect(cell.getByRole('checkbox', { name: 'Alex Family', exact: true }).all()).toHaveLength(
          cell.element().getAttribute('data-slot-id') === thirdSlot.documentId ? 0 : 1,
        );
      }
      expect(reloadedInput.disabled).toBe(true);
      await expect.element(details.getByTestId('original-slot-reference')).not.toBeInTheDocument();
      expectAssignmentForms([timeForm, reassignForm, { timeSlotId: '' }]);
      expect(unloadPrevented()).toBe(false);
      await expect.element(pending).not.toBeInTheDocument();
    },
  );

  it.each([
    ['grid', 'pointer restore'],
    ['grid', 'keyboard restore'],
    ['grid', 'bypass'],
    ['modal', 'keyboard restore'],
    ['modal', 'bypass'],
  ] as const)('AssignmentPage_FocusedOffGridTimeIn%s_Expect_%s', async (surface, action) => {
    // Arrange
    const data = confirmedData();
    data.bookings[0].confirmation!.confirmation_sent = false;
    const rounded = new Date('2026-12-06T17:05').toISOString();
    if (action === 'bypass')
      vi.mocked(fetch).mockResolvedValueOnce(saved(null, slot, 'booking-a', false, rounded));
    if (surface === 'grid')
      render(LayoutEditorHarness, { data, wizardProps: null, assignmentProps: { data } });
    else render(AssignmentPage, { data });
    await expandBookingCopies();
    const editor = surface === 'grid' ? page : await openBookingDetails('Alex Family', 0);
    const appointment = editor
      .getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true })
      .first();
    await expect.element(appointment).toBeEnabled();
    const control = appointment.element() as HTMLInputElement;
    const savedTime = control.value;
    const pending = editor.getByRole('group', {
      name: 'Nicht gespeichert: Alex Family',
      exact: true,
    });
    const restore = editor.getByRole('button', {
      name: 'Gespeicherten Wert wiederherstellen',
      exact: true,
    });

    // Act
    control.focus();
    changeTime(control, '17:03', 'input');
    changeTime(control, '17:03', 'change');
    await expect.poll(() => restore.elements()).toHaveLength(1);
    if (action === 'pointer restore') {
      await restore.click();
    } else {
      for (let segment = 0; segment < 6 && document.activeElement === control; segment++) {
        await userEvent.tab({ shift: surface === 'modal' });
      }
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
      expect(control.value).toBe('17:03');
      expectAssignmentForms([]);
      await expect.element(restore).toHaveFocus();
      if (action === 'bypass') await userEvent.tab({ shift: surface === 'modal' });
      else await userEvent.keyboard('{Enter}');
    }
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(pending).not.toBeInTheDocument();
    await expect.element(appointment).toHaveValue(action === 'bypass' ? '17:05' : savedTime);
    await expect
      .element(page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true }))
      .not.toBeInTheDocument();
    expectAssignmentForms(
      action === 'bypass'
        ? [
            {
              assigned_time_slot_overwrite: JSON.stringify(rounded),
              ...(surface === 'grid' ? { expectedOwnerId: String(user.id) } : {}),
            },
          ]
        : [],
    );
  });

  it('AssignmentPage_OptionalDraftAcrossDisclosureToggle_Expect_OneVisibleRestore', async () => {
    // Arrange
    await cdp().send('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Berlin' });
    try {
      const data = confirmedData();
      const morningSlot = {
        ...slot,
        start: '2027-03-28T00:30:00Z',
        end: '2027-03-28T01:00:00Z',
      };
      data.timeSlots = [morningSlot];
      data.bookings[0].time_slots = [];
      data.bookings[0].confirmation!.assigned_time_slot = morningSlot;
      data.bookings[0].confirmation!.confirmation_sent = false;
      render(LayoutEditorHarness, { data, wizardProps: null, assignmentProps: { data } });
      const optional = page.getByTestId('optional-bookings');
      const summary = optional.getByText('Ohne Wunschzeit – optionale Buchungen (1)', {
        exact: true,
      });
      const appointment = optional.getByLabelText('Geplante Uhrzeit: Alex Family', {
        exact: true,
      });
      const restore = page.getByRole('button', { name: 'Gespeicherten Wert wiederherstellen' });
      const pending = page.getByRole('group', { name: 'Nicht gespeichert: Alex Family' });
      await summary.click();
      await expect.element(appointment).toHaveValue('01:30');
      const control = appointment.element() as HTMLInputElement;

      // Act
      control.focus();
      changeTime(control, '01:58', 'input');
      changeTime(control, '01:58', 'change');
      control.blur();

      // Assert
      await expect.element(pending.getByRole('alert')).toBeVisible();
      await expect.element(appointment).toHaveValue('01:58');
      expectAssignmentForms([]);

      // Act
      await summary.click();

      // Assert
      await expect.element(optional).not.toHaveAttribute('open');
      await expect
        .poll(
          () =>
            pending.getByRole('button', { name: 'Gespeicherten Wert wiederherstellen' }).elements()
              .length,
          { timeout: 1000 },
        )
        .toBe(1);
      expect(restore.elements()).toHaveLength(1);

      // Act
      await summary.click();

      // Assert
      await expect
        .element(optional.getByRole('button', { name: 'Gespeicherten Wert wiederherstellen' }))
        .toBeVisible();
      await expect.poll(() => restore.elements()).toHaveLength(1);
      await expect.element(appointment).toHaveValue('01:58');
      expectAssignmentForms([]);
    } finally {
      await cdp().send('Emulation.setTimezoneOverride', { timezoneId: '' });
    }
  });

  it.each([
    ['17:02', '17:00', '2026-12-06T17:00', false],
    ['17:03', '17:05', '2026-12-06T17:05', true],
    ['23:59', '00:00', '2026-12-07T00:00', true],
  ] as const)(
    'AssignmentPage_OffGridEdit%s_Expect_OnBlurDisplay%sAndSaveOnlyIfChanged',
    async (edited, clock, rounded, changed) => {
      // Arrange
      const data = confirmedData();
      const original = new Date('2026-12-06T17:00:12.123').toISOString();
      Object.assign(data.bookings[0].confirmation!, {
        confirmation_sent: false,
        assigned_time_slot_overwrite: original,
      });
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
      vi.mocked(fetch).mockReturnValueOnce(new Promise<Response>(() => {}));
      render(AssignmentPage, { data });
      await expandBookingCopies();
      const locator = page.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true }).first();
      await expect.element(locator).toHaveAttribute('step', '300');
      const control = locator.element() as HTMLInputElement;

      // Act
      control.focus();
      changeTime(control, edited, 'input');
      changeTime(control, edited, 'change');
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      expect(control.value).toBe(edited);
      expect(fetch).not.toHaveBeenCalled();
      expect(confirm).not.toHaveBeenCalled();
      await expect
        .element(page.getByRole('group', { name: 'Nicht gespeichert: Alex Family', exact: true }))
        .toHaveTextContent('Uhrzeit noch nicht abgeschlossen');

      // Act
      control.blur();
      const approval = page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true });
      if (edited === '23:59')
        await approval.getByRole('button', { name: 'Ja, fortfahren' }).click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      expect(control.value).toBe(clock);
      expectAssignmentForms(
        changed
          ? [{ assigned_time_slot_overwrite: JSON.stringify(new Date(rounded).toISOString()) }]
          : [],
      );
    },
  );

  it.each([
    ['row', '2026-12-06T17:15:58.999Z', 'different minute'],
    ['popup', '2026-12-06T17:00:58.999Z', 'same minute'],
    ['popup', '2026-12-06T18:00:27.123+01:00', 'same instant'],
  ] as const)(
    'AssignmentPage_OriginalMinuteWithSlotSecondsFrom%sWithOverride%s_Expect_NullOverrideAndExactOriginalInstant',
    async (source, override, change) => {
      // Arrange
      const data = confirmedData();
      const preciseSlot = { ...slot, start: '2026-12-06T17:00:27.123Z' };
      data.timeSlots[0] = preciseSlot;
      data.bookings[0].time_slots![0] = preciseSlot;
      data.timeSlots.push(thirdSlot);
      data.bookings[0].time_slots!.push(thirdSlot);
      setSlotCapacity(data, 2);
      data.bookings.push({
        ...structuredClone(requestData.bookings[0]),
        documentId: 'booking-b',
        contact_person: { first_name: 'Robin', last_name: 'Family', email: 'robin@example.com' },
      });
      Object.assign(data.bookings[0].confirmation!, {
        assigned_time_slot: preciseSlot,
        assigned_time_slot_overwrite: override,
        confirmation_sent: false,
      });
      let complete!: (response: Response) => void;
      vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => (complete = resolve)));
      const view = render(AssignmentPage, { data });
      await expandBookingCopies();
      const rows = page.getByRole('group', { name: 'Alex Family', exact: true });
      await expect.element(rows.nth(0)).toBeInTheDocument();
      const input =
        source === 'row'
          ? rows.nth(0).element().querySelector<HTMLInputElement>('input[type="time"]')!
          : ((await openBookingDetails('Alex Family', 1))
              .getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true })
              .element() as HTMLInputElement);
      const pending = page.getByRole('group', {
        name: 'Nicht gespeichert: Alex Family',
        exact: true,
      });

      if (source === 'row') {
        // Act
        input.focus();
        changeTime(input, '', 'input');
        const beyondFormerDebounce_ms = 2001;
        await vi.advanceTimersByTimeAsync(beyondFormerDebounce_ms);
        await expandBookingCopies();

        // Assert
        expect(input.value).toBe('');
        expect(input.disabled).toBe(false);
        await expect.element(pending).toHaveTextContent('Uhrzeit noch nicht abgeschlossen');
        expect(rows.all()).toHaveLength(3);
        for (const row of rows.all()) {
          expect(row.getByTestId('effective-appointment').all()).toHaveLength(0);
          await expect.element(row.getByRole('checkbox')).toBeDisabled();
          expect(row.getByRole('combobox').all()).toHaveLength(1);
          await expect.element(row.getByRole('combobox')).toBeDisabled();
          const copy = row.element().querySelector<HTMLInputElement>('input[type="time"]')!;
          expect(copy.disabled).toBe(copy !== input);
        }
        await expect
          .element(
            page
              .getByRole('group', { name: 'Robin Family', exact: true })
              .nth(1)
              .getByRole('checkbox'),
          )
          .toBeEnabled();
        await withBookingDetails('Alex Family', async (details) => {
          await expect
            .element(details.getByTestId('effective-appointment'))
            .toHaveTextContent(appointmentLabel(override));
        });
        expectAssignmentForms([]);
        expect(unloadPrevented()).toBe(true);

        // Act
        await pending.getByRole('button', { name: 'Gespeicherten Wert wiederherstellen' }).click();

        // Assert
        await expect.element(pending).not.toBeInTheDocument();
        expect(input.value).toBe(localClock(override));
        expect(unloadPrevented()).toBe(false);
        expectAssignmentForms([]);
      }

      // Act
      changeTime(input, localClock(preciseSlot.start), 'change');
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      expectAssignmentForms([{ assigned_time_slot_overwrite: 'null' }]);
      const summary = pending.first();
      const sameMinuteMessage =
        'Der genaue Besuchstermin ändert sich; die angezeigte Uhrzeit bleibt gleich.';
      await expect.element(summary).toBeVisible();
      if (change === 'different minute') {
        await expect
          .element(summary)
          .toHaveTextContent(
            `Besuchstermin: ${appointmentLabel(override)} → ${appointmentLabel(preciseSlot.start)}`,
          );
      } else {
        await expect.element(summary).not.toHaveTextContent(/Besuchstermin:|\b\d{2}:\d{2}\b/);
        if (change === 'same minute') {
          await expect.element(summary).toHaveTextContent(sameMinuteMessage);
        } else {
          await expect.element(summary).not.toHaveTextContent(sameMinuteMessage);
        }
      }
      for (const row of rows.all()) {
        for (const control of row
          .element()
          .querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select'))
          expect(control.disabled).toBe(true);
      }
      if (source === 'row') {
        await withBookingDetails('Alex Family', async (details) => {
          await expect
            .element(details.getByTestId('effective-appointment'))
            .toHaveTextContent(appointmentLabel(override));
        });
      }

      // Act
      complete(saved(null, preciseSlot));
      await expect.element(pending).not.toBeInTheDocument();
      if (source === 'popup') {
        // Act
        await page
          .getByTestId('booking-details')
          .getByRole('button', { name: 'Schließen', exact: true })
          .click();
      }
      await withBookingDetails('Alex Family', async (details) => {
        await expect
          .element(details.getByTestId('effective-appointment'))
          .toHaveTextContent(appointmentLabel(preciseSlot.start));
        await expect
          .element(details.getByTestId('original-slot-reference'))
          .not.toBeInTheDocument();
      });
      for (const row of rows.all()) {
        expect(row.element().querySelector<HTMLInputElement>('input[type="time"]')!.value).toBe(
          localClock(preciseSlot.start),
        );
      }
      expect(unloadPrevented()).toBe(false);

      if (source === 'row') {
        // Act
        await view.unmount();
        data.bookings[0].confirmation!.assigned_time_slot_overwrite = null;
        render(AssignmentPage, { data });
        await expandBookingCopies();
        const reloaded = rows
          .nth(0)
          .element()
          .querySelector<HTMLInputElement>('input[type="time"]')!;
        reloaded.focus();
        reloaded.blur();
        changeTime(reloaded, localClock(preciseSlot.start), 'change');
        await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

        // Assert
        expect(reloaded.value).toBe(localClock(preciseSlot.start));
        await withBookingDetails('Alex Family', async (details) => {
          await expect
            .element(details.getByTestId('effective-appointment'))
            .toHaveTextContent(appointmentLabel(preciseSlot.start));
        });
        expectAssignmentForms([{ assigned_time_slot_overwrite: 'null' }]);
        expect(unloadPrevented()).toBe(false);
      }
    },
  );

  it('AssignmentPage_SlotlessTimeEditor_Expect_DisabledAndNativeEventsCannotWrite', async () => {
    // Arrange
    render(AssignmentPage, { data: structuredClone(requestData) });
    const rows = page.getByRole('group', { name: 'Alex Family', exact: true });
    await expect.element(rows.nth(1)).toBeInTheDocument();

    // Act
    for (const row of rows.all()) {
      const input = row.element().querySelector<HTMLInputElement>('input[type="time"]')!;
      expect(input.disabled).toBe(true);
      changeTime(input, '19:15', 'input');
      changeTime(input, '19:15', 'change');
    }
    await vi.advanceTimersByTimeAsync(0);

    // Assert
    expect(fetch).not.toHaveBeenCalled();
    expect(unloadPrevented()).toBe(false);
    await expect
      .element(page.getByRole('group', { name: 'Nicht gespeichert: Alex Family', exact: true }))
      .not.toBeInTheDocument();
  });

  it('AssignmentPage_UnfinishedTime_Expect_OnlyOriginEditableWithPendingNavigationAndExplicitRestore', async () => {
    // Arrange
    const data = confirmedData();
    data.bookings[0].confirmation!.confirmation_sent = false;
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(AssignmentPage, { data });
    await expandBookingCopies();
    const rows = page.getByRole('group', { name: 'Alex Family', exact: true });
    await expect.element(rows.nth(1)).toBeInTheDocument();
    const input = rows.nth(0).element().querySelector<HTMLInputElement>('input[type="time"]')!;

    // Act
    changeTime(input, '', 'input');
    await vi.advanceTimersByTimeAsync(0);
    const navigation = internalExit();
    vi.mocked(beforeNavigate).mock.calls.at(-1)![0](navigation);

    // Assert
    expect(input.disabled).toBe(false);
    expect(
      rows.nth(1).element().querySelector<HTMLInputElement>('input[type="time"]')!.disabled,
    ).toBe(true);
    for (const row of rows.all()) {
      await expect.element(row.getByRole('checkbox')).toBeDisabled();
    }
    await withBookingDetails('Alex Family', async (details) => {
      await expect.element(details.getByRole('combobox', { name: /^Zeitslot:/ })).toBeDisabled();
      const popupTime = details.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true });
      await expect.element(popupTime).toHaveValue('');
      await expect.element(popupTime).toBeEnabled();
      await expect
        .element(details.getByRole('combobox', { name: 'Team: Alex Family', exact: true }))
        .toBeDisabled();

      // Act
      changeTime(popupTime.element() as HTMLInputElement, '19:20', 'input');

      // Assert
      await expect.element(input).toHaveValue('19:20');
      await expect
        .element(details.getByTestId('effective-appointment'))
        .toHaveTextContent(appointmentLabel(slot.start));
    });
    const pending = page.getByRole('group', {
      name: 'Nicht gespeichert: Alex Family',
      exact: true,
    });
    await expect.element(pending).toBeVisible();
    expect(fetch).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledOnce();
    expect(navigation.cancel).toHaveBeenCalledOnce();
    expect(unloadPrevented()).toBe(true);

    // Act
    await pending
      .getByRole('button', { name: 'Gespeicherten Wert wiederherstellen', exact: true })
      .click();

    // Assert
    await expect.element(pending).not.toBeInTheDocument();
    for (const row of rows.all()) {
      expect(row.element().querySelector<HTMLInputElement>('input[type="time"]')!.disabled).toBe(
        false,
      );
      expect(row.element().querySelector<HTMLInputElement>('input[type="time"]')!.value).toBe(
        localClock(slot.start),
      );
    }
    await withBookingDetails('Alex Family', async (details) => {
      await expect.element(details.getByRole('combobox', { name: /^Zeitslot:/ })).toBeEnabled();
    });
    expect(fetch).not.toHaveBeenCalled();
    expect(unloadPrevented()).toBe(false);
  });

  it('AssignmentPage_HeldSchedulingWrite_Expect_AllCopiesLockedAndOtherBookingSavesIndependently', async () => {
    // Arrange
    const data = confirmedData();
    const laterSlot = {
      ...thirdSlot,
      start: '2026-12-06T19:00:00Z',
      end: '2026-12-06T19:30:00Z',
    };
    data.timeSlots.push(laterSlot);
    data.bookings[0].time_slots = data.timeSlots;
    setSlotCapacity(data, 2);
    data.teams = [{ documentId: 'team-a', name: 'North', date: '2026-12-06' }];
    data.bookings[0].confirmation!.confirmation_sent = false;
    data.bookings.push({
      ...structuredClone(data.bookings[0]),
      documentId: 'booking-b',
      contact_person: { first_name: 'Robin', last_name: 'Family', email: 'robin@example.com' },
      confirmation: undefined,
    });
    let finishFirst!: (response: Response) => void;
    let finishSuccessor!: (response: Response) => void;
    vi.mocked(fetch)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishFirst = resolve;
        }),
      )
      .mockResolvedValueOnce(saved(null, slot, 'booking-b'))
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishSuccessor = resolve;
        }),
      );
    const view = render(AssignmentPage, { data });
    await expandSlotBookingCopy(secondSlot.documentId, 'Alex Family');
    await expandSlotBookingCopy(laterSlot.documentId, 'Alex Family');
    const alex = page.getByRole('group', { name: 'Alex Family', exact: true });
    const robin = page.getByRole('group', { name: 'Robin Family', exact: true });
    const alexChoices = alex.getByRole('checkbox');
    const robinChoice = robin.nth(0).getByRole('checkbox');
    const pending = page.getByRole('group', {
      name: 'Nicht gespeichert: Alex Family',
      exact: true,
    });
    const loading = page.getByTestId('autosave-loading');
    const success = page.getByTestId('autosave-success');
    const error = page.getByTestId('autosave-error');
    const forms: Record<string, string>[] = [
      { timeSlotId: secondSlot.documentId },
      { bookingId: 'booking-b', timeSlotId: slot.documentId },
      { timeSlotId: laterSlot.documentId },
    ];

    async function expectHeldWrite(details: Locator, from: TimeSlot, to: TimeSlot): Promise<void> {
      await expect.element(loading).toBeVisible();
      await expect.element(success).not.toBeInTheDocument();
      await expect.element(error).not.toBeInTheDocument();
      expect(pending.all()).toHaveLength(2);
      for (const summary of pending.all()) {
        await expect
          .element(summary)
          .toHaveTextContent(
            `Besuchstermin: ${appointmentLabel(from.start)} → ${appointmentLabel(to.start)}`,
          );
      }
      const rows = alex.all();
      expect(rows).toHaveLength(3);
      const slotChooser = details.getByRole('combobox', {
        name: 'Zeitslot: Alex Family',
        exact: true,
      });
      for (const control of [
        ...rows.map((row) => row.getByRole('checkbox')),
        slotChooser,
        ...[...rows, details].flatMap((root) => [
          root.getByRole('combobox', { name: 'Team: Alex Family', exact: true }),
          root.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true }),
        ]),
      ]) {
        await expect.element(control).toBeVisible();
        await expect.element(control).toBeDisabled();
      }
      await expect.element(slotChooser).toHaveValue(from.documentId);
      await expect
        .element(details.getByTestId('effective-appointment'))
        .toHaveTextContent(appointmentLabel(from.start));
      expect(unloadPrevented()).toBe(true);
    }

    const details = await openBookingDetails('Alex Family', 0);
    const chooser = details.getByRole('combobox', { name: /^Zeitslot:/ });
    for (const root of [alex.nth(0), details]) {
      await expect.element(root.getByRole('combobox', { name: 'Team: Alex Family' })).toBeEnabled();
    }

    // Act
    await chooser.selectOptions(secondSlot.documentId);
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expectHeldWrite(details, slot, secondSlot);
    await expect.element(alexChoices.nth(0)).toBeChecked();
    await expect.element(alexChoices.nth(1)).not.toBeChecked();
    for (const row of alex.all()) {
      const input = row.element().querySelector<HTMLInputElement>('input[type="time"]')!;
      changeTime(input, '20:15', 'change');
      const checkbox = row.getByRole('checkbox').element() as HTMLInputElement;
      checkbox.checked = !checkbox.checked;
      checkbox.dispatchEvent(new Event('change', { bubbles: true }));
    }
    const blockedChooser = chooser.element() as HTMLSelectElement;
    blockedChooser.value = '';
    blockedChooser.dispatchEvent(new Event('change', { bubbles: true }));
    await expect.element(chooser).toHaveValue(slot.documentId);
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
    expectAssignmentForms(forms.slice(0, 1));
    await details.getByRole('button', { name: 'Schließen', exact: true }).click();
    for (const row of robin.all()) {
      await expect.element(row.getByRole('checkbox')).toBeEnabled();
    }
    await withBookingDetails('Robin Family', async (robinDetails) => {
      await expect
        .element(robinDetails.getByRole('combobox', { name: /^Zeitslot:/ }))
        .toBeEnabled();
    });

    // Act
    await robinChoice.click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(robinChoice).toBeChecked();
    await withBookingDetails('Alex Family', (details) =>
      expectHeldWrite(details, slot, secondSlot),
    );
    expectAssignmentForms(forms.slice(0, 2));
    await expect
      .element(robin.nth(0).getByLabelText('Geplante Uhrzeit: Robin Family'))
      .toBeEnabled();

    // Act
    finishFirst(saved(null, secondSlot));

    // Assert
    await expect.element(success).toBeVisible();
    // The global success indicator can still belong to Robin's completed write.
    await expect.element(pending).not.toBeInTheDocument();
    expectAssignmentForms(forms.slice(0, 2));
    await expandSlotBookingCopy(slot.documentId, 'Alex Family');
    await expect.element(alexChoices.nth(1)).toBeChecked();
    await expect.element(alexChoices.nth(2)).toBeEnabled();
    await expect.element(alex.nth(1).getByLabelText('Geplante Uhrzeit: Alex Family')).toBeEnabled();
    await withBookingDetails('Alex Family', async (savedDetails) => {
      await expect
        .element(savedDetails.getByRole('combobox', { name: /^Zeitslot:/ }))
        .toHaveValue(secondSlot.documentId);
      await expect
        .element(savedDetails.getByRole('combobox', { name: /^Zeitslot:/ }))
        .toBeEnabled();
      await expect
        .element(savedDetails.getByTestId('effective-appointment'))
        .toHaveTextContent(appointmentLabel(secondSlot.start));
    });
    expect(unloadPrevented()).toBe(false);

    // Act
    await alexChoices.nth(2).click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    expectAssignmentForms(forms);
    await expect.element(alexChoices.nth(1)).toBeChecked();
    await expect.element(alexChoices.nth(2)).not.toBeChecked();
    await withBookingDetails('Alex Family', (details) =>
      expectHeldWrite(details, secondSlot, laterSlot),
    );

    // Act
    finishSuccessor(saved(null, laterSlot));

    // Assert
    await expect.element(success).toBeVisible();
    await expect.element(loading).not.toBeInTheDocument();
    await expect.element(error).not.toBeInTheDocument();
    await expect.element(pending).not.toBeInTheDocument();
    await expect.element(alexChoices.nth(0)).not.toBeChecked();
    await expect.element(alexChoices.nth(1)).not.toBeChecked();
    await expect.element(alexChoices.nth(2)).toBeChecked();
    await expect.element(robinChoice).toBeChecked();
    expect(unloadPrevented()).toBe(false);

    // Act: give any replay queued by the final acknowledgment a save turn before unmount.
    await vi.advanceTimersToNextTimerAsync();

    // Assert
    expectAssignmentForms(forms);

    // Act: remount with the acknowledged assignments as loader data.
    const fresh = structuredClone(data);
    fresh.bookings[0].confirmation!.assigned_time_slot = laterSlot;
    fresh.bookings[1].confirmation = {
      id: 'confirmation-b',
      assigned_time_slot: slot,
      confirmation_sent: false,
    };
    await view.unmount();
    render(AssignmentPage, { data: fresh });
    await expandSlotBookingCopy(slot.documentId, 'Alex Family');
    await expandSlotBookingCopy(secondSlot.documentId, 'Alex Family');

    // Assert
    await expect.element(alexChoices.nth(2)).toBeChecked();
    await expect.element(robinChoice).toBeChecked();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
    expectAssignmentForms(forms);
    expect(unloadPrevented()).toBe(false);
  });

  it.each(['restore', 'retry cancel', 'retry approve'] as const)(
    'AssignmentPage_FailedSentRowTimeRecovery%s_Expect_SavedAppointmentAndFlagChangeOnlyAfterAcknowledgment',
    async (recovery) => {
      // Arrange
      const data = confirmedData();
      data.bookings[0].confirmation!.assigned_time_slot_overwrite = null;
      data.teams = [{ documentId: 'team-a', name: 'North', date: '2026-12-06' }];
      setSlotCapacity(data, 2);
      data.bookings.push({
        ...structuredClone(data.bookings[0]),
        documentId: 'booking-b',
        contact_person: { first_name: 'Robin', last_name: 'Family', email: 'robin@example.com' },
        confirmation: {
          id: 'confirmation-b',
          assigned_time_slot: secondSlot,
          confirmation_sent: false,
        },
      });
      const savedConfirmation = structuredClone(data.bookings[0].confirmation);
      let complete!: (response: Response) => void;
      vi.mocked(fetch).mockImplementation(() => new Promise((resolve) => (complete = resolve)));
      vi.mocked(TimeSlotGrid).mockClear();
      const view = render(AssignmentPage, { data });
      let grid = vi.mocked(TimeSlotGrid).mock.calls.at(-1)![1];
      await expandSlotBookingCopy(slot.documentId, 'Robin Family');
      await expandSlotBookingCopy(secondSlot.documentId, 'Alex Family');
      const rows = page.getByRole('group', { name: 'Alex Family', exact: true });
      const times = page.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true });
      const approval = page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true });
      const pending = page.getByRole('group', {
        name: 'Nicht gespeichert: Alex Family',
        exact: true,
      });
      const changedOverride = new Date(slot.start);
      changedOverride.setHours(21, 15, 0, 0);
      const expectedPatch = {
        assigned_time_slot_overwrite: JSON.stringify(changedOverride.toISOString()),
      };
      const retryApproved = recovery === 'retry approve';

      async function expectAlexRowControlsLocked(locked: boolean): Promise<void> {
        for (const row of rows.all()) {
          for (const control of [
            row.getByRole('checkbox'),
            row.getByLabelText('Geplante Uhrzeit: Alex Family'),
            row.getByRole('combobox', { name: 'Team: Alex Family' }),
          ]) {
            if (locked) await expect.element(control).toBeDisabled();
            else await expect.element(control).toBeEnabled();
          }
        }
      }

      async function expectRecoveryState(
        feedback: 'saving' | 'failed' | 'success' | 'none',
        savedNewTime: boolean,
      ): Promise<void> {
        const locked = feedback === 'saving' || feedback === 'failed';
        const savedStart = savedNewTime ? changedOverride.toISOString() : slot.start;
        await expect.element(approval).not.toBeInTheDocument();
        expect(rows.all()).toHaveLength(2);
        await expectAlexRowControlsLocked(locked);
        for (const [index, row] of rows.all().entries()) {
          if (index === 0) await expect.element(row.getByRole('checkbox')).toBeChecked();
          else await expect.element(row.getByRole('checkbox')).not.toBeChecked();
          await expect
            .element(row.getByLabelText('Geplante Uhrzeit: Alex Family'))
            .toHaveValue(locked ? '21:15' : localClock(savedStart));
        }
        for (const row of page.getByRole('group', { name: 'Robin Family', exact: true }).all()) {
          await expect.element(row.getByRole('checkbox')).toBeEnabled();
          await expect.element(row.getByLabelText('Geplante Uhrzeit: Robin Family')).toBeEnabled();
          await expect
            .element(row.getByRole('combobox', { name: 'Team: Robin Family' }))
            .toBeEnabled();
        }
        if (locked) {
          await expect
            .element(pending)
            .toHaveTextContent(
              `Besuchstermin: ${appointmentLabel(slot.start)} → ${appointmentLabel(changedOverride.toISOString())}`,
            );
          if (feedback === 'failed') {
            await expect.element(pending).toHaveTextContent(recoveryMessage);
            await expect
              .element(page.getByTestId('autosave-error'))
              .toHaveTextContent(recoveryMessage);
          } else {
            await expect.element(page.getByTestId('autosave-loading')).toBeVisible();
            await expect.element(page.getByTestId('autosave-error')).not.toBeInTheDocument();
          }
        } else {
          await expect.element(pending).not.toBeInTheDocument();
          await expect.element(page.getByTestId('autosave-error')).not.toBeInTheDocument();
          await expect.element(page.getByTestId('autosave-loading')).not.toBeInTheDocument();
        }
        if (feedback === 'success')
          await expect.element(page.getByTestId('autosave-success')).toBeVisible();
        else await expect.element(page.getByTestId('autosave-success')).not.toBeInTheDocument();
        await withBookingDetails('Alex Family', async (details) => {
          await expect
            .element(details.getByTestId('effective-appointment'))
            .toHaveTextContent(appointmentLabel(savedStart));
          await expect
            .element(details.getByTestId('confirmation-status'))
            .toHaveTextContent(savedNewTime ? 'Besuchstermin ohne Team' : 'Als gesendet markiert');
          const originalSlot = details.getByTestId('original-slot-reference');
          if (savedNewTime) await expect.element(originalSlot).toBeVisible();
          else await expect.element(originalSlot).not.toBeInTheDocument();
          const chooser = details.getByRole('combobox', {
            name: 'Zeitslot: Alex Family',
            exact: true,
          });
          await expect.element(chooser).toHaveValue(slot.documentId);
          for (const control of [
            chooser,
            details.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true }),
            details.getByRole('combobox', { name: 'Team: Alex Family', exact: true }),
          ]) {
            if (locked) await expect.element(control).toBeDisabled();
            else await expect.element(control).toBeEnabled();
          }
        });
        expect(unloadPrevented()).toBe(locked);
        const confirmation = grid.bookings.find(
          (booking) => booking.documentId === 'booking-a',
        )!.confirmation;
        if (savedNewTime)
          expect(confirmation).toMatchObject({
            documentId: savedConfirmation!.documentId,
            assigned_time_slot: { documentId: slot.documentId },
            assigned_time_slot_overwrite: changedOverride.toISOString(),
            confirmation_sent: false,
          });
        else expect(confirmation).toEqual(savedConfirmation);
      }

      // Act
      changeTime(times.nth(0).element() as HTMLInputElement, '21:15', 'change');
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      await expect.element(approval).toBeVisible();
      await expect.element(approval).toHaveTextContent('Bestätigung als gesendet markiert');
      await expect.element(approval).toHaveTextContent('aktualisierte Bestätigung');
      await expect
        .element(approval)
        .toHaveTextContent(
          `Besuchstermin: ${appointmentLabel(slot.start)} → ${appointmentLabel(changedOverride.toISOString())}`,
        );
      const approvalMessage = approval.element().textContent;
      await expectAlexRowControlsLocked(true);
      expectAssignmentForms([]);

      // Act
      await approval.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      await expectRecoveryState('saving', false);
      expectAssignmentForms([expectedPatch]);

      // Act
      complete(failed());

      // Assert
      await expectRecoveryState('failed', false);
      expectAssignmentForms([expectedPatch]);

      // Act
      if (recovery === 'restore') {
        await pending
          .getByRole('button', { name: 'Gespeicherten Wert wiederherstellen', exact: true })
          .click();
      } else {
        await pending.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
        await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

        // Assert
        await expect.element(approval).toBeVisible();
        expect(approval.element().textContent).toBe(approvalMessage);
        expectAssignmentForms([expectedPatch]);
        await expectAlexRowControlsLocked(true);

        // Act
        await approval
          .getByRole('button', {
            name: retryApproved ? 'Ja, fortfahren' : 'Abbrechen',
            exact: true,
          })
          .click();
      }
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      const expectedAttempts = retryApproved ? [expectedPatch, expectedPatch] : [expectedPatch];
      // Assert
      await expectRecoveryState(retryApproved ? 'saving' : 'none', false);
      expectAssignmentForms(expectedAttempts);

      if (retryApproved) {
        // Act
        complete(saved(null, slot, 'booking-a', false, changedOverride.toISOString()));
        await expect.element(page.getByTestId('autosave-success')).toBeVisible();

        // Assert
        await expectRecoveryState('success', true);
        expect((times.nth(0).element() as HTMLInputElement).readOnly).toBe(false);
        expectAssignmentForms(expectedAttempts);
      }

      // Act
      await view.unmount();
      const reloaded = structuredClone(data);
      if (retryApproved)
        Object.assign(reloaded.bookings[0].confirmation!, {
          assigned_time_slot_overwrite: changedOverride.toISOString(),
          confirmation_sent: false,
        });
      render(AssignmentPage, { data: reloaded });
      grid = vi.mocked(TimeSlotGrid).mock.calls.at(-1)![1];
      await expandSlotBookingCopy(slot.documentId, 'Robin Family');
      await expandSlotBookingCopy(secondSlot.documentId, 'Alex Family');

      // Assert
      await expectRecoveryState('none', retryApproved);
      expectAssignmentForms(expectedAttempts);
    },
  );

  it.each(['restore', 'cancel retry'] as const)(
    'AssignmentPage_FailedScheduling%s_Expect_SavedValuesRestoredWithoutAnotherWrite',
    async (recovery) => {
      // Arrange
      const data = confirmedData();
      data.timeSlots = [...data.timeSlots, thirdSlot];
      vi.mocked(fetch).mockResolvedValueOnce(failed());
      render(AssignmentPage, { data });
      const details = await openBookingDetails('Alex Family', 0);
      const chooser = details.getByRole('combobox', { name: 'Zeitslot: Alex Family', exact: true });
      await expect.element(chooser).toBeEnabled();

      // Act
      await chooser.selectOptions('slot-c');
      await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      await expect.element(page.getByTestId('autosave-error')).toHaveTextContent(recoveryMessage);
      const pending = details.getByRole('group', {
        name: 'Nicht gespeichert: Alex Family',
        exact: true,
      });
      await expect.element(pending).not.toHaveTextContent('Besuchstermin:');
      await expect
        .element(pending)
        .toHaveTextContent('Der Besuch wird einem anderen Zeitslot zugewiesen.');
      await expect.element(chooser).toHaveValue('slot-a');
      await expect.element(chooser).toBeDisabled();

      // Act
      if (recovery === 'restore') {
        await pending
          .getByRole('button', { name: 'Gespeicherten Wert wiederherstellen', exact: true })
          .click();
      } else {
        await pending.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
        await expect
          .element(page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true }))
          .toHaveTextContent('außerhalb der gewählten Wunschzeiten');
        await expect
          .element(page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true }))
          .toHaveTextContent('Bestätigung als gesendet markiert');
        await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
      }

      // Assert
      await expect.element(pending).not.toBeInTheDocument();
      await expect.element(page.getByTestId('autosave-error')).not.toBeInTheDocument();
      await expect.element(page.getByTestId('autosave-success')).not.toBeInTheDocument();
      await expect.element(chooser).toHaveValue('slot-a');
      await expect.element(chooser).toBeEnabled();
      expect(fetch).toHaveBeenCalledOnce();
      expect(unloadPrevented()).toBe(false);
      expect(data.bookings[0].confirmation?.confirmation_sent).toBe(true);
    },
  );

  it('AssignmentPage_DetachSlot_Expect_PreservedVisitAndCapacityReleasedOnlyOnAcknowledgment', async () => {
    // Arrange
    const data = capacityOverrideData();
    const appointment = '2026-12-08T19:42:00Z';
    Object.assign(data.bookings[0].confirmation!, {
      assigned_team: null,
      assigned_time_slot_overwrite: appointment,
    });
    const robinBooking = data.bookings.find((booking) => booking.documentId === 'booking-Robin')!;
    robinBooking.confirmation = {
      id: 'confirmation-robin',
      assigned_time_slot: slot,
      confirmation_sent: false,
    };
    let complete!: (response: Response) => void;
    vi.mocked(fetch).mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    const view = render(AssignmentPage, { data });
    await expandBookingCopies();
    const rows = page.getByRole('group', { name: 'Alex Family', exact: true });
    const first = page.getByTestId('time-slot-cell').nth(0);
    const warning = first.getByTestId('capacity-warning');
    const alex = first.getByRole('checkbox', { name: 'Alex Family', exact: true });
    const robin = first.getByRole('checkbox', { name: 'Robin Family', exact: true });
    const charlie = first.getByRole('checkbox', { name: 'Charlie Family', exact: true });
    await expect.element(warning).toHaveTextContent('(2/1)');
    for (const current of [alex, robin]) {
      await expect.element(current).toBeChecked();
      await expect.element(current).toBeEnabled();
    }
    await expect.element(charlie).toBeDisabled();

    // Act
    const details = await openBookingDetails('Alex Family', 0);
    const chooser = details.getByRole('combobox', { name: /^Zeitslot:/ });
    const options = (chooser.element() as HTMLSelectElement).options;
    expect(options[0].disabled).toBe(false);
    expect(options[1].disabled).toBe(false);
    await chooser.selectOptions('');
    const approval = page.getByRole('dialog', { name: 'Zeitslot freigeben?', exact: true });
    await expect.element(approval).toHaveTextContent(appointmentLabel(appointment));
    expect(fetch).not.toHaveBeenCalled();
    await approval.getByRole('button', { name: 'Zeitslot freigeben', exact: true }).click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(chooser).toHaveValue('slot-a');
    await expect.element(warning).toHaveTextContent('(2/1)');
    await expect
      .element(details.getByTestId('effective-appointment'))
      .toHaveTextContent(appointmentLabel(appointment));
    expectAssignmentForms([{ timeSlotId: '' }]);

    // Act
    complete(saved(null, null, 'booking-a', false, appointment));

    // Assert
    await expect.element(page.getByTestId('autosave-success')).toBeVisible();
    await expect.element(chooser).toHaveValue('');
    expect(options[1].disabled).toBe(true);
    await expect.element(warning).toHaveTextContent('(1/1)');
    await expect.element(details.getByTestId('original-slot-reference')).not.toBeInTheDocument();
    await expect
      .element(details.getByTestId('effective-appointment'))
      .toHaveTextContent(appointmentLabel(appointment));
    await expect
      .element(details.getByTestId('confirmation-status'))
      .toHaveTextContent('Besuchstermin ohne Team');
    expect(
      details.getByRole('link', { name: 'Bestätigung vorbereiten', exact: true }).all(),
    ).toHaveLength(0);
    const copies = rows.all();
    expect(copies).toHaveLength(2);
    for (const row of copies) {
      await expect.element(row.getByRole('checkbox')).not.toBeChecked();
      const input = row.element().querySelector<HTMLInputElement>('input[type="time"]')!;
      expect(input.disabled).toBe(true);
      expect(input.value).toBe(localClock(appointment));
    }

    // Act: remount with the acknowledged visit and untouched remaining member.
    const fresh = structuredClone(data);
    fresh.bookings[0].confirmation = {
      ...fresh.bookings[0].confirmation!,
      assigned_time_slot: null,
      assigned_team: null,
      assigned_time_slot_overwrite: appointment,
    };
    await view.unmount();
    render(AssignmentPage, { data: fresh });

    // Assert
    await expect.element(warning).toHaveTextContent('(1/1)');
    await expect.element(alex).not.toBeChecked();
    await expect.element(alex).toBeDisabled();
    await expect.element(robin).toBeChecked();
    await expect.element(robin).toBeEnabled();
    await expect.element(charlie).toBeDisabled();
    expect(fetch).toHaveBeenCalledOnce();
    expect(unloadPrevented()).toBe(false);
  });

  it.each([null, '2026-12-09T20:35:00.000Z'])(
    'AssignmentPage_ResolvedOverride%s_Expect_ResponseAppointmentAndSlotReplacePriorFields',
    async (resolvedOverride) => {
      // Arrange
      const data = confirmedData();
      Object.assign(data.bookings[0].confirmation!, {
        confirmation_sent: false,
        assigned_time_slot_overwrite: '2026-12-08T19:42:00Z',
      });
      const resolvedSlot = {
        ...secondSlot,
        start: '2026-12-06T18:12:27.123Z',
        end: '2026-12-06T18:42:27.123Z',
      };
      vi.mocked(fetch).mockResolvedValueOnce(
        saved(null, resolvedSlot, 'booking-a', false, resolvedOverride),
      );
      render(AssignmentPage, { data });
      await expandBookingCopies();
      const rows = page.getByRole('group', { name: 'Alex Family', exact: true });
      await expect.element(rows.nth(0)).toBeInTheDocument();

      // Act
      const details = await openBookingDetails('Alex Family', 0);
      await details.getByRole('combobox', { name: /^Zeitslot:/ }).selectOptions('slot-b');
      await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      expect(fetch).toHaveBeenCalledOnce();
      expect([...(vi.mocked(fetch).mock.calls[0][1]?.body as FormData).entries()]).toEqual([
        ['bookingId', 'booking-a'],
        ['timeSlotId', 'slot-b'],
        ['assigned_time_slot_overwrite', 'null'],
      ]);
      await expect
        .element(details.getByRole('combobox', { name: /^Zeitslot:/ }))
        .toHaveValue('slot-b');
      await expect
        .element(details.getByTestId('effective-appointment'))
        .toHaveTextContent(appointmentLabel(resolvedOverride ?? resolvedSlot.start));
      if (resolvedOverride)
        await expect
          .element(details.getByTestId('original-slot-reference'))
          .toHaveTextContent(formatPlanningSlot(resolvedSlot, browserTimeZone));
      else
        await expect
          .element(details.getByTestId('original-slot-reference'))
          .not.toBeInTheDocument();
      await details.getByRole('button', { name: 'Schließen', exact: true }).click();
      await expandBookingCopies();
      for (const row of rows.all()) {
        const input = row.element().querySelector<HTMLInputElement>('input[type="time"]')!;
        expect(input.value).toBe(localClock(resolvedOverride ?? resolvedSlot.start));
      }
      expect(data.bookings[0].confirmation?.assigned_time_slot?.documentId).toBe('slot-a');
      expect(data.bookings[0].confirmation?.assigned_time_slot_overwrite).toBe(
        '2026-12-08T19:42:00Z',
      );
      expect(unloadPrevented()).toBe(false);
    },
  );

  it.each([false, true])(
    'AssignmentPage_CompletedChooserInitiallyAssigned%s_Expect_ImmediateWriteSavedViewsAndFollowingTeamTargetsAcknowledgedSlot',
    async (initiallyAssigned) => {
      // Arrange
      const data = initiallyAssigned ? confirmedData() : structuredClone(requestData);
      if (data.bookings[0].confirmation) data.bookings[0].confirmation.confirmation_sent = false;
      data.teams = [{ documentId: 'team-a', name: 'North', date: '2026-12-06' }];
      let complete!: (response: Response) => void;
      vi.mocked(fetch).mockReturnValueOnce(
        new Promise((resolve) => {
          complete = resolve;
        }),
      );
      render(AssignmentPage, { data });
      await expandBookingCopies();
      const details = await openBookingDetails('Alex Family', 0);
      const chooser = details.getByRole('combobox', { name: 'Zeitslot: Alex Family', exact: true });
      const team = details.getByRole('combobox', { name: 'Team: Alex Family', exact: true });
      const time = details.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true });
      await expect.element(chooser).toBeEnabled();
      for (const control of [team, time]) {
        if (initiallyAssigned) await expect.element(control).toBeEnabled();
        else await expect.element(control).toBeDisabled();
      }

      // Act
      await chooser.selectOptions('slot-b');
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      expect(fetch).toHaveBeenCalledOnce();
      expect((vi.mocked(fetch).mock.calls[0][1]?.body as FormData).get('timeSlotId')).toBe(
        'slot-b',
      );
      const pending = details.getByRole('group', {
        name: 'Nicht gespeichert: Alex Family',
        exact: true,
      });
      await expect.element(pending).toBeVisible();
      await expect.element(pending).toHaveTextContent(
        new Date(secondSlot.start).toLocaleTimeString('de-DE', {
          hour: '2-digit',
          minute: '2-digit',
        }),
      );
      await expect.element(chooser).toHaveValue(initiallyAssigned ? 'slot-a' : '');
      await expect.element(chooser).toBeDisabled();
      await expect.element(team).toBeDisabled();
      await expect.element(time).toBeDisabled();
      for (const [index, checkbox] of page.getByTestId('booking-checkbox').all().entries()) {
        if (initiallyAssigned && index === 0) await expect.element(checkbox).toBeChecked();
        else await expect.element(checkbox).not.toBeChecked();
      }
      await expect
        .element(page.getByRole('button', { name: /Noch mit Wunschzeit zuzuweisen:/ }))
        .toHaveTextContent(`: ${initiallyAssigned ? 0 : 1}`);
      expect(unloadPrevented()).toBe(true);

      // Act
      complete(saved(null, 'slot-b'));

      // Assert
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      await expect.element(pending).not.toBeInTheDocument();
      await expect.element(chooser).toHaveValue('slot-b');
      await expect.element(chooser).toBeEnabled();
      await expect.element(time).toBeEnabled();
      await expect.element(team).toBeEnabled();
      await expect
        .element(page.getByTestId('time-slot-cell').nth(1).getByTestId('booking-checkbox'))
        .toBeChecked();
      await expect
        .element(page.getByRole('button', { name: /Noch mit Wunschzeit zuzuweisen:/ }))
        .toHaveTextContent(': 0');
      await expect.element(page.getByTestId('remaining-bookings')).toHaveTextContent('(0)');
      await expect.element(page.getByTestId('teamless-bookings')).toHaveTextContent('(1)');
      expect(unloadPrevented()).toBe(false);

      // Act
      vi.mocked(fetch).mockResolvedValueOnce(saved(data.teams![0], 'slot-b'));
      await team.selectOptions('team-a');
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(Object.fromEntries(vi.mocked(fetch).mock.calls[1][1]!.body as FormData)).toEqual({
        bookingId: 'booking-a',
        teamId: 'team-a',
      });
      await expect.element(chooser).toHaveValue('slot-b');
      await expect.element(team).toHaveValue('team-a');
      await expect.element(time).toHaveValue(localClock(secondSlot.start));
      await expect.element(page.getByTestId('teamless-bookings')).toHaveTextContent('(0)');
    },
  );

  it('AssignmentPage_WorkListOverlap_Expect_SavedMembershipAndTouchingEndpointThroughRemount', async () => {
    // Arrange
    const data = overlapData('team');
    const [visitor, blocker] = data.bookings;
    const team = data.teams![0];
    const visitSlot = { ...secondSlot, max_bookings: 3 };
    const touching = '2026-12-06T18:45:00.000Z';
    const conflictStart = '2026-12-06T18:15:00.000Z';
    const conflictLabel = optionalConflictLabel(conflictStart, touching);
    blocker.confirmation!.assigned_time_slot_overwrite = conflictStart;
    visitor.confirmation = undefined;
    visitor.location = { ...compactAddress, house_number: '20' };
    data.timeSlots = [slot, visitSlot, thirdSlot];
    data.bookings.push(
      {
        ...visitor,
        documentId: 'earlier-address',
        contact_person: { ...visitor.contact_person, first_name: 'Zoe' },
        location: { ...compactAddress, house_number: '3' },
      },
      {
        ...visitor,
        documentId: 'teamless',
        contact_person: { ...visitor.contact_person, first_name: 'Ada' },
        confirmation: { id: 'existing', assigned_time_slot: slot, confirmation_sent: false },
      },
    );
    let acknowledge!: (response: Response) => void;
    vi.mocked(fetch)
      .mockReturnValueOnce(new Promise((resolve) => (acknowledge = resolve)))
      .mockResolvedValueOnce(saved(team, visitSlot))
      .mockResolvedValueOnce(saved(team, visitSlot, visitor.documentId, false, touching));
    let view = render(AssignmentPage, { data });
    const remaining = page.getByTestId('remaining-bookings');
    const teamless = page.getByTestId('teamless-bookings');
    const card = page.getByTestId('team-card');
    const route = card.getByTestId('team-route');
    const details = page.getByTestId('booking-details');
    const chooser = details.getByRole('combobox', { name: 'Zeitslot: Alex Family', exact: true });
    const teamSelect = details.getByRole('combobox', { name: 'Team: Alex Family', exact: true });
    const clock = details.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true });
    const approval = page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true });
    const counts = async (remainingCount: number, teamlessCount: number): Promise<void> => {
      await expect
        .element(remaining.getByRole('heading'))
        .toHaveTextContent(`Ohne zugewiesenen Zeitslot (${remainingCount})`);
      await expect
        .element(teamless.getByRole('heading'))
        .toHaveTextContent(`Mit Termin, ohne Team (${teamlessCount})`);
    };
    const routeIds = (): (string | null)[] =>
      route
        .getByTestId('team-route-visit')
        .all()
        .map((visit) => visit.element().getAttribute('data-route-booking-id'));

    // Assert
    expect(
      [
        ...document.querySelectorAll(
          '[data-slot-id], [data-work-group], [data-testid="optional-bookings"]',
        ),
      ].map(
        (element) =>
          element.getAttribute('data-slot-id') ??
          element.getAttribute('data-work-group') ??
          'optional',
      ),
    ).toEqual(['slot-a', 'slot-b', 'slot-c', 'remaining', 'teamless', 'optional']);
    await counts(2, 1);
    const workRows = remaining.getByTestId('planning-work-item').all();
    expect(workRows.map((row) => row.element().getAttribute('data-booking-id'))).toEqual([
      'earlier-address',
      'booking-a',
    ]);
    await expect.element(workRows[1]).toHaveTextContent('Main Street 20, 93077 Bad Abbach');
    await expect.element(teamless).toHaveTextContent('Ada Family');
    for (const group of [remaining, teamless])
      await expect.element(group).not.toHaveTextContent('Optional Conflict');
    await expect.element(page.getByTestId('optional-bookings')).not.toHaveAttribute('open');

    // Act
    await workRows[1].getByRole('button', { name: 'Details: Alex Family', exact: true }).click();

    // Assert
    await expect.element(chooser).toHaveValue('');
    await expect.element(teamSelect).toBeDisabled();
    await expect.element(clock).toBeDisabled();
    const visitCell = page.getByTestId('time-slot-cell').nth(1);
    const visitorCopy = (cell: Locator): Locator =>
      cell.getByRole('group', { name: 'Alex Family', exact: true });
    await expect.element(visitorCopy(visitCell)).toBeVisible();

    // Act
    await chooser.selectOptions(visitSlot.documentId);
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    expectAssignmentForms([{ timeSlotId: visitSlot.documentId }]);
    await counts(2, 1);
    await expect.element(workRows[1]).toBeVisible();
    expectAssignmentControlsLocked();

    // Act
    acknowledge(saved(null, visitSlot));

    // Assert
    await expect.element(chooser).toHaveValue(visitSlot.documentId);
    await counts(1, 2);
    await expect.element(clock).toHaveValue(localClock(visitSlot.start));
    await expect.element(teamSelect).toHaveTextContent('Zeitkonflikte: 1');

    // Act
    (teamSelect.element() as HTMLSelectElement).focus();
    await teamSelect.selectOptions(team.documentId);

    // Assert
    for (const text of [
      'Zeitkonflikt im Team North',
      conflictLabel,
      'Dauer des ursprünglichen Zeitslots',
      'Fahrtzeiten, Verfügbarkeit und Pausen',
    ])
      await expect.element(approval).toHaveTextContent(text);
    expect(fetch).toHaveBeenCalledOnce();

    // Act
    await userEvent.keyboard('{Escape}');

    // Assert
    await expect.element(teamSelect).toHaveFocus();
    await expect.element(teamSelect).toHaveValue('');
    await counts(1, 2);
    expect(fetch).toHaveBeenCalledOnce();

    // Act
    await teamSelect.selectOptions(team.documentId);
    await approval.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(teamSelect).toHaveValue(team.documentId);
    await expect.element(teamSelect).toHaveFocus();
    await counts(1, 1);
    await expect.element(card).toHaveTextContent('Besuche mit Zeitkonflikt: 2');
    await expect
      .element(details.getByTestId('booking-conflicts'))
      .toHaveTextContent('Zeitkonflikte (1)');
    await expect.element(details.getByTestId('booking-conflicts')).toHaveTextContent(conflictLabel);
    expect(
      details
        .getByTestId('booking-conflicts')
        .element()
        .compareDocumentPosition(chooser.element()) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await expect.element(chooser).toHaveValue(visitSlot.documentId);

    // Act
    await details.getByRole('button', { name: 'Schließen', exact: true }).click();
    await expandBookingCopies();
    await route.getByText('Besuche: 2', { exact: true }).click();

    // Assert
    for (const [cell, value] of [
      [visitCell, team.documentId],
      [page.getByTestId('time-slot-cell').nth(0), ''],
    ] as const) {
      await expect
        .element(visitorCopy(cell).getByRole('combobox', { name: 'Team: Alex Family' }))
        .toHaveValue(value);
    }
    await expect
      .element(visitorCopy(visitCell).getByLabelText('Geplante Uhrzeit: Alex Family'))
      .toHaveValue(localClock(visitSlot.start));
    expect(routeIds()).toEqual(['booking-a', 'optional-conflict']);
    await expect.element(route).toHaveTextContent('Zeitkonflikte: Optional Conflict');

    // Act
    await view.unmount();
    const persisted = structuredClone(data);
    persisted.bookings[0].confirmation = {
      id: 'saved',
      assigned_time_slot: visitSlot,
      assigned_team: team,
      confirmation_sent: false,
    };
    view = render(AssignmentPage, { data: persisted });
    await visitorCopy(visitCell).getByRole('button', { name: 'Details: Alex Family' }).click();

    // Assert
    await expect.element(card).toHaveTextContent('Besuche mit Zeitkonflikt: 2');
    await expect
      .element(details.getByRole('link', { name: 'Bestätigung vorbereiten', exact: true }))
      .toHaveFocus();
    await expect.element(details.getByTestId('booking-conflicts')).toHaveTextContent(conflictLabel);

    // Act
    await clock.fill(localClock(touching));
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(clock).toBeEnabled();
    expect((clock.element() as HTMLInputElement).readOnly).toBe(false);
    await expect.element(clock).toHaveValue(localClock(touching));
    await expect.element(approval).not.toBeInTheDocument();
    await expect.element(details.getByTestId('booking-conflicts')).not.toBeInTheDocument();
    await expect.element(card).not.toHaveTextContent('Besuche mit Zeitkonflikt');
    await expect
      .element(details.getByTestId('original-slot-reference'))
      .toHaveTextContent(localClock(visitSlot.start));
    expectAssignmentForms([
      { timeSlotId: visitSlot.documentId },
      { teamId: team.documentId },
      { assigned_time_slot_overwrite: JSON.stringify(touching) },
    ]);

    // Act
    await view.unmount();
    persisted.bookings[0].confirmation!.assigned_time_slot_overwrite = touching;
    render(AssignmentPage, { data: persisted });
    await route.getByText('Besuche: 2', { exact: true }).click();

    // Assert
    expect(routeIds()).toEqual(['optional-conflict', 'booking-a']);
    await expect.element(card).not.toHaveTextContent('Zeitkonflikt');
    await counts(1, 1);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it.each(['slotless', 'teamless'] as const)(
    'AssignmentPage_WorkList%s_Expect_FailureRetentionAcknowledgedTransitionReloadAndLostOriginFocus',
    async (state) => {
      // Arrange
      const data = state === 'slotless' ? structuredClone(requestData) : confirmedData();
      if (data.bookings[0].confirmation) data.bookings[0].confirmation.confirmation_sent = false;
      const sourceGroup = state === 'slotless' ? 'remaining-bookings' : 'teamless-bookings';
      const targetGroup = state === 'slotless' ? 'teamless-bookings' : 'remaining-bookings';
      const targetSlot = state === 'slotless' ? slot : null;
      let complete!: (response: Response) => void;
      vi.mocked(fetch).mockReturnValueOnce(
        new Promise((resolve) => {
          complete = resolve;
        }),
      );
      const view = render(AssignmentPage, { data });
      const origin = page
        .getByTestId(sourceGroup)
        .getByRole('button', { name: 'Details: Alex Family', exact: true });

      // Act
      await origin.click();
      const details = page.getByRole('dialog', { name: 'Buchungsdetails: Alex Family' });
      await details
        .getByRole('combobox', { name: 'Zeitslot: Alex Family', exact: true })
        .selectOptions(targetSlot?.documentId ?? '');
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      expect(fetch).toHaveBeenCalledOnce();
      await expect.element(page.getByTestId(sourceGroup)).toHaveTextContent('(1)');
      await expect.element(page.getByTestId(targetGroup)).toHaveTextContent('(0)');

      // Act
      complete(failed());

      // Assert
      await expect.element(details.getByRole('alert')).toHaveTextContent(recoveryMessage);
      await expect.element(page.getByTestId(sourceGroup)).toHaveTextContent('(1)');
      await expect.element(page.getByTestId(targetGroup)).toHaveTextContent('(0)');

      // Act
      vi.mocked(fetch).mockResolvedValueOnce(saved(null, targetSlot));
      await details.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      await expect.element(page.getByTestId(sourceGroup)).toHaveTextContent('(0)');
      await expect.element(page.getByTestId(targetGroup)).toHaveTextContent('(1)');
      await expect.element(details).toBeVisible();

      // Act
      await details.getByRole('button', { name: 'Schließen', exact: true }).click();

      // Assert
      await expect.element(page.getByRole('heading', { level: 1 })).toHaveFocus();

      // Act
      await view.unmount();
      data.bookings[0].confirmation = {
        id: 'confirmation-a',
        assigned_time_slot: targetSlot,
        confirmation_sent: false,
      };
      render(AssignmentPage, { data });

      // Assert
      await expect.element(page.getByTestId(sourceGroup)).toHaveTextContent('(0)');
      await expect.element(page.getByTestId(targetGroup)).toHaveTextContent('(1)');
    },
  );

  it.each([
    ['chooser', 'preferred', false, true],
    ['checkbox', 'clear', false, true],
    ['chooser', 'outside', false, true],
    ['chooser', 'preferred', true, true],
    ['checkbox', 'clear', true, true],
    ['chooser', 'outside', false, false],
    ['checkbox', 'clear', true, false],
  ] as const)(
    'AssignmentPage_AssignedOnly%sTo%sSent%sApprove%s_Expect_FocusSurvivingControlOnlyAfterAcknowledgment',
    async (control, destination, sent, approve) => {
      // Arrange
      const data = assignedOnlyData(sent, [slot, secondSlot]);
      data.bookings.push({
        ...structuredClone(requestData.bookings[0]),
        documentId: 'booking-earlier',
        contact_person: { first_name: 'Aaron', last_name: 'Earlier', email: 'aaron@example.com' },
        time_slots: [slot],
      });
      const targetSlotId =
        destination === 'clear' ? null : destination === 'outside' ? 'slot-d' : 'slot-a';
      vi.mocked(fetch).mockResolvedValue(saved(null, targetSlotId));
      render(AssignmentPage, { data });
      await expandBookingCopies();
      const source = page.getByTestId('time-slot-cell').nth(2);
      const origin =
        control === 'chooser'
          ? (await openBookingDetails('Alex Family', 2)).getByRole('combobox', {
              name: /^Zeitslot:/,
            })
          : source.getByTestId('booking-checkbox');
      await expect.element(origin).toBeInTheDocument();
      (origin.element() as HTMLElement).focus();
      await expect.element(origin).toHaveFocus();

      // Act
      if (control === 'chooser') await origin.selectOptions(targetSlotId!);
      else await origin.click();
      if (sent || destination !== 'clear') {
        await page
          .getByRole('button', {
            name: !approve
              ? 'Abbrechen'
              : destination === 'clear'
                ? 'Besuchstermin entfernen'
                : 'Ja, fortfahren',
            exact: true,
          })
          .click();
      }
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      if (approve) {
        await expect.element(source.getByTestId('booking-checkbox-item')).not.toBeInTheDocument();
        const survivor =
          control === 'chooser'
            ? origin
            : page.getByTestId('time-slot-cell').nth(0).getByRole('checkbox', {
                name: 'Alex Family',
                exact: true,
              });
        await expect.element(survivor).toHaveFocus();
        if (control === 'chooser') await expect.element(survivor).toHaveValue(targetSlotId ?? '');
        else await expect.element(survivor).not.toBeChecked();
        await expect
          .element(page.getByRole('checkbox', { name: 'Aaron Earlier', exact: true }))
          .not.toHaveFocus();
      } else {
        await expect.element(origin).toHaveFocus();
        if (control === 'chooser') await expect.element(origin).toHaveValue('slot-c');
        else await expect.element(origin).toBeChecked();
      }

      // Act
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      expect(fetch).toHaveBeenCalledTimes(approve ? 1 : 0);
      if (!approve) expect(unloadPrevented()).toBe(false);
    },
  );

  it.each([
    ['chooser', false],
    ['checkbox', true],
  ] as const)(
    'AssignmentPage_OptionalAssignedOnly%sSent%s_Expect_RevealCollapsedSurvivingChooser',
    async (control, sent) => {
      // Arrange
      vi.mocked(fetch).mockResolvedValue(saved(null, null));
      render(AssignmentPage, { data: assignedOnlyData(sent, []) });
      const supplementary = page.getByTestId('optional-bookings');
      await expect.element(supplementary).not.toHaveAttribute('open');
      const source = page.getByTestId('time-slot-cell').nth(2);
      const origin =
        control === 'chooser'
          ? (await openBookingDetails('Alex Family', 0)).getByRole('combobox', {
              name: /^Zeitslot:/,
            })
          : source.getByTestId('booking-checkbox');
      (origin.element() as HTMLElement).focus();
      await expect.element(origin).toHaveFocus();

      // Act
      if (control === 'chooser') await origin.selectOptions('');
      else await origin.click();
      if (sent)
        await page.getByRole('button', { name: 'Besuchstermin entfernen', exact: true }).click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      if (control === 'chooser') {
        await expect.element(supplementary).not.toHaveAttribute('open');
        await expect.element(origin).toHaveFocus();
        await expect.element(origin).toHaveValue('');
        const heading = page.getByRole('heading', { name: 'Zeitslot-Zuweisung', exact: true });
        await page.getByRole('button', { name: 'Schließen', exact: true }).click();
        await expect.element(heading).toHaveFocus();
      } else {
        await expect.element(supplementary).toHaveAttribute('open');
        await expect
          .element(supplementary.getByRole('button', { name: 'Details: Alex Family', exact: true }))
          .toHaveFocus();
        await withBookingDetails('Alex Family', async (details) => {
          await expect
            .element(details.getByRole('combobox', { name: /^Zeitslot:/ }))
            .toHaveValue('');
        });
      }
      expect(page.getByTestId('booking-checkbox-item').all()).toHaveLength(0);
    },
  );

  it('AssignmentPage_SurvivingOrigin_Expect_FocusRetainedOnThatCopy', async () => {
    // Arrange
    vi.mocked(fetch).mockResolvedValue(saved(null, 'slot-a'));
    render(AssignmentPage, { data: assignedOnlyData(false, [slot, secondSlot]) });
    await expandBookingCopies();
    const details = await openBookingDetails('Alex Family', 1);
    const origin = details.getByRole('combobox', { name: /^Zeitslot:/ });
    await expect.element(origin).toBeInTheDocument();
    (origin.element() as HTMLElement).focus();

    // Act
    await origin.selectOptions('slot-a');
    await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(origin).toHaveFocus();
    await expect.element(origin).toHaveValue('slot-a');
  });

  it.each(['stay', 'other booking'] as const)(
    'AssignmentPage_AcknowledgedOriginCollapsesWith%s_Expect_DisclosureFallbackWithoutStealingFocus',
    async (movement) => {
      // Arrange
      const data = confirmedData();
      data.bookings[0].confirmation!.confirmation_sent = false;
      setSlotCapacity(data, 2);
      data.bookings.push({
        ...structuredClone(requestData.bookings[0]),
        documentId: 'booking-b',
        contact_person: { first_name: 'Robin', last_name: 'Family', email: 'robin@example.com' },
      });
      let complete!: (response: Response) => void;
      vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => (complete = resolve)));
      render(AssignmentPage, { data });
      await expandBookingCopies();
      const source = page
        .getByTestId('time-slot-cell')
        .nth(0)
        .getByRole('group', { name: 'Alex Family', exact: true });
      const origin = source.getByTestId('booking-checkbox');
      const target = page
        .getByTestId('time-slot-cell')
        .nth(1)
        .getByRole('checkbox', { name: 'Alex Family', exact: true });
      const other = page.getByRole('checkbox', { name: 'Robin Family', exact: true }).nth(0);
      (origin.element() as HTMLInputElement).focus();

      // Act
      const checkbox = target.element() as HTMLInputElement;
      checkbox.checked = true;
      checkbox.dispatchEvent(new Event('change', { bubbles: true }));
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
      if (movement === 'other booking') (other.element() as HTMLInputElement).focus();

      // Assert
      await expect.element(origin).toBeDisabled();
      await expect.element(origin).toBeChecked();
      expect(fetch).toHaveBeenCalledOnce();

      // Act
      complete(saved(null, secondSlot));

      // Assert
      await expect.element(origin).not.toBeInTheDocument();
      const disclosure = source.getByRole('button', {
        name: 'Aufklappen: Alex Family',
        exact: true,
      });
      await expect.element(disclosure).toHaveAttribute('aria-expanded', 'false');
      if (movement === 'stay') await expect.element(disclosure).toHaveFocus();
      else {
        await expect.element(other).toHaveFocus();
        await expect.element(disclosure).not.toHaveFocus();
      }
      await expect.element(target).toBeChecked();
      expect(unloadPrevented()).toBe(false);
    },
  );

  it.each([1440, 375])(
    'AssignmentPage_OpenSavedRoutesAt%ipx_Expect_IndependentDisclosureDetailsAndDayLayoutAfterRemount',
    async (width_px) => {
      await withAssignmentViewport(width_px, assignmentViewportHeight_px, async () => {
        // Arrange
        const data = structuredClone(requestData);
        const firstDay = '2026-12-06';
        const secondDay = '2026-12-07';
        const localInstant = (date: string, time: string): string =>
          new Date(`${date}T${time}`).toISOString();
        data.timeSlots = [
          {
            ...slot,
            start: localInstant(firstDay, '00:30:47.123'),
            end: localInstant(firstDay, '01:00:47.123'),
          },
          {
            ...secondSlot,
            start: localInstant(firstDay, '01:00:00'),
            end: localInstant(firstDay, '01:30:00'),
          },
          {
            ...thirdSlot,
            start: localInstant(secondDay, '18:00:00'),
            end: localInstant(secondDay, '18:30:00'),
          },
        ];
        setSlotCapacity(data, 4);
        const [early, later, tomorrow] = data.timeSlots;
        const todayTeam = { documentId: 'today', name: 'Today', date: firstDay };
        const tomorrowTeam = { documentId: 'tomorrow', name: 'Tomorrow', date: secondDay };
        data.teams = [
          todayTeam,
          tomorrowTeam,
          { documentId: 'empty', name: 'Empty', date: '2026-12-08' },
        ];
        data.config!.time_zone =
          browserTimeZone === 'America/New_York' ? 'Europe/Berlin' : 'America/New_York';
        const base = data.bookings[0];
        data.bookings = [
          {
            ...base,
            time_slots: [early, later],
            confirmation: {
              id: 'a',
              assigned_time_slot: early,
              assigned_team: todayTeam,
              confirmation_sent: false,
            },
          },
          {
            ...base,
            documentId: 'booking-b',
            contact_person: { ...base.contact_person, first_name: 'Grace' },
            time_slots: [early, later],
            confirmation: {
              id: 'b',
              confirmation_sent: false,
              assigned_time_slot: early,
              assigned_team: todayTeam,
              assigned_time_slot_overwrite: localInstant(firstDay, '00:30:01.000'),
            },
          },
          {
            ...base,
            documentId: 'booking-c',
            contact_person: { ...base.contact_person, first_name: 'Linus' },
            time_slots: [],
            location: { ...compactAddress, street: 'Long Village Street', house_number: '12a' },
            children: [{ name: 'Sam', speech: 'Very helpful' }],
            confirmation: {
              id: 'c',
              confirmation_sent: false,
              assigned_time_slot: early,
              assigned_team: todayTeam,
              assigned_time_slot_overwrite: localInstant(secondDay, '00:15:00'),
            },
          },
          {
            ...base,
            documentId: 'booking-d',
            contact_person: { ...base.contact_person, first_name: 'Zoe' },
            time_slots: [tomorrow],
            confirmation: {
              id: 'd',
              assigned_time_slot: tomorrow,
              assigned_team: tomorrowTeam,
              confirmation_sent: false,
            },
          },
        ];
        const optional = page.getByTestId('optional-bookings');
        const firstCell = page.getByTestId('time-slot-cell').nth(0);
        const todayRoute = page.getByLabelText('Route: Today', { exact: true });
        const tomorrowRoute = page.getByLabelText('Route: Tomorrow', { exact: true });
        const linus = todayRoute.getByTestId('team-route-visit').nth(2);
        for (const remount of [false, true]) {
          // Act
          const view = render(LayoutEditorHarness, {
            data,
            wizardProps: null,
            assignmentProps: { data },
          });

          // Assert
          for (const route of [todayRoute, tomorrowRoute, optional]) {
            expect(route.element().tagName).toBe('DETAILS');
            await expect.element(route).not.toHaveAttribute('open');
          }
          await expect.element(page.getByText('Besuche: 0', { exact: true })).toBeVisible();
          await expect
            .element(page.getByRole('button', { name: 'Team löschen: Today', exact: true }))
            .toBeDisabled();
          await expect
            .element(page.getByRole('button', { name: 'Team löschen: Empty', exact: true }))
            .toBeEnabled();
          const zoneNotice = page.getByTestId('time-zone-notice');
          expect(zoneNotice.all()).toHaveLength(1);
          await expect.element(zoneNotice).toHaveTextContent(data.config!.time_zone!);

          // Act
          const todaySummary = todayRoute.getByText('Besuche: 3', { exact: true });
          await todaySummary.click();
          await tomorrowRoute.getByText('Besuche: 1', { exact: true }).click();

          // Assert
          await expect.element(todayRoute).toHaveAttribute('open');
          await expect.element(tomorrowRoute).toHaveAttribute('open');
          const visits = todayRoute.getByTestId('team-route-visit').all();
          expect(
            visits.map((visit) => visit.element().getAttribute('data-route-booking-id')),
          ).toEqual(['booking-a', 'booking-b', 'booking-c']);
          await expect
            .element(tomorrowRoute.getByTestId('team-route-visit'))
            .toHaveAttribute('data-route-booking-id', 'booking-d');
          expect(
            visits.map((visit) =>
              visit.getByTestId('route-appointment').element().textContent?.trim(),
            ),
          ).toEqual([
            '06.12.2026 00:30 - 01:00 Uhr',
            '06.12.2026 00:30 - 01:00 Uhr',
            '07.12.2026 00:15 - 00:45 Uhr',
          ]);
          await expect
            .element(linus.getByTestId('route-address'))
            .toHaveTextContent('Long Village Street 12a, 93077 Bad Abbach');
          await expect.element(linus).toHaveTextContent('Abweichung vom Teamtag 06.12.2026');
          for (const visit of visits.slice(0, 2))
            await expect.element(visit).not.toHaveTextContent('Teamtag');
          expect(todayRoute.element().querySelector('input, select, textarea')).toBeNull();
          await expect.element(optional).not.toHaveAttribute('open');

          // Act / Assert
          await firstCell
            .getByRole('group', { name: 'Linus Family', exact: true })
            .getByTestId('booking-address')
            .click();
          await page.getByRole('button', { name: /Ohne Wunschzeit \(optional\):/ }).click();
          expectActiveAssignmentCopies('booking-c');
          await firstCell
            .getByRole('group', { name: 'Alex Family', exact: true })
            .getByTestId('booking-address')
            .click();
          expectActiveAssignmentCopies('booking-a');
          await optional.getByTestId('booking-address').click();
          expectActiveAssignmentCopies('booking-c');
          await optional.getByText(/^Ohne Wunschzeit – optionale Buchungen/).click();
          if (remount) break;

          // Act / Assert
          await todaySummary.click();
          await expect.element(todayRoute).not.toHaveAttribute('open');
          await expect.element(tomorrowRoute).toHaveAttribute('open');
          await todaySummary.click();
          const trigger = linus.getByRole('button', { name: 'Details: Linus Family', exact: true });
          await trigger.click();
          const details = page.getByRole('dialog', {
            name: 'Buchungsdetails: Linus Family',
            exact: true,
          });
          expect(detailValue(details, 'Gewählte Zeitfenster')).toHaveTextContent(/^—$/);
          for (const copy of ['Long Village Street 12a', 'Very helpful']) {
            await expect.element(details).toHaveTextContent(copy);
          }
          expect(
            details
              .element()
              .querySelector('input:not([type="time"], [type="datetime-local"]), textarea'),
          ).toBeNull();
          const visit = details.getByLabelText('Besuchstermin', { exact: true });
          await expect.element(visit).not.toBeInTheDocument();
          await details.getByRole('button', { name: 'Besuchstermin bearbeiten' }).click();
          await expect.element(visit).toBeEnabled();
          await expect.element(visit).toHaveFocus();
          expect((visit.element() as HTMLInputElement).readOnly).toBe(false);
          await expect
            .element(details.getByRole('combobox', { name: 'Zeitslot: Linus Family', exact: true }))
            .toBeEnabled();
          await details.getByRole('button', { name: 'Schließen', exact: true }).click();
          await expect.element(trigger).toHaveFocus();

          const [first, lastFirst, second] = page
            .getByTestId('time-slot-cell')
            .all()
            .map((cell) => cell.element().getBoundingClientRect());
          for (const [route, cell] of [
            [todayRoute, first],
            [tomorrowRoute, second],
          ] as const) {
            expect(
              route.element().closest('[data-testid="team-card"]')!.getBoundingClientRect().bottom,
            ).toBeLessThanOrEqual(cell.top);
          }
          if (width_px === 375) {
            const secondHeader = page.getByTestId('day-group').nth(1).getByTestId('day-label');
            expect(lastFirst.bottom).toBeLessThan(
              secondHeader.element().getBoundingClientRect().top,
            );
            expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
          } else {
            expect(Math.abs(first.top - second.top)).toBeLessThanOrEqual(alignmentTolerance_px);
          }
          await view.unmount();
        }
        expect(fetch).not.toHaveBeenCalled();
      });
    },
  );

  it.each([1440, 375])(
    'AssignmentPage_UnevenTeamCardsAt%ipx_Expect_DayColumnsOrDayMajorStackWithoutOverflow',
    async (width_px) => {
      await withAssignmentViewport(width_px, assignmentViewportHeight_px, async () => {
        // Arrange
        const data = structuredClone(requestData);
        const firstDayDate = '2026-12-06';
        const secondDayDate = '2026-12-07';
        // Use local wall times so the two first-day slots stay together even in zones east of UTC.
        const localSlots = [
          [slot, firstDayDate, '10:00', '10:30'],
          [secondSlot, firstDayDate, '11:00', '11:30'],
          [thirdSlot, secondDayDate, '10:00', '10:30'],
        ] as const;
        data.timeSlots = localSlots.map(([candidate, date, start, end]) => ({
          ...candidate,
          start: new Date(`${date}T${start}:00`).toISOString(),
          end: new Date(`${date}T${end}:00`).toISOString(),
        }));
        data.bookings[0].time_slots = data.timeSlots.slice(0, 2);
        data.teams = ['North', 'East', 'West', 'Tomorrow'].map((name, index) => ({
          documentId: `team-${index}`,
          name,
          date: index < 3 ? firstDayDate : secondDayDate,
        }));
        expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);

        // Act
        render(LayoutEditorHarness, { data, wizardProps: null, assignmentProps: { data } });

        // Assert
        const [firstDay, secondDay] = page.getByRole('main').getByTestId('day-group').all();
        const firstCards = firstDay.getByTestId('team-card').all();
        const secondCards = secondDay.getByTestId('team-card').all();
        expect(firstCards).toHaveLength(3);
        expect(secondCards).toHaveLength(1);
        const measureCards = (cards: Locator[]): Promise<DOMRect[]> =>
          Promise.all(
            cards.map(async (card) => {
              await expect.element(card).toBeVisible();
              const box = card.element().getBoundingClientRect();
              expect(box.width).toBeGreaterThan(0);
              expect(box.height).toBeGreaterThan(0);
              return box;
            }),
          );
        const firstCardBoxes = await measureCards(firstCards);
        const secondCardBoxes = await measureCards(secondCards);
        const [firstSlot, lastFirstDaySlot, firstSecondDaySlot] = page
          .getByTestId('time-slot-cell')
          .all()
          .map((cell) => cell.element().getBoundingClientRect());
        expect(firstCardBoxes[2].bottom).toBeLessThanOrEqual(firstSlot.top);
        expect(secondCardBoxes[0].bottom).toBeLessThanOrEqual(firstSecondDaySlot.top);
        if (width_px === 1440) {
          expect(Math.abs(firstSlot.top - firstSecondDaySlot.top)).toBeLessThanOrEqual(
            alignmentTolerance_px,
          );
          expect(firstSlot.right).toBeLessThan(firstSecondDaySlot.left);
        } else {
          const secondHeader = secondDay.getByTestId('day-label').element().getBoundingClientRect();
          expect(lastFirstDaySlot.bottom).toBeLessThan(secondHeader.top);
          expect(Math.abs(firstSlot.left - firstSecondDaySlot.left)).toBeLessThanOrEqual(
            alignmentTolerance_px,
          );
        }
        expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
      });
    },
  );

  it.each([1440, 375])(
    'AssignmentPage_KeyboardReassignmentAt%ipx_Expect_OneAcknowledgedWriteAndExclusiveActivationWithFocus',
    async (width_px) => {
      await withAssignmentViewport(width_px, assignmentViewportHeight_px, async () => {
        // Arrange
        const data = confirmedData();
        data.bookings[0].confirmation!.confirmation_sent = false;
        data.bookings[0].location = compactAddress;
        for (const firstName of ['Robin', 'Charlie']) {
          const other = structuredClone(requestData.bookings[0]);
          other.documentId = `booking-${firstName}`;
          other.contact_person.first_name = firstName;
          data.bookings.push(other);
        }
        let complete!: (response: Response) => void;
        vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => (complete = resolve)));
        render(LayoutEditorHarness, { data, wizardProps: null, assignmentProps: { data } });
        const slots = page.getByRole('main').getByTestId('time-slot-cell');
        const source = slots.nth(0).getByRole('group', { name: 'Alex Family', exact: true });
        const target = slots.nth(1).getByRole('group', { name: 'Alex Family', exact: true });
        const sourceCheckbox = source.getByTestId('booking-checkbox');
        const expand = target.getByRole('button', { name: 'Aufklappen: Alex Family', exact: true });
        await expect.element(sourceCheckbox).toBeChecked();
        await expect.element(expand).toHaveAttribute('aria-expanded', 'false');
        expect(target.element().querySelectorAll('input, select')).toHaveLength(0);
        expect(
          target.getByRole('button', { name: 'Details: Alex Family', exact: true }).all(),
        ).toHaveLength(0);
        const address = target.getByTestId('booking-address');
        await expect.element(address).toHaveTextContent('Main Street 1, 93077 Bad Abbach');
        const nameBounds = target
          .getByText('Alex Family', { exact: true })
          .element()
          .getBoundingClientRect();
        const addressBounds = address.element().getBoundingClientRect();
        expect(nameBounds.width).toBeGreaterThan(0);
        expect(addressBounds.width).toBeGreaterThan(0);
        expect(nameBounds.right).toBeLessThanOrEqual(addressBounds.left);
        expect(Math.max(nameBounds.top, addressBounds.top)).toBeLessThan(
          Math.min(nameBounds.bottom, addressBounds.bottom),
        );
        const group = slots.nth(1).getByTestId('booking-checkbox-group');
        const groupBounds = group.element().getBoundingClientRect();
        const separators = group.getByRole('separator').all();
        expect(separators).toHaveLength(2);
        for (const separator of separators) {
          const bounds = separator.element().getBoundingClientRect();
          expect(bounds.width).toBeGreaterThan(0);
          expect(bounds.width).toBeLessThan(groupBounds.width);
          expect(
            Math.abs((bounds.left + bounds.right - groupBounds.left - groupBounds.right) / 2),
          ).toBeLessThanOrEqual(alignmentTolerance_px);
        }
        expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);

        // Act
        (expand.element() as HTMLButtonElement).focus();
        await userEvent.keyboard('{Enter}');
        const collapse = target.getByRole('button', {
          name: 'Einklappen: Alex Family',
          exact: true,
        });

        // Assert
        expect(collapse.element()).toHaveAttribute('aria-expanded', 'true');
        expect(document.activeElement).toBe(collapse.element());
        const time = target.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true });
        await expect.element(time).toBeEnabled();
        expect((time.element() as HTMLInputElement).readOnly).toBe(false);

        // Act
        await userEvent.keyboard('{Shift>}{Tab}{/Shift}');
        const destinationCheckbox = target.getByTestId('booking-checkbox');
        expect(document.activeElement).toBe(destinationCheckbox.element());
        await userEvent.keyboard(' ');
        await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

        // Assert
        expectAssignmentForms([
          { timeSlotId: secondSlot.documentId, expectedOwnerId: String(user.id) },
        ]);
        await expect.element(sourceCheckbox).toBeChecked();
        await expect.element(destinationCheckbox).not.toBeChecked();

        // Act
        complete(saved(null, secondSlot));

        // Assert
        await expect.element(destinationCheckbox).toBeChecked();
        await expect.element(destinationCheckbox).toHaveFocus();
        await expect
          .element(source.getByRole('button', { name: 'Aufklappen: Alex Family', exact: true }))
          .toHaveAttribute('aria-expanded', 'false');
        expect(source.element().querySelectorAll('input, select')).toHaveLength(0);
        expect(
          source.getByRole('button', { name: 'Details: Alex Family', exact: true }).all(),
        ).toHaveLength(0);
        expectActiveAssignmentCopies('booking-a');
        expect(fetch).toHaveBeenCalledOnce();
        expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
      });
    },
  );

  it.each([1440, 393])(
    'AssignmentPage_CompactMouseTargetsAt%ipx_Expect_ActivationWithoutWriteAndOneAcknowledgmentPerToggle',
    async (width_px) => {
      await withAssignmentViewport(width_px, assignmentViewportHeight_px, async () => {
        // Arrange
        const data = structuredClone(requestData);
        data.bookings[0].contact_person.first_name = 'G';
        data.bookings[0].contact_person.last_name = 'B';
        data.bookings[0].location = compactAddress;
        const other = structuredClone(requestData.bookings[0]);
        other.documentId = 'booking-b';
        other.contact_person.first_name = 'Robin';
        other.location = { ...data.bookings[0].location, house_number: '2' };
        data.bookings.push(other);
        vi.mocked(fetch)
          .mockResolvedValueOnce(saved(null, slot))
          .mockResolvedValueOnce(saved(null, null));
        render(LayoutEditorHarness, { data, wizardProps: null, assignmentProps: { data } });
        const firstSlot = page.getByRole('main').getByTestId('time-slot-cell').nth(0);
        const row = firstSlot.getByRole('group', {
          name: 'G B',
          exact: true,
        });
        const checkbox = row.getByTestId('booking-checkbox');
        expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);

        // Act
        await row.getByTestId('booking-address').click();
        await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

        // Assert
        expectActiveAssignmentCopies('booking-a');
        await expect.element(checkbox).not.toBeChecked();
        expect(fetch).not.toHaveBeenCalled();

        // Act
        await firstSlot
          .getByRole('group', { name: 'Robin Family', exact: true })
          .getByTestId('booking-address')
          .click();

        // Assert
        expectActiveAssignmentCopies('booking-b');
        const label = checkbox.element().closest('label')!;
        const labelBounds = label.getBoundingClientRect();
        const wrapper = label.parentElement!;
        const wrapperBounds = wrapper.getBoundingClientRect();
        const minimumBlankWidth_px = 4;
        expect(wrapperBounds.right - labelBounds.right).toBeGreaterThan(minimumBlankWidth_px);
        const x_px = (labelBounds.right + wrapperBounds.right) / 2;
        const y_px = (labelBounds.top + labelBounds.bottom) / 2;
        expect(document.elementFromPoint(x_px, y_px)).toBe(wrapper);
        const rowBounds = row.element().getBoundingClientRect();

        // Act
        await row.click({ position: { x: x_px - rowBounds.left, y: y_px - rowBounds.top } });
        await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

        // Assert
        expectActiveAssignmentCopies('booking-a');
        await expect.element(checkbox).not.toBeChecked();
        expect(fetch).not.toHaveBeenCalled();

        // Act
        await row.getByText('G B', { exact: true }).click();
        await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

        // Assert
        await expect.element(checkbox).toBeChecked();
        expectActiveAssignmentCopies('booking-a');
        expectAssignmentForms([{ timeSlotId: slot.documentId, expectedOwnerId: String(user.id) }]);

        // Act
        await checkbox.click();
        await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

        // Assert
        await expect.element(checkbox).not.toBeChecked();
        expectActiveAssignmentCopies('booking-a');
        expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
        expectAssignmentForms([
          { timeSlotId: slot.documentId, expectedOwnerId: String(user.id) },
          { timeSlotId: '', expectedOwnerId: String(user.id) },
        ]);
      });
    },
  );

  it.each(['before removal', 'after removal'] as const)(
    'AssignmentPage_UserMovesToOtherBooking%s_Expect_NoFocusStealDuringLoadingOrAcknowledgment',
    async (phase) => {
      // Arrange
      const data = assignedOnlyData(false, [slot, secondSlot]);
      setSlotCapacity(data, 2);
      data.bookings.push({
        ...structuredClone(requestData.bookings[0]),
        documentId: 'booking-b',
        contact_person: { first_name: 'Robin', last_name: 'Family', email: 'robin@example.com' },
      });
      let complete!: (response: Response) => void;
      vi.mocked(fetch).mockReturnValueOnce(
        new Promise((resolve) => {
          complete = resolve;
        }),
      );
      render(AssignmentPage, { data });
      await expandBookingCopies();
      const source = page.getByTestId('time-slot-cell').nth(2);
      const details = await openBookingDetails('Alex Family', 2);
      const origin = details.getByRole('combobox', { name: /^Zeitslot:/ });
      await expect.element(origin).toBeInTheDocument();
      const next = page.getByRole('checkbox', { name: 'Robin Family', exact: true }).nth(0);
      const select = origin.element() as HTMLSelectElement;
      select.focus();

      // Act
      select.value = 'slot-a';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
      await details.getByRole('button', { name: 'Schließen', exact: true }).click();
      await expect.element(details).not.toBeVisible();
      await expect.element(next).toBeEnabled();
      if (phase === 'before removal') (next.element() as HTMLElement).focus();

      // Assert
      await expect.element(source.getByTestId('booking-checkbox-item')).toBeInTheDocument();
      await expect.element(source.getByTestId('booking-checkbox')).toBeChecked();
      await expect.element(source.getByTestId('booking-checkbox')).toBeDisabled();
      if (phase === 'before removal') await expect.element(next).toHaveFocus();

      // Act
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      await expect.element(page.getByTestId('autosave-loading')).toBeVisible();
      if (phase === 'before removal') await expect.element(next).toHaveFocus();

      // Act
      complete(saved(null, 'slot-a'));
      if (phase === 'after removal') {
        await expect.element(source.getByTestId('booking-checkbox-item')).not.toBeInTheDocument();
        (next.element() as HTMLElement).focus();
      }

      // Assert
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      await expect.element(next).toBeEnabled();
      await expect.element(next).toHaveFocus();
    },
  );

  it.each([true, false])(
    'AssignmentPage_ChooserEditing%s_Expect_AllPreferencesCapacityAndDeadlineControls',
    async (canEdit) => {
      // Arrange
      const data = confirmedData();
      data.timeSlots = [...data.timeSlots, thirdSlot];
      data.bookings[0].confirmation!.confirmation_sent = false;
      vi.mocked(fetch).mockResolvedValueOnce(saved(null, null));
      if (!canEdit) data.config!.route_planning_deadline = '2026-11-17T00:00:00Z';
      data.bookings.push({
        ...structuredClone(data.bookings[0]),
        documentId: 'booking-b',
        confirmation: undefined,
        contact_person: { first_name: 'Robin', last_name: 'Family', email: 'robin@example.com' },
      });
      render(AssignmentPage, { data });
      const details = await openBookingDetails('Alex Family', 0);
      const alex = details.getByRole('combobox', { name: 'Zeitslot: Alex Family', exact: true });
      const alexOptions = [...(alex.element() as HTMLSelectElement).options];
      if (canEdit) await expect.element(alex).toBeEnabled();
      else await expect.element(alex).toBeDisabled();
      await details.getByRole('button', { name: 'Schließen', exact: true }).click();
      await openBookingDetails('Robin Family', 0);
      const robin = details.getByRole('combobox', { name: 'Zeitslot: Robin Family', exact: true });

      // Assert
      const robinOptions = (robin.element() as HTMLSelectElement).options;
      expect([...robinOptions].map((option) => option.value)).toEqual([
        '',
        'slot-a',
        'slot-b',
        'slot-c',
      ]);
      expect(
        [...robinOptions]
          .filter((option) => option.text.includes('Wunschzeit'))
          .map((option) => option.value),
      ).toEqual(['slot-a', 'slot-b']);
      expect(robinOptions[1].disabled).toBe(true);
      expect(alexOptions[1].disabled).toBe(false);
      expect(alexOptions[0].disabled).toBe(false);
      if (!canEdit) {
        await expect.element(robin).toBeDisabled();
        await expect
          .element(page.getByRole('button', { name: /Noch mit Wunschzeit zuzuweisen:/ }))
          .toBeEnabled();

        // Act
        const input = robin.element() as HTMLSelectElement;
        input.value = 'slot-b';
        input.dispatchEvent(new Event('change', { bubbles: true }));
        await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

        // Assert
        await expect.element(robin).toHaveValue('');
        expect(fetch).not.toHaveBeenCalled();
      } else {
        // Act
        await details.getByRole('button', { name: 'Schließen', exact: true }).click();
        await openBookingDetails('Alex Family', 0);
        await alex.selectOptions('');
        await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

        // Assert
        await expect.element(alex).toHaveValue('');
        await details.getByRole('button', { name: 'Schließen', exact: true }).click();
        await openBookingDetails('Robin Family', 0);
        expect((robin.element() as HTMLSelectElement).options[1].disabled).toBe(false);
      }
    },
  );

  it('AssignmentPage_OptionalSentBooking_Expect_OnlySentApprovalAndNoPreferenceFlag', async () => {
    // Arrange
    const data = confirmedData();
    data.bookings[0].time_slots = [];
    vi.mocked(fetch).mockResolvedValue(saved(null, 'slot-b'));
    render(AssignmentPage, { data });
    await page.getByRole('button', { name: /Ohne Wunschzeit \(optional\):/ }).click();
    const details = await openBookingDetails('Alex Family', 0);
    const chooser = details.getByRole('combobox', { name: /^Zeitslot:/ });

    // Act
    await chooser.selectOptions('slot-b');

    // Assert
    const dialog = page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true });
    await expect.element(dialog).toHaveTextContent('Bestätigung als gesendet markiert');
    await expect.element(dialog).not.toHaveTextContent('außerhalb der gewählten Wunschzeiten');
    await expect.element(chooser).toHaveValue('slot-a');

    // Act
    await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(chooser).toHaveValue('slot-a');
    expect(fetch).not.toHaveBeenCalled();

    // Act
    await chooser.selectOptions('slot-b');
    await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect
      .element(page.getByRole('button', { name: /Auffällige Zuweisungen:/ }))
      .toHaveTextContent(': 0');
    expect(page.getByTestId('booking-checkbox-item').all()).toHaveLength(1);
    await expect.element(chooser).toHaveValue('slot-b');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('AssignmentPage_OutsidePreferenceFailure_Expect_VisiblePendingCopiesNavigationGuardAndRetry', async () => {
    // Arrange
    const data = structuredClone(requestData);
    data.timeSlots = [...data.timeSlots, thirdSlot];
    vi.mocked(fetch).mockResolvedValueOnce(failed()).mockResolvedValueOnce(saved(null, 'slot-c'));
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(AssignmentPage, { data });
    const details = await openBookingDetails('Alex Family', 0);
    const chooser = details.getByRole('combobox', { name: 'Zeitslot: Alex Family', exact: true });

    // Act
    await chooser.selectOptions('slot-c');
    await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
    const navigation = internalExit();
    vi.mocked(beforeNavigate).mock.calls.at(-1)![0](navigation);

    // Assert
    await expect.element(page.getByTestId('autosave-error')).toHaveTextContent(recoveryMessage);
    expect(navigation.cancel).toHaveBeenCalledOnce();
    expect(unloadPrevented()).toBe(true);
    expect(page.getByTestId('booking-checkbox-item').all()).toHaveLength(2);
    await expect.element(chooser).toHaveValue('');
    await expect
      .element(details.getByRole('group', { name: 'Nicht gespeichert: Alex Family', exact: true }))
      .toBeVisible();

    // Act
    await details.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
    await expect
      .element(page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true }))
      .toBeVisible();
    expect(fetch).toHaveBeenCalledOnce();
    await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(page.getByTestId('autosave-success')).toBeVisible();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect((vi.mocked(fetch).mock.calls[1][1]?.body as FormData).get('timeSlotId')).toBe('slot-c');
    expect(unloadPrevented()).toBe(false);
  });

  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ] as const)(
    'AssignmentPage_OutsidePreferencesSent%sApprove%s_Expect_OneApprovalBeforeSharedSelectionAndSave',
    async (sent, approve) => {
      // Arrange
      const data = sent ? confirmedData() : structuredClone(requestData);
      data.timeSlots = [...data.timeSlots, thirdSlot];
      let acknowledge!: (response: Response) => void;
      vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => (acknowledge = resolve)));
      render(AssignmentPage, { data });
      await expandBookingCopies();
      const details = await openBookingDetails('Alex Family', 1);
      const chooser = details.getByRole('combobox', { name: 'Zeitslot: Alex Family', exact: true });
      await expect.element(chooser).toBeInTheDocument();
      const initialSlot = sent ? 'slot-a' : '';

      // Act
      await chooser.selectOptions('slot-c');

      // Assert
      const dialog = page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true });
      await expect.element(dialog).toHaveTextContent('außerhalb der gewählten Wunschzeiten');
      if (sent) await expect.element(dialog).toHaveTextContent('Bestätigung als gesendet markiert');
      else await expect.element(dialog).not.toHaveTextContent('Bestätigung als gesendet markiert');
      await expect.element(chooser).toHaveValue(initialSlot);
      for (const row of page.getByTestId('booking-checkbox-item').all()) {
        const controls = row
          .element()
          .querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select');
        expect(controls).toHaveLength(3);
        for (const control of controls) expect(control.disabled).toBe(true);
        const teamSelect = row.element().querySelector<HTMLSelectElement>('select')!;
        teamSelect.value = 'slot-b';
        teamSelect.dispatchEvent(new Event('change', { bubbles: true }));
        const checkbox = row.element().querySelector<HTMLInputElement>('input[type="checkbox"]')!;
        checkbox.checked = !checkbox.checked;
        checkbox.dispatchEvent(new Event('change', { bubbles: true }));
        changeTime(
          row.element().querySelector<HTMLInputElement>('input[type="time"]')!,
          '20:15',
          'change',
        );
      }
      const blockedChooser = details
        .getByRole('combobox', { name: /^Zeitslot:/ })
        .element() as HTMLSelectElement;
      expect(blockedChooser.disabled).toBe(true);
      blockedChooser.value = 'slot-b';
      blockedChooser.dispatchEvent(new Event('change', { bubbles: true }));
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
      await expect.element(dialog).toBeVisible();
      expect(fetch).not.toHaveBeenCalled();
      expect(unloadPrevented()).toBe(false);

      if (!sent && approve) {
        // Act
        await dialog.getByRole('button', { name: 'Abbrechen', exact: true }).click();
        await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

        // Assert
        await expect.element(dialog).not.toBeInTheDocument();
        await expect.element(chooser).toHaveValue('');
        await expect.element(chooser).toHaveFocus();
        expect(fetch).not.toHaveBeenCalled();

        // Act
        await chooser.selectOptions('slot-c');
        await expect.element(dialog).toBeVisible();
        await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
        expect(fetch).not.toHaveBeenCalled();
      }

      // Act
      await page
        .getByRole('button', { name: approve ? 'Ja, fortfahren' : 'Abbrechen', exact: true })
        .click();

      // Assert
      expect(page.getByTestId('booking-checkbox-item').all()).toHaveLength(2);
      await expect.element(chooser).toHaveValue(initialSlot);
      await expect
        .element(page.getByRole('button', { name: /Auffällige Zuweisungen: / }))
        .toHaveTextContent('Auffällige Zuweisungen: 0');
      expect(unloadPrevented()).toBe(approve);

      // Act
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      expect(fetch).toHaveBeenCalledTimes(approve ? 1 : 0);
      if (approve) {
        const preferred = page.getByTestId('time-slot-cell').nth(0);
        const exceptional = page.getByTestId('time-slot-cell').nth(2);
        const flagged = page.getByRole('button', { name: /Auffällige Zuweisungen:/ });
        await expect.element(chooser).toHaveValue(initialSlot);
        await expect.element(flagged).toHaveTextContent(': 0');
        expect(exceptional.getByTestId('booking-checkbox').all()).toHaveLength(0);
        if (sent) await expect.element(preferred.getByTestId('booking-checkbox')).toBeChecked();
        else await expect.element(preferred.getByTestId('booking-checkbox')).not.toBeChecked();
        expectAssignmentControlsLocked();
        if (!sent) expectAssignmentForms([{ timeSlotId: 'slot-c' }]);

        // Act
        acknowledge(saved(null, 'slot-c'));

        // Assert
        await expect.element(page.getByTestId('autosave-success')).toBeVisible();
        expect(page.getByTestId('booking-checkbox-item').all()).toHaveLength(3);
        await expect.element(chooser).toHaveValue('slot-c');
        await expect.element(flagged).toHaveTextContent(': 1');
        await expect.element(exceptional.getByTestId('booking-checkbox')).toBeChecked();
        if (sent) {
          expect((vi.mocked(fetch).mock.calls[0][1]?.body as FormData).get('timeSlotId')).toBe(
            'slot-c',
          );
        }

        // Act
        await details.getByRole('button', { name: 'Schließen', exact: true }).click();
        await expandBookingCopies();
        for (const copy of [preferred, exceptional]) {
          await copy.getByRole('button', { name: 'Details: Alex Family', exact: true }).click();
          await expect.element(chooser).toHaveValue('slot-c');
          await details.getByRole('button', { name: 'Schließen', exact: true }).click();
        }
        expect(fetch).toHaveBeenCalledOnce();
      }
    },
  );

  it('AssignmentPage_OptionalBookings_Expect_CollapsedTotalAndUnassignedCountsWithoutExceptionApproval', async () => {
    // Arrange
    const data = structuredClone(requestData);
    data.timeSlots.push(thirdSlot);
    data.bookings.push({
      ...data.bookings[0],
      documentId: 'booking-exception',
      contact_person: { ...data.bookings[0].contact_person, first_name: 'Grace' },
      time_slots: [secondSlot],
      confirmation: {
        id: 'confirmation-exception',
        assigned_time_slot: thirdSlot,
        confirmation_sent: false,
      },
    });
    data.bookings[0].time_slots = [];
    let acknowledgeAssignment!: (response: Response) => void;
    let acknowledgeClear!: (response: Response) => void;
    vi.mocked(fetch)
      .mockReturnValueOnce(new Promise((resolve) => (acknowledgeAssignment = resolve)))
      .mockReturnValueOnce(new Promise((resolve) => (acknowledgeClear = resolve)));
    const view = render(AssignmentPage, { data });
    const supplementary = page.getByTestId('optional-bookings');

    // Assert
    await expect.element(supplementary).not.toHaveAttribute('open');
    const optionalCount = page.getByRole('button', { name: /Ohne Wunschzeit \(optional\):/ });
    const flagged = page.getByRole('button', { name: /Auffällige Zuweisungen:/ });
    const optionalSlot = page.getByTestId('time-slot-cell').nth(0);
    const checkbox = optionalSlot.getByTestId('booking-checkbox');
    const occupied = optionalSlot.getByTestId('capacity-warning');
    const exceptionalCopy = page
      .getByTestId('time-slot-cell')
      .nth(2)
      .getByTestId('booking-checkbox');
    await expect.element(optionalCount).toHaveTextContent('1 · davon unzugewiesen: 1');
    await expect
      .element(page.getByRole('button', { name: /Noch mit Wunschzeit zuzuweisen:/ }))
      .toHaveTextContent(': 0');
    await expect.element(flagged).toHaveTextContent(': 1');
    expect(checkbox.all()).toHaveLength(0);

    // Act
    await optionalCount.click();
    const details = await openBookingDetails('Alex Family', 0);
    const chooser = details.getByRole('combobox', {
      name: 'Zeitslot: Alex Family',
      exact: true,
    });
    await chooser.selectOptions('slot-a');
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(chooser).toHaveValue('');
    await expect.element(optionalCount).toHaveTextContent('1 · davon unzugewiesen: 1');
    expect(checkbox.all()).toHaveLength(0);
    await expect.element(occupied).not.toBeInTheDocument();
    await expect.element(chooser).toBeDisabled();
    expectAssignmentForms([{ timeSlotId: 'slot-a' }]);

    // Act
    acknowledgeAssignment(saved(null, 'slot-a'));

    // Assert
    await expect.element(supplementary).toHaveAttribute('open');
    await expect
      .element(page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true }))
      .not.toBeInTheDocument();
    await expect.element(optionalCount).toHaveTextContent('1 · davon unzugewiesen: 1');
    await expect
      .element(details.getByTestId('confirmation-status'))
      .toHaveTextContent('Besuchstermin ohne Team');
    await expect.element(flagged).toHaveTextContent(': 1');
    await expect.element(exceptionalCopy).toBeChecked();
    await expect.element(chooser).toHaveValue('slot-a');
    await expect.element(checkbox).toBeChecked();
    await expect.element(occupied).toHaveTextContent('(1/1)');
    expect(detailValue(details, 'Gewählte Zeitfenster')).toHaveTextContent(/^—$/);

    // Act
    const reloaded = structuredClone(data);
    const team = { documentId: 'team-a', name: 'North', date: '2026-12-06' };
    reloaded.teams = [team];
    reloaded.bookings[0].confirmation = {
      id: 'confirmation-a',
      assigned_time_slot: slot,
      assigned_team: team,
      confirmation_sent: false,
    };
    await view.unmount();
    render(AssignmentPage, { data: reloaded });

    // Assert
    await expect.element(supplementary).not.toHaveAttribute('open');
    await expect.element(optionalCount).toHaveTextContent('1 · davon unzugewiesen: 0');
    await expect.element(checkbox).toBeChecked();
    await expect.element(occupied).toHaveTextContent('(1/1)');

    // Act
    await optionalCount.click();
    await supplementary.getByRole('button', { name: 'Details: Alex Family', exact: true }).click();
    await chooser.selectOptions('');
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(chooser).toHaveValue('slot-a');
    await expect.element(checkbox).toBeChecked();
    await expect.element(occupied).toHaveTextContent('(1/1)');
    await expect.element(optionalCount).toHaveTextContent('1 · davon unzugewiesen: 0');
    expectAssignmentControlsLocked();
    expectAssignmentForms([{ timeSlotId: 'slot-a' }, { timeSlotId: '' }]);

    // Act
    acknowledgeClear(saved(null, null));

    // Assert
    await expect.element(optionalCount).toHaveTextContent('1 · davon unzugewiesen: 1');
    await expect.element(chooser).toHaveValue('');
    await expect.element(flagged).toHaveTextContent(': 1');
    await expect.element(exceptionalCopy).toBeChecked();
    expect(checkbox.all()).toHaveLength(0);
    await expect.element(occupied).not.toBeInTheDocument();
    expectAssignmentForms([{ timeSlotId: 'slot-a' }, { timeSlotId: '' }]);
  });

  it.each([
    [true, 1280],
    [false, 375],
  ] as const)(
    'AssignmentPage_DetailsWithEditing%sAt%ipx_Expect_AllParentFieldsAndNoWrites',
    async (canEdit, width_px) => {
      // Arrange
      await page.viewport(width_px, 900);
      const data = canEdit ? structuredClone(requestData) : confirmedData();
      data.config!.external_frontend_url = 'https://booking.example.test/visits';
      if (!canEdit) data.config!.route_planning_deadline = '2026-11-17T00:00:00Z';
      Object.assign(data.bookings[0], {
        contact_person: {
          first_name: 'Alex',
          last_name: 'Family',
          email: 'alex@example.com',
          phone_number: '01234 56789',
        },
        location: { street: 'Bachweg', house_number: '2a', zip_code: '12345', place: 'Dorf' },
        present_location: 'Behind the blue door',
        children: [
          {
            name: 'Sam',
            identification_trait: 'Red jumper',
            speech: 'Helpful at home\nLikes music',
          },
          { name: 'Robin', identification_trait: 'Green jumper', speech: 'Learning to swim' },
        ],
        additional_notes: 'Please ring quietly\nBaby asleep',
      });
      render(AssignmentPage, { data });
      await expandBookingCopies();
      const buttons = page.getByRole('button', { name: 'Details: Alex Family', exact: true });
      await expect.element(buttons.nth(1)).toBeEnabled();

      // Act
      await buttons.nth(1).click();

      // Assert
      const details = page.getByRole('dialog', { name: 'Buchungsdetails: Alex Family' });
      await expect.element(details).toBeVisible();
      expect(page.getByTestId('booking-details').element().scrollWidth).toBeLessThanOrEqual(
        width_px,
      );
      expect(page.getByTestId('booking-details').all()).toHaveLength(1);
      for (const value of [
        'Alex',
        'Family',
        'alex@example.com',
        '01234 56789',
        'Bachweg 2a',
        '12345 Dorf',
        'Behind the blue door',
        'Please ring quietly',
        'Baby asleep',
      ]) {
        await expect.element(details).toHaveTextContent(value);
      }
      const bookingFields = details.getByRole('region', { name: 'Buchungsangaben', exact: true });
      const childFields = bookingFields.getByText('Name', { exact: true }).elements();
      expect(
        childFields.map((label) =>
          Array.from(label.closest('dl')!.querySelectorAll('dd'), (field) => field.textContent),
        ),
      ).toEqual([
        ['Sam', 'Red jumper', 'Helpful at home\nLikes music'],
        ['Robin', 'Green jumper', 'Learning to swim'],
      ]);
      const preferredRows = Array.from(detailValue(bookingFields, 'Gewählte Zeitfenster').children);
      expect(preferredRows.map((row) => row.textContent?.trim())).toEqual(
        [slot, secondSlot].map((requestedSlot) =>
          formatPlanningSlot(requestedSlot, browserTimeZone),
        ),
      );
      for (const row of preferredRows) {
        await expect.element(page.elementLocator(row)).toBeVisible();
      }
      expect(
        details
          .element()
          .querySelectorAll('input:not([type="time"]), textarea, dl input, dl select'),
      ).toHaveLength(0);
      await expect
        .element(details.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true }))
        .toBeDisabled();
      await expect
        .element(details.getByRole('combobox', { name: 'Team: Alex Family', exact: true }))
        .toBeDisabled();
      const chooser = details.getByRole('combobox', { name: 'Zeitslot: Alex Family', exact: true });
      const closeButton = details.getByRole('button', { name: 'Schließen', exact: true });
      if (canEdit) {
        await expect.element(chooser).toBeEnabled();
        await expect.element(chooser).toHaveFocus();
      } else {
        await expect.element(chooser).toBeDisabled();
        await expect.element(closeButton).toHaveFocus();
      }
      for (const [index, checkbox] of page.getByTestId('booking-checkbox').all().entries()) {
        if (canEdit) await expect.element(checkbox).toBeEnabled();
        else await expect.element(checkbox).toBeDisabled();
        if (!canEdit && index === 0) await expect.element(checkbox).toBeChecked();
        else await expect.element(checkbox).not.toBeChecked();
      }
      if (!canEdit) await expect.element(page.getByTestId('deadline-gate-warning')).toBeVisible();

      if (!canEdit) {
        const panel = page.getByTestId('booking-details').element();
        expect(panel.scrollTop).toBeGreaterThan(0);

        // Act
        await userEvent.keyboard('{Home}');

        // Assert
        await expect.poll(() => panel.scrollTop).toBe(0);
        await expect.element(closeButton).toHaveFocus();
      }

      // Act
      await userEvent.keyboard('{Escape}');
      await buttons.nth(0).click();
      await page.getByRole('button', { name: 'Schließen', exact: true }).click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      await expect.element(details).not.toBeInTheDocument();
      expect(document.activeElement).toBe(buttons.nth(0).element());
      expect(fetch).not.toHaveBeenCalled();
      expect(unloadPrevented()).toBe(false);
      expect(data.bookings[0].additional_notes).toBe('Please ring quietly\nBaby asleep');
    },
  );

  it('AssignmentPage_DifferentFamiliesAndIncompleteDetails_Expect_OneAccurateReadOnlyPanel', async () => {
    // Arrange
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    const data = structuredClone(requestData);
    data.config!.external_frontend_url = 'https://booking.example.test/visits';
    data.config!.route_planning_deadline = '2026-11-14T00:00:00Z';
    data.config!.final_deadline = '2026-11-15T00:00:00Z';
    data.bookings[0].additional_notes = 'Alex-only instructions';
    data.bookings.push(
      Object.assign(structuredClone(data.bookings[0]), {
        documentId: 'booking-b',
        contact_person: { first_name: null, last_name: null, email: null, phone_number: null },
        location: null,
        present_location: ' ',
        children: [{ name: null, identification_trait: null, speech: null }],
        additional_notes: null,
      }),
    );
    render(AssignmentPage, { data });

    // Act
    await page.getByRole('button', { name: 'Details: Unbenannt', exact: true }).nth(0).click();

    // Assert
    const details = page.getByTestId('booking-details');
    await expect.element(details).toHaveTextContent('Unbenannt');
    for (const label of [
      'E-Mail',
      'Telefon',
      'Adresse',
      'Geschenkablage',
      'Bestätigungshinweis',
      'Name',
      'Erkennungsmerkmal',
      'Ansprache',
      'Weitere Hinweise',
    ]) {
      expect(detailValue(details, label)).toHaveTextContent(/^—$/);
    }
    await expect.element(details).not.toHaveTextContent(/null|undefined/);
    await expect.element(details).not.toHaveTextContent(/alex@example.com|Alex-only instructions/);

    // Act
    const requestsBeforeCopy = [...vi.mocked(fetch).mock.calls];
    await details.getByRole('button', { name: 'Buchungslink kopieren', exact: true }).click();

    // Assert
    expect(writeText.mock.calls).toEqual([['https://booking.example.test/visits/?id=booking-b']]);
    expect(vi.mocked(fetch).mock.calls).toEqual(requestsBeforeCopy);

    // Act
    await page.getByRole('button', { name: 'Schließen', exact: true }).click();
    await page.getByRole('button', { name: 'Details: Alex Family', exact: true }).nth(0).click();

    // Assert
    expect(page.getByTestId('booking-details').all()).toHaveLength(1);
    await expect.element(details).toHaveTextContent('Alex-only instructions');
    await expect.element(details).toHaveTextContent('alex@example.com');
    const children = details.getByRole('heading', { name: 'Kinder', exact: true });
    expect(children.element().nextElementSibling).toHaveTextContent(/^—$/);
    await expect.element(details).not.toHaveTextContent('Unbenannt');
    expect(fetch).not.toHaveBeenCalled();
    expect(unloadPrevented()).toBe(false);
  });

  it('AssignmentPage_ManualBookingLinkAt320By256_Expect_KeyboardAccessAndScrollableDetails', async () => {
    // Arrange
    const width_px = 320;
    const height_px = 256;
    const data = confirmedData();
    const publicBase = `https://booking.example.test/${'familyvisits'.repeat(6)}`;
    data.config!.external_frontend_url = publicBase;
    vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue(undefined!);
    render(AssignmentPage, { data });
    await expandBookingCopies();
    const assignedCell = page
      .getByTestId('time-slot-cell')
      .all()
      .find((cell) => cell.element().getAttribute('data-slot-id') === slot.documentId);
    const trigger = assignedCell!.getByRole('button', {
      name: 'Details: Alex Family',
      exact: true,
    });

    await withAssignmentViewport(width_px, height_px, async () => {
      await trigger.click();
      const dialog = page.getByRole('dialog', { name: 'Buchungsdetails: Alex Family' });
      const region = dialog.getByRole('region', { name: 'Buchungsangaben' });
      const copy = dialog.getByRole('button', { name: 'Buchungslink kopieren', exact: true });

      // Act
      (copy.element() as HTMLButtonElement).focus();
      await userEvent.keyboard('{Enter}');

      // Assert
      await expect
        .element(dialog.getByRole('status'))
        .toHaveTextContent(/^Markiere den Buchungslink und kopiere ihn manuell\.$/);
      await expect.element(copy).toHaveFocus();
      expect(region.element().clientHeight).toBeGreaterThan(0);
      region.element().scrollIntoView({ block: 'center', inline: 'nearest' });
      await expect.element(region).toBeInViewport();

      // Act
      await userEvent.tab();

      // Assert
      const field = dialog.getByRole('textbox', { name: 'Buchungslink', exact: true });
      await expect.element(field).toHaveFocus();
      await expect.element(field).toHaveValue(`${publicBase}/?id=booking-a`);
      await expect.element(field).toBeInViewport();
      expect(field.element().scrollWidth).toBe(field.element().clientWidth);

      const chooser = dialog.getByRole('combobox', { name: 'Zeitslot: Alex Family', exact: true });
      const close = dialog.getByRole('button', { name: 'Schließen', exact: true });
      const panel = dialog.getByTestId('booking-details').element();

      // Act & Assert
      for (const previousTabStop of [copy, close, region]) {
        await userEvent.tab({ shift: true });
        await expect.element(previousTabStop).toHaveFocus();
      }
      await expect.element(chooser).not.toBeInViewport();
      expect(panel.scrollTop).toBeGreaterThan(0);

      // Act
      await userEvent.keyboard('{Home}');

      // Assert
      await expect.poll(() => panel.scrollTop).toBe(0);
      await expect.element(region).toHaveFocus();
      await expect
        .element(dialog.getByRole('heading', { name: 'Buchungsdetails: Alex Family', exact: true }))
        .toBeInViewport();

      // Act & Assert
      const time = dialog.getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true });
      const team = dialog.getByRole('combobox', { name: 'Team: Alex Family', exact: true });
      await expect.element(team).toBeDisabled();
      await userEvent.tab({ shift: true });
      await expect.element(time).toHaveFocus();

      // Chromium can tab through the native time input's hour, minute, and AM/PM fields.
      const maxReverseTabs = 4;
      for (let tab = 0; tab < maxReverseTabs && document.activeElement === time.element(); tab++) {
        await userEvent.tab({ shift: true });
      }
      await expect.element(chooser).toHaveFocus();
      await expect.element(chooser).toBeInViewport();

      // Act
      await close.click();

      // Assert
      await expect.element(dialog).not.toBeInTheDocument();
      await expect.element(trigger).toHaveFocus();
    });
  });

  beforeEach(() => {
    vi.mocked(beforeNavigate).mockClear();
    vi.useFakeTimers({
      toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
    vi.setSystemTime(new Date('2026-11-16T00:00:00Z'));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(saved(null, 'slot-a')));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ] as const)(
    'AssignmentPage_CoupledLayoutLogoutDiscard%sWithStorageReadFailure%s_Expect_LivePendingApprovalBeforeNativePostAndTeardown',
    async (discard, storageReadFails) => {
      // Arrange
      window.localStorage.clear();
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(discard);
      const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
      const data = structuredClone(requestData);
      const instance = render(LayoutEditorHarness, {
        data,
        wizardProps: null,
        assignmentProps: { data },
      });
      const checkbox = page.getByTestId('booking-checkbox').nth(0);
      await expect.element(checkbox).toBeEnabled();
      await checkbox.click();
      expect(window.localStorage.length).toBe(1);
      expect(unloadPrevented()).toBe(true);
      await page.getByRole('button', { name: user.username, exact: true }).click();
      const logout = page.getByRole('button', { name: 'Abmelden', exact: true });
      const form = (logout.element() as HTMLButtonElement).form!;
      const submitted = vi.fn();
      form.addEventListener(
        'submit',
        (event) => {
          submitted({
            method: form.method,
            action: new URL(form.action).pathname,
            prevented: event.defaultPrevented,
            unloadWarning: unloadPrevented(),
          });
          event.preventDefault();
        },
        { once: true },
      );
      if (storageReadFails) {
        vi.spyOn(Storage.prototype, 'key').mockImplementation(() => {
          throw new Error('storage enumeration unavailable');
        });
      }

      // Act
      await logout.click();

      // Assert
      expect(confirm).toHaveBeenCalledExactlyOnceWith(
        expect.stringMatching(/nicht synchronisierte.*verwerfen/i),
      );
      expect(submitted).toHaveBeenCalledExactlyOnceWith({
        method: 'post',
        action: '/admin/logout',
        prevented: !discard,
        unloadWarning: !discard,
      });
      if (discard && storageReadFails) {
        expect(alert).toHaveBeenCalledExactlyOnceWith(
          expect.stringMatching(/entwürfe.*nicht.*geprüft.*abmeldung wird fortgesetzt/i),
        );
        expect(alert.mock.invocationCallOrder[0]).toBeLessThan(
          submitted.mock.invocationCallOrder[0],
        );
      } else {
        expect(alert).not.toHaveBeenCalled();
      }
      if (discard) await expect.element(checkbox).not.toBeInTheDocument();
      else await expect.element(checkbox).not.toBeChecked();
      expect(fetch).not.toHaveBeenCalled();

      // Act
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
      await instance.unmount();

      // Assert
      expect(fetch).toHaveBeenCalledTimes(discard ? 0 : 1);
      expect(unloadPrevented()).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it.each(['queued', 'failed', 'running'] as const)(
    'AssignmentPage_CancelInternalExitWith%sSave_Expect_SelectionAndPendingWorkRetained',
    async (state) => {
      // Arrange
      let complete!: (response: Response) => void;
      if (state === 'failed') vi.mocked(fetch).mockResolvedValueOnce(failed());
      if (state === 'running')
        vi.mocked(fetch).mockReturnValueOnce(
          new Promise((resolve) => {
            complete = resolve;
          }),
        );
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      render(AssignmentPage, { data: structuredClone(requestData) });
      const checkbox = page.getByTestId('booking-checkbox').nth(0);
      await expect.element(checkbox).toBeInTheDocument();
      await checkbox.click();
      if (state !== 'queued') await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
      const navigation = internalExit();
      const navigate = vi.mocked(beforeNavigate).mock.calls.at(-1)![0];

      // Act
      navigate(navigation);

      // Assert
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(confirm).toHaveBeenCalledWith(
        expect.stringContaining(
          'Nicht gespeicherte Zuweisungs- oder Teamänderungen können verloren gehen.',
        ),
      );
      expect(navigation.cancel).toHaveBeenCalledOnce();
      await expect.element(checkbox).not.toBeChecked();
      expect(unloadPrevented()).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(state === 'queued' ? 0 : 1);

      // Act
      if (state === 'queued') await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
      else if (state === 'failed')
        await page.getByRole('button', { name: 'Erneut versuchen' }).click();
      else complete(saved(null, 'slot-a'));
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      await expect.element(checkbox).toBeChecked();
      expect(unloadPrevented()).toBe(false);
      expect(fetch).toHaveBeenCalledTimes(state === 'failed' ? 2 : 1);
    },
  );

  it.each([
    ['queued', 'back'],
    ['failed', 'branding'],
    ['running', 'back'],
    ['unfinished', 'back'],
    ['unfinished', 'followup'],
    ['failed', 'followup'],
  ] as const)(
    'AssignmentPage_ApproveInternalExitWith%sSaveVia%s_Expect_CancelRetainsWorkAndUnmountDiscardsOnlyUnsavedIntent',
    async (state, control) => {
      // Arrange
      const data = state === 'unfinished' ? confirmedData() : structuredClone(requestData);
      if (state === 'unfinished') data.bookings[0].confirmation!.confirmation_sent = false;
      if (control === 'followup') {
        data.bookings.push({
          ...structuredClone(data.bookings[0]),
          id: 'numeric-followup',
          documentId: 'booking-followup',
          contact_person: { first_name: 'Robin', last_name: 'Family', email: 'robin@example.com' },
          time_slots: [secondSlot],
          confirmation: {
            id: 'confirmation-followup',
            assigned_time_slot: secondSlot,
            assigned_team: { documentId: 'team-followup', name: 'North', date: '2026-12-06' },
            confirmation_sent: false,
          },
        });
      }
      const persisted = structuredClone(data);
      let acknowledge!: () => void;
      let signal: AbortSignal | null | undefined;
      if (state === 'failed') vi.mocked(fetch).mockResolvedValueOnce(failed());
      if (state === 'running') {
        vi.mocked(fetch).mockImplementationOnce(
          (_, options) =>
            new Promise((resolve, reject) => {
              signal = options?.signal;
              if (signal?.aborted) {
                reject(signal.reason);
                return;
              }
              signal?.addEventListener('abort', () => reject(signal?.reason), { once: true });
              acknowledge = () => {
                if (signal?.aborted) return;
                const confirmation = {
                  id: 'confirmation-a',
                  documentId: 'confirmation-a',
                  assigned_time_slot: slot,
                  confirmation_sent: false,
                };
                persisted.bookings[0].confirmation = confirmation;
                resolve(saved(null, confirmation.assigned_time_slot));
              };
            }),
        );
      }
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      const instance = render(LayoutEditorHarness, {
        data,
        wizardProps: null,
        assignmentProps: { data },
      });
      await expandBookingCopies();
      const cleanTimerCount = vi.getTimerCount();
      const copies = page.getByRole('group', { name: 'Alex Family', exact: true });
      const checkbox = copies.nth(0).getByRole('checkbox');
      const draftTime = copies
        .nth(0)
        .getByLabelText('Geplante Uhrzeit: Alex Family', { exact: true });
      if (state === 'unfinished') {
        changeTime(draftTime.element() as HTMLInputElement, '', 'input');
      } else {
        await checkbox.click();
        if (state !== 'queued') await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
      }
      if (state === 'running') {
        const otherCopy = copies.nth(1).getByRole('checkbox');
        for (const copy of copies.all()) {
          for (const field of copy.element().querySelectorAll<HTMLElement>('input, select')) {
            await expect.element(field).toBeDisabled();
          }
        }
        otherCopy.element().dispatchEvent(new Event('change', { bubbles: true }));
      }
      const linkName =
        control === 'branding' ? 'KjG Admin Verwaltung der Nikolaus-Buchungen' : 'Zur Übersicht';
      const link =
        control === 'followup'
          ? (await openBookingDetails('Robin Family', 0)).getByRole('link', {
              name: 'Bestätigung vorbereiten',
              exact: true,
            })
          : page.getByRole('link', { name: linkName, exact: true });
      const routeId = control === 'followup' ? '/admin/send-emails' : '/admin';
      const href =
        control === 'followup' ? '/admin/send-emails?bookingId=booking-followup' : '/admin';
      await expect.element(link).toHaveAttribute('href', href);
      const pending = page.getByRole('group', {
        name: 'Nicht gespeichert: Alex Family',
        exact: true,
        includeHidden: true,
      });
      const forms =
        state === 'failed' || state === 'running'
          ? [{ timeSlotId: 'slot-a', expectedOwnerId: String(user.id) }]
          : [];

      // Act
      const cancelled = followMountedLink(link, routeId);

      // Assert
      expect(confirm).toHaveBeenCalledExactlyOnceWith(routeExitWarning);
      expect(cancelled.cancel).toHaveBeenCalledOnce();
      await expect.element(pending).toBeVisible();
      if (state === 'unfinished') {
        await expect.element(checkbox).toBeChecked();
        await expect.element(draftTime).toHaveValue('');
      } else await expect.element(checkbox).not.toBeChecked();
      if (state === 'failed') {
        await expect.element(page.getByTestId('autosave-error')).toBeVisible();
        await expect
          .element(pending.getByRole('button', { name: 'Erneut versuchen', includeHidden: true }))
          .toBeVisible();
      }
      expect(unloadPrevented()).toBe(true);
      expectAssignmentForms(forms);

      // Act
      confirm.mockReturnValue(true);
      const approved = followMountedLink(link, routeId);

      // Assert
      expect(confirm.mock.calls).toEqual([[routeExitWarning], [routeExitWarning]]);
      expect(cancelled.cancel).toHaveBeenCalledOnce();
      expect(approved.cancel).not.toHaveBeenCalled();
      expect(unloadPrevented()).toBe(true);
      expectAssignmentForms(forms);

      // Act
      await instance.unmount();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
      if (state === 'running') {
        expect(signal?.aborted ?? false).toBe(false);
        expect(persisted.bookings[0].confirmation).toBeUndefined();
        acknowledge();
        await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);
      }

      // Assert
      expect(unloadPrevented()).toBe(false);
      expectAssignmentForms(forms);
      expect(vi.getTimerCount()).toBe(0);

      // Act: remount with persisted data, not the original component's local state.
      render(AssignmentPage, { data: persisted });
      await expandBookingCopies();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      if (state === 'running' || state === 'unfinished')
        await expect.element(checkbox).toBeChecked();
      else await expect.element(checkbox).not.toBeChecked();
      if (state === 'unfinished')
        await expect.element(draftTime).toHaveValue(localClock(slot.start));
      await expect.element(pending).not.toBeInTheDocument();
      expect(unloadPrevented()).toBe(false);
      expectAssignmentForms(forms);
      expect(vi.getTimerCount()).toBe(cleanTimerCount);
    },
  );

  it('AssignmentPage_ApprovedExitWithDelayedDestination_Expect_QueuedSaveCanFinishBeforeUnmount', async () => {
    // Arrange
    let complete!: (response: Response) => void;
    vi.mocked(fetch).mockReturnValueOnce(
      new Promise((resolve) => {
        complete = resolve;
      }),
    );
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const instance = render(AssignmentPage, { data: structuredClone(requestData) });
    const checkbox = page.getByTestId('booking-checkbox').nth(0);
    await expect.element(checkbox).toBeInTheDocument();
    await checkbox.click();
    const navigation = internalExit();
    const navigate = vi.mocked(beforeNavigate).mock.calls.at(-1)![0];

    // Act
    navigate(navigation);

    // Assert
    expect(navigation.cancel).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(unloadPrevented()).toBe(true);

    // Act
    // The current page remains mounted while the destination is still loading.
    const destinationLoadDelay_ms = immediateSaveDelay_ms + 1;
    await vi.advanceTimersByTimeAsync(destinationLoadDelay_ms);

    // Assert
    expect(fetch).toHaveBeenCalledOnce();
    expect((vi.mocked(fetch).mock.calls[0][1]?.body as FormData).get('timeSlotId')).toBe('slot-a');
    await expect.element(page.getByTestId('autosave-loading')).toBeVisible();
    expect(unloadPrevented()).toBe(true);

    // Act
    complete(saved(null, 'slot-a'));

    // Assert
    await expect.element(page.getByTestId('autosave-success')).toBeVisible();
    await expect.element(checkbox).toBeChecked();
    expect(unloadPrevented()).toBe(false);

    // Act
    await instance.unmount();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    expect(fetch).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    expect(unloadPrevented()).toBe(false);
    expect(confirm).toHaveBeenCalledExactlyOnceWith(routeExitWarning);
  });

  it('AssignmentPage_CleanInternalExit_Expect_NoConfirmationOrCancellation', async () => {
    // Arrange
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const data = structuredClone(requestData);
    render(LayoutEditorHarness, { data, wizardProps: null, assignmentProps: { data } });
    await expect.element(page.getByTestId('booking-checkbox').nth(0)).toBeInTheDocument();
    const assignment = page.getByRole('main');
    await expect.element(assignment.getByTestId('deadline-summary')).not.toBeInTheDocument();
    await expect.element(assignment.getByTestId('deadline-banner')).not.toBeInTheDocument();
    const back = page.getByRole('link', { name: 'Zur Übersicht', exact: true });
    await expect.element(back).toHaveAttribute('href', '/admin');

    // Act
    const navigation = followMountedLink(back, '/admin');

    // Assert
    expect(confirm).not.toHaveBeenCalled();
    expect(navigation.cancel).not.toHaveBeenCalled();
    expect(unloadPrevented()).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('AssignmentPage_DirtyTeamInternalExit_Expect_CancelKeepsDraftAndEscapeAllowsCleanExit', async () => {
    // Arrange
    const data = structuredClone(requestData);
    data.teams = [{ documentId: 'team-a', name: 'Saved name', date: '2026-12-06' }];
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(LayoutEditorHarness, { data, wizardProps: null, assignmentProps: { data } });
    const input = page.getByTestId('team-card').getByRole('textbox');
    const back = page.getByRole('link', { name: 'Zur Übersicht', exact: true });
    await input.fill('Unfinished name');

    // Act
    const cancelled = followMountedLink(back, '/admin');

    // Assert
    expect(confirm).toHaveBeenCalledExactlyOnceWith(routeExitWarning);
    expect(cancelled.cancel).toHaveBeenCalledOnce();
    await expect.element(input).toHaveValue('Unfinished name');
    expect(unloadPrevented()).toBe(true);
    expect(fetch).not.toHaveBeenCalled();

    // Act
    await userEvent.keyboard('{Escape}');
    (back.element() as HTMLAnchorElement).focus();
    const clean = followMountedLink(back, '/admin');
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(input).toHaveValue('Saved name');
    await expect.element(back).toHaveFocus();
    expect(clean.cancel).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledOnce();
    expect(unloadPrevented()).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['same route', 'hash', 'query', 'external', 'full document', 'tab close'] as const)(
    'AssignmentPage_Pending%sNavigation_Expect_NoRoutePromptOrDiscard',
    async (destination) => {
      // Arrange
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      render(AssignmentPage, { data: structuredClone(requestData) });
      const checkbox = page.getByTestId('booking-checkbox').nth(0);
      await expect.element(checkbox).toBeInTheDocument();
      await checkbox.click();
      const navigation = internalExit();
      if (destination === 'external') {
        navigation.willUnload = true;
        navigation.to = {
          ...navigation.to!,
          route: { id: null },
          url: new URL('https://other.example.com'),
        };
      } else if (destination === 'full document') navigation.willUnload = true;
      else if (destination === 'tab close') {
        navigation.type = 'leave';
        navigation.willUnload = true;
        navigation.to = null;
      } else {
        navigation.to = { ...navigation.from! };
        if (destination === 'hash') navigation.to.url = new URL(`${navigation.to.url}#assignments`);
        if (destination === 'query') navigation.to.url = new URL(`${navigation.to.url}?view=grid`);
      }
      const navigate = vi.mocked(beforeNavigate).mock.calls.at(-1)![0];

      // Act
      navigate(navigation);

      // Assert
      expect(confirm).not.toHaveBeenCalled();
      expect(navigation.cancel).not.toHaveBeenCalled();
      await expect.element(checkbox).not.toBeChecked();
      expect(unloadPrevented()).toBe(true);
      expect(fetch).not.toHaveBeenCalled();

      // Act
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      await expect.element(checkbox).toBeChecked();
      expect(unloadPrevented()).toBe(false);
      expectAssignmentForms([{ timeSlotId: 'slot-a' }]);
    },
  );

  it('AssignmentPage_CheckboxEdit_Expect_ImmediateActionSaveLoadingSuccessAndUnload', async () => {
    // Arrange
    let resolve!: (response: Response) => void;
    vi.mocked(fetch).mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    render(AssignmentPage, { data: structuredClone(requestData) });
    const checkbox = page.getByTestId('booking-checkbox').nth(0);
    await expect.element(checkbox).not.toBeChecked();
    expect(unloadPrevented()).toBe(false);

    // Act
    await checkbox.click();
    await vi.advanceTimersByTimeAsync(0);

    // Assert
    await expect.element(checkbox).not.toBeChecked();
    expect(fetch).toHaveBeenCalledOnce();
    expect(unloadPrevented()).toBe(true);

    await expect.element(page.getByTestId('autosave-loading')).toBeVisible();
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, options] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe('?/saveAssignment');
    expect(options?.method).toBe('POST');
    expect([...(options?.body as FormData).entries()]).toEqual([
      ['bookingId', 'booking-a'],
      ['timeSlotId', 'slot-a'],
    ]);
    expect(options?.headers).toBeUndefined();
    expect(unloadPrevented()).toBe(true);

    // Act
    resolve(saved(null, 'slot-a'));

    // Assert
    await expect.element(page.getByTestId('autosave-success')).toBeVisible();
    await expect.element(checkbox).toBeChecked();
    expect(unloadPrevented()).toBe(false);

    // Act
    await vi.advanceTimersByTimeAsync(2000);

    // Assert
    await expect.element(page.getByTestId('autosave-success')).not.toBeInTheDocument();
  });

  it.each(['unassignment', 'slot move'] as const)(
    'AssignmentPage_CancelConfirmedChange%s_Expect_CheckboxAndSentStatusUntouched',
    async (operation) => {
      // Arrange
      const data = confirmedData();
      const view = render(AssignmentPage, { data });
      await expandBookingCopies();
      const oldSlot = page.getByTestId('booking-checkbox').nth(0);
      const newSlot = page.getByTestId('booking-checkbox').nth(1);
      const approval = page.getByRole('dialog', {
        name:
          operation === 'unassignment' ? 'Besuchstermin entfernen?' : 'Bestätigung erforderlich',
        exact: true,
      });

      async function expectCancelled(): Promise<void> {
        await expect.element(approval).not.toBeInTheDocument();
        await expect.element(oldSlot).toBeChecked();
        await expect.element(newSlot).not.toBeChecked();
        await withBookingDetails('Alex Family', async (details) => {
          await expect
            .element(details.getByTestId('confirmation-status'))
            .toHaveTextContent('Als gesendet markiert');
          await expect
            .element(details.getByTestId('effective-appointment'))
            .toHaveTextContent(appointmentLabel(slot.start));
        });
        expect(fetch).not.toHaveBeenCalled();
        expect(unloadPrevented()).toBe(false);
      }

      // Act
      await (operation === 'slot move' ? newSlot : oldSlot).click();

      // Assert
      await expect.element(approval).toHaveTextContent('Alex Family');
      await expect.element(approval).toHaveTextContent('alex@example.com');
      await expect
        .element(approval)
        .toHaveTextContent('Wenn die Änderung erfolgreich gespeichert wird');
      await expect.element(approval).toHaveTextContent('aktualisierte Bestätigung');
      expect(fetch).not.toHaveBeenCalled();

      // Act
      await approval.getByRole('button', { name: 'Abbrechen', exact: true }).click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      await expectCancelled();

      // Act
      await view.unmount();
      render(AssignmentPage, { data });
      await expandBookingCopies();

      // Assert
      await expectCancelled();

      // Act
      await (operation === 'slot move' ? newSlot : oldSlot).click();

      // Assert
      await expect.element(approval).toBeVisible();
      expectAssignmentForms([]);
    },
  );

  it('AssignmentPage_ApprovedFailureAndRetrySlotMove_Expect_OldSlotAndSentFlagUntilAcknowledgment', async () => {
    // Arrange
    const data = confirmedData();
    const retainedAppointment = new Date(slot.start).toISOString();
    const patch = {
      timeSlotId: secondSlot.documentId,
      assigned_time_slot_overwrite: JSON.stringify(retainedAppointment),
    };
    let acknowledge!: (response: Response) => void;
    vi.mocked(fetch)
      .mockResolvedValueOnce(failed())
      .mockReturnValueOnce(new Promise((resolve) => (acknowledge = resolve)));
    const view = render(AssignmentPage, { data });
    await expandBookingCopies();
    const oldSlot = page.getByTestId('booking-checkbox').nth(0);
    const newSlot = page.getByTestId('booking-checkbox').nth(1);
    const approval = page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true });
    const pending = page.getByRole('group', {
      name: 'Nicht gespeichert: Alex Family',
      exact: true,
    });

    async function expectAssignment(acknowledged: boolean): Promise<void> {
      await expect.element(acknowledged ? newSlot : oldSlot).toBeChecked();
      await expect.element(acknowledged ? oldSlot : newSlot).not.toBeChecked();
      await withBookingDetails('Alex Family', async (details) => {
        await expect
          .element(details.getByTestId('confirmation-status'))
          .toHaveTextContent(acknowledged ? 'Besuchstermin ohne Team' : 'Als gesendet markiert');
        await expect
          .element(details.getByTestId('effective-appointment'))
          .toHaveTextContent(appointmentLabel(slot.start));
        await expect
          .element(details.getByRole('combobox', { name: /^Zeitslot:/ }))
          .toHaveValue(acknowledged ? secondSlot.documentId : slot.documentId);
        if (!acknowledged) expectAssignmentControlsLocked();
      });
      expect(unloadPrevented()).toBe(!acknowledged);
    }

    // Act
    await newSlot.click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(approval).toBeVisible();
    await expect.element(approval).toHaveTextContent('Alex Family');
    await expect.element(approval).toHaveTextContent('Bestätigung als gesendet markiert');
    await expect.element(approval).toHaveTextContent('aktualisierte Bestätigung');
    await expect.element(approval).not.toHaveTextContent(/Besuchstermin:|Team:|\d{2}:\d{2} Uhr/);
    await expect
      .element(approval)
      .toHaveTextContent('Der Besuch wird einem anderen Zeitslot zugewiesen.');
    const approvalMessage = approval.element().textContent;
    expectAssignmentForms([]);

    // Act
    await approval.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(page.getByTestId('autosave-error')).toHaveTextContent(recoveryMessage);
    await expectAssignment(false);
    expectAssignmentForms([patch]);

    // Act
    const target = newSlot.element() as HTMLInputElement;
    target.checked = true;
    target.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(newSlot).not.toBeChecked();
    await expect.element(approval).not.toBeInTheDocument();
    expectAssignmentForms([patch]);

    // Act
    await pending.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(approval).toBeVisible();
    expect(approval.element().textContent).toBe(approvalMessage);
    const copies = page.getByRole('group', { name: 'Alex Family', exact: true }).all();
    expect(copies).toHaveLength(2);
    for (const row of copies) {
      await expect.element(row.getByRole('checkbox')).toBeDisabled();
      await expect.element(row.getByLabelText('Geplante Uhrzeit: Alex Family')).toBeDisabled();
      await expect.element(row.getByRole('combobox', { name: 'Team: Alex Family' })).toBeDisabled();
    }
    expectAssignmentForms([patch]);

    // Act
    await approval.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
    await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

    // Assert
    await expect.element(approval).not.toBeInTheDocument();
    await expect.element(page.getByTestId('autosave-loading')).toBeVisible();
    await expect.element(page.getByTestId('autosave-success')).not.toBeInTheDocument();
    await expectAssignment(false);
    expectAssignmentForms([patch, patch]);

    // Act
    acknowledge(saved(null, secondSlot, 'booking-a', false, retainedAppointment));

    // Assert
    await expect.element(page.getByTestId('autosave-success')).toBeVisible();
    await expandBookingCopies();
    await expect.element(pending).not.toBeInTheDocument();
    await expect.element(page.getByTestId('autosave-error')).not.toBeInTheDocument();
    await expect.element(newSlot).toBeEnabled();
    await expectAssignment(true);

    // Act
    await view.unmount();
    const reloaded = structuredClone(data);
    Object.assign(reloaded.bookings[0].confirmation!, {
      assigned_time_slot: secondSlot,
      assigned_time_slot_overwrite: retainedAppointment,
      confirmation_sent: false,
    });
    render(AssignmentPage, { data: reloaded });
    await expandBookingCopies();

    // Assert
    await expectAssignment(true);
    expectAssignmentForms([patch, patch]);
  });

  it.each(['checkbox', 'chooser'] as const)(
    'AssignmentPage_RealLayoutSlotDetachVia%s_Expect_ApprovalAndAcknowledgedDirectVisit',
    async (surface) => {
      // Arrange
      const override = new Date(2026, 11, 7, 20, 45).toISOString();
      const data = teamAssignedData(surface === 'checkbox', override);
      const team = data.teams![0];
      let acknowledge!: (response: Response) => void;
      vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => (acknowledge = resolve)));
      render(LayoutEditorHarness, { data, wizardProps: null, assignmentProps: { data } });
      const checkbox = page.getByTestId('booking-checkbox').nth(0);
      const details =
        surface === 'chooser' ? await openBookingDetails('Alex Family', 0) : undefined;
      const chooser = details?.getByRole('combobox', { name: 'Zeitslot: Alex Family' });
      const detach = () => (chooser ? chooser.selectOptions('') : checkbox.click());
      const approval = page.getByRole('dialog', { name: 'Zeitslot freigeben?', exact: true });

      // Act
      await detach();

      // Assert
      await expect.element(approval).toHaveTextContent('Der bisherige Zeitslot wird freigegeben.');
      await expect
        .element(approval)
        .toHaveTextContent(
          `Besuchstermin ohne Zeitslot: ${appointmentLabel(override)} (bleibt erhalten)`,
        );
      await expect
        .element(approval)
        .toHaveTextContent('Team: North (07.12.2026) (bleibt zugewiesen)');
      await expect.element(approval).toHaveTextContent('Konfliktprüfung unvollständig');
      expect(approval.element().textContent?.includes('Bestätigung als gesendet markiert')).toBe(
        surface === 'checkbox',
      );
      expect(fetch).not.toHaveBeenCalled();

      // Act
      await approval.getByRole('button', { name: 'Abbrechen', exact: true }).click();

      // Assert
      await expect.element(approval).not.toBeInTheDocument();
      if (chooser) await expect.element(chooser).toHaveValue(slot.documentId);
      else await expect.element(checkbox).toBeChecked();
      expect(fetch).not.toHaveBeenCalled();

      // Act
      await detach();
      await approval.getByRole('button', { name: 'Zeitslot freigeben', exact: true }).click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      expectAssignmentForms([{ timeSlotId: '', expectedOwnerId: String(user.id) }]);
      if (chooser) await expect.element(chooser).toHaveValue(slot.documentId);
      else await expect.element(checkbox).toBeChecked();

      // Act
      const duration_ms = 1_800_000;
      acknowledge(
        savedAssignment({
          bookingId: 'booking-a',
          documentId: 'confirmation-a',
          assigned_time_slot: null,
          assigned_team: team,
          assigned_time_slot_overwrite: override,
          assigned_visit_duration_ms: duration_ms,
          additional_hint_text: null,
          confirmationSent: false,
        }),
      );

      // Assert
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      if (chooser) await expect.element(chooser).toHaveValue('');
      else await expect.element(checkbox).not.toBeChecked();
      if (details) await details.getByRole('button', { name: 'Schließen', exact: true }).click();
      const route = page.getByTestId('team-route');
      await route.getByText('Besuche: 1', { exact: true }).click();
      const visit = route.getByTestId('team-route-visit');
      await expect.element(visit).toHaveTextContent('Alex Family');
      await expect
        .element(visit.getByTestId('route-appointment'))
        .toHaveTextContent(
          formatAdminDateTimeRange(override, Date.parse(override) + duration_ms, browserTimeZone),
        );
      await expect.element(visit).not.toHaveTextContent('Konfliktprüfung unvollständig');
    },
  );

  it.each([false, true])(
    'AssignmentPage_SentCheckboxRemovalWithTeam%s_Expect_ChangeSummaryAndSentStatusUntilAcknowledgment',
    async (withTeam) => {
      // Arrange
      const data = withTeam ? teamAssignedData(true, null) : confirmedData();
      vi.mocked(fetch).mockResolvedValueOnce(failed()).mockResolvedValueOnce(saved(null, null));
      render(AssignmentPage, { data });
      const checkbox = page.getByTestId('booking-checkbox').nth(0);
      const approval = page.getByRole('dialog', { name: 'Besuchstermin entfernen?', exact: true });
      const removeVisit = approval.getByRole('button', {
        name: 'Besuchstermin entfernen',
        exact: true,
      });
      await expect.element(checkbox).toBeChecked();
      await withBookingDetails('Alex Family', async (details) => {
        await expect
          .element(details.getByTestId('confirmation-status'))
          .toHaveTextContent('Als gesendet markiert');
      });

      // Act
      await checkbox.click();

      // Assert
      await expect.element(approval).toHaveTextContent('Bestätigung als gesendet markiert');
      await expect.element(approval).toHaveTextContent('aktualisierte Bestätigung');
      await expect
        .element(approval)
        .toHaveTextContent(`Besuchstermin: ${appointmentLabel(slot.start)} → Nicht zugewiesen`);
      const summary = approval.element().textContent;
      expect(summary?.match(/\d{2}:\d{2}/g)).toEqual([localClock(slot.start)]);
      if (withTeam) {
        expect(summary).toContain('\nTeam: North (07.12.2026) → Nicht zugewiesen');
      } else {
        expect(summary).not.toContain('Team:');
      }

      // Act
      await removeVisit.click();

      // Assert
      expect(fetch).not.toHaveBeenCalled();
      await expect.element(checkbox).toBeChecked();

      // Act
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      await expect.element(page.getByTestId('autosave-error')).toHaveTextContent(recoveryMessage);
      expect(unloadPrevented()).toBe(true);
      await withBookingDetails('Alex Family', async (details) => {
        await expect
          .element(details.getByTestId('confirmation-status'))
          .toHaveTextContent('Als gesendet markiert');
      });

      // Act
      await expect.element(checkbox).toBeDisabled();
      checkbox.element().dispatchEvent(new Event('change', { bubbles: true }));

      // Assert
      await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();

      // Act
      await page.getByRole('button', { name: 'Erneut versuchen' }).click();
      await expect.element(approval).toBeVisible();
      expect(fetch).toHaveBeenCalledOnce();
      await removeVisit.click();
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      expect(fetch).toHaveBeenCalledTimes(2);
      expect((vi.mocked(fetch).mock.calls[1][1]?.body as FormData).get('timeSlotId')).toBe('');
      expect(unloadPrevented()).toBe(false);
      expect(data.bookings[0].confirmation?.confirmation_sent).toBe(true);
      await withBookingDetails('Alex Family', async (details) => {
        await expect
          .element(details.getByTestId('confirmation-status'))
          .toHaveTextContent('Vor einer Bestätigung ist ein gültiger Besuchstermin nötig');
        expect(details.getByRole('link', { name: 'Bestätigung vorbereiten' }).all()).toHaveLength(
          0,
        );
      });

      // Act
      vi.mocked(fetch).mockResolvedValue(saved(null, 'slot-a'));
      await checkbox.click();
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      await expect.element(checkbox).toBeChecked();
      await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
      await withBookingDetails('Alex Family', async (details) => {
        await expect
          .element(details.getByTestId('confirmation-status'))
          .toHaveTextContent('Besuchstermin ohne Team');
        await expect
          .element(details.getByRole('link', { name: 'Bestätigung vorbereiten' }))
          .not.toBeInTheDocument();
      });
    },
  );

  it.each([null, 'invalid', '2026-11-16T00:00:00Z', '2026-11-17T00:00:00Z'])(
    'AssignmentPage_Deadline%s_Expect_NativeKeyboardReadonly',
    async (deadline) => {
      // Arrange
      const data = structuredClone(requestData);
      data.config!.route_planning_deadline = deadline as string;
      render(AssignmentPage, { data });
      const checkbox = page.getByTestId('booking-checkbox').nth(0);
      await expect.element(checkbox).toBeInTheDocument();

      // Act
      await userEvent.keyboard('{Tab}{Space}');
      // Assert
      expect(checkbox.element().matches(':disabled')).toBe(true);
      await expect.element(checkbox).not.toBeChecked();
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('AssignmentPage_LiveDeadlineAndUnmount_Expect_EditingActivatesAndTimersListenersCleaned', async () => {
    // Arrange
    const data = structuredClone(requestData);
    data.config!.route_planning_deadline = '2026-11-16T00:00:00Z';
    const instance = render(LayoutEditorHarness, {
      data,
      wizardProps: null,
      assignmentProps: { data },
    });
    const checkbox = page.getByTestId('booking-checkbox').nth(0);
    await expect.element(checkbox).toBeInTheDocument();
    expect(checkbox.element().matches(':disabled')).toBe(true);
    await expect.element(page.getByTestId('deadline-gate-warning')).toBeVisible();
    await expect
      .element(page.getByTestId('planning-deadline-card'))
      .toHaveTextContent('abgelaufen');
    expect(vi.getTimerCount()).toBe(1);

    // Act
    await vi.advanceTimersByTimeAsync(1000);
    await checkbox.click();

    // Assert
    await expect.element(checkbox).not.toBeChecked();
    await expect.element(page.getByTestId('deadline-gate-warning')).not.toBeInTheDocument();
    await expect
      .element(page.getByTestId('planning-deadline-card'))
      .toHaveTextContent('abgelaufen');
    expect(unloadPrevented()).toBe(true);

    // Act
    await instance.unmount();

    // Assert
    expect(unloadPrevented()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('AssignmentPage_SampledDeadlineBoundary_Expect_GateSummaryAndCountdownUseOneTimestamp', async () => {
    // Arrange
    const data = structuredClone(requestData);
    const deadline = '2026-11-16T00:01:00Z';
    const deadline_ms = new Date(deadline).getTime();
    const minute_ms = 60_000;
    vi.setSystemTime(new Date(deadline_ms - minute_ms - 1));
    data.config!.route_planning_deadline = deadline;
    render(LayoutEditorHarness, { data, wizardProps: null, assignmentProps: { data } });
    const checkbox = page.getByTestId('booking-checkbox').nth(0);
    const planningCard = page.getByTestId('planning-deadline-card');
    await expect.element(page.getByTestId('deadline-gate-warning')).toBeVisible();
    const sample = vi
      .spyOn(Date, 'now')
      .mockReturnValueOnce(deadline_ms - minute_ms)
      .mockReturnValue(deadline_ms - minute_ms + 1);

    // Act
    await vi.advanceTimersByTimeAsync(1000);

    // Assert
    expect(checkbox.element().matches(':disabled')).toBe(true);
    await expect.element(page.getByTestId('deadline-gate-warning')).toBeVisible();
    await expect
      .element(planningCard.getByTestId('countdown-timer'))
      .toHaveTextContent('0 T 0 Std 1 Min');

    // Act
    // A second clock read would already be past equality; every consumer must retain the owner sample.
    sample.mockReturnValueOnce(deadline_ms).mockReturnValue(deadline_ms + 1);
    await vi.advanceTimersByTimeAsync(1000);

    // Assert
    expect(checkbox.element().matches(':disabled')).toBe(true);
    await expect.element(page.getByTestId('deadline-gate-warning')).toBeVisible();
    await expect
      .element(planningCard.getByTestId('countdown-timer'))
      .toHaveTextContent('abgelaufen');

    // Act
    sample.mockReturnValue(deadline_ms + 1);
    await vi.advanceTimersByTimeAsync(1000);

    // Assert
    expect(checkbox.element().matches(':disabled')).toBe(false);
    await expect.element(page.getByTestId('deadline-gate-warning')).not.toBeInTheDocument();
    await expect.element(planningCard).toHaveTextContent('abgelaufen');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'AssignmentPage_HeldSaveSucceeds%s_Expect_ConflictingEditBlockedUntilAcknowledgmentOrRestore',
    async (succeeds) => {
      // Arrange
      let finishFirst!: (response: Response) => void;
      let finishSecond!: (response: Response) => void;
      vi.mocked(fetch)
        .mockReturnValueOnce(
          new Promise((resolve) => {
            finishFirst = resolve;
          }),
        )
        .mockReturnValueOnce(
          new Promise((resolve) => {
            finishSecond = resolve;
          }),
        );
      if (succeeds) vi.mocked(fetch).mockResolvedValueOnce(saved(null, null));
      const data = structuredClone(requestData);
      if (succeeds) {
        data.timeSlots.push(thirdSlot);
        data.bookings[0].time_slots!.push(thirdSlot);
      }
      data.bookings.push({
        ...data.bookings[0],
        documentId: 'booking-b',
        contact_person: { first_name: 'Robin', last_name: 'Family', email: 'robin@example.test' },
      });
      const view = render(AssignmentPage, { data });
      const firstCell = await getSlotCell(slot.documentId);
      const secondCell = await getSlotCell(secondSlot.documentId);
      const first = firstCell.getByRole('checkbox', { name: 'Alex Family', exact: true });
      const second = secondCell.getByRole('checkbox', { name: 'Alex Family', exact: true });
      const other = firstCell.getByRole('checkbox', { name: 'Robin Family', exact: true });
      const otherSecond = secondCell.getByRole('checkbox', { name: 'Robin Family', exact: true });
      const warning = firstCell.getByTestId('capacity-warning');
      const secondWarning = secondCell.getByTestId('capacity-warning');
      const forms = [{ timeSlotId: slot.documentId }, { timeSlotId: secondSlot.documentId }];
      await expect.element(first).toBeInTheDocument();

      // Act
      await first.click();
      await vi.advanceTimersByTimeAsync(0);
      await expect.element(second).toBeDisabled();
      const blocked = second.element() as HTMLInputElement;
      blocked.checked = true;
      blocked.dispatchEvent(new Event('change', { bubbles: true }));
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      expectAssignmentForms(forms.slice(0, 1));
      await expect.element(first).not.toBeChecked();
      await expect.element(second).not.toBeChecked();
      await expect.element(warning).not.toBeInTheDocument();
      await expect.element(other).toBeEnabled();
      expect(unloadPrevented()).toBe(true);

      // Act
      finishFirst(succeeds ? saved(null, 'slot-a') : failed());

      // Assert
      if (succeeds) {
        await expect.element(page.getByTestId('autosave-success')).toBeVisible();
        await expect.element(first).toBeChecked();
        await expect.element(warning).toHaveTextContent('(1/1)');
        await expect.element(other).toBeDisabled();
      } else {
        await expect.element(page.getByTestId('autosave-error')).toBeVisible();
        await expect.element(first).not.toBeChecked();
        await expect.element(second).toBeDisabled();
        await page
          .getByRole('button', { name: 'Gespeicherten Wert wiederherstellen', exact: true })
          .click();
      }
      expect(fetch).toHaveBeenCalledOnce();
      await expandBookingCopies();
      await expect.element(second).not.toBeChecked();
      await expect.element(second).toBeEnabled();
      expect(unloadPrevented()).toBe(false);

      // Act
      await second.click();
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      expectAssignmentForms(forms);
      if (succeeds) {
        await expect.element(warning).toHaveTextContent('(1/1)');
        await expect.element(other).toBeDisabled();
      }
      await expect.element(secondWarning).not.toBeInTheDocument();
      await expect.element(otherSecond).toBeEnabled();

      // Act
      finishSecond(saved(null, 'slot-b'));

      // Assert
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      await expandBookingCopies();
      await expect.element(first).not.toBeChecked();
      await expect.element(second).toBeChecked();
      await expect.element(warning).not.toBeInTheDocument();
      await expect.element(other).toBeEnabled();
      await expect.element(secondWarning).toHaveTextContent('(1/1)');
      await expect.element(otherSecond).toBeDisabled();
      expect(unloadPrevented()).toBe(false);
      if (!succeeds) return;

      // Act
      await second.click();
      await vi.advanceTimersByTimeAsync(immediateSaveDelay_ms);

      // Assert
      expectAssignmentForms([...forms, { timeSlotId: '' }]);
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      await expect.element(second).not.toBeChecked();
      await expect.element(secondWarning).not.toBeInTheDocument();
      await expect.element(otherSecond).toBeEnabled();

      // Act: remount with the acknowledged clear as fresh loader data.
      const fresh = structuredClone(data);
      fresh.bookings[0].confirmation = {
        id: 'confirmation-a',
        assigned_time_slot: null,
        assigned_team: null,
        assigned_time_slot_overwrite: null,
        confirmation_sent: false,
      };
      await view.unmount();
      render(AssignmentPage, { data: fresh });

      // Assert
      const copies = page.getByRole('checkbox', { name: 'Alex Family', exact: true }).all();
      expect(copies).toHaveLength(3);
      for (const copy of copies) await expect.element(copy).not.toBeChecked();
      await expect.element(secondWarning).not.toBeInTheDocument();
      expect(fetch).toHaveBeenCalledTimes(3);
      expect(unloadPrevented()).toBe(false);
    },
  );

  it('AssignmentPage_RetryWithNewerEdit_Expect_BlockSuccessorUntilRetryAcknowledged', async () => {
    // Arrange
    let finishRetry!: (response: Response) => void;
    let finishSuccessor!: (response: Response) => void;
    vi.mocked(fetch)
      .mockResolvedValueOnce(failed())
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishRetry = resolve;
        }),
      )
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishSuccessor = resolve;
        }),
      );
    render(AssignmentPage, { data: structuredClone(requestData) });
    const first = page.getByTestId('time-slot-cell').nth(0).getByTestId('booking-checkbox');
    const second = page.getByTestId('time-slot-cell').nth(1).getByTestId('booking-checkbox');
    await expect.element(first).toBeInTheDocument();
    await first.click();
    await vi.advanceTimersByTimeAsync(0);
    await expect.element(page.getByTestId('autosave-error')).toBeVisible();

    // Act
    await page.getByRole('button', { name: 'Erneut versuchen' }).click();
    await vi.advanceTimersByTimeAsync(0);
    await expect.element(second).toBeDisabled();
    const blocked = second.element() as HTMLInputElement;
    blocked.checked = true;
    blocked.dispatchEvent(new Event('change', { bubbles: true }));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(2);
    finishRetry(saved(null, 'slot-a'));

    // Assert
    await expect.element(page.getByTestId('autosave-success')).toBeVisible();
    await expandBookingCopies();
    await expect.element(second).not.toBeChecked();
    await expect.element(first).toBeChecked();
    await expect.element(second).toBeEnabled();
    expect(unloadPrevented()).toBe(false);

    // Act
    await second.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(3);
    finishSuccessor(failed());

    // Assert
    await expect.element(page.getByTestId('autosave-error')).toHaveTextContent(recoveryMessage);
    expect(unloadPrevented()).toBe(true);
    await expect.element(second).not.toBeChecked();
    await expect.element(first).toBeChecked();
  });

  it('AssignmentPage_PartialFailure_Expect_RetryOnlyFailedBookingAndRetainSuccess', async () => {
    // Arrange
    const data = structuredClone(requestData);
    setSlotCapacity(data, 2);
    data.bookings.push({
      ...structuredClone(data.bookings[0]),
      documentId: 'booking-b',
      contact_person: { first_name: 'Robin', last_name: 'Family', email: 'robin@example.com' },
    });
    vi.mocked(fetch)
      .mockResolvedValueOnce(saved(null, 'slot-a'))
      .mockResolvedValueOnce(failed())
      .mockResolvedValueOnce(saved(null, 'slot-a', 'booking-b'));
    render(AssignmentPage, { data });
    const firstSlot = page.getByTestId('time-slot-cell').nth(0);
    const first = firstSlot.getByTestId('booking-checkbox').nth(0);
    const second = firstSlot.getByTestId('booking-checkbox').nth(1);
    await expect.element(first).toBeInTheDocument();

    // Act
    await first.click();
    await second.click();
    await vi.advanceTimersByTimeAsync(0);

    // Assert
    await expect.element(page.getByTestId('autosave-error')).toHaveTextContent(recoveryMessage);
    await expect.element(first).toBeChecked();
    await expect.element(second).not.toBeChecked();
    expect(unloadPrevented()).toBe(true);

    // Act
    await page.getByRole('button', { name: 'Erneut versuchen' }).click();
    await vi.advanceTimersByTimeAsync(0);

    // Assert
    await expect.element(page.getByTestId('autosave-success')).toBeVisible();
    expect(fetch).toHaveBeenCalledTimes(3);
    expect((vi.mocked(fetch).mock.calls[2][1]?.body as FormData).get('bookingId')).toBe(
      'booking-b',
    );
    expect(unloadPrevented()).toBe(false);
  });

  it('AssignmentPage_IndependentInstances_Expect_EditsSaveFeedbackAndUnloadCleanupIsolated', async () => {
    // Arrange
    vi.mocked(fetch).mockResolvedValueOnce(failed());
    const input = structuredClone(requestData);
    const first = render(AssignmentPage, { data: input });
    const second = render(AssignmentPage, { data: structuredClone(requestData) });
    const checkboxes = page.getByTestId('booking-checkbox');
    await expect.element(checkboxes.nth(3)).toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(2);

    // Act
    await checkboxes.nth(0).click();
    await vi.advanceTimersByTimeAsync(0);

    // Assert
    await expect.element(checkboxes.nth(0)).not.toBeChecked();
    await expect.element(checkboxes.nth(0)).toBeDisabled();
    await expect.element(checkboxes.nth(2)).not.toBeChecked();
    await expect.element(checkboxes.nth(2)).toBeEnabled();
    await expect.element(page.getByTestId('autosave-error')).toHaveTextContent(recoveryMessage);
    expect(page.getByTestId('autosave-error').all()).toHaveLength(1);
    expect(input).toEqual(requestData);

    // Act
    await first.unmount();
    expect(vi.getTimerCount()).toBe(1);
    await checkboxes.nth(1).click();

    // Assert
    expect(unloadPrevented()).toBe(true);

    // Act
    await second.unmount();
    await vi.advanceTimersByTimeAsync(0);

    // Assert
    expect(unloadPrevented()).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ['first only', { first_name: 'Alex', last_name: null }, 'Alex', 'alex@example.com'],
    ['empty name/email', { first_name: '', last_name: '', email: '' }, 'Unbenannt', 'Keine E-Mail'],
  ])(
    'AssignmentPage_SentBookingWith%s_Expect_MatchingGridAndDialogIdentityWithoutChangingSelection',
    async (_case, contact, expectedName, expectedEmail) => {
      // Arrange
      const data = confirmedData();
      data.bookings[0].contact_person = {
        email: data.bookings[0].contact_person.email,
        ...contact,
      } as ContactPerson;
      render(AssignmentPage, { data });
      const row = page.getByTestId('booking-checkbox-item').nth(0);
      const checkbox = row.getByTestId('booking-checkbox');
      await expect.element(checkbox).toBeChecked();
      await expect.element(row).toHaveTextContent(expectedName);
      await expect.element(row).not.toHaveTextContent(/null|undefined/);

      // Act
      await checkbox.click();

      // Assert
      const dialog = page.getByRole('dialog');
      await expect.element(dialog).toHaveTextContent(`Name: ${expectedName}`);
      await expect.element(dialog).toHaveTextContent(`E-Mail: ${expectedEmail}`);
      await expect.element(dialog).not.toHaveTextContent(/null|undefined/);
      await expect.element(checkbox).toBeChecked();
      expect(fetch).not.toHaveBeenCalled();
      expect(unloadPrevented()).toBe(false);

      // Act
      await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
      await vi.advanceTimersByTimeAsync(2000);

      // Assert
      await expect.element(dialog).not.toBeInTheDocument();
      await expect.element(checkbox).toBeChecked();
      expect(data.bookings[0].confirmation?.confirmation_sent).toBe(true);
      expect(fetch).not.toHaveBeenCalled();
      expect(unloadPrevented()).toBe(false);
    },
  );

  it.each(['network', 'malformed', 'error', 'redirect'])(
    'AssignmentPage_Transport%s_Expect_ActionableFailureAndPendingRetry',
    async (failure) => {
      // Arrange
      if (failure === 'network') vi.mocked(fetch).mockRejectedValueOnce('offline');
      else
        vi.mocked(fetch).mockResolvedValueOnce(
          new Response(
            failure === 'malformed'
              ? 'invalid action response'
              : JSON.stringify({ type: failure, status: 500 }),
          ),
        );
      render(AssignmentPage, { data: structuredClone(requestData) });
      const checkbox = page.getByTestId('booking-checkbox').nth(0);
      await expect.element(checkbox).toBeInTheDocument();

      // Act
      await checkbox.click();
      await vi.advanceTimersByTimeAsync(0);

      // Assert
      await expect
        .element(page.getByTestId('autosave-error'))
        .toHaveTextContent('Prüfe deine Verbindung und versuche es erneut.');
      await expect.element(checkbox).not.toBeChecked();
      await expect.element(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
      expect(unloadPrevented()).toBe(true);
    },
  );

  it.each(['bookings', 'config', 'slots', 'all'] as const)(
    'AssignmentPage_LoadFailure%s_Expect_ErrorWithoutFallbackCapacityAndHealthyTeamsRetained',
    async (failedRead) => {
      // Arrange
      const bookingsFailed = failedRead === 'bookings' || failedRead === 'all';
      const configFailed = failedRead === 'config' || failedRead === 'all';
      const slotsFailed = failedRead === 'slots' || failedRead === 'all';
      const data: PageData = {
        ...requestData,
        bookings: [],
        timeSlots: [],
        teams: [{ documentId: 'team-a', name: 'North', date: '2026-12-06' }],
        config: configFailed ? null : requestData.config,
        bookingsError: bookingsFailed
          ? 'Buchungen konnten nicht geladen werden. Bitte versuche es erneut.'
          : null,
        configError: configFailed
          ? 'Konfiguration konnte nicht geladen werden. Bitte versuche es erneut.'
          : null,
        error: slotsFailed
          ? 'Zeitslots konnten nicht geladen werden. Bitte versuche es erneut.'
          : null,
      };

      // Act
      render(LayoutEditorHarness, { data, wizardProps: null, assignmentProps: { data } });

      // Assert
      for (const error of [data.bookingsError, data.configError, data.error]) {
        if (error) await expect.element(page.getByText(error, { exact: true })).toBeVisible();
      }
      if (configFailed) {
        await expect.element(page.getByTestId('time-slot-grid')).not.toBeInTheDocument();
      } else {
        await expect.element(page.getByLabelText('Teamname: North')).toHaveValue('North');
        await expect.element(page.getByLabelText('Teamname: North')).toBeEnabled();
        expect(page.getByTestId('booking-checkbox').all()).toHaveLength(0);
      }
      await expect.element(page.getByTestId('deadline-summary')).toBeVisible();
      for (const card of ['planning-deadline-card', 'final-deadline-card']) {
        await expect
          .element(page.getByTestId(card).getByTestId('completion-counts'))
          .toHaveTextContent(
            bookingsFailed || configFailed
              ? 'Buchungsstand unbekannt'
              : 'Keine Buchungen vorhanden',
          );
      }
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('AssignmentPage_LoadFailureThenFreshInventory_Expect_NoPartialGridAndAllRowsAfterRemount', async () => {
    // Arrange
    const fresh = structuredClone(requestData);
    fresh.timeSlots.push(thirdSlot);
    fresh.bookings[0].time_slots = fresh.timeSlots;
    for (const firstName of ['Robin', 'Charlie']) {
      fresh.bookings.push({
        ...structuredClone(fresh.bookings[0]),
        documentId: `booking-${firstName}`,
        contact_person: { first_name: firstName, last_name: 'Family', email: '' },
      });
    }
    const message = 'Zeitslots konnten nicht geladen werden. Bitte versuche es erneut.';
    const error = page.getByText(message, { exact: true });
    const cells = page.getByTestId('time-slot-cell');
    const rows = page.getByTestId('booking-checkbox-item');

    // Act
    const failedView = render(AssignmentPage, {
      data: { ...fresh, timeSlots: [], error: message },
    });

    // Assert
    await expect.element(error).toBeVisible();
    expect(cells.all()).toHaveLength(0);
    expect(rows.all()).toHaveLength(0);

    // Act
    await failedView.unmount();
    render(AssignmentPage, { data: fresh });

    // Assert
    await expect.element(cells.nth(2)).toBeVisible();
    await expect.element(error).not.toBeInTheDocument();
    expect(cells.all()).toHaveLength(3);
    expect(rows.all()).toHaveLength(9);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('AssignmentPage_AcknowledgedSentMetadata_Expect_NextEditRequiresApprovalAndUnmountedSaveLeaksNoTimer', async () => {
    // Arrange
    let complete!: (response: Response) => void;
    vi.mocked(fetch)
      .mockResolvedValueOnce(saved(null, 'slot-a', 'booking-a', true))
      .mockReturnValueOnce(
        new Promise((resolve) => {
          complete = resolve;
        }),
      );
    const instance = render(AssignmentPage, { data: structuredClone(requestData) });
    const checkbox = page.getByTestId('booking-checkbox').nth(0);
    await expect.element(checkbox).toBeInTheDocument();
    await checkbox.click();
    await vi.advanceTimersByTimeAsync(0);
    await expect.element(page.getByTestId('autosave-success')).toBeVisible();

    // Act
    await checkbox.click();

    // Assert
    await expect.element(page.getByRole('dialog')).toBeVisible();

    // Act
    await page.getByRole('button', { name: 'Besuchstermin entfernen', exact: true }).click();
    await vi.advanceTimersByTimeAsync(0);
    await instance.unmount();
    complete(saved(null, null));
    await vi.advanceTimersByTimeAsync(0);

    // Assert
    expect(unloadPrevented()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});

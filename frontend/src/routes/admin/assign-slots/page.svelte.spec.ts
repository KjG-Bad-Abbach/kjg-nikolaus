import { page, userEvent } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { beforeNavigate } from '$app/navigation';
import type { BeforeNavigate } from '@sveltejs/kit';
import type { PageData } from './$types';
import AssignmentPage from './+page.svelte';
import LayoutEditorHarness from '../__mocks__/LayoutEditorHarness.svelte';
import type { ContactPerson, TimeSlot } from '$lib/types/admin';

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
};
const secondSlot = { ...slot, documentId: 'slot-b', start: '2026-12-06T18:00:00Z' };
const thirdSlot = { ...slot, documentId: 'slot-c', start: '2026-12-07T17:00:00Z' };
const fourthSlot = { ...thirdSlot, documentId: 'slot-d', start: '2026-12-07T18:00:00Z' };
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
  config: {
    time_zone: 'Europe/Berlin',
    max_time_slots: 1,
    route_planning_deadline: '2026-11-15T00:00:00Z',
    final_deadline: null,
    usesDefaultTemplates: false,
  },
  bookingsError: null,
  configError: null,
  error: null,
};
const recoveryMessage = 'Assignment could not be saved. Please retry.';
const debounce_ms = 2000;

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

function saved(
  timeSlotId: string | null,
  bookingId = 'booking-a',
  confirmationSent = false,
): Response {
  return new Response(
    JSON.stringify({
      type: 'success',
      status: 200,
      data: JSON.stringify([
        { assignment: 1 },
        { documentId: 2, bookingId: 3, timeSlotId: 4, confirmationSent: 5 },
        'confirmation-a',
        bookingId,
        timeSlotId,
        confirmationSent,
      ]),
    }),
  );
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

function unloadPrevented(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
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

function assignedOnlyData(sent: boolean, preferredSlots: TimeSlot[]): PageData {
  const data = confirmedData();
  data.timeSlots = [slot, secondSlot, thirdSlot, fourthSlot];
  data.bookings[0].time_slots = preferredSlots;
  data.bookings[0].confirmation!.assigned_time_slot = thirdSlot;
  data.bookings[0].confirmation!.confirmation_sent = sent;
  return data;
}

describe('AssignmentPage', () => {
  it.each([
    ['chooser', 'preferred', false, true],
    ['checkbox', 'clear', false, true],
    ['chooser', 'outside', false, true],
    ['chooser', 'preferred', true, true],
    ['checkbox', 'clear', true, true],
    ['chooser', 'outside', false, false],
    ['checkbox', 'clear', true, false],
  ] as const)(
    'AssignmentPage_AssignedOnly%sTo%sSent%sApprove%s_Expect_FocusSurvivingControlOnlyAfterStaging',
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
      vi.mocked(fetch).mockResolvedValue(saved(targetSlotId));
      render(AssignmentPage, { data });
      const source = page.getByTestId('time-slot-cell').nth(2);
      const origin = source.getByRole(control === 'chooser' ? 'combobox' : 'checkbox');
      await expect.element(origin).toBeInTheDocument();
      (origin.element() as HTMLElement).focus();
      await expect.element(origin).toHaveFocus();

      // Act
      if (control === 'chooser') await origin.selectOptions(targetSlotId!);
      else await origin.click();
      if (sent || destination === 'outside') {
        await page
          .getByRole('button', { name: approve ? 'Ja, fortfahren' : 'Abbrechen', exact: true })
          .click();
      }

      // Assert
      if (approve) {
        await expect.element(source.getByTestId('booking-checkbox-item')).not.toBeInTheDocument();
        const survivor = page.getByTestId('time-slot-cell').nth(0).getByRole('combobox', {
          name: 'Zeitslot: Alex Family',
          exact: true,
        });
        await expect.element(survivor).toHaveFocus();
        await expect.element(survivor).toHaveValue(targetSlotId ?? '');
        await expect
          .element(page.getByRole('combobox', { name: 'Zeitslot: Aaron Earlier', exact: true }))
          .not.toHaveFocus();
      } else {
        await expect.element(origin).toHaveFocus();
        await expect.element(source.getByRole('combobox')).toHaveValue('slot-c');
      }

      // Act
      await vi.advanceTimersByTimeAsync(debounce_ms);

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
      render(AssignmentPage, { data: assignedOnlyData(sent, []) });
      const supplementary = page.getByTestId('optional-bookings');
      await expect.element(supplementary).not.toHaveAttribute('open');
      const source = page.getByTestId('time-slot-cell').nth(2);
      const origin = source.getByRole(control === 'chooser' ? 'combobox' : 'checkbox');
      (origin.element() as HTMLElement).focus();
      await expect.element(origin).toHaveFocus();

      // Act
      if (control === 'chooser') await origin.selectOptions('');
      else await origin.click();
      if (sent) await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();

      // Assert
      await expect.element(supplementary).toHaveAttribute('open');
      await expect.element(supplementary.getByRole('combobox')).toHaveFocus();
      await expect.element(supplementary.getByRole('combobox')).toHaveValue('');
      expect(page.getByTestId('booking-checkbox-item').all()).toHaveLength(0);
    },
  );

  it('AssignmentPage_SurvivingOrigin_Expect_FocusRetainedOnThatCopy', async () => {
    // Arrange
    render(AssignmentPage, { data: assignedOnlyData(false, [slot, secondSlot]) });
    const origin = page.getByTestId('time-slot-cell').nth(1).getByRole('combobox');
    await expect.element(origin).toBeInTheDocument();
    (origin.element() as HTMLElement).focus();

    // Act
    await origin.selectOptions('slot-a');
    await vi.advanceTimersByTimeAsync(debounce_ms);

    // Assert
    await expect.element(origin).toHaveFocus();
    await expect.element(origin).toHaveValue('slot-a');
  });

  it.each(['before removal', 'after removal'] as const)(
    'AssignmentPage_UserMovesToOtherBooking%s_Expect_NoFocusStealDuringStageLoadingOrAcknowledgment',
    async (phase) => {
      // Arrange
      const data = assignedOnlyData(false, [slot, secondSlot]);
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
      const source = page.getByTestId('time-slot-cell').nth(2);
      const origin = source.getByRole('combobox');
      await expect.element(origin).toBeInTheDocument();
      const next = page
        .getByRole('combobox', { name: 'Zeitslot: Robin Family', exact: true })
        .nth(0);
      const select = origin.element() as HTMLSelectElement;
      select.focus();

      // Act
      select.value = 'slot-a';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      if (phase === 'before removal') (next.element() as HTMLElement).focus();
      else
        queueMicrotask(() => {
          expect(select.isConnected).toBe(false);
          (next.element() as HTMLElement).focus();
        });

      // Assert
      await expect.element(source.getByTestId('booking-checkbox-item')).not.toBeInTheDocument();
      await expect.element(next).toHaveFocus();

      // Act
      await vi.advanceTimersByTimeAsync(debounce_ms);

      // Assert
      await expect.element(page.getByTestId('autosave-loading')).toBeVisible();
      await expect.element(next).toHaveFocus();

      // Act
      complete(saved('slot-a'));

      // Assert
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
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
      if (!canEdit) data.config!.route_planning_deadline = '2026-11-17T00:00:00Z';
      data.bookings.push({
        ...structuredClone(data.bookings[0]),
        documentId: 'booking-b',
        confirmation: undefined,
        contact_person: { first_name: 'Robin', last_name: 'Family', email: 'robin@example.com' },
      });
      render(AssignmentPage, { data });
      const alex = page
        .getByRole('combobox', { name: 'Zeitslot: Alex Family', exact: true })
        .nth(0);
      const robin = page
        .getByRole('combobox', { name: 'Zeitslot: Robin Family', exact: true })
        .nth(0);
      await expect.element(robin).toBeInTheDocument();

      // Assert
      const alexOptions = (alex.element() as HTMLSelectElement).options;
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
        for (const chooser of page.getByRole('combobox').all())
          await expect.element(chooser).toBeDisabled();
        await expect
          .element(page.getByRole('button', { name: /Noch mit Wunschzeit zuzuweisen:/ }))
          .toBeEnabled();

        // Act
        const input = robin.element() as HTMLSelectElement;
        input.value = 'slot-b';
        input.dispatchEvent(new Event('change', { bubbles: true }));
        await vi.advanceTimersByTimeAsync(debounce_ms);

        // Assert
        await expect.element(robin).toHaveValue('');
        expect(fetch).not.toHaveBeenCalled();
      } else {
        // Act
        await alex.selectOptions('');

        // Assert
        expect(robinOptions[1].disabled).toBe(false);
        for (const chooser of page
          .getByRole('combobox', { name: 'Zeitslot: Alex Family', exact: true })
          .all()) {
          await expect.element(chooser).toHaveValue('');
        }
      }
    },
  );

  it('AssignmentPage_OptionalSentBooking_Expect_OnlySentApprovalAndNoPreferenceFlag', async () => {
    // Arrange
    const data = confirmedData();
    data.bookings[0].time_slots = [];
    vi.mocked(fetch).mockResolvedValue(saved('slot-b'));
    render(AssignmentPage, { data });
    await page.getByRole('button', { name: /Ohne Wunschzeit \(optional\):/ }).click();
    const chooser = page.getByTestId('optional-bookings').getByRole('combobox');

    // Act
    await chooser.selectOptions('slot-b');

    // Assert
    const dialog = page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true });
    await expect.element(dialog).toHaveTextContent('bereits eine Bestätigungs-E-Mail');
    await expect.element(dialog).not.toHaveTextContent('außerhalb der gewählten Wunschzeiten');
    await expect.element(chooser).toHaveValue('slot-a');

    // Act
    await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
    await vi.advanceTimersByTimeAsync(debounce_ms);

    // Assert
    await expect.element(chooser).toHaveValue('slot-a');
    expect(fetch).not.toHaveBeenCalled();

    // Act
    await chooser.selectOptions('slot-b');
    await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
    await vi.advanceTimersByTimeAsync(debounce_ms);

    // Assert
    await expect
      .element(page.getByRole('button', { name: /Außerhalb der Wunschzeiten:/ }))
      .toHaveTextContent(': 0');
    expect(page.getByTestId('booking-checkbox-item').all()).toHaveLength(1);
    for (const select of page.getByRole('combobox').all())
      await expect.element(select).toHaveValue('slot-b');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('AssignmentPage_OutsidePreferenceFailure_Expect_VisiblePendingCopiesNavigationGuardAndRetry', async () => {
    // Arrange
    const data = structuredClone(requestData);
    data.timeSlots = [...data.timeSlots, thirdSlot];
    vi.mocked(fetch).mockResolvedValueOnce(failed()).mockResolvedValueOnce(saved('slot-c'));
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(AssignmentPage, { data });

    // Act
    await page
      .getByRole('combobox', { name: 'Zeitslot: Alex Family', exact: true })
      .nth(0)
      .selectOptions('slot-c');
    await page.getByRole('button', { name: 'Ja, fortfahren', exact: true }).click();
    await vi.advanceTimersByTimeAsync(debounce_ms);
    const navigation = internalExit();
    vi.mocked(beforeNavigate).mock.calls.at(-1)![0](navigation);

    // Assert
    await expect.element(page.getByTestId('autosave-error')).toHaveTextContent(recoveryMessage);
    expect(navigation.cancel).toHaveBeenCalledOnce();
    expect(unloadPrevented()).toBe(true);
    expect(page.getByTestId('booking-checkbox-item').all()).toHaveLength(3);
    for (const chooser of page.getByRole('combobox').all())
      await expect.element(chooser).toHaveValue('slot-c');

    // Act
    await page.getByRole('button', { name: 'Erneut versuchen', exact: true }).click();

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
      vi.mocked(fetch).mockResolvedValue(saved('slot-c'));
      render(AssignmentPage, { data });
      const choosers = page.getByRole('combobox', { name: 'Zeitslot: Alex Family', exact: true });
      await expect.element(choosers.nth(1)).toBeInTheDocument();
      const initialSlot = sent ? 'slot-a' : '';

      // Act
      await choosers.nth(1).selectOptions('slot-c');

      // Assert
      const dialog = page.getByRole('dialog', { name: 'Bestätigung erforderlich', exact: true });
      await expect.element(dialog).toHaveTextContent('außerhalb der gewählten Wunschzeiten');
      if (sent) await expect.element(dialog).toHaveTextContent('bereits eine Bestätigungs-E-Mail');
      else await expect.element(dialog).not.toHaveTextContent('bereits eine Bestätigungs-E-Mail');
      for (const chooser of choosers.all()) await expect.element(chooser).toHaveValue(initialSlot);
      expect(fetch).not.toHaveBeenCalled();
      expect(unloadPrevented()).toBe(false);

      // Act
      await page
        .getByRole('button', { name: approve ? 'Ja, fortfahren' : 'Abbrechen', exact: true })
        .click();

      // Assert
      expect(page.getByTestId('booking-checkbox-item').all()).toHaveLength(approve ? 3 : 2);
      for (const chooser of choosers.all()) {
        await expect.element(chooser).toHaveValue(approve ? 'slot-c' : initialSlot);
      }
      await expect
        .element(page.getByRole('button', { name: /Außerhalb der Wunschzeiten: / }))
        .toHaveTextContent(`Außerhalb der Wunschzeiten: ${approve ? 1 : 0}`);
      expect(unloadPrevented()).toBe(approve);

      // Act
      await vi.advanceTimersByTimeAsync(debounce_ms);

      // Assert
      expect(fetch).toHaveBeenCalledTimes(approve ? 1 : 0);
      if (approve) {
        expect((vi.mocked(fetch).mock.calls[0][1]?.body as FormData).get('timeSlotId')).toBe(
          'slot-c',
        );
        await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      }
    },
  );

  it('AssignmentPage_OptionalBookings_Expect_CollapsedTotalAndUnassignedCountsWithoutExceptionApproval', async () => {
    // Arrange
    const data = structuredClone(requestData);
    data.config!.max_time_slots = 2;
    data.bookings[0].time_slots = [];
    render(AssignmentPage, { data });
    const supplementary = page.getByTestId('optional-bookings');

    // Assert
    await expect.element(supplementary).not.toHaveAttribute('open');
    const optionalCount = page.getByRole('button', { name: /Ohne Wunschzeit \(optional\):/ });
    await expect.element(optionalCount).toHaveTextContent('1 · davon unzugewiesen: 1');
    await expect
      .element(page.getByRole('button', { name: /Noch mit Wunschzeit zuzuweisen:/ }))
      .toHaveTextContent(': 0');
    expect(page.getByTestId('booking-checkbox-item').all()).toHaveLength(0);

    // Act
    await optionalCount.click();
    const chooser = supplementary.getByRole('combobox', {
      name: 'Zeitslot: Alex Family',
      exact: true,
    });
    await chooser.selectOptions('slot-a');

    // Assert
    await expect.element(supplementary).toHaveAttribute('open');
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
    await expect.element(optionalCount).toHaveTextContent('1 · davon unzugewiesen: 0');
    await expect
      .element(page.getByRole('button', { name: /Außerhalb der Wunschzeiten:/ }))
      .toHaveTextContent(': 0');
    expect(page.getByTestId('booking-checkbox-item').all()).toHaveLength(1);
    for (const select of page.getByRole('combobox').all())
      await expect.element(select).toHaveValue('slot-a');

    // Act
    await vi.advanceTimersByTimeAsync(debounce_ms);
    await chooser.selectOptions('');
    await vi.advanceTimersByTimeAsync(debounce_ms);

    // Assert
    expect(page.getByTestId('booking-checkbox-item').all()).toHaveLength(0);
    await expect.element(optionalCount).toHaveTextContent('1 · davon unzugewiesen: 1');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect((vi.mocked(fetch).mock.calls[1][1]?.body as FormData).get('timeSlotId')).toBe('');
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
        'Sam',
        'Red jumper',
        'Helpful at home',
        'Likes music',
        'Robin',
        'Green jumper',
        'Learning to swim',
        'Please ring quietly',
        'Baby asleep',
        new Date(slot.start).toLocaleString('de-DE'),
        new Date(secondSlot.start).toLocaleString('de-DE'),
      ]) {
        await expect.element(details).toHaveTextContent(value);
      }
      expect(details.element().querySelectorAll('input, textarea, select')).toHaveLength(0);
      for (const [index, checkbox] of page.getByTestId('booking-checkbox').all().entries()) {
        if (canEdit) await expect.element(checkbox).toBeEnabled();
        else await expect.element(checkbox).toBeDisabled();
        if (!canEdit && index === 0) await expect.element(checkbox).toBeChecked();
        else await expect.element(checkbox).not.toBeChecked();
      }
      if (!canEdit) await expect.element(page.getByTestId('deadline-gate-warning')).toBeVisible();

      // Act
      await userEvent.keyboard('{Escape}');
      await buttons.nth(0).click();
      await page.getByRole('button', { name: 'Schließen', exact: true }).click();
      await vi.advanceTimersByTimeAsync(debounce_ms);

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
    const data = structuredClone(requestData);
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
    await expect
      .element(details)
      .toHaveTextContent('Straße fehlt Hausnummer fehlt, PLZ fehlt Ort fehlt');
    expect(details.getByText('Nicht angegeben', { exact: true }).all()).toHaveLength(7);
    await expect.element(details).not.toHaveTextContent(/null|undefined/);
    await expect.element(details).not.toHaveTextContent(/alex@example.com|Alex-only instructions/);

    // Act
    await page.getByRole('button', { name: 'Schließen', exact: true }).click();
    await page.getByRole('button', { name: 'Details: Alex Family', exact: true }).nth(0).click();

    // Assert
    expect(page.getByTestId('booking-details').all()).toHaveLength(1);
    await expect.element(details).toHaveTextContent('Alex-only instructions');
    await expect.element(details).toHaveTextContent('alex@example.com');
    await expect.element(details).toHaveTextContent('Keine Kinder angegeben');
    await expect.element(details).not.toHaveTextContent('Unbenannt');
    expect(fetch).not.toHaveBeenCalled();
    expect(unloadPrevented()).toBe(false);
  });

  beforeEach(() => {
    vi.mocked(beforeNavigate).mockClear();
    vi.useFakeTimers({
      toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    });
    vi.setSystemTime(new Date('2026-11-16T00:00:00Z'));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(saved('slot-a')));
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
      else await expect.element(checkbox).toBeChecked();
      expect(fetch).not.toHaveBeenCalled();

      // Act
      await vi.advanceTimersByTimeAsync(debounce_ms);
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
      if (state !== 'queued') await vi.advanceTimersByTimeAsync(debounce_ms);
      const navigation = internalExit();
      const navigate = vi.mocked(beforeNavigate).mock.calls.at(-1)![0];

      // Act
      navigate(navigation);

      // Assert
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(confirm).toHaveBeenCalledWith(
        expect.stringContaining('Nicht gespeicherte Zuweisungsänderungen können verloren gehen.'),
      );
      expect(navigation.cancel).toHaveBeenCalledOnce();
      await expect.element(checkbox).toBeChecked();
      expect(unloadPrevented()).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(state === 'queued' ? 0 : 1);

      // Act
      if (state === 'queued') await vi.advanceTimersByTimeAsync(debounce_ms);
      else if (state === 'failed')
        await page.getByRole('button', { name: 'Erneut versuchen' }).click();
      else complete(saved('slot-a'));

      // Assert
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      await expect.element(checkbox).toBeChecked();
      expect(unloadPrevented()).toBe(false);
      expect(fetch).toHaveBeenCalledTimes(state === 'failed' ? 2 : 1);
    },
  );

  it.each(['queued', 'failed', 'running'] as const)(
    'AssignmentPage_ApproveInternalExitWith%sSave_Expect_UnmountDiscardsQueuedWorkNotRunningWrite',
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
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
      const instance = render(AssignmentPage, { data: structuredClone(requestData) });
      const checkbox = page.getByTestId('booking-checkbox').nth(0);
      await expect.element(checkbox).toBeInTheDocument();
      await checkbox.click();
      if (state !== 'queued') await vi.advanceTimersByTimeAsync(debounce_ms);
      if (state === 'running') await page.getByTestId('booking-checkbox').nth(1).click();
      const navigation = internalExit();
      const navigate = vi.mocked(beforeNavigate).mock.calls.at(-1)![0];

      // Act
      navigate(navigation);

      // Assert
      expect(confirm).toHaveBeenCalledOnce();
      expect(confirm).toHaveBeenCalledWith(
        expect.stringContaining(
          'Ausstehende Speichervorgänge können noch beginnen oder abgeschlossen werden, bevor der Seitenwechsel abgeschlossen ist.',
        ),
      );
      expect(navigation.cancel).not.toHaveBeenCalled();
      expect(unloadPrevented()).toBe(true);
      expect(fetch).toHaveBeenCalledTimes(state === 'queued' ? 0 : 1);

      // Act
      await instance.unmount();
      if (state === 'running') complete(saved('slot-a'));
      await vi.advanceTimersByTimeAsync(debounce_ms);

      // Assert
      expect(unloadPrevented()).toBe(false);
      expect(fetch).toHaveBeenCalledTimes(state === 'queued' ? 0 : 1);
      expect(vi.getTimerCount()).toBe(0);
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
    const destinationLoadDelay_ms = debounce_ms + 1;
    await vi.advanceTimersByTimeAsync(destinationLoadDelay_ms);

    // Assert
    expect(fetch).toHaveBeenCalledOnce();
    expect((vi.mocked(fetch).mock.calls[0][1]?.body as FormData).get('timeSlotId')).toBe('slot-a');
    await expect.element(page.getByTestId('autosave-loading')).toBeVisible();
    expect(unloadPrevented()).toBe(true);

    // Act
    complete(saved('slot-a'));

    // Assert
    await expect.element(page.getByTestId('autosave-success')).toBeVisible();
    await expect.element(checkbox).toBeChecked();
    expect(unloadPrevented()).toBe(false);

    // Act
    await instance.unmount();
    await vi.advanceTimersByTimeAsync(debounce_ms);

    // Assert
    expect(fetch).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    expect(unloadPrevented()).toBe(false);
    expect(confirm).toHaveBeenCalledExactlyOnceWith(
      'Nicht gespeicherte Zuweisungsänderungen können verloren gehen. Möchtest du diese Seite verlassen? Ausstehende Speichervorgänge können noch beginnen oder abgeschlossen werden, bevor der Seitenwechsel abgeschlossen ist.',
    );
  });

  it('AssignmentPage_CleanInternalExit_Expect_NoConfirmationOrCancellation', async () => {
    // Arrange
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(AssignmentPage, { data: structuredClone(requestData) });
    await expect.element(page.getByTestId('booking-checkbox').nth(0)).toBeInTheDocument();
    await expect.element(page.getByTestId('deadline-summary')).not.toBeInTheDocument();
    await expect.element(page.getByTestId('deadline-banner')).not.toBeInTheDocument();
    const navigation = internalExit();
    const navigate = vi.mocked(beforeNavigate).mock.calls.at(-1)![0];

    // Act
    navigate(navigation);

    // Assert
    expect(confirm).not.toHaveBeenCalled();
    expect(navigation.cancel).not.toHaveBeenCalled();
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
      await expect.element(checkbox).toBeChecked();
      expect(unloadPrevented()).toBe(true);
      expect(fetch).not.toHaveBeenCalled();

      // Act
      await vi.advanceTimersByTimeAsync(debounce_ms);

      // Assert
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      expect(unloadPrevented()).toBe(false);
      expect(fetch).toHaveBeenCalledOnce();
    },
  );

  it('AssignmentPage_CheckboxEdit_Expect_TwoSecondActionSaveLoadingSuccessAndUnload', async () => {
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
    await vi.advanceTimersByTimeAsync(1999);

    // Assert
    await expect.element(checkbox).toBeChecked();
    expect(fetch).not.toHaveBeenCalled();
    expect(unloadPrevented()).toBe(true);

    // Act
    await vi.advanceTimersByTimeAsync(1);

    // Assert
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
    resolve(saved('slot-a'));

    // Assert
    await expect.element(page.getByTestId('autosave-success')).toBeVisible();
    expect(unloadPrevented()).toBe(false);

    // Act
    await vi.advanceTimersByTimeAsync(2000);

    // Assert
    await expect.element(page.getByTestId('autosave-success')).not.toBeInTheDocument();
  });

  it('AssignmentPage_CancelConfirmedChange_Expect_CheckboxAndSentStatusUntouched', async () => {
    // Arrange
    const data = confirmedData();
    render(AssignmentPage, { data });
    const checkbox = page.getByTestId('booking-checkbox').nth(0);
    await expect.element(checkbox).toBeChecked();

    // Act
    await checkbox.click();
    await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
    await vi.advanceTimersByTimeAsync(2000);

    // Assert
    await expect.element(checkbox).toBeChecked();
    expect(data.bookings[0].confirmation?.confirmation_sent).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
    expect(unloadPrevented()).toBe(false);

    // Act
    await checkbox.click();

    // Assert
    await expect.element(page.getByRole('dialog')).toHaveTextContent('Alex Family');
    await expect.element(page.getByRole('dialog')).toHaveTextContent('alex@example.com');
    await expect
      .element(page.getByRole('dialog'))
      .toHaveTextContent('Wenn die Änderung erfolgreich gespeichert wird');
    await expect
      .element(page.getByRole('dialog'))
      .toHaveTextContent('Kennzeichen confirmation_sent zurückgesetzt');
  });

  it('AssignmentPage_ApprovedFailureAndRetry_Expect_SentStatusOnlyChangesAfterAcknowledgment', async () => {
    // Arrange
    const data = confirmedData();
    vi.mocked(fetch).mockResolvedValueOnce(failed()).mockResolvedValueOnce(saved(null));
    render(AssignmentPage, { data });
    const checkbox = page.getByTestId('booking-checkbox').nth(0);
    await expect.element(checkbox).toBeChecked();

    // Act
    await checkbox.click();
    await page.getByRole('button', { name: 'Ja, fortfahren' }).click();

    // Assert
    expect(fetch).not.toHaveBeenCalled();
    await expect.element(checkbox).not.toBeChecked();

    // Act
    await vi.advanceTimersByTimeAsync(2000);

    // Assert
    await expect.element(page.getByTestId('autosave-error')).toHaveTextContent(recoveryMessage);
    expect(unloadPrevented()).toBe(true);

    // Act
    await checkbox.click();

    // Assert
    await expect.element(page.getByRole('dialog')).toBeVisible();

    // Act
    await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
    await page.getByRole('button', { name: 'Erneut versuchen' }).click();

    // Assert
    await expect.element(page.getByTestId('autosave-success')).toBeVisible();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect((vi.mocked(fetch).mock.calls[1][1]?.body as FormData).get('timeSlotId')).toBe('');
    expect(unloadPrevented()).toBe(false);
    expect(data.bookings[0].confirmation?.confirmation_sent).toBe(true);

    // Act
    await checkbox.click();

    // Assert
    await expect.element(checkbox).toBeChecked();
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument();
  });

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
    await expect.element(checkbox).toBeChecked();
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
    'AssignmentPage_HeldSaveSucceeds%s_Expect_LatestSelectionAndPendingSurviveOlderAcknowledgment',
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
      render(AssignmentPage, { data: structuredClone(requestData) });
      const first = page.getByTestId('booking-checkbox').nth(0);
      const second = page.getByTestId('booking-checkbox').nth(1);
      await expect.element(first).toBeInTheDocument();

      // Act
      await first.click();
      await vi.advanceTimersByTimeAsync(2000);
      await second.click();
      await vi.advanceTimersByTimeAsync(2000);

      // Assert
      expect(fetch).toHaveBeenCalledTimes(1);
      await expect.element(first).not.toBeChecked();
      await expect.element(second).toBeChecked();
      expect(unloadPrevented()).toBe(true);

      // Act
      finishFirst(succeeds ? saved('slot-a') : failed());

      // Assert
      await expect.poll(() => vi.mocked(fetch).mock.calls.length).toBe(2);
      await expect.element(first).not.toBeChecked();
      await expect.element(second).toBeChecked();
      await expect.element(page.getByTestId('autosave-success')).not.toBeInTheDocument();
      expect(unloadPrevented()).toBe(true);
      expect((vi.mocked(fetch).mock.calls[1][1]?.body as FormData).get('timeSlotId')).toBe(
        'slot-b',
      );

      // Act
      finishSecond(saved('slot-b'));

      // Assert
      await expect.element(page.getByTestId('autosave-success')).toBeVisible();
      expect(unloadPrevented()).toBe(false);
    },
  );

  it('AssignmentPage_RetryWithNewerEdit_Expect_FlushSavesSuccessorWithoutReplacingOptimisticSelection', async () => {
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
    const first = page.getByTestId('booking-checkbox').nth(0);
    const second = page.getByTestId('booking-checkbox').nth(1);
    await expect.element(first).toBeInTheDocument();
    await first.click();
    await vi.advanceTimersByTimeAsync(2000);
    await expect.element(page.getByTestId('autosave-error')).toBeVisible();

    // Act
    await page.getByRole('button', { name: 'Erneut versuchen' }).click();
    await second.click();
    finishRetry(saved('slot-a'));

    // Assert
    await expect.poll(() => vi.mocked(fetch).mock.calls.length).toBe(3);
    await expect.element(second).toBeChecked();
    await expect.element(first).not.toBeChecked();
    await expect.element(page.getByTestId('autosave-success')).not.toBeInTheDocument();
    expect(unloadPrevented()).toBe(true);

    // Act
    finishSuccessor(failed());

    // Assert
    await expect.element(page.getByTestId('autosave-error')).toHaveTextContent(recoveryMessage);
    expect(unloadPrevented()).toBe(true);
    await expect.element(second).toBeChecked();
  });

  it('AssignmentPage_PartialFailure_Expect_RetryOnlyFailedBookingAndRetainSuccess', async () => {
    // Arrange
    const data = structuredClone(requestData);
    data.config!.max_time_slots = 2;
    data.bookings.push({
      ...structuredClone(data.bookings[0]),
      documentId: 'booking-b',
      contact_person: { first_name: 'Robin', last_name: 'Family', email: 'robin@example.com' },
    });
    vi.mocked(fetch)
      .mockResolvedValueOnce(saved('slot-a'))
      .mockResolvedValueOnce(failed())
      .mockResolvedValueOnce(saved('slot-a', 'booking-b'));
    render(AssignmentPage, { data });
    const firstSlot = page.getByTestId('time-slot-cell').nth(0);
    const first = firstSlot.getByTestId('booking-checkbox').nth(0);
    const second = firstSlot.getByTestId('booking-checkbox').nth(1);
    await expect.element(first).toBeInTheDocument();

    // Act
    await first.click();
    await second.click();
    await vi.advanceTimersByTimeAsync(2000);

    // Assert
    await expect.element(page.getByTestId('autosave-error')).toHaveTextContent(recoveryMessage);
    await expect.element(first).toBeChecked();
    await expect.element(second).toBeChecked();
    expect(unloadPrevented()).toBe(true);

    // Act
    await page.getByRole('button', { name: 'Erneut versuchen' }).click();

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
    await vi.advanceTimersByTimeAsync(2000);

    // Assert
    await expect.element(checkboxes.nth(0)).toBeChecked();
    await expect.element(checkboxes.nth(2)).not.toBeChecked();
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
    await vi.advanceTimersByTimeAsync(2000);

    // Assert
    expect(unloadPrevented()).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ['null names', { first_name: null, last_name: null }, 'Unbenannt', 'alex@example.com'],
    ['omitted names', {}, 'Unbenannt', 'alex@example.com'],
    ['first only', { first_name: 'Alex', last_name: null }, 'Alex', 'alex@example.com'],
    ['last only', { last_name: 'Family' }, 'Family', 'alex@example.com'],
    ['full name', { first_name: 'Alex', last_name: 'Family' }, 'Alex Family', 'alex@example.com'],
    [
      'padded name',
      { first_name: ' Alex', last_name: 'Family ' },
      'Alex Family',
      'alex@example.com',
    ],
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
      await vi.advanceTimersByTimeAsync(2000);

      // Assert
      await expect
        .element(page.getByTestId('autosave-error'))
        .toHaveTextContent('Prüfe deine Verbindung und versuche es erneut.');
      await expect.element(checkbox).toBeChecked();
      await expect.element(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
      expect(unloadPrevented()).toBe(true);
    },
  );

  it.each(['bookings', 'config', 'slots', 'all'] as const)(
    'AssignmentPage_LoadFailure%s_Expect_ErrorWithoutFallbackCapacityOrGrid',
    async (failedRead) => {
      // Arrange
      const bookingsFailed = failedRead === 'bookings' || failedRead === 'all';
      const configFailed = failedRead === 'config' || failedRead === 'all';
      const slotsFailed = failedRead === 'slots' || failedRead === 'all';
      const data: PageData = {
        ...requestData,
        bookings: [],
        timeSlots: [],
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
      await expect.element(page.getByTestId('time-slot-grid')).not.toBeInTheDocument();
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

  it('AssignmentPage_AcknowledgedSentMetadata_Expect_NextEditRequiresApprovalAndUnmountedSaveLeaksNoTimer', async () => {
    // Arrange
    let complete!: (response: Response) => void;
    vi.mocked(fetch)
      .mockResolvedValueOnce(saved('slot-a', 'booking-a', true))
      .mockReturnValueOnce(
        new Promise((resolve) => {
          complete = resolve;
        }),
      );
    const instance = render(AssignmentPage, { data: structuredClone(requestData) });
    const checkbox = page.getByTestId('booking-checkbox').nth(0);
    await expect.element(checkbox).toBeInTheDocument();
    await checkbox.click();
    await vi.advanceTimersByTimeAsync(2000);
    await expect.element(page.getByTestId('autosave-success')).toBeVisible();

    // Act
    await checkbox.click();

    // Assert
    await expect.element(page.getByRole('dialog')).toBeVisible();

    // Act
    await page.getByRole('button', { name: 'Ja, fortfahren' }).click();
    await vi.advanceTimersByTimeAsync(2000);
    await instance.unmount();
    complete(saved(null));
    await vi.advanceTimersByTimeAsync(0);

    // Assert
    expect(unloadPrevented()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });
});

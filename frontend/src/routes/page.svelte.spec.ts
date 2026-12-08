import { cdp, page } from 'vitest/browser';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Page from './+page.svelte';
import { SvelteDate } from 'svelte/reactivity';
import { bookingStore, uiStore, optionsStore, validationStore, derivedStores } from '$lib/stores';
import { sendRequest } from '$lib/api/client';
import type { Booking } from '$lib/types/booking';

const pageData = {
  publicConfig: { externalApiBaseUrl: 'https://api.example.test', externalApiToken: '' },
};
const config = {
  id: '1',
  documentId: 'config-1',
  time_zone: 'Europe/Berlin',
  show_search_for_time_slots: false,
  max_time_slots: 3,
  route_planning_deadline: '2099-12-01T00:00:00.000Z',
  final_deadline: '2099-12-05T00:00:00.000Z',
  introduction_text: [],
  privacy_policy_link: null,
  legal_notice_link: null,
};
const registrationStart = '2099-11-15T12:00:00.250Z';
const timeSlots = [
  {
    id: 1,
    documentId: 'slot-1',
    start: '2099-12-05T17:00:00Z',
    end: '2099-12-05T18:00:00Z',
    available_reservations: 2,
  },
  {
    id: 2,
    documentId: 'slot-2',
    start: '2099-12-06T19:00:00Z',
    end: '2099-12-06T20:00:00Z',
    available_reservations: 2,
  },
  {
    id: 3,
    documentId: 'slot-3',
    start: '2099-12-07T17:00:00Z',
    end: '2099-12-07T18:00:00Z',
    available_reservations: 2,
  },
];
const serverErrorStatus = { code: 500, text: 'Server Error' };
const legalNoticeUrl = 'https://kjg-bad-abbach.de/impressum/';
const privacyPolicyUrl = 'https://kjg-bad-abbach.de/datenschutz/';

// Mock the API client
vi.mock('$lib/api/client', () => ({
  sendRequest: vi.fn(),
}));

// Mock the unsaved changes utility
vi.mock('$lib/utils/unsavedChanges', () => ({
  registerCheckUnsavedChanges: vi.fn(),
}));

describe('/+page.svelte', () => {
  let originalUrl: string;

  beforeEach(() => {
    originalUrl = window.location.href;
    vi.mocked(sendRequest).mockReset().mockResolvedValue({ data: config });
    bookingStore.reset();
    uiStore.reset();
    optionsStore.reset();
    validationStore.clearAll();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.history.replaceState(window.history.state, '', originalUrl);
  });

  function savedBooking(
    slots: typeof timeSlots,
    children: Booking['children'],
  ): Omit<Booking, 'documentId' | 'time_slots'> & {
    documentId: string;
    time_slots: typeof timeSlots;
  } {
    return {
      ...bookingStore.booking,
      documentId: 'saved-booking',
      contact_person: {
        first_name: 'Alex',
        last_name: 'Example',
        email: 'alex@example.com',
        phone_number: '+49 123 456789',
      },
      location: {
        street: 'Main Street',
        house_number: '1',
        zip_code: '93077',
        place: 'Bad Abbach',
      },
      present_location: 'Behind the garage',
      time_slots: slots,
      children,
    };
  }

  function arrangeResume(
    booking: ReturnType<typeof savedBooking>,
    resumeConfig: typeof config & { registration_start?: string },
  ): void {
    vi.mocked(sendRequest).mockImplementation(async ({ url, method = 'GET' }) => {
      if (method === 'GET') {
        switch (url) {
          case '/api/config?populate=*':
            return { data: resumeConfig };
          case `/api/bookings/${booking.documentId}?populate=*`:
            return { data: booking };
          case '/api/time-slots':
            return { data: timeSlots };
        }
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    });
    const resumeUrl = new URL(originalUrl);
    resumeUrl.searchParams.set('id', booking.documentId);
    window.history.replaceState(window.history.state, '', resumeUrl);
  }

  async function expectDeadlineBanners(expired: boolean): Promise<void> {
    for (const testId of ['qa-deadline-route-planning', 'qa-deadline-final']) {
      const deadline = page.getByTestId(testId);
      await expect.element(deadline).toBeVisible();
      if (expired) {
        await expect.element(deadline).toHaveClass(/line-through/);
      } else {
        await expect.element(deadline).not.toHaveClass(/line-through/);
      }
    }
  }

  async function expectErrorDetails(code: string): Promise<void> {
    const modal = page.getByTestId('qa-error-modal');
    await expect.element(modal.getByText('500 (Server Error)')).toBeVisible();
    await expect.element(modal.getByRole('code')).toHaveTextContent(code);
  }

  it.each([
    { browserZone: 'Europe/Berlin', mailZone: 'Europe/Berlin', notice: false },
    { browserZone: 'Europe/Paris', mailZone: 'Europe/Berlin', notice: true },
    { browserZone: 'Asia/Tokyo', mailZone: 'Europe/Berlin', notice: true },
    { browserZone: '', mailZone: 'Europe/Berlin', notice: false },
    { browserZone: 'Asia/Tokyo', mailZone: null, notice: false },
  ])(
    'ZoneNotice_WaitsForConfig_Browser$browserZone_Mail$mailZone_Expect_NonBlocking$notice',
    async ({ browserZone, mailZone, notice }) => {
      // Arrange
      let releaseConfig!: () => void;
      const configReady = new Promise<void>((resolve) => {
        releaseConfig = resolve;
      });
      const configuredResponse = vi.mocked(sendRequest).getMockImplementation()!;
      vi.mocked(sendRequest).mockImplementationOnce(async (request) => {
        await configReady;
        return configuredResponse(request);
      });
      const options = Intl.DateTimeFormat().resolvedOptions();
      const detectBrowserZone = vi
        .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
        .mockReturnValue({ ...options, timeZone: browserZone });

      // Act
      render(Page, { data: pageData });
      const zoneNotice = page.getByTestId('time-zone-notice');

      // Assert
      try {
        await expect.poll(() => detectBrowserZone.mock.calls.length).toBeGreaterThan(0);
        expect(optionsStore.time_zone).toBeNull();
        await expect.element(zoneNotice).not.toBeInTheDocument();
      } finally {
        releaseConfig();
      }

      // Act
      await expect.element(page.getByTestId('qa-contact-form')).toBeVisible();
      optionsStore.update({ time_zone: mailZone });

      // Assert
      if (notice) {
        await expect.element(zoneNotice).toHaveTextContent(browserZone);
        await expect.element(zoneNotice).toHaveTextContent(mailZone!);
      } else {
        await expect.element(zoneNotice).not.toBeInTheDocument();
      }
      await page.getByTestId('qa-contact-first-name').fill('Alex');
      await expect.element(page.getByTestId('qa-contact-first-name')).toHaveValue('Alex');
      await expect.element(page.getByTestId('qa-contact-submit')).toBeEnabled();
      expect(sendRequest).toHaveBeenCalledExactlyOnceWith({ url: '/api/config?populate=*' });
    },
  );

  it.each([
    ['Europe/Berlin', false],
    ['Europe/Paris', true],
    ['Asia/Tokyo', true],
  ] as const)(
    'ZoneNotice_BerlinBrowserConfiguredBerlinParisTokyo_Expect_IdentityBasedNoticeAndLocalDeadline(%s)',
    async (mailZone, notice) => {
      // Arrange
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      const initialTime_ms = Date.parse('2030-11-01T12:00:00Z');
      vi.setSystemTime(initialTime_ms);
      const deadline = new SvelteDate('2030-12-01T22:00:00Z');
      // Native Date formatting must use Berlin too, not just zone detection.
      await cdp().send('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Berlin' });
      try {
        render(Page, { data: pageData });
        await expect.element(page.getByTestId('qa-contact-form')).toBeVisible();

        // Act
        optionsStore.update({
          time_zone: mailZone,
          route_planning_deadline: deadline,
          final_deadline: deadline,
        });

        // Assert
        expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('Europe/Berlin');
        expect(deadline.getHours()).toBe(23);
        expect(deadline.getTimezoneOffset()).toBe(-60);
        expect(Date.now()).toBeLessThan(deadline.getTime());
        const zoneNotice = page.getByTestId('time-zone-notice');
        if (notice) {
          await expect.element(zoneNotice).toHaveTextContent('Europe/Berlin');
          await expect.element(zoneNotice).toHaveTextContent(mailZone);
        } else {
          await expect.element(zoneNotice).not.toBeInTheDocument();
        }
        for (const testId of ['qa-deadline-route-planning', 'qa-deadline-final']) {
          await expect.element(page.getByTestId(testId)).toHaveTextContent('23:00 Uhr');
          await expect.element(page.getByTestId(testId)).not.toHaveClass(/line-through/);
        }
        await page.getByTestId('qa-contact-first-name').fill('Alex');
        await expect.element(page.getByTestId('qa-contact-first-name')).toHaveValue('Alex');
        await expect
          .element(page.getByTestId('qa-contact-first-name'))
          .not.toHaveAttribute('readonly');
        await expect.element(page.getByTestId('qa-contact-submit')).toBeEnabled();
        expect(sendRequest).toHaveBeenCalledExactlyOnceWith({ url: '/api/config?populate=*' });
      } finally {
        await cdp().send('Emulation.setTimezoneOverride', { timezoneId: '' });
      }
    },
  );

  it('should render main heading', async () => {
    render(Page, { data: pageData });

    const heading = page.getByRole('heading', { level: 1 });
    await expect.element(heading).toBeInTheDocument();
    await expect.element(heading).toHaveTextContent('KjG Nikolaus Buchung');
  });

  it('should render app description', async () => {
    render(Page, { data: pageData });

    await expect
      .element(page.getByText(/Buche deinen persönlichen Nikolausbesuch/))
      .toBeInTheDocument();
  });

  it('Initialization_PendingConfigWithoutIntro_Expect_LoadingThenContactForm', async () => {
    // Arrange
    const configReady = Promise.withResolvers<void>();
    const configUrl = '/api/config?populate=*';
    const configuredResponse = vi.mocked(sendRequest).getMockImplementation()!;
    vi.mocked(sendRequest).mockImplementation(async (request) => {
      if (request.url === configUrl) await configReady.promise;
      return configuredResponse(request);
    });

    // Act
    render(Page, { data: pageData });

    // Assert
    try {
      await expect.element(page.getByTestId('qa-loading')).toBeVisible();
      expect(sendRequest).toHaveBeenCalledWith({ url: configUrl });
      await expect.element(page.getByTestId('qa-intro-start')).not.toBeInTheDocument();
      await expect.element(page.getByTestId('qa-contact-form')).not.toBeInTheDocument();
      await expect
        .element(page.getByText(/Neue Anmeldungen sind geschlossen/))
        .not.toBeInTheDocument();
    } finally {
      configReady.resolve();
    }

    await expect.element(page.getByTestId('qa-loading')).not.toBeInTheDocument();
    await expect.element(page.getByTestId('qa-view-intro')).not.toBeInTheDocument();
    const root = page.getByTestId('qa-booking-root');
    await expect.element(root.getByRole('heading', { level: 1 })).toBeVisible();
    await expect.element(root.getByTestId('qa-view-steps')).toBeVisible();
    await expect.element(root.getByTestId('qa-contact-form')).toBeVisible();
    await expect.element(page.getByTestId('qa-error-modal')).not.toBeInTheDocument();
    await expectDeadlineBanners(false);
  });

  it('StepNavigation_AfterIntroStart_Expect_FutureStepsBlocked', async () => {
    // Arrange
    vi.mocked(sendRequest).mockResolvedValueOnce({
      data: {
        ...config,
        introduction_text: [
          { type: 'paragraph', children: [{ type: 'text', text: 'Book a Nikolaus visit.' }] },
        ],
      },
    });
    render(Page, { data: pageData });
    await expect.element(page.getByTestId('qa-view-intro')).toBeVisible();
    await expectDeadlineBanners(false);

    // Act
    await page.getByTestId('qa-intro-start').click();
    await expect.element(page.getByTestId('qa-contact-form')).toBeVisible();
    await page.getByTestId('qa-step-address').click();

    // Assert
    for (const step of ['address', 'time-slot', 'children', 'summary']) {
      await expect.element(page.getByTestId(`qa-step-${step}`).getByRole('button')).toBeDisabled();
    }
    await expect.element(page.getByTestId('qa-contact-form')).toBeVisible();
    await expect.element(page.getByTestId('qa-address-form')).not.toBeInTheDocument();
  });

  it.each([
    { date: '2099-11-30T12:00:00Z', expired: false },
    { date: '2099-12-10T12:00:00Z', expired: true },
  ])(
    'Deadlines_ResumedBooking_Expect_MatchingEditabilityForExpired=$expired',
    async ({ date, expired }) => {
      // Arrange
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(date));
      arrangeResume(
        savedBooking(timeSlots.slice(0, 1), [
          {
            name: 'Mila',
            identification_trait: 'Blue scarf',
            speech: '',
          },
        ]),
        config,
      );
      render(Page, { data: pageData });
      await expect.element(page.getByTestId('qa-step-address').getByRole('button')).toBeEnabled();

      // Act
      await page.getByTestId('qa-step-address').click();

      // Assert
      await expectDeadlineBanners(expired);
      const street = page.getByTestId('qa-address-street');
      const saveAddress = page.getByTestId('qa-address-submit');
      await expect.element(street).toBeVisible();
      if (expired) {
        await expect.element(street).toHaveAttribute('readonly');
        await expect.element(saveAddress).not.toBeInTheDocument();
      } else {
        await expect.element(street).not.toHaveAttribute('readonly');
        await expect.element(street).toBeEnabled();
        await expect.element(saveAddress).toBeEnabled();
      }

      // Act
      await page.getByTestId('qa-step-children').click();

      // Assert
      for (const field of ['qa-child-name-0', 'qa-additional-notes']) {
        const input = page.getByTestId(field);
        await expect.element(input).toBeVisible();
        if (expired) {
          await expect.element(input).toHaveAttribute('readonly');
        } else {
          await expect.element(input).not.toHaveAttribute('readonly');
          await expect.element(input).toBeEnabled();
        }
      }
      const saveChildren = page.getByTestId('qa-children-submit');
      if (expired) {
        await expect.element(saveChildren).not.toBeInTheDocument();
      } else {
        await expect.element(saveChildren).toBeEnabled();
      }
    },
  );

  it('should render deadline banner', async () => {
    render(Page, { data: pageData });

    // Deadline banner should always be visible with both deadlines
    await expect.element(page.getByText(/Adresse und Zeitslots:/)).toBeInTheDocument();
    await expect.element(page.getByText(/Finale Deadline:/)).toBeInTheDocument();
  });

  it.each(['route_planning_deadline', 'final_deadline'] as const)(
    'Deadlines_ResumedBookingWithUnset%s_Expect_ReadOnlyFormsAndBlankDatesExplained',
    async (deadline) => {
      // Arrange
      arrangeResume(savedBooking([timeSlots[0]], []), config);
      render(Page, { data: pageData });
      await expect.element(page.getByTestId('qa-time-slot-form')).toBeVisible();

      // Act
      optionsStore.update({ [deadline]: null });

      // Assert
      for (const [step, form, fields, submit] of [
        [0, 'qa-contact-form', ['qa-contact-first-name'], 'qa-contact-submit'],
        [
          1,
          'qa-address-form',
          ['qa-address-street', 'qa-address-present-location'],
          'qa-address-submit',
        ],
        [2, 'qa-time-slot-form', [], 'qa-time-slot-submit'],
        [3, 'qa-children-form', ['qa-additional-notes'], 'qa-children-submit'],
      ] as const) {
        uiStore.setStep(step);
        await expect.element(page.getByTestId(form)).toBeInTheDocument();
        for (const field of fields) {
          await expect.element(page.getByTestId(field)).toHaveAttribute('readonly');
        }
        await expect.element(page.getByTestId(submit)).not.toBeInTheDocument();
      }
      uiStore.setStep(4);
      await expect
        .element(
          page.getByTestId(
            deadline === 'route_planning_deadline'
              ? 'qa-summary-route-missing'
              : 'qa-summary-details-missing',
          ),
        )
        .toHaveTextContent('noch nicht festgelegt');
      await expect
        .element(page.getByTestId('qa-booking-root'))
        .not.toHaveTextContent(/1970|Invalid Date/);
      expect(derivedStores.canEditRoutePlanning).toBe(false);
      expect(derivedStores.canEditAnything).toBe(false);
    },
  );

  it.each([0, 1, 2, 3, 4])(
    'Summaries_CurrentStep%s_Expect_AllPopulatedNoncurrentSections',
    async (step) => {
      // Arrange
      render(Page, { data: pageData });
      await expect.element(page.getByTestId('qa-contact-form')).toBeVisible();
      uiStore.steps.forEach((_, index) => uiStore.updateStep(index, { anyFilled: true }));

      // Act
      uiStore.setStep(step);

      // Assert
      const headings = [
        'Kontaktinformationen',
        'Adresse und Ort für Geschenke',
        'Ausgewählte Zeitslots',
        'Kinder',
      ];
      for (const [index, name] of headings.entries()) {
        const heading = page.getByRole('heading', { level: 3, name, exact: true });
        if (step === index) {
          await expect.element(heading).not.toBeInTheDocument();
        } else {
          await expect.element(heading).toBeVisible();
        }
      }
      await expect.element(page.getByTestId('qa-view-steps')).toBeVisible();
    },
  );

  it('Summaries_FinalEmptyBooking_Expect_AllSectionsWithMissingWarnings', async () => {
    // Arrange
    render(Page, { data: pageData });
    await expect.element(page.getByTestId('qa-contact-form')).toBeVisible();

    // Act
    uiStore.setStep(4);

    // Assert
    await expect.element(page.getByRole('heading', { level: 3 }).nth(3)).toBeVisible();
    expect(page.getByRole('heading', { level: 3 }).elements()).toHaveLength(4);
    await expect.element(page.getByText(/Angabe fehlt/).first()).toBeVisible();
  });

  it('SlotSummary_UnsavedSelection_Expect_CurrentInventoryLabelsInsteadOfSavedSlots', async () => {
    // Arrange
    render(Page, { data: pageData });
    await expect.element(page.getByTestId('qa-contact-form')).toBeVisible();
    const savedSlot = {
      id: 'saved',
      documentId: 'saved-document',
      start: '2099-12-01T17:00:00Z',
      end: '2099-12-01T18:00:00Z',
      label: 'Saved slot',
    };
    const currentSlot = {
      ...savedSlot,
      id: 'current',
      documentId: 'current-document',
      label: 'Current slot',
    };
    bookingStore.updateFromDatabase({ time_slots: [savedSlot] });
    bookingStore.setAvailableTimeSlots([savedSlot, currentSlot]);
    uiStore.setStep(4);

    // Act
    bookingStore.setSelectedTimeSlotIds([currentSlot.documentId]);

    // Assert
    await expect.element(page.getByText('Current slot', { exact: true })).toBeVisible();
    await expect.element(page.getByText('Saved slot', { exact: true })).not.toBeInTheDocument();
  });

  it('TimeSlotSelection_RemoveAndSave_Expect_SelectionAndBelowLimitWarningOnReturn', async () => {
    // Arrange
    const [existingSlot, addedSlot] = timeSlots;
    const booking = savedBooking([existingSlot], []);
    arrangeResume(booking, config);
    render(Page, { data: pageData });
    await expect.element(page.getByTestId('qa-time-slot-form')).toBeVisible();
    const existingSelection = page.getByTestId(`qa-selected-time-slot-${existingSlot.documentId}`);
    const addedSelection = page.getByTestId(`qa-selected-time-slot-${addedSlot.documentId}`);
    await expect.element(existingSelection).toBeVisible();

    // Act
    await page.getByTestId(`qa-time-slot-${addedSlot.documentId}`).getByRole('checkbox').click();
    await expect.element(addedSelection).toBeVisible();
    await existingSelection.getByRole('button', { name: 'Zeitslot entfernen' }).click();

    // Assert
    await expect.element(existingSelection).not.toBeInTheDocument();

    // Act
    const resumeRequest = vi.mocked(sendRequest).getMockImplementation()!;
    vi.mocked(sendRequest).mockImplementation(async (request) => {
      if (request.method === 'PUT' && request.url === `/api/bookings/${booking.documentId}`) {
        booking.time_slots = [addedSlot];
        return { data: booking };
      }
      return resumeRequest(request);
    });
    await page.getByTestId('qa-time-slot-submit').click();
    await expect.element(page.getByTestId('qa-children-form')).toBeVisible();
    await page.getByTestId('qa-step-time-slot').click();

    // Assert
    expect(sendRequest).toHaveBeenCalledWith({
      url: `/api/bookings/${booking.documentId}`,
      method: 'PUT',
      body: { data: { time_slots: [addedSlot.documentId] } },
    });
    await expect
      .element(page.getByTestId('qa-time-slot-form'))
      .toHaveTextContent('Bitte wähle mindestens 3 Zeitslots');
    await expect.element(addedSelection).toBeVisible();
    await expect.element(existingSelection).not.toBeInTheDocument();
  });

  it('TimeSlotSearch_DisabledInConfig_Expect_HiddenSearchWithAvailableSlots', async () => {
    // Arrange
    arrangeResume(savedBooking([timeSlots[0]], []), config);

    // Act
    render(Page, { data: pageData });

    // Assert
    await expect.element(page.getByTestId('qa-time-slot-form')).toBeVisible();
    await expect.element(page.getByTestId('qa-time-slot-slot-1')).toBeVisible();
    await expect.element(page.getByTestId('qa-time-slot-search')).not.toBeInTheDocument();
  });

  it('TimeSlotSearch_AddressRoundTrip_Expect_QueryAndFilteredRowsRetained', async () => {
    // Arrange
    arrangeResume(savedBooking([timeSlots[0]], []), {
      ...config,
      show_search_for_time_slots: true,
    });
    render(Page, { data: pageData });
    await expect.element(page.getByTestId('qa-time-slot-form')).toBeVisible();
    const matchingSlot = page.getByTestId('qa-time-slot-slot-1');
    const otherSlot = page.getByTestId('qa-time-slot-slot-2');
    await expect.element(matchingSlot).toBeVisible();
    await expect.element(otherSlot).toBeVisible();
    const searchQuery = matchingSlot.element().textContent!.trim();

    // Act
    await page.getByTestId('qa-time-slot-search').fill(searchQuery);

    // Assert
    await expect.element(matchingSlot).toBeVisible();
    await expect.element(otherSlot).not.toBeInTheDocument();

    // Act
    await page.getByTestId('qa-step-address').click();
    await expect.element(page.getByTestId('qa-address-form')).toBeVisible();
    await expect.element(page.getByTestId('qa-time-slot-form')).not.toBeInTheDocument();
    await page.getByTestId('qa-step-time-slot').click();

    // Assert
    await expect.element(page.getByTestId('qa-time-slot-search')).toHaveValue(searchQuery);
    await expect.element(matchingSlot).toBeVisible();
    await expect.element(otherSlot).not.toBeInTheDocument();
    await expect.element(matchingSlot.getByRole('checkbox')).toBeChecked();
    expect(bookingStore.selectedTimeSlotIds).toEqual(['slot-1']);
    expect(
      bookingStore.bookingLoadedFromDatabase.time_slots.map((slot) => slot.documentId),
    ).toEqual(['slot-1']);
    expect(bookingStore.hasChanges()).toBe(false);
  });

  it('Summary_CompleteRouteWithMissingChildDetails_Expect_BothBanners', async () => {
    // Arrange
    arrangeResume(
      savedBooking(timeSlots, [
        {
          name: 'Mila',
          identification_trait: 'Blue scarf',
          speech: '',
        },
      ]),
      config,
    );
    render(Page, { data: pageData });
    await expect.element(page.getByTestId('qa-children-form')).toBeVisible();

    // Act
    await page.getByTestId('qa-step-summary').click();

    // Assert
    await expect.element(page.getByTestId('qa-summary-route-complete')).toBeVisible();
    await expect.element(page.getByTestId('qa-summary-details-missing')).toBeVisible();
  });

  it.each([
    ['Kontaktinformationen', 'qa-contact-form'],
    ['Adresse und Ort für Geschenke', 'qa-address-form'],
    ['Ausgewählte Zeitslots', 'qa-time-slot-form'],
    ['Kinder', 'qa-children-form'],
  ])('SummaryEdit_%s_Expect_MatchingForm', async (title, form) => {
    // Arrange
    render(Page, { data: pageData });
    await expect.element(page.getByTestId('qa-contact-form')).toBeVisible();
    uiStore.setCanJumpToAnyStep(true);
    uiStore.setStep(4);
    vi.mocked(sendRequest).mockResolvedValue({ data: [] });

    // Act
    await page.getByRole('heading', { level: 3, name: title }).getByTitle('Bearbeiten').click();

    // Assert
    await expect.element(page.getByTestId(form)).toBeVisible();
  });

  it('SummaryEdit_DirtyBooking_Expect_CancelRetainsAndAcceptanceDiscardsWithoutSaving', async () => {
    // Arrange
    render(Page, { data: pageData });
    await expect.element(page.getByTestId('qa-contact-form')).toBeVisible();
    bookingStore.updateFromDatabase({ present_location: 'Saved gift location' });
    bookingStore.updateField('present_location', 'Unsaved gift location');
    uiStore.setCanJumpToAnyStep(true);
    uiStore.setStep(4);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    vi.mocked(sendRequest).mockClear().mockResolvedValue({ data: [] });
    const editContact = page
      .getByRole('heading', { level: 3, name: 'Kontaktinformationen' })
      .getByTitle('Bearbeiten');

    // Act
    await editContact.click();

    // Assert
    expect(confirm).toHaveBeenCalledOnce();
    expect(uiStore.step).toBe(4);
    expect(bookingStore.booking.present_location).toBe('Unsaved gift location');
    expect(sendRequest).not.toHaveBeenCalled();

    // Act
    confirm.mockReturnValue(true);
    await editContact.click();

    // Assert
    await expect.element(page.getByTestId('qa-contact-form')).toBeVisible();
    expect(bookingStore.booking.present_location).toBe('Saved gift location');
    expect(sendRequest).toHaveBeenCalledExactlyOnceWith({ url: '/api/time-slots' });
  });

  it.each([
    [null, null],
    ['/legal', null],
    [null, '/privacy'],
    [legalNoticeUrl, privacyPolicyUrl],
  ] as const)('Footer_Links%s%s_Expect_OnlyConfiguredLinksAndSeparator', async (legal, privacy) => {
    // Arrange
    vi.mocked(sendRequest).mockResolvedValueOnce({
      data: { ...config, legal_notice_link: legal, privacy_policy_link: privacy },
    });

    // Act
    render(Page, { data: pageData });

    // Assert
    await expect.element(page.getByTestId('qa-contact-form')).toBeVisible();
    const footer = page.getByRole('contentinfo');
    await expect.element(footer).toHaveTextContent(`© ${new Date().getFullYear()} KjG Bad Abbach`);
    await expect
      .element(footer)
      .toHaveTextContent('Alle Daten werden nach der Aktion vollständig gelöscht.');
    for (const [name, href] of [
      ['Impressum', legal],
      ['Datenschutz', privacy],
    ] as const) {
      const link = footer.getByRole('link', { name, exact: true });
      if (href) {
        await expect.element(link).toHaveAttribute('href', href);
      } else {
        await expect.element(link).not.toBeInTheDocument();
      }
    }
    if (legal && privacy) {
      await expect.element(footer.getByText('·', { exact: true })).toBeVisible();
    } else {
      await expect.element(footer.getByText('·', { exact: true })).not.toBeInTheDocument();
    }
  });

  it.each([
    { link: ' ', email: '\t', subject: 'Ignored', pageHref: null, emailHref: null },
    {
      link: ' https://example.org/contact ',
      email: null,
      subject: null,
      pageHref: 'https://example.org/contact',
      emailHref: null,
    },
    {
      link: null,
      email: ' team@example.org ',
      subject: ' ',
      pageHref: null,
      emailHref: 'mailto:team@example.org',
    },
    {
      link: 'https://example.org/contact',
      email: 'team+booking@example.org',
      subject: ' Nikolaus & Fragen ',
      pageHref: 'https://example.org/contact',
      emailHref: 'mailto:team+booking@example.org?subject=Nikolaus%20%26%20Fragen',
    },
    {
      link: 'file:///contact',
      email: 'team@example.org?subject=wrong',
      subject: null,
      pageHref: null,
      emailHref: null,
    },
  ])(
    'Footer_OrganizerContact($link, $email)_Expect_OnlyUsableLinksEvenWhenRegistrationClosed',
    async ({ link, email, subject, pageHref, emailHref }) => {
      // Arrange
      vi.mocked(sendRequest).mockResolvedValueOnce({
        data: {
          ...config,
          route_planning_deadline: '2000-01-01T00:00:00Z',
          organizer_contact_link: link,
          organizer_contact_email: email,
          organizer_contact_subject: subject,
        },
      });

      // Act
      render(Page, { data: pageData });

      // Assert
      await expect.element(page.getByText(/Neue Anmeldungen sind geschlossen/)).toBeVisible();
      const footer = page.getByRole('contentinfo');
      for (const [name, href] of [
        ['Kontaktseite', pageHref],
        ['E-Mail schreiben', emailHref],
      ] as const) {
        const contactLink = footer.getByRole('link', { name, exact: true });
        if (href) {
          await expect.element(contactLink).toHaveAttribute('href', href);
        } else {
          await expect.element(contactLink).not.toBeInTheDocument();
        }
      }
      const label = footer.getByText('Kontakt zum Orga-Team:', { exact: true });
      const separator = footer.getByText('·', { exact: true });
      if (pageHref || emailHref) await expect.element(label).toBeVisible();
      else await expect.element(label).not.toBeInTheDocument();
      if (pageHref && emailHref) await expect.element(separator).toBeVisible();
      else await expect.element(separator).not.toBeInTheDocument();
    },
  );

  it('Initialization_FailureThenRetry_Expect_ConfigReloadedAndFormRestored', async () => {
    // Arrange
    vi.mocked(sendRequest).mockRejectedValueOnce({ message: 'Configuration unavailable' });
    render(Page, { data: pageData });
    await expect.element(page.getByTestId('qa-error-retry')).toBeVisible();

    // Act
    await page.getByTestId('qa-error-retry').click();

    // Assert
    expect(sendRequest).toHaveBeenCalledTimes(2);
    await expect.element(page.getByTestId('qa-error-modal')).not.toBeInTheDocument();
    await expect.element(page.getByTestId('qa-contact-form')).toBeVisible();
  });

  it('ErrorDismissal_Callback_Expect_RecoveryCallbackPreserved', async () => {
    // Arrange
    render(Page, { data: pageData });
    await expect.element(page.getByTestId('qa-contact-form')).toBeVisible();
    const recover = vi.fn();
    uiStore.setError({ message: 'Recoverable error' }, false, recover);

    // Act
    await page.getByTestId('qa-error-dismiss').click();

    // Assert
    expect(recover).toHaveBeenCalledExactlyOnceWith();
    await expect.element(page.getByTestId('qa-error-modal')).not.toBeInTheDocument();
  });

  it('TimeSlotFetch_ResumeFailure_Expect_ErrorDetailsAndDismissalToBlockedContactStep', async () => {
    // Arrange
    arrangeResume(savedBooking([timeSlots[0]], []), config);
    const error = {
      message: 'Slots unavailable',
      status: serverErrorStatus,
      body: { error: { code: 'TIME_SLOT_FETCH_FAILED' } },
    };
    const resumeRequest = vi.mocked(sendRequest).getMockImplementation()!;
    vi.mocked(sendRequest).mockImplementation(async (request) => {
      if (request.url === '/api/time-slots') throw error;
      return resumeRequest(request);
    });
    render(Page, { data: pageData });
    const modal = page.getByTestId('qa-error-modal');
    await expect.element(modal).toHaveTextContent(error.message);
    await expect.element(modal.getByRole('code')).not.toBeInTheDocument();

    // Act
    await modal.getByTestId('qa-error-details-toggle').click();

    // Assert
    expect(sendRequest).toHaveBeenLastCalledWith({ url: '/api/time-slots' });
    await expectErrorDetails(error.body.error.code);

    // Act
    await modal.getByTestId('qa-error-dismiss').click();
    await expect.element(modal).not.toBeInTheDocument();
    await page.getByTestId('qa-step-time-slot').click();

    // Assert
    await expect.element(page.getByTestId('qa-contact-form')).toBeVisible();
    await expect.element(page.getByTestId('qa-time-slot-form')).not.toBeInTheDocument();
    await expect.element(page.getByTestId('qa-step-time-slot').getByRole('button')).toBeDisabled();
  });

  it('Registration_RoutePlanningDeadlineWhileFormIsOpen_Expect_ClosureAndClockCleanup', async () => {
    // Arrange
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const clockInterval_ms = 1000;
    const routeDeadline_ms = Date.parse(config.route_planning_deadline);
    const initialTime_ms = routeDeadline_ms - clockInterval_ms;
    vi.setSystemTime(initialTime_ms);
    const clock = vi.spyOn(derivedStores, 'setCurrentTime');
    vi.mocked(sendRequest).mockResolvedValueOnce({
      data: {
        ...config,
        final_deadline: new Date(routeDeadline_ms + clockInterval_ms).toISOString(),
      },
    });
    const { unmount } = await render(Page, { data: pageData });
    await expect.element(page.getByTestId('qa-contact-form')).toBeVisible();
    expect(clock).toHaveBeenCalledWith(initialTime_ms);

    // Act
    await vi.advanceTimersByTimeAsync(clockInterval_ms);

    // Assert
    await expect.element(page.getByText(/Neue Anmeldungen sind geschlossen/)).toBeVisible();
    await expect.element(page.getByTestId('qa-contact-form')).not.toBeInTheDocument();
    await expect
      .element(page.getByTestId('qa-deadline-route-planning'))
      .toHaveClass(/line-through/);
    await expect.element(page.getByTestId('qa-deadline-final')).not.toHaveClass(/line-through/);

    // Act
    await vi.advanceTimersByTimeAsync(clockInterval_ms);

    // Assert
    await expect.element(page.getByTestId('qa-deadline-final')).toHaveClass(/line-through/);

    // Act
    await unmount();
    clock.mockClear();
    await vi.advanceTimersByTimeAsync(clockInterval_ms);

    // Assert
    expect(clock).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'Registration_FutureStartWithIntroduction=%s_Expect_WizardAppearsExactlyAtStart',
    async (withIntroduction) => {
      // Arrange
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      const timeUntilStart_ms = 250;
      vi.setSystemTime(Date.parse(registrationStart) - timeUntilStart_ms);
      vi.mocked(sendRequest).mockResolvedValueOnce({
        data: {
          ...config,
          registration_start: registrationStart,
          introduction_text: withIntroduction
            ? [{ type: 'paragraph', children: [{ type: 'text', text: 'Book a Nikolaus visit.' }] }]
            : [],
        },
      });
      const notice = page.getByText(/^Anmeldung ab .+ Uhr\.$/);
      const start = page.getByTestId('qa-intro-start');
      const contact = page.getByTestId('qa-contact-form');
      await cdp().send('Emulation.setTimezoneOverride', { timezoneId: 'Europe/Berlin' });

      try {
        // Act
        render(Page, { data: pageData });
        const beforeStart_ms = timeUntilStart_ms - 1;
        await vi.advanceTimersByTimeAsync(beforeStart_ms);

        // Assert
        await expect.element(notice).toBeVisible();
        await expect.element(notice).toHaveTextContent('Anmeldung ab So 15.11.2099 13:00 Uhr.');
        await expect.element(start).not.toBeInTheDocument();
        await expect.element(contact).not.toBeInTheDocument();

        // Act
        const toStart_ms = 1;
        await vi.advanceTimersByTimeAsync(toStart_ms);

        // Assert
        expect(Date.now()).toBe(Date.parse(registrationStart));
        expect(notice.query()).not.toBeInTheDocument();
        expect((withIntroduction ? start : contact).query()).toBeVisible();
        expect(sendRequest).toHaveBeenCalledExactlyOnceWith({ url: '/api/config?populate=*' });
      } finally {
        await cdp().send('Emulation.setTimezoneOverride', { timezoneId: '' });
      }
    },
  );

  it.each([undefined, null, registrationStart])(
    'Registration_WithoutFutureStart(%s)_Expect_ContactFormWithoutStartNotice',
    async (start) => {
      // Arrange
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2099-11-16T12:00:00Z'));
      vi.mocked(sendRequest).mockResolvedValueOnce({
        data: { ...config, ...(start === undefined ? {} : { registration_start: start }) },
      });

      // Act
      render(Page, { data: pageData });

      // Assert
      await expect.element(page.getByTestId('qa-contact-form')).toBeVisible();
      await expect.element(page.getByText(/^Anmeldung ab /)).not.toBeInTheDocument();
    },
  );

  it('Registration_ExistingBookingBeforeStart_Expect_AddressRemainsEditable', async () => {
    // Arrange
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2099-11-14T12:00:00Z'));
    arrangeResume(savedBooking(timeSlots.slice(0, 1), []), {
      ...config,
      registration_start: registrationStart,
    });
    render(Page, { data: pageData });

    // Act
    await page.getByTestId('qa-step-address').click();

    // Assert
    await expect.element(page.getByTestId('qa-address-street')).toHaveValue('Main Street');
    await expect.element(page.getByTestId('qa-address-street')).not.toHaveAttribute('readonly');
    await expect.element(page.getByText(/^Anmeldung ab /)).not.toBeInTheDocument();
  });

  it.each([
    {
      step: 1,
      field: 'qa-address-present-location',
      value: 'Behind the garage',
      submit: 'qa-address-submit',
      payload: { present_location: 'Behind the garage' },
    },
    {
      step: 3,
      field: 'qa-additional-notes',
      value: 'Please ring twice',
      submit: 'qa-children-submit',
      payload: { additional_notes: 'Please ring twice' },
    },
  ])('Submission_Step$stepApiFailure_Expect_CurrentPayloadWithoutAdvancement', async (scenario) => {
    // Arrange
    render(Page, { data: pageData });
    await expect.element(page.getByTestId('qa-contact-form')).toBeVisible();
    uiStore.setBookingId('saved-booking');
    bookingStore.updateFromDatabase({
      location: {
        street: 'Main Street',
        house_number: '1',
        zip_code: '93077',
        place: 'Bad Abbach',
      },
      children: [{ name: 'Alex', identification_trait: 'Blue scarf', speech: 'Very helpful' }],
    });
    uiStore.setStep(scenario.step);
    const error = { message: 'Save failed' };
    vi.mocked(sendRequest).mockClear().mockRejectedValueOnce(error);

    // Act
    await page.getByTestId(scenario.field).fill(scenario.value);
    await page.getByTestId(scenario.submit).click();

    // Assert
    expect(sendRequest).toHaveBeenCalledExactlyOnceWith({
      url: '/api/bookings/saved-booking',
      method: 'PUT',
      body: { data: expect.objectContaining(scenario.payload) },
    });
    await expect.element(page.getByTestId('qa-error-modal')).toHaveTextContent(error.message);
    expect(uiStore.step).toBe(scenario.step);
    expect(uiStore.view).toBe('steps');
  });

  it('ChildrenSkip_UnsavedNotes_Expect_SharedDiscardNavigationWithoutSave', async () => {
    // Arrange
    render(Page, { data: pageData });
    await expect.element(page.getByTestId('qa-contact-form')).toBeVisible();
    uiStore.setCanJumpToAnyStep(true);
    uiStore.setStep(3);
    await page.getByTestId('qa-additional-notes').fill('Unsaved note');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    vi.mocked(sendRequest).mockClear();

    // Act
    await page.getByTestId('qa-children-skip').click();

    // Assert
    expect(confirm).toHaveBeenCalledOnce();
    expect(uiStore.step).toBe(3);
    expect(sendRequest).not.toHaveBeenCalled();
  });

  async function fillNewBookingContact(): Promise<void> {
    await page.getByTestId('qa-contact-first-name').fill('Alex');
    await page.getByTestId('qa-contact-last-name').fill('Example');
    await page.getByTestId('qa-contact-email').fill('alex@example.com');
    await page.getByTestId('qa-contact-phone').fill('+49 123 456789');
  }

  it('Registration_SubmitAtRoutePlanningDeadlineBeforeClockTick_Expect_ClosureWithoutRequest', async () => {
    // Arrange
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const routeDeadline_ms = Date.parse(config.route_planning_deadline);
    const timeBeforeDeadline_ms = 1;
    vi.setSystemTime(routeDeadline_ms - timeBeforeDeadline_ms);
    render(Page, { data: pageData });
    await fillNewBookingContact();
    vi.mocked(sendRequest).mockClear();

    // Act
    vi.setSystemTime(routeDeadline_ms);
    await page.getByTestId('qa-contact-submit').click();

    // Assert
    expect(sendRequest).not.toHaveBeenCalled();
    await expect.element(page.getByText(/Neue Anmeldungen sind geschlossen/)).toBeVisible();
    await expect.element(page.getByTestId('qa-contact-form')).not.toBeInTheDocument();
  });

  async function createNewBooking(): Promise<void> {
    render(Page, { data: pageData });
    await expect.element(page.getByTestId('qa-contact-form')).toBeVisible();
    vi.mocked(sendRequest).mockResolvedValue({ data: { documentId: 'new-booking' } });
    await fillNewBookingContact();
    await page.getByTestId('qa-contact-submit').click();
    await expect.element(page.getByTestId('qa-email-verification')).toBeVisible();
  }

  it('ContactSubmission_NewBooking_Expect_SubmittedEmailAndNoFurtherSteps', async () => {
    // Arrange
    // Act
    await createNewBooking();

    // Assert
    await expect
      .element(page.getByTestId('qa-email-verification'))
      .toHaveTextContent('alex@example.com');
    await expect
      .element(page.getByTestId('qa-email-verification'))
      .toHaveTextContent(
        'gesendet. Bitte klicke auf den Link in der E-Mail, um deine E-Mail-Adresse zu bestätigen und fortzufahren.',
      );
    await expect
      .element(page.getByTestId('qa-email-verification'))
      .toHaveTextContent(
        'Falls du keine E-Mail erhalten hast, überprüfe bitte deinen Spam- oder Junk-Ordner.',
      );
    await expect.element(page.getByTestId('qa-address-form')).not.toBeInTheDocument();
    await expect.element(page.getByTestId('qa-contact-form')).not.toBeInTheDocument();
    expect(bookingStore.bookingLoadedFromDatabase.contact_person.email).toBe('alex@example.com');
    expect(bookingStore.hasChanges()).toBe(false);
    expect(uiStore.bookingId).toBe('new-booking');
    expect(sendRequest).toHaveBeenLastCalledWith({
      url: '/api/bookings',
      method: 'POST',
      body: {
        data: {
          contact_person: {
            first_name: 'Alex',
            last_name: 'Example',
            email: 'alex@example.com',
            phone_number: '+49 123 456789',
          },
        },
      },
    });
  });

  it('VerificationResend_Cancelled_Expect_NoRequestAndVerificationRetained', async () => {
    // Arrange
    await createNewBooking();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    vi.mocked(sendRequest).mockClear();

    // Act
    await page.getByTestId('qa-email-resend').click();

    // Assert
    expect(confirm).toHaveBeenCalledWith('E-Mail erneut senden?');
    expect(sendRequest).not.toHaveBeenCalled();
    expect(uiStore.isLoading).toBe(false);
    await expect.element(page.getByTestId('qa-email-verification')).toBeVisible();
  });

  it('VerificationResend_FailureThenRetry_Expect_LoadingErrorRecoveryWithoutAdvancement', async () => {
    // Arrange
    await createNewBooking();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const error = { message: 'Email delivery failed' };
    let rejectRequest!: (reason: unknown) => void;
    vi.mocked(sendRequest)
      .mockClear()
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectRequest = reject;
          }),
      );

    // Act
    await page.getByTestId('qa-email-resend').click();

    // Assert
    await expect.element(page.getByTestId('qa-loading')).toBeVisible();
    await expect.element(page.getByTestId('qa-email-verification')).toBeVisible();
    expect(sendRequest).toHaveBeenCalledExactlyOnceWith({
      url: '/api/bookings/new-booking/send-verification-email',
      method: 'POST',
    });

    // Act
    await page.getByTestId('qa-email-resend').click();
    rejectRequest(error);

    // Assert
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(sendRequest).toHaveBeenCalledTimes(1);
    await expect.element(page.getByTestId('qa-error-modal')).toHaveTextContent(error.message);
    await expect.element(page.getByTestId('qa-loading')).not.toBeInTheDocument();
    await expect.element(page.getByTestId('qa-email-verification')).toBeVisible();

    // Act
    await page.getByTestId('qa-error-dismiss').click();
    vi.mocked(sendRequest).mockResolvedValueOnce({});
    await page.getByTestId('qa-email-resend').click();

    // Assert
    expect(sendRequest).toHaveBeenCalledTimes(2);
    await expect.element(page.getByTestId('qa-error-modal')).not.toBeInTheDocument();
    await expect.element(page.getByTestId('qa-loading')).not.toBeInTheDocument();
    await expect.element(page.getByTestId('qa-email-verification')).toBeVisible();
    await expect.element(page.getByTestId('qa-address-form')).not.toBeInTheDocument();
  });

  it('VerificationResend_RepeatedFailure_Expect_ErrorDetailsAndDismissalToVerification', async () => {
    // Arrange
    await createNewBooking();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const error = {
      message: 'E-Mail konnte nicht gesendet werden',
      status: serverErrorStatus,
      body: { error: { code: 'SEND_FAIL' } },
    };
    vi.mocked(sendRequest).mockClear().mockRejectedValue(error);
    const modal = page.getByTestId('qa-error-modal');

    for (const attempt of [1, 2]) {
      // Act
      await page.getByTestId('qa-email-resend').click();
      await expect.element(modal).toHaveTextContent(error.message);
      if (attempt === 1) {
        await expect.element(modal.getByRole('code')).not.toBeInTheDocument();
        await modal.getByTestId('qa-error-details-toggle').click();
      }

      // Assert
      await expectErrorDetails(error.body.error.code);
      expect(confirm).toHaveBeenCalledTimes(attempt);
      expect(sendRequest).toHaveBeenCalledTimes(attempt);
      expect(sendRequest).toHaveBeenLastCalledWith({
        url: '/api/bookings/new-booking/send-verification-email',
        method: 'POST',
      });

      // Act
      await modal.getByTestId('qa-error-dismiss').click();

      // Assert
      await expect.element(modal).not.toBeInTheDocument();
      await expect.element(page.getByTestId('qa-email-verification')).toBeVisible();
    }
  });

  it('VerificationResend_MissingBookingId_Expect_NoConfirmationOrRequest', async () => {
    // Arrange
    await createNewBooking();
    uiStore.setBookingId(null);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.mocked(sendRequest).mockClear();

    // Act
    await page.getByTestId('qa-email-resend').click();

    // Assert
    expect(confirm).not.toHaveBeenCalled();
    expect(sendRequest).not.toHaveBeenCalled();
    expect(uiStore.isLoading).toBe(false);
    await expect.element(page.getByTestId('qa-email-verification')).toBeVisible();
  });
});

import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import type { PageData } from './$types';
import BookingCheckboxGroup from '$lib/components/admin/BookingCheckboxGroup.svelte';
import type { AssignmentInput } from '$lib/types/admin';
import LayoutEditorHarness from '../__mocks__/LayoutEditorHarness.svelte';

const { pageOverrides } = vi.hoisted(() => ({ pageOverrides: [] as Set<string>[] }));

vi.mock('$app/state', () => ({
  navigating: { to: null },
  page: { route: { id: '/admin/assign-slots' } },
}));

// Grid rendering has its own browser suite; this boundary isolates page SSR state ownership.
vi.mock('$lib/components/admin/TimeSlotGrid.svelte', () => ({
  default: (_internals: unknown, props: { capacityOverrides: Set<string> }): void => {
    pageOverrides.push(props.capacityOverrides);
  },
}));

describe('AssignmentPage SSR', () => {
  it('AssignmentPage_IndependentSSRRequests_Expect_IsolatedImmutablePropsWithoutBrowserTimezoneGuess', () => {
    // Arrange
    const firstData: PageData = {
      publicConfig: { externalApiBaseUrl: 'https://api.example.test', externalApiToken: '' },
      user: {
        id: 1,
        username: 'Administrator',
        email: 'admin@example.com',
        role: { id: 1, name: 'Administrator', type: 'admin' },
      },
      logoutUnconfirmed: false,
      bookings: [
        {
          id: 'numeric-a',
          documentId: 'booking-a',
          contact_person: {
            first_name: 'Alex',
            last_name: 'Family',
            email: 'alex@example.com',
          },
        },
      ],
      timeSlots: [],
      teams: [],
      teamsError: null,
      error: null,
      bookingsError: null,
      configError: null,
      config: {
        time_zone: 'Europe/Berlin',
        max_time_slots: 1,
        route_planning_deadline: '2026-11-16T00:00:00Z',
        final_deadline: null,
        external_frontend_url: null,
        usesDefaultTemplates: false,
      },
    };
    const secondData: PageData = {
      ...firstData,
      bookings: [],
      config: {
        ...firstData.config!,
        max_time_slots: 2,
      },
    };
    const snapshot = structuredClone(firstData);
    const secondSnapshot = structuredClone(secondData);
    pageOverrides.length = 0;

    // Act
    const { body: firstBody } = render(LayoutEditorHarness, {
      props: { data: firstData, wizardProps: null, assignmentProps: { data: firstData } },
    });
    pageOverrides[0].add('slot-a');
    const second = render(LayoutEditorHarness, {
      props: { data: secondData, wizardProps: null, assignmentProps: { data: secondData } },
    });
    const firstAgain = render(LayoutEditorHarness, {
      props: { data: firstData, wizardProps: null, assignmentProps: { data: firstData } },
    });

    // Assert
    expect(firstBody).toContain('sind optional.');
    expect(second.body).toContain('sind optional.');
    expect(firstBody).not.toContain('Maximal 1 Buchungen');
    expect(second.body).not.toContain('Maximal 2 Buchungen');
    expect(firstBody).toContain('data-testid="planning-deadline-card"');
    expect(firstBody).toContain('data-testid="final-deadline-card"');
    expect(firstBody).toContain('Zeit wird geladen');
    expect(firstBody).not.toContain('abgelaufen');
    expect(firstBody).toContain('Nur-Ansicht-Modus');
    expect(firstBody).toContain('data-testid="deadline-gate-content"');
    expect(firstBody).not.toContain('data-testid="deadline-gate-editable"');
    expect(firstBody).not.toContain('16.11.2026');
    expect(firstData).toEqual(snapshot);
    expect(secondData).toEqual(secondSnapshot);
    expect(firstAgain.body).toBe(firstBody);
    expect(pageOverrides[1].size).toBe(0);
    expect(pageOverrides[2].size).toBe(0);
    expect(pageOverrides[1]).not.toBe(pageOverrides[0]);
    expect(pageOverrides[2]).not.toBe(pageOverrides[1]);
  });

  it('BookingCheckboxGroup_IndependentSSRSelections_Expect_OnlyRequestAssignmentsAndCapacityRendered', () => {
    // Arrange
    const booking = {
      id: 'numeric-a',
      documentId: 'booking-a',
      contact_person: {
        first_name: 'Alex',
        last_name: 'Family',
        email: 'alex@example.com',
      },
    };
    const props = {
      canEdit: true,
      onShowDetails: (): void => {},
      bookings: [booking],
      allBookings: [booking],
      timeSlot: {
        documentId: 'slot-a',
        start: '2026-12-06T17:00:00Z',
        end: '2026-12-06T17:30:00Z',
        max_bookings: 1,
      },
      assignments: new Map([['booking-a', 'slot-a']]),
      schedulingInputs: new Map<string, AssignmentInput>(),
      loadingBookings: new Set<string>(),
      onAssign: (): void => {},
      onTimeEdit: (): void => {},
      onAssignTeam: (): void => {},
      teams: [],
      teamCounts: new Map<string, number>(),
      onActivateBooking: (): void => {},
      allowCapacityOverride: false,
      onCapacityOverride: (): void => {},
    };

    // Act
    const selected = render(BookingCheckboxGroup, { props });
    const empty = render(BookingCheckboxGroup, {
      props: { ...props, bookings: [], allBookings: [], assignments: new Map() },
    });

    // Assert
    expect(selected.body).toContain('Alex Family');
    expect(selected.body).toContain('checked');
    expect(selected.body).toContain('Maximale Kapazität erreicht (1/1)');
    expect(empty.body).toContain('Keine Buchungen');
    expect(empty.body).not.toContain('checked');
    expect(empty.body).not.toContain('Alex Family');
    expect(props.assignments.get('booking-a')).toBe('slot-a');
  });
});

import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import type { PageData } from './$types';
import BookingCheckboxGroup from '$lib/components/admin/BookingCheckboxGroup.svelte';
import type { AssignmentInput } from '$lib/types/admin';
import LayoutEditorHarness from '../__mocks__/LayoutEditorHarness.svelte';

vi.mock('$app/state', () => ({
  navigating: { to: null },
  page: { route: { id: '/admin/assign-slots' } },
}));

// Grid rendering has its own browser suite; this boundary isolates page SSR state ownership.
vi.mock('$lib/components/admin/TimeSlotGrid.svelte', () => ({ default: (): void => {} }));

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

    // Act
    const first = render(LayoutEditorHarness, {
      props: { data: firstData, wizardProps: null, assignmentProps: { data: firstData } },
    });
    const second = render(LayoutEditorHarness, {
      props: { data: secondData, wizardProps: null, assignmentProps: { data: secondData } },
    });
    const firstAgain = render(LayoutEditorHarness, {
      props: { data: firstData, wizardProps: null, assignmentProps: { data: firstData } },
    });

    // Assert
    expect(first.body).toContain('Maximal 1 Buchungen');
    expect(second.body).toContain('Maximal 2 Buchungen');
    expect(first.body).toContain('data-testid="planning-deadline-card"');
    expect(first.body).toContain('data-testid="final-deadline-card"');
    expect(first.body).toContain('Zeit wird geladen');
    expect(first.body).not.toContain('abgelaufen');
    expect(first.body).toContain('Nur-Ansicht-Modus');
    expect(first.body).toContain('data-testid="deadline-gate-content"');
    expect(first.body).not.toContain('data-testid="deadline-gate-editable"');
    expect(first.body).not.toContain('16.11.2026');
    expect(firstData).toEqual(snapshot);
    expect(secondData).toEqual(secondSnapshot);
    expect(firstAgain.body).toBe(first.body);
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
      timeSlots: [],
      timeZone: 'UTC',
      canEdit: true,
      onShowDetails: (): void => {},
      bookings: [booking],
      timeSlotId: 'slot-a',
      assignments: new Map([['booking-a', 'slot-a']]),
      schedulingInputs: new Map<string, AssignmentInput>(),
      loadingBookings: new Set<string>(),
      maxBookings: 1,
      onAssign: (): void => {},
      onTimeEdit: (): void => {},
      onAssignTeam: (): void => {},
      teams: [],
      teamCounts: new Map<string, number>(),
      onHoverChange: (): void => {},
    };

    // Act
    const selected = render(BookingCheckboxGroup, { props });
    const empty = render(BookingCheckboxGroup, {
      props: { ...props, bookings: [], assignments: new Map() },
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

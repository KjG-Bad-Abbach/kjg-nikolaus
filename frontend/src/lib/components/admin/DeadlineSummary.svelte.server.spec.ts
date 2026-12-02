import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import DeadlineSummary from './DeadlineSummary.svelte';
import TimeZoneNotice from '../TimeZoneNotice.svelte';

describe('DeadlineSummary SSR', () => {
  it('DeadlineSummary_ServerRender_Expect_BothDatesAndClockNeutralUntilBrowserMount', () => {
    // Arrange
    const config = {
      time_zone: 'Europe/Berlin',
      max_time_slots: 1,
      route_planning_deadline: '2024-12-07T14:30:00Z',
      final_deadline: '2024-12-08T14:30:00Z',
      external_frontend_url: null,
      usesDefaultTemplates: false,
    };

    // Act
    const { body } = render(DeadlineSummary, {
      props: { config, bookings: [], bookingsError: null },
    });

    // Assert
    expect(body).toContain('Routenplanungsfrist');
    expect(body).toContain('Endgültige Änderungsfrist');
    expect(body.match(/Datum wird geladen/g)).toHaveLength(2);
    expect(body.match(/Zeit wird geladen/g)).toHaveLength(2);
    expect(body.match(/Keine Buchungen vorhanden/g)).toHaveLength(2);
    expect(body).not.toContain('abgelaufen');
    expect(body).not.toContain('bg-blue-50');
    expect(body).not.toContain('bg-green-50');
    expect(body).not.toContain('14:30');
    expect(body).not.toContain('Browser-Zeitzone nicht verfügbar');
  });

  it.each(['Europe/Berlin', 'Asia/Tokyo', null, undefined])(
    'TimeZoneNotice_ServerRenderWith%s_Expect_NoBrowserGuessOrNotice',
    (mailTimeZone) => {
      // Arrange
      const formatter = vi
        .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
        .mockImplementation(() => {
          throw new Error('SSR cannot detect a browser zone');
        });

      try {
        // Act
        const { body } = render(TimeZoneNotice, { props: { mailTimeZone } });

        // Assert
        expect(body).not.toContain('time-zone-notice');
        expect(formatter).not.toHaveBeenCalled();
      } finally {
        formatter.mockRestore();
      }
    },
  );
});

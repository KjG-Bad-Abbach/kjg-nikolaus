<script lang="ts">
  import type { AdminBooking } from '$lib/types/admin';
  import { hasPlannedVisit } from '$lib/utils/bookingPlanning';

  let { bookings, selectedCount }: { bookings: AdminBooking[]; selectedCount: number } = $props();

  const assignedCount = $derived(bookings.filter(hasPlannedVisit).length);
  const preferredSlotsCount = $derived(
    bookings.filter((booking) => booking.time_slots && booking.time_slots.length > 0).length,
  );
</script>

<!-- Standalone numeric labels avoid unreachable compiler fallback branches. -->
<span class="text-sm text-gray-700">
  <span class="font-semibold">{selectedCount}</span>
  ausgewählt (<span class="text-green-600">{assignedCount + ' zugewiesen'}</span>
  /
  <span class="text-blue-600">{preferredSlotsCount + ' mit Wunschzeiten'}</span>
  /
  <span class="text-gray-600">{bookings.length + ' gesamt'}</span>)
</span>

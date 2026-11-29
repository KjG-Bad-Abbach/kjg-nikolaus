<script lang="ts">
  import {
    getBookingStatusLabel,
    getBookingStatusColor,
    getBookingStatusIcon,
  } from '$lib/stores/derivedBookingStores.svelte';
  import type { AdminBooking } from '$lib/types/admin';

  interface Props {
    booking: AdminBooking;
    maxTimeSlots?: number;
  }

  const { booking, maxTimeSlots = 3 }: Props = $props();

  const color = $derived(getBookingStatusColor(booking, maxTimeSlots));
  const icon = $derived(getBookingStatusIcon(booking, maxTimeSlots));

  const statusText = $derived(getBookingStatusLabel(booking, maxTimeSlots));
</script>

<span
  class="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium"
  class:bg-green-100={color === 'green'}
  class:bg-yellow-100={color === 'yellow'}
  class:bg-red-100={color === 'red'}
  class:text-green-800={color === 'green'}
  class:text-yellow-800={color === 'yellow'}
  class:text-red-800={color === 'red'}
  data-testid="status-badge"
>
  <span>{icon}</span>
  <span>{statusText}</span>
</span>

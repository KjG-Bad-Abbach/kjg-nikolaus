<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import type { AdminBooking } from '$lib/types/admin';
  import BookingDetailsContent from './BookingDetailsContent.svelte';
  import ConfirmDialog from './ConfirmDialog.svelte';

  let {
    bookings,
    fallbackHeading,
    publicBookingBaseUrl,
    showConfirmationLink,
    controls,
  }: {
    bookings: AdminBooking[];
    fallbackHeading: HTMLHeadingElement | undefined;
    publicBookingBaseUrl: string | null;
    showConfirmationLink: boolean;
    controls?: Snippet<[booking: AdminBooking, timeZone: string]>;
  } = $props();

  let bookingId = $state<string | null>(null);
  let trigger: HTMLButtonElement | null = null;
  const booking = $derived(
    bookingId === null ? undefined : bookings.find((item) => item.documentId === bookingId),
  );

  export function openDetails(documentId: string, origin: HTMLButtonElement): void {
    // Give native close the same return target for row clicks and button activation.
    origin.focus({ preventScroll: true });
    trigger = origin;
    bookingId = documentId;
  }

  async function closeDetails(): Promise<void> {
    const origin = trigger;
    trigger = null;
    bookingId = null;
    await tick();
    if (bookingId !== null || !fallbackHeading?.isConnected) return;
    if (origin?.isConnected && origin.getClientRects().length > 0) {
      if (document.activeElement !== origin) origin.focus({ preventScroll: true });
      origin.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } else {
      fallbackHeading.focus();
    }
  }

  $effect(() => {
    if (bookingId !== null && !booking) void closeDetails();
  });
</script>

<div data-sveltekit-preload-data="false">
  <ConfirmDialog
    open={booking !== undefined}
    title="Buchungsdetails"
    message=""
    onConfirm={closeDetails}
    onCancel={closeDetails}
  >
    {#snippet content(titleId)}
      <BookingDetailsContent
        {booking}
        {bookings}
        {publicBookingBaseUrl}
        {titleId}
        onClose={closeDetails}
        {showConfirmationLink}
        {controls}
      />
    {/snippet}
  </ConfirmDialog>
</div>

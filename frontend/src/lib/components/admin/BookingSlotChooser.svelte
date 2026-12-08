<script lang="ts">
  /**
   * Explicit assignment shared by slot rows and supplementary bookings.
   * The page owns approval and saving.
   *
   * @example
   * ```svelte
   * <BookingSlotChooser
   *   {booking}
   *   {timeSlots}
   *   timeZone={browserTimeZone}
   *   {assignments}
   *   {capacityOverrides}
   *   {canEdit}
   *   onAssign={handleAssign}
   * />
   * ```
   */

  import type { AdminBooking, PlanningTimeSlot } from '$lib/types/admin';
  import { getBookingName } from '$lib/utils/bookingName';
  import { compareTimeSlotStarts } from '$lib/utils/bookingInventory';
  import { canAssignToSlot, formatPlanningSlot, isPreferredSlot } from '$lib/utils/bookingPlanning';

  interface Props {
    booking: AdminBooking;
    timeSlots: PlanningTimeSlot[];
    timeZone: string;
    assignments: Map<string, string>;
    capacityOverrides: Set<string>;
    canEdit: boolean;
    onAssign: (bookingId: string, timeSlotId: string | null) => void;
  }

  let { booking, timeSlots, timeZone, assignments, capacityOverrides, canEdit, onAssign }: Props =
    $props();
  const sortedSlots = $derived([...timeSlots].sort(compareTimeSlotStarts));
  const assignedSlotId = $derived(booking.confirmation?.assigned_time_slot?.documentId ?? '');

  function handleChange(select: HTMLSelectElement): void {
    const slotId = select.value || null;
    // Approval and staging belong to the page; cancellation must restore this native control too.
    select.value = assignedSlotId;
    const slot = slotId === null ? null : timeSlots.find((slot) => slot.documentId === slotId);
    if (
      !canEdit ||
      !canAssignToSlot(
        booking.documentId,
        slot,
        assignments,
        slotId !== null && capacityOverrides.has(slotId),
      )
    )
      return;
    onAssign(booking.documentId, slotId);
  }
</script>

<label class="mt-2 block text-xs text-gray-700">
  Zeitslot
  <select
    aria-label={`Zeitslot: ${getBookingName(booking)}`}
    class="mt-1 block w-full min-w-0 rounded border-gray-300 text-sm disabled:opacity-50"
    value={`${assignedSlotId}`}
    disabled={!canEdit}
    onchange={(event) => handleChange(event.currentTarget)}
  >
    <option value="">Nicht zugewiesen</option>
    {#each sortedSlots as slot (slot.documentId)}
      {@const available = canAssignToSlot(
        booking.documentId,
        slot,
        assignments,
        capacityOverrides.has(slot.documentId),
      )}
      <option value={`${slot.documentId}`} disabled={!available}>
        {`${formatPlanningSlot(slot, timeZone)}${isPreferredSlot(booking, slot.documentId) ? ' · Wunschzeit' : ''}${!available ? ' · Voll' : ''}`}
      </option>
    {/each}
  </select>
</label>

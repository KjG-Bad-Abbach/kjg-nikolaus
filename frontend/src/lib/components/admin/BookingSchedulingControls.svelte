<script lang="ts">
  import type {
    AdminBooking,
    AssignmentInput,
    AssignmentPatch,
    DailyTeam,
    PlanningTimeSlot,
  } from '$lib/types/admin';
  import { getBookingName } from '$lib/utils/bookingName';
  import { formatAdminCalendarDate } from '$lib/utils/dateFormat';
  import {
    canEditSlotAssignment,
    compareTeamNames,
    localPlanningTime,
    planningAssignmentPatch,
    planningCandidate,
    getPlanningConflictCheck,
  } from '$lib/utils/bookingPlanning';

  interface Props {
    booking: AdminBooking;
    /** Whole acknowledged inventory for exact-slot occupancy and effective-interval conflicts. */
    bookings: AdminBooking[];
    /** Clicked row slot, acknowledged assigned slot in Details, or supplementary null target. */
    timeSlot: PlanningTimeSlot | null;
    slotDate: string | undefined;
    teams: DailyTeam[] | null;
    teamCounts: Map<string, number>;
    assignments: Map<string, string>;
    input: AssignmentInput | undefined;
    allowCapacityOverride: boolean;
    canEdit: boolean;
    showTeam: boolean;
    onAssignTeam: (bookingId: string, timeSlotId: string | null, teamId: string | null) => void;
    onTimeEdit: (
      bookingId: string,
      value: string,
      sourceSlotId: string | null,
      complete: boolean,
    ) => void;
  }

  let {
    booking,
    bookings,
    timeSlot,
    slotDate,
    teams,
    teamCounts,
    assignments,
    input,
    allowCapacityOverride,
    canEdit,
    showTeam,
    onAssignTeam,
    onTimeEdit,
  }: Props = $props();

  const bookingId = $derived(booking.documentId);
  const timeSlotId = $derived(timeSlot?.documentId ?? null);
  const confirmation = $derived(booking.confirmation);
  const teamDays = $derived([...new Set((teams ?? []).map((team) => team.date))].sort());
  const assignmentDisabled = $derived(
    !canEditSlotAssignment(bookingId, timeSlot, assignments, allowCapacityOverride, canEdit, input),
  );
  const teamValue = $derived(
    timeSlotId === null || assignments.get(bookingId) === timeSlotId
      ? (confirmation?.assigned_team?.documentId ?? '')
      : '',
  );
  const teamDisabled = $derived(
    !canEdit ||
      input !== undefined ||
      (!confirmation?.assigned_team &&
        (timeSlotId === null || assignmentDisabled || teams === null || teams.length === 0)),
  );

  function isTeamOccupiedInSlot(teamId: string): boolean {
    return bookings.some(
      (other) =>
        other.documentId !== bookingId &&
        other.confirmation?.assigned_time_slot?.documentId === timeSlotId &&
        other.confirmation?.assigned_team?.documentId === teamId,
    );
  }

  function formatTeamName(team: DailyTeam): string {
    return `${slotDate && team.date !== slotDate ? 'Anderer Tag: ' : ''}${team.name}`;
  }

  function bookingConflictCue(candidate: AdminBooking): string {
    const { overlaps, incomplete } = getPlanningConflictCheck(candidate, bookings);
    const conflicts = overlaps.length ? ` · Zeitkonflikte: ${overlaps.length}` : '';
    return incomplete ? `${conflicts} · Konfliktprüfung unvollständig` : conflicts;
  }

  function teamConflictCue(team: DailyTeam): string {
    if (timeSlot === null) return '';
    let patch: AssignmentPatch;
    try {
      patch =
        booking.confirmation?.assigned_time_slot?.documentId === timeSlot.documentId
          ? { assigned_team: team.documentId }
          : planningAssignmentPatch(booking, timeSlot, team);
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      return ' · Konfliktprüfung nicht verfügbar';
    }
    const candidate = planningCandidate(booking, patch, [timeSlot], teams ?? []);
    return bookingConflictCue(candidate);
  }

  function handleTeamChange(select: HTMLSelectElement): void {
    const removing = select.selectedOptions[0]?.hasAttribute('data-remove-team') === true;
    const teamId = select.value;
    // Like the slot chooser, the native control shows saved state until acknowledgment.
    select.value = teamValue;
    if (teamDisabled) return;
    if (removing) {
      if (confirmation?.assigned_team) onAssignTeam(bookingId, timeSlotId, null);
      return;
    }
    if (!timeSlotId || !teamId || assignmentDisabled || teams === null) return;
    onAssignTeam(bookingId, timeSlotId, teamId);
  }
</script>

<div class="mt-1 grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
  <label class="block min-w-0 text-xs text-gray-700">
    Geplante Uhrzeit
    <input
      type="time"
      step="300"
      aria-label={`Geplante Uhrzeit: ${getBookingName(booking)}`}
      class="mt-1 block w-full min-w-0 rounded border-gray-300 text-sm disabled:opacity-50"
      value={input?.timeValue ?? localPlanningTime(booking)}
      disabled={!canEdit ||
        !confirmation?.assigned_time_slot ||
        (!!input && (input.phase !== 'input' || input.sourceSlotId !== timeSlotId))}
      oninput={(event) => onTimeEdit(bookingId, event.currentTarget.value, timeSlotId, false)}
      onchange={(event) => onTimeEdit(bookingId, event.currentTarget.value, timeSlotId, true)}
    />
  </label>
  {#if showTeam}
    <label class="block min-w-0 text-xs text-gray-700">
      Team
      <select
        aria-label={`Team: ${getBookingName(booking)}`}
        class="mt-1 block w-full min-w-0 rounded border-gray-300 text-sm disabled:opacity-50"
        value={teamValue}
        disabled={teamDisabled}
        onchange={(event) => handleTeamChange(event.currentTarget)}
      >
        {#if timeSlotId !== null || !confirmation?.assigned_team}
          <option value="">{teams === null ? 'Teams nicht geladen' : 'Team zuweisen …'}</option>
        {/if}
        {#if confirmation?.assigned_team}
          {#if timeSlotId === null || !teams?.some((team) => team.documentId === confirmation.assigned_team!.documentId)}
            <option value={confirmation.assigned_team.documentId} disabled>
              {formatTeamName(confirmation.assigned_team)} · Aktuelles Team{bookingConflictCue(
                booking,
              )}
            </option>
          {/if}
          <option value={null} data-remove-team
            >Team entfernen · Termin und Zeitslot bleiben erhalten</option
          >
        {/if}
        {#each timeSlotId === null ? [] : teamDays as date (date)}
          <optgroup label={formatAdminCalendarDate(date)}>
            {#each (teams ?? [])
              .filter((team) => team.date === date)
              .sort(compareTeamNames) as team (team.documentId)}
              <option value={team.documentId} disabled={assignmentDisabled}>
                {`${formatTeamName(team)} · Besuche: ${teamCounts.get(team.documentId) ?? 0} · ${confirmation?.assigned_team?.documentId === team.documentId ? 'Aktuelles Team' : isTeamOccupiedInSlot(team.documentId) ? 'Belegt in diesem Zeitslot' : 'Frei in diesem Zeitslot'}${teamConflictCue(team)}`}
              </option>
            {/each}
          </optgroup>
        {/each}
      </select>
    </label>
  {/if}
</div>

<script lang="ts">
  /**
   * Time Slot Assignment Page
   * Interactive grid for assigning bookings to final time slots
   */

  import { onMount, onDestroy, tick, untrack } from 'svelte';
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';
  import { deserialize } from '$app/forms';
  import { beforeNavigate } from '$app/navigation';
  import { resolve } from '$app/paths';
  import {
    canAdminAssignSlots,
    isReadyForConfirmation,
  } from '$lib/stores/derivedBookingStores.svelte';
  import { createAutoSave } from '$lib/utils/autoSave.svelte';
  import { useAdminDeadlineClock } from '$lib/utils/adminDeadlineClock.svelte';
  import { registerBeforeUnload } from '$lib/utils/beforeUnloadWarning.svelte';
  import { useAdminPendingWork } from '$lib/utils/adminPendingWork';
  import {
    confirmationChangeWarning,
    needsConfirmationWarning,
  } from '$lib/utils/confirmationWarning.svelte';
  import { getBookingName } from '$lib/utils/bookingName';
  import {
    canAssignToSlot,
    describeTeamRemoval,
    formatBookingAddress,
    formatPlanningAppointment,
    formatPlanningInterval,
    formatPlanningSlot,
    getSavedSlotAssignments,
    getSavedTeamRoutes,
    getTeamRouteCounts,
    getPlanningAppointment,
    getPlanningConflicts,
    getPlanningInterval,
    hasFamilyVisiblePlanningChange,
    isOutsidePreferences,
    localPlanningTime,
    planningAssignmentPatch,
    planningCandidate,
    planningDayWarning,
    planningDate,
    planningOverlapWarning,
    planningConflictExplanation,
    planningTimeOverride,
  } from '$lib/utils/bookingPlanning';
  import { trim } from '$lib/utils/string';
  import TimeSlotGrid from '$lib/components/admin/TimeSlotGrid.svelte';
  import AutoSaveIndicator from '$lib/components/admin/AutoSaveIndicator.svelte';
  import DeadlineGate from '$lib/components/admin/DeadlineGate.svelte';
  import ConfirmDialog from '$lib/components/admin/ConfirmDialog.svelte';
  import BookingSlotChooser from '$lib/components/admin/BookingSlotChooser.svelte';
  import BookingSchedulingControls from '$lib/components/admin/BookingSchedulingControls.svelte';
  import type {
    AdminBooking,
    AssignmentInput,
    AssignmentPatch,
    DailyTeam,
    TeamInput,
  } from '$lib/types/admin';
  import type { SavedAssignment } from '$lib/stores/emailSelectionStore.svelte';
  import type { PageData } from './$types';

  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();

  const bookings = $state<AdminBooking[]>(untrack(() => structuredClone(data.bookings)));
  let teams = $state<DailyTeam[] | null>(untrack(() => structuredClone(data.teams)));
  const teamInputs = new SvelteMap<string, TeamInput>();
  // Initialize assignments from existing request data, including distinct numeric/document IDs.
  const assignments = $derived(getSavedSlotAssignments(bookings));
  const teamCounts = $derived(getTeamRouteCounts(getSavedTeamRoutes(bookings)));
  const capacityOverrides = new SvelteSet<string>();
  const clock = useAdminDeadlineClock();
  const canEdit = $derived(
    canAdminAssignSlots(data.config?.route_planning_deadline, clock.timestamp_ms),
  );
  const loadingBookings = new SvelteSet<string>();
  let disposed = false;
  const schedulingInputs = new SvelteMap<string, AssignmentInput>();
  const error = $derived(
    [...schedulingInputs.values(), ...teamInputs.values()]
      .flatMap((input) => input.error ?? [])
      .join(' ') || null,
  );

  // State
  let showSaveSuccess = $state(false);
  let detailsBookingId = $state<string | null>(null);
  let pageHeading: HTMLHeadingElement;
  let detailsOrigin: {
    row: HTMLElement | null;
    summary: HTMLElement | null;
  } | null = null;
  let detailsControlFocus = $state<{
    bookingId: string;
    control: HTMLInputElement | HTMLSelectElement;
  } | null>(null);
  const detailsBooking = $derived(
    bookings.find((booking) => booking.documentId === detailsBookingId),
  );
  let confirmDialogState = $state<{
    open: boolean;
    bookingId: string | null;
  }>({
    open: false,
    bookingId: null,
  });

  const saveError =
    'Die Zuweisung konnte nicht gespeichert werden. Prüfe deine Verbindung und versuche es erneut.';
  const capacityError =
    'Dieser Zeitslot ist voll. Stelle den gespeicherten Wert wieder her und wähle einen anderen Zeitslot.';

  // Show success briefly; the effect also disposes its timer when the instance unmounts.
  $effect(() => {
    if (!showSaveSuccess) return;
    const successDuration_ms = 2000;
    const timer = setTimeout(() => {
      showSaveSuccess = false;
    }, successDuration_ms);
    return () => clearTimeout(timer);
  });

  function hasVisibleFocus(): boolean {
    const active = document.activeElement;
    // Native close can leave focus on a hidden dialog button before the browser blurs it.
    return active !== null && active !== document.body && active.getClientRects().length > 0;
  }

  // Native approval close cannot restore a control while saving keeps it disabled.
  $effect.pre(() => {
    const origin = detailsControlFocus;
    if (!origin || schedulingInputs.has(origin.bookingId) || confirmDialogState.open) return;
    const popupOrigin = detailsOrigin;
    detailsControlFocus = null;
    void tick().then(() => {
      if (
        disposed ||
        detailsBookingId !== origin.bookingId ||
        detailsOrigin !== popupOrigin ||
        schedulingInputs.has(origin.bookingId) ||
        confirmDialogState.open ||
        !origin.control.isConnected ||
        origin.control.disabled ||
        hasVisibleFocus()
      )
        return;
      origin.control.focus();
    });
  });

  function acknowledgeAssignment(saved: SavedAssignment): void {
    const booking = bookings.find((booking) => booking.documentId === saved.bookingId)!;
    // Saved metadata is authoritative, but the scheduler alone acknowledges edit identities.
    // The acknowledged team catalog may be newer than this booking response.
    booking.confirmation = {
      id: saved.documentId,
      documentId: saved.documentId,
      assigned_time_slot: saved.assigned_time_slot,
      assigned_team:
        teams?.find((team) => team.documentId === saved.assigned_team?.documentId) ??
        saved.assigned_team,
      assigned_time_slot_overwrite: saved.assigned_time_slot_overwrite,
      additional_hint_text: saved.additional_hint_text,
      confirmation_sent: saved.confirmationSent,
    };
  }

  function isAssignmentWithinCapacity(bookingId: string, patch: AssignmentPatch): boolean {
    if (!('assigned_time_slot' in patch)) return true;
    const slotId = patch.assigned_time_slot;
    return canAssignToSlot(
      bookingId,
      slotId === null ? null : data.timeSlots.find((slot) => slot.documentId === slotId),
      assignments,
      typeof slotId === 'string' && capacityOverrides.has(slotId),
    );
  }

  // Create auto-save handler
  const autoSave = createAutoSave(async (bookingId: string, patch: AssignmentPatch) => {
    loadingBookings.add(bookingId);
    showSaveSuccess = false;
    let message = saveError;
    try {
      // Approval and queued saves must use the destination's current exception, not staged intent.
      if (!isAssignmentWithinCapacity(bookingId, patch)) {
        message = capacityError;
        throw new Error(message);
      }
      const body = new FormData();
      body.set('bookingId', bookingId);
      if ('assigned_time_slot' in patch) body.set('timeSlotId', patch.assigned_time_slot ?? '');
      if (patch.assigned_time_slot && capacityOverrides.has(patch.assigned_time_slot)) {
        body.set('allow_capacity_override', JSON.stringify(true));
      }
      if ('assigned_team' in patch) body.set('teamId', patch.assigned_team ?? '');
      if ('assigned_time_slot_overwrite' in patch) {
        body.set(
          'assigned_time_slot_overwrite',
          JSON.stringify(patch.assigned_time_slot_overwrite),
        );
      }
      const response = await fetch('?/saveAssignment', { method: 'POST', body });
      const result = deserialize<
        {
          assignment: SavedAssignment;
        },
        { error: string }
      >(await response.text());
      if (result.type !== 'success') {
        if (result.type === 'failure') message = result.data!.error;
        throw new Error(message);
      }
      acknowledgeAssignment(result.data!.assignment);
      schedulingInputs.delete(bookingId);

      // Show success indicator briefly
      showSaveSuccess = true;
    } catch (cause) {
      // The save handler retains actionable per-booking feedback and scheduler dirty work.
      schedulingInputs.set(bookingId, {
        ...schedulingInputs.get(bookingId)!,
        phase: 'failed',
        error: message,
      });
      throw cause;
    } finally {
      loadingBookings.delete(bookingId);
    }
  }, 0);

  function hasPendingWork(): boolean {
    return (
      autoSave.hasPending() ||
      teamInputs.size > 0 ||
      [...schedulingInputs.values()].some((input) => input.phase !== 'approval')
    );
  }

  const hasPending = $derived(hasPendingWork());
  const unregisterPendingWork = useAdminPendingWork().register(hasPendingWork);

  beforeNavigate((navigation) => {
    // Full-document exits retain the existing beforeunload warning; reused pages keep their work.
    if (
      navigation.willUnload ||
      navigation.to?.route.id === navigation.from?.route.id ||
      !hasPendingWork()
    )
      return;
    if (
      !window.confirm(
        'Nicht gespeicherte Zuweisungs- oder Teamänderungen können verloren gehen. Möchtest du diese Seite verlassen? Ausstehende Speichervorgänge können noch beginnen oder abgeschlossen werden, bevor der Seitenwechsel abgeschlossen ist.',
      )
    )
      navigation.cancel();
  });

  onMount(() => {
    // Register beforeunload warning
    return registerBeforeUnload(hasPendingWork);
  });

  onDestroy(() => {
    disposed = true;
    detailsControlFocus = null;
    unregisterPendingWork();
    // Cleanup
    autoSave.cancel(null);
  });

  function handleCapacityOverride(slotId: string, enabled: boolean): void {
    if (!canEdit || data.bookingsError || data.error) return;
    if (enabled) capacityOverrides.add(slotId);
    else capacityOverrides.delete(slotId);
  }

  // Handle assignment changes
  function handleAssign(bookingId: string, timeSlotId: string | null): void {
    if (!canEdit || schedulingInputs.has(bookingId)) return;
    if ((assignments.get(bookingId) ?? null) === timeSlotId) return;
    stageAssignment(bookingId, { assigned_time_slot: timeSlotId }, null, undefined);
  }

  function handleAssignTeam(
    bookingId: string,
    timeSlotId: string | null,
    teamId: string | null,
  ): void {
    if (!canEdit || schedulingInputs.has(bookingId)) return;
    if (teamId === null) {
      const booking = bookings.find((booking) => booking.documentId === bookingId)!;
      if (booking.confirmation?.assigned_team) {
        stageAssignment(bookingId, { assigned_team: null }, timeSlotId, undefined);
      }
      return;
    }
    if (timeSlotId === null) return;
    stageAssignment(
      bookingId,
      { assigned_time_slot: timeSlotId, assigned_team: teamId },
      timeSlotId,
      undefined,
    );
  }

  function assignmentWarnings(
    booking: AdminBooking,
    patch: AssignmentPatch,
    sourceSlotId: string | null,
  ): string[] {
    const sourceSlot =
      sourceSlotId !== null &&
      patch.assigned_team !== null &&
      ('assigned_time_slot' in patch || 'assigned_team' in patch)
        ? data.timeSlots.find((slot) => slot.documentId === sourceSlotId)
        : undefined;
    const candidate = planningCandidate(booking, patch, data.timeSlots, teams ?? []);
    const overlap = planningOverlapWarning(
      candidate,
      bookings,
      new Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
    return [planningDayWarning(booking, candidate, sourceSlot), overlap].filter(
      (warning): warning is string => warning !== null,
    );
  }

  function stageAssignment(
    bookingId: string,
    patch: AssignmentPatch,
    sourceSlotId: string | null,
    timeValue: string | undefined,
  ): void {
    const booking = bookings.find((booking) => booking.documentId === bookingId)!;
    const retryRemoval =
      patch.assigned_team === null && schedulingInputs.get(bookingId)?.phase === 'refreshing';
    if (
      patch.assigned_team !== null &&
      ('assigned_time_slot' in patch || 'assigned_team' in patch)
    ) {
      let assignedTeam = booking.confirmation?.assigned_team ?? null;
      if ('assigned_team' in patch) {
        const selectedTeam = teams?.find((team) => team.documentId === patch.assigned_team);
        if (selectedTeam === undefined) {
          schedulingInputs.set(bookingId, {
            patch,
            sourceSlotId,
            timeValue,
            phase: 'failed',
            error:
              'Das gewählte Team ist nicht mehr verfügbar. Stelle den gespeicherten Wert wieder her und wähle anschließend ein anderes Team.',
          });
          return;
        }
        assignedTeam = selectedTeam;
      }
      try {
        patch = planningAssignmentPatch(
          booking,
          'assigned_time_slot' in patch
            ? (data.timeSlots.find((slot) => slot.documentId === patch.assigned_time_slot) ?? null)
            : (booking.confirmation?.assigned_time_slot ?? null),
          assignedTeam,
        );
      } catch {
        schedulingInputs.set(bookingId, {
          patch,
          sourceSlotId,
          timeValue,
          phase: 'failed',
          error:
            'Der gespeicherte Termin ist ungültig. Stelle den gespeicherten Wert wieder her und korrigiere den Termin im E-Mail-Bereich.',
        });
        return;
      }
    }
    if (!Object.keys(patch).length) {
      schedulingInputs.delete(bookingId);
      return;
    }
    const timeSlotId =
      'assigned_time_slot' in patch
        ? patch.assigned_time_slot
        : (assignments.get(bookingId) ?? null);
    if (!isAssignmentWithinCapacity(bookingId, patch)) {
      schedulingInputs.set(bookingId, {
        patch,
        sourceSlotId,
        timeValue,
        phase: 'failed',
        error: capacityError,
      });
      return;
    }

    // Check if confirmation has been sent or the selected slot needs exception approval
    if (
      (needsConfirmationWarning(booking) && hasFamilyVisiblePlanningChange(booking, patch)) ||
      ('assigned_time_slot' in patch && isOutsidePreferences(booking, timeSlotId)) ||
      assignmentWarnings(booking, patch, sourceSlotId).length > 0
    ) {
      // A completed read must not take ownership of another booking's open approval.
      if (confirmDialogState.open && confirmDialogState.bookingId !== bookingId) {
        schedulingInputs.set(bookingId, {
          patch,
          sourceSlotId,
          timeValue,
          phase: 'failed',
          error:
            'Für eine andere Buchung ist noch eine Bestätigung offen. Schließe diese zuerst ab und versuche diese Änderung danach erneut.',
        });
        return;
      }
      // Show confirmation dialog
      schedulingInputs.set(bookingId, {
        patch,
        sourceSlotId,
        timeValue,
        phase: retryRemoval ? 'retry-approval' : 'approval',
      });
      confirmDialogState = {
        open: true,
        bookingId,
      };
      return;
    }

    // Proceed with assignment
    proceedWithAssignment(bookingId, { patch, sourceSlotId, timeValue, phase: 'saving' });
  }

  function proceedWithAssignment(bookingId: string, input: AssignmentInput): void {
    showSaveSuccess = false;
    schedulingInputs.set(bookingId, { ...input, phase: 'saving', error: undefined });

    // Trigger auto-save
    autoSave.debouncedSave(bookingId, input.patch);
  }

  function handleConfirmProceed(): void {
    const { bookingId } = confirmDialogState;
    if (bookingId && canEdit) {
      // Approval stages the edit; only a successful atomic write resets the sent flag.
      proceedWithAssignment(bookingId, schedulingInputs.get(bookingId)!);
      confirmDialogState = { open: false, bookingId: null };
      return;
    }
    handleConfirmCancel();
  }

  function handleConfirmCancel(): void {
    const bookingId = confirmDialogState.bookingId;
    if (bookingId) {
      const input = schedulingInputs.get(bookingId)!;
      if (input.phase === 'retry-approval') {
        schedulingInputs.set(bookingId, {
          ...input,
          phase: 'failed',
          error:
            'Die Team-Entfernung wurde nicht gespeichert. Prüfe den aktuellen Stand erneut oder stelle den gespeicherten Wert wieder her.',
        });
      } else restoreSaved(bookingId);
    }
    confirmDialogState = { open: false, bookingId: null };
  }

  // Get confirmation dialog message
  function getConfirmMessage(): string {
    const { bookingId } = confirmDialogState;
    const booking = bookings.find((booking) => booking.documentId === bookingId);
    if (!booking) return '';
    const input = schedulingInputs.get(booking.documentId)!;
    const patch = input.patch;

    const name = getBookingName(booking);
    const email = booking.contact_person.email || 'Keine E-Mail';

    const warnings: string[] = [];
    const timeSlotId = patch.assigned_time_slot;
    if (timeSlotId && isOutsidePreferences(booking, timeSlotId)) {
      const slot = data.timeSlots.find((slot) => slot.documentId === timeSlotId)!;
      warnings.push(
        `Der Zeitslot ${formatPlanningSlot(slot, new Intl.DateTimeFormat().resolvedOptions().timeZone)} liegt außerhalb der gewählten Wunschzeiten. Möchtest du diese Ausnahme zuweisen?`,
      );
    }
    warnings.push(...assignmentWarnings(booking, patch, input.sourceSlotId));
    if (needsConfirmationWarning(booking) && hasFamilyVisiblePlanningChange(booking, patch)) {
      warnings.push(confirmationChangeWarning);
    }
    warnings.push(describeChange(booking, patch));
    return `Name: ${name}\nE-Mail: ${email}\n\n${warnings.join('\n\n')}\n\nMöchtest du fortfahren?`;
  }

  function describeChange(booking: AdminBooking, patch: AssignmentPatch): string {
    const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    const candidate = planningCandidate(booking, patch, data.timeSlots, teams ?? []);
    const retained =
      patch.assigned_team !== null &&
      booking.confirmation?.confirmation_sent &&
      getPlanningAppointment(booking) !== undefined &&
      candidate.confirmation?.assigned_time_slot &&
      ('assigned_time_slot' in patch || 'assigned_team' in patch);
    const original = booking.confirmation?.assigned_time_slot;
    const nextSlot = candidate.confirmation?.assigned_time_slot;
    const references =
      'assigned_time_slot' in patch
        ? `\nBisheriger Zeitslot: ${original ? formatPlanningSlot(original, timeZone) : 'Nicht zugewiesen'}\nZeitslot danach: ${nextSlot ? formatPlanningSlot(nextSlot, timeZone) : 'Nicht zugewiesen'}`
        : '';
    const team = candidate.confirmation?.assigned_team;
    const removal = patch.assigned_team === null ? `\n${describeTeamRemoval(booking)}` : '';
    return `Bisher: ${formatPlanningAppointment(booking, timeZone)}\nDanach: ${formatPlanningAppointment(candidate, timeZone)}${references}\nTeam danach: ${team ? `${team.name} (${team.date})` : 'Nicht zugewiesen'}${retained ? '\nDer vollständige bisherige Termin bleibt erhalten.' : ''}${removal}`;
  }

  async function refreshRemoval(bookingId: string, input: AssignmentInput): Promise<void> {
    showSaveSuccess = false;
    schedulingInputs.set(bookingId, { ...input, phase: 'refreshing', error: undefined });
    const fallback =
      'Aktueller Buchungsstand konnte nicht geladen werden. Versuche es erneut oder stelle den gespeicherten Wert wieder her.';
    let message = fallback;
    try {
      const body = new FormData();
      body.set('bookingId', bookingId);
      const response = await fetch('?/refreshAssignment', { method: 'POST', body });
      const result = deserialize<{ assignment: SavedAssignment | null }, { error: string }>(
        await response.text(),
      );
      if (disposed) return;
      if (result.type !== 'success') {
        if (result.type === 'failure') message = result.data?.error ?? fallback;
        throw new Error(message);
      }
      const saved = result.data!.assignment;
      const booking = bookings.find((booking) => booking.documentId === bookingId)!;
      if (saved) acknowledgeAssignment(saved);
      else booking.confirmation = undefined;
      if (!booking.confirmation?.assigned_team) {
        schedulingInputs.delete(bookingId);
        return;
      }
      if (!canEdit) {
        message =
          'Die Bearbeitung ist derzeit gesperrt. Stelle den gespeicherten Wert wieder her oder lade die Seite neu.';
        throw new Error(message);
      }
      stageAssignment(bookingId, input.patch, input.sourceSlotId, input.timeValue);
    } catch {
      if (disposed) return;
      schedulingInputs.set(bookingId, { ...input, phase: 'failed', error: message });
    }
  }

  function retry(bookingId: string): void {
    const input = schedulingInputs.get(bookingId);
    if (!canEdit || input?.phase !== 'failed') return;
    autoSave.cancel([bookingId]);
    if (input.patch.assigned_team === null) {
      void refreshRemoval(bookingId, input);
      return;
    }
    stageAssignment(bookingId, input.patch, input.sourceSlotId, input.timeValue);
  }

  function restoreSaved(bookingId: string): void {
    if (loadingBookings.has(bookingId) || schedulingInputs.get(bookingId)?.phase === 'refreshing')
      return;
    autoSave.cancel([bookingId]);
    schedulingInputs.delete(bookingId);
  }

  function handleTimeEdit(
    bookingId: string,
    timeValue: string,
    sourceSlotId: string | null,
    complete: boolean,
  ): void {
    const input = schedulingInputs.get(bookingId);
    if (!canEdit || (input && (input.phase !== 'input' || input.sourceSlotId !== sourceSlotId))) {
      return;
    }
    const booking = bookings.find((booking) => booking.documentId === bookingId)!;
    if (!booking.confirmation?.assigned_time_slot) return;
    if (!complete && timeValue === localPlanningTime(booking)) {
      schedulingInputs.delete(bookingId);
      return;
    }
    schedulingInputs.set(bookingId, { patch: {}, phase: 'input', sourceSlotId, timeValue });
    if (!complete) return;
    let override: string | null;
    try {
      override = planningTimeOverride(booking, timeValue);
    } catch {
      schedulingInputs.set(bookingId, {
        patch: {},
        phase: 'input',
        sourceSlotId,
        timeValue,
        error:
          'Gib eine vollständige gültige Uhrzeit ein oder stelle den gespeicherten Wert wieder her.',
      });
      return;
    }
    if (override === (booking.confirmation.assigned_time_slot_overwrite ?? null)) {
      schedulingInputs.delete(bookingId);
      return;
    }
    stageAssignment(bookingId, { assigned_time_slot_overwrite: override }, sourceSlotId, timeValue);
  }

  function recordDetailsControlFocus(event: Event): void {
    if (
      (event.target instanceof HTMLSelectElement || event.target instanceof HTMLInputElement) &&
      detailsBookingId !== null
    ) {
      detailsControlFocus = { bookingId: detailsBookingId, control: event.target };
    }
  }

  function openDetails(bookingId: string): void {
    const origin = document.activeElement;
    detailsOrigin =
      origin instanceof HTMLElement
        ? {
            row: origin.closest<HTMLElement>('[data-booking-id]'),
            summary:
              origin.closest('details')?.querySelector<HTMLElement>(':scope > summary') ?? null,
          }
        : null;
    detailsBookingId = bookingId;
  }

  function closeDetails(): void {
    const origin = detailsOrigin;
    detailsOrigin = null;
    detailsControlFocus = null;
    detailsBookingId = null;
    // Native close restores focus first; only replace a lost return target.
    void tick().then(() => {
      if (disposed || detailsBookingId !== null || !pageHeading?.isConnected || hasVisibleFocus())
        return;
      const target = [origin?.row, origin?.summary, pageHeading].find(
        (element) => element?.isConnected && element.getClientRects().length > 0,
      );
      target?.focus();
    });
  }

  function createTeam(date: string): void {
    const key = `create:${date}`;
    if (!canEdit || teams === null || teamInputs.has(key)) return;
    const names = new Set(teams.filter((team) => team.date === date).map((team) => team.name));
    let number = 1;
    while (names.has(`Team ${number}`)) number++;
    showSaveSuccess = false;
    teamInputs.set(key, { operation: 'create', name: `Team ${number}`, date, phase: 'input' });
  }

  function editTeamName(
    key: string,
    name: string,
    complete: boolean,
  ): Promise<DailyTeam | undefined> | undefined {
    if (!canEdit || teams === null) return;
    const input = teamInputs.get(key);
    if (input && input.phase !== 'input') return;
    const team = teams.find((team) => team.documentId === key);
    if (!input && !team) return;
    if (team && (complete ? name.trim() : name) === team.name) {
      teamInputs.delete(key);
      return;
    }
    showSaveSuccess = false;
    teamInputs.set(key, {
      operation: input?.operation ?? 'rename',
      name,
      date: input?.date ?? team!.date,
      phase: 'input',
      ...(complete && !name.trim()
        ? {
            error:
              'Gib einen nicht leeren Teamnamen ein oder stelle den gespeicherten Wert wieder her.',
          }
        : {}),
    });
    if (complete && name.trim()) return saveTeam(key);
  }

  function deleteTeam(teamId: string): void {
    if (!canEdit || teams === null || teamInputs.has(teamId)) return;
    const team = teams.find((team) => team.documentId === teamId);
    if (!team) return;
    teamInputs.set(teamId, {
      operation: 'delete',
      name: team.name,
      date: team.date,
      phase: 'input',
    });
    void saveTeam(teamId);
  }

  async function saveTeam(key: string): Promise<DailyTeam | undefined> {
    const input = teamInputs.get(key);
    if (!canEdit || !input || input.phase === 'saving') return;
    showSaveSuccess = false;
    teamInputs.set(key, { ...input, phase: 'saving', error: undefined });
    const fallback =
      'Die Teamänderung konnte nicht gespeichert werden. Prüfe deine Verbindung und versuche es erneut oder verwirf die Änderung.';
    let message = fallback;
    try {
      const body = new FormData();
      if (input.operation === 'create') body.set('date', input.date);
      else body.set('teamId', key);
      if (input.operation !== 'delete') body.set('name', input.name.trim());
      const response = await fetch(`?/${input.operation}Team`, { method: 'POST', body });
      const result = deserialize<{ team?: DailyTeam; deletedTeamId?: string }, { error: string }>(
        await response.text(),
      );
      if (result.type !== 'success') {
        if (result.type === 'failure') message = result.data?.error ?? fallback;
        throw new Error(message);
      }
      if (input.operation === 'delete') {
        teams = teams!.filter((team) => team.documentId !== result.data!.deletedTeamId);
      } else {
        const saved = result.data!.team!;
        teams =
          input.operation === 'create'
            ? [...teams!, saved]
            : teams!.map((team) => (team.documentId === key ? saved : team));
        for (const booking of bookings) {
          if (booking.confirmation?.assigned_team?.documentId === saved.documentId) {
            booking.confirmation.assigned_team = saved;
          }
        }
      }
      teamInputs.delete(key);
      showSaveSuccess = true;
      return result.data!.team;
    } catch {
      teamInputs.set(key, { ...input, phase: 'failed', error: message });
    }
  }

  function restoreTeam(key: string): void {
    if (!canEdit || teamInputs.get(key)?.phase === 'saving') return;
    teamInputs.delete(key);
  }
</script>

{#snippet detailField(label: string, value: string | undefined)}
  <div>
    <dt class="font-semibold">{label}</dt>
    <dd class="whitespace-pre-line">{trim(value) || 'Nicht angegeben'}</dd>
  </div>
{/snippet}

{#snippet pendingFeedback(booking: AdminBooking, input: AssignmentInput)}
  {@const bookingId = booking.documentId}
  {#if input.phase !== 'approval'}
    <section
      role="group"
      aria-label={`Nicht gespeichert: ${getBookingName(booking)}`}
      class="mb-4 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"
    >
      <p class="font-semibold">
        Nicht gespeichert: {getBookingName(booking)}
        {input.phase === 'saving'
          ? ' · Wird gespeichert …'
          : input.phase === 'refreshing'
            ? ' · Aktueller Stand wird geladen …'
            : ''}
      </p>
      {#if input.phase === 'input'}
        <p>Uhrzeit noch nicht abgeschlossen: {input.timeValue || 'Unvollständig'}</p>
      {:else}
        <p class="whitespace-pre-line">{describeChange(booking, input.patch)}</p>
      {/if}
      {#if input.error}<p role="alert">{input.error}</p>{/if}
      {#if input.phase === 'failed'}
        <button type="button" class="mr-3 underline" onclick={() => retry(bookingId)}>
          Erneut versuchen
        </button>
      {/if}
      {#if input.phase !== 'saving' && input.phase !== 'refreshing'}
        <button type="button" class="underline" onclick={() => restoreSaved(bookingId)}>
          Gespeicherten Wert wiederherstellen
        </button>
      {/if}
    </section>
  {/if}
{/snippet}

<svelte:head>
  <title>Zeitslot-Zuweisung - Admin</title>
</svelte:head>

<div class="container mx-auto px-4 py-8">
  <div class="mb-6">
    <h1 bind:this={pageHeading} tabindex="-1" class="text-3xl font-bold text-gray-900">
      Zeitslot-Zuweisung
    </h1>
    {#if data.config}
      <p class="mt-2 text-gray-600">
        Weise Buchungen mit Wunschzeiten einen endgültigen Zeitslot zu. Buchungen ohne Wunschzeit
        sind optional.
      </p>
    {/if}
  </div>

  {#if data.error}
    <div class="mb-6 rounded-lg border-2 border-red-300 bg-red-50 p-4">
      <p class="text-red-800">{data.error}</p>
    </div>
  {/if}
  {#if data.teamsError}
    <p role="alert" class="mb-6 rounded-lg border-2 border-red-300 bg-red-50 p-4 text-red-800">
      {data.teamsError}
    </p>
  {/if}

  <div class="mb-4 flex items-center justify-between">
    <div>
      {#if canEdit}
        <span class="rounded-full bg-green-100 px-3 py-1 text-sm text-green-800">
          Bearbeitung aktiviert
        </span>
      {:else}
        <span class="rounded-full bg-yellow-100 px-3 py-1 text-sm text-yellow-800">
          Nur Ansicht
        </span>
      {/if}
    </div>

    <AutoSaveIndicator
      loading={loadingBookings.size > 0 ||
        [...schedulingInputs.values()].some((input) => input.phase === 'refreshing') ||
        [...teamInputs.values()].some((input) => input.phase === 'saving')}
      {error}
      success={showSaveSuccess && !hasPending}
    />
  </div>

  {#each [...schedulingInputs] as [bookingId, input] (bookingId)}
    {@const booking = bookings.find((booking) => booking.documentId === bookingId)!}
    {@render pendingFeedback(booking, input)}
  {/each}

  {#if data.config}
    <DeadlineGate {canEdit} deadlineDate={data.config?.route_planning_deadline}>
      <TimeSlotGrid
        timeSlots={data.timeSlots}
        {bookings}
        {assignments}
        {schedulingInputs}
        {loadingBookings}
        {capacityOverrides}
        onCapacityOverride={handleCapacityOverride}
        canEdit={canEdit && !data.bookingsError && !data.error}
        {teams}
        {teamInputs}
        canEditTeams={canEdit}
        onCreateTeam={createTeam}
        onTeamName={editTeamName}
        onDeleteTeam={deleteTeam}
        onRetryTeam={(key) => {
          if (teamInputs.get(key)?.phase === 'failed') void saveTeam(key);
        }}
        onRestoreTeam={restoreTeam}
        onAssign={handleAssign}
        onAssignTeam={handleAssignTeam}
        onTimeEdit={handleTimeEdit}
        onShowDetails={openDetails}
      />
    </DeadlineGate>
  {/if}
</div>

<ConfirmDialog
  open={detailsBooking !== undefined}
  title="Buchungsdetails"
  message=""
  onConfirm={closeDetails}
  onCancel={closeDetails}
>
  {#snippet content(titleId)}
    <section
      class="max-h-[90dvh] w-full max-w-xl min-w-0 overflow-y-auto rounded-lg bg-white p-6 break-words shadow-xl"
      data-testid="booking-details"
      onchange={recordDetailsControlFocus}
    >
      {#if detailsBooking}
        {@const bookingId = detailsBooking.documentId}
        {@const confirmation = detailsBooking.confirmation}
        {@const original = confirmation?.assigned_time_slot}
        {@const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone}
        {@const input = schedulingInputs.get(bookingId)}
        {@const conflicts = getPlanningConflicts(detailsBooking, bookings)}
        <h2 id={titleId} class="mb-4 text-xl font-semibold text-gray-900">
          Buchungsdetails: {getBookingName(detailsBooking)}
        </h2>
        <p class="text-sm text-gray-800" data-testid="effective-appointment">
          Termin: {formatPlanningAppointment(detailsBooking, timeZone)}
          {#if confirmation?.assigned_team}
            · Team: {confirmation.assigned_team.name} ({confirmation.assigned_team.date})
          {/if}
        </p>
        {#if conflicts.length > 0}
          <section
            class="mt-3 rounded border border-amber-300 bg-amber-50 p-3 text-sm"
            data-testid="booking-conflicts"
            aria-label="Zeitkonflikte"
          >
            <h3 class="font-semibold">Zeitkonflikte ({conflicts.length})</h3>
            <p>
              {getBookingName(detailsBooking)}: {formatPlanningInterval(
                getPlanningInterval(detailsBooking)!,
                timeZone,
              )}
            </p>
            <ul class="mt-2 space-y-1">
              {#each conflicts as conflict (conflict.documentId)}
                <li>
                  {getBookingName(conflict)}: {formatPlanningInterval(
                    getPlanningInterval(conflict)!,
                    timeZone,
                  )}
                </li>
              {/each}
            </ul>
            <p class="mt-2 text-xs">{planningConflictExplanation}</p>
          </section>
        {/if}
        <p class="mt-1 text-sm font-medium text-gray-800" data-testid="confirmation-status">
          {#if isReadyForConfirmation(detailsBooking)}
            Bestätigung ausstehend
          {:else if confirmation?.confirmation_sent === true}
            Als gesendet markiert
          {:else}
            Vor einer Bestätigung ist ein Zeitslot nötig
          {/if}
        </p>
        {#if isReadyForConfirmation(detailsBooking)}
          <a
            href={resolve(`/admin/send-emails?bookingId=${encodeURIComponent(bookingId)}`)}
            class="mt-1 inline-block text-sm text-blue-700 underline hover:text-blue-900"
            >Bestätigung vorbereiten</a
          >
        {/if}
        {#if original && confirmation?.assigned_time_slot_overwrite && Date.parse(confirmation.assigned_time_slot_overwrite) !== Date.parse(original.start)}
          <p class="mt-1 text-sm" data-testid="original-slot-reference">
            Ursprünglicher Zeitslot: {formatPlanningSlot(original, timeZone)}
          </p>
        {/if}
        {#if input}
          {@render pendingFeedback(detailsBooking, input)}
        {/if}
        {#if data.config}
          <BookingSlotChooser
            booking={detailsBooking}
            timeSlots={data.timeSlots}
            {timeZone}
            {assignments}
            {capacityOverrides}
            canEdit={canEdit &&
              !data.bookingsError &&
              !data.error &&
              !schedulingInputs.has(bookingId)}
            onAssign={handleAssign}
          />
          <BookingSchedulingControls
            booking={detailsBooking}
            {bookings}
            timeSlot={data.timeSlots.find((slot) => slot.documentId === original?.documentId) ??
              null}
            slotDate={planningDate(original?.start) ?? undefined}
            {teams}
            {teamCounts}
            {assignments}
            {input}
            allowCapacityOverride={!!original && capacityOverrides.has(original.documentId)}
            canEdit={canEdit && !data.bookingsError && !data.error && !!original}
            showTeam={true}
            onAssignTeam={handleAssignTeam}
            onTimeEdit={handleTimeEdit}
          />
        {/if}
        <dl class="mt-4 space-y-3 text-sm break-words text-gray-700">
          <div>
            <dt class="font-semibold">Gewählte Zeitfenster</dt>
            <dd>
              {#each detailsBooking.time_slots ?? [] as slot (slot.documentId)}
                <p>
                  {new Date(slot.start).toLocaleString('de-DE')} – {new Date(
                    slot.end,
                  ).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}
                </p>
              {:else}
                Keine Zeitfenster gewählt
              {/each}
            </dd>
          </div>
          {@render detailField('Kontakt', getBookingName(detailsBooking))}
          {@render detailField('E-Mail', detailsBooking.contact_person?.email)}
          {@render detailField('Telefon', detailsBooking.contact_person?.phone_number)}
          {@render detailField('Adresse', formatBookingAddress(detailsBooking.location))}
          {@render detailField('Geschenkablage', detailsBooking.present_location)}
        </dl>
        <h3 class="mt-4 font-semibold text-gray-900">Kinder</h3>
        {#each detailsBooking.children ?? [] as child, index (index)}
          <dl
            class="mt-2 space-y-1 border-l-2 border-gray-200 pl-3 text-sm break-words text-gray-700"
          >
            {@render detailField('Name', child.name)}
            {@render detailField('Erkennungsmerkmal', child.identification_trait)}
            {@render detailField('Ansprache', child.speech)}
          </dl>
        {:else}
          <p class="text-sm text-gray-700">Keine Kinder angegeben</p>
        {/each}
        <dl class="mt-4 text-sm break-words text-gray-700">
          {@render detailField('Weitere Hinweise', detailsBooking.additional_notes)}
        </dl>
      {/if}
      <button
        type="button"
        class="mt-6 rounded-lg border border-gray-300 px-4 py-2 text-gray-700 hover:bg-gray-50"
        onclick={closeDetails}
      >
        Schließen
      </button>
    </section>
  {/snippet}
</ConfirmDialog>

<ConfirmDialog
  open={confirmDialogState.open}
  title="Bestätigung erforderlich"
  message={getConfirmMessage()}
  confirmText="Ja, fortfahren"
  cancelText="Abbrechen"
  onConfirm={handleConfirmProceed}
  onCancel={handleConfirmCancel}
/>

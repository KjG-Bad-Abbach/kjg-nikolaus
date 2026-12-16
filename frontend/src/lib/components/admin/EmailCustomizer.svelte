<script module lang="ts">
  import { getContext, setContext, type Snippet } from 'svelte';
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';
  import { deserialize } from '$app/forms';
  import { resolve } from '$app/paths';
  import { isAppointmentTimestamp } from '@kjg/booking-completion/appointment';
  import type {
    AdminBooking,
    AssignmentPatch,
    DailyTeam,
    PlanningTimeSlot,
  } from '$lib/types/admin';
  import {
    compareTeamNames,
    formatPlanningAppointment,
    getPlanningAppointment,
    hasFamilyVisiblePlanningChange,
    planningCandidate,
    planningOverlapWarning,
    roundedVisitTime_ms,
    teamDayWarning,
    toLocalAppointment,
    VISIT_TIME_STEP_s,
  } from '$lib/utils/bookingPlanning';
  import type { BookingCustomization } from '$lib/stores/emailSelectionStore.svelte';
  import {
    assignmentConfirmation,
    type SavedAssignment,
  } from '$lib/stores/emailSelectionStore.svelte';
  import {
    confirmationChangeWarning,
    needsConfirmationWarning,
  } from '$lib/utils/confirmationWarning.svelte';

  export type CustomizationInputs = Partial<Record<keyof BookingCustomization, string>>;
  export type VisitField = 'appointment' | 'team' | 'hint';
  type HintPatch = { additional_hint_text: string };
  type VisitPatch = AssignmentPatch | HintPatch;
  type VisitWork = { patch?: VisitPatch; saving?: boolean; error?: string };
  const draftContext = Symbol('visit-drafts');
  const assignmentSaveError =
    'Die Zuweisung konnte nicht gespeichert werden. Prüfe deine Verbindung und versuche es erneut.';

  export async function savePlanningAssignment(
    url: string,
    bookingId: string,
    patch: AssignmentPatch,
    allowCapacityOverride: boolean,
    expectedOwnerId: number | null,
  ): Promise<SavedAssignment> {
    const body = new FormData();
    body.set('bookingId', bookingId);
    if (expectedOwnerId !== null) body.set('expectedOwnerId', String(expectedOwnerId));
    if ('assigned_time_slot' in patch) body.set('timeSlotId', patch.assigned_time_slot ?? '');
    if ('assigned_team' in patch) body.set('teamId', patch.assigned_team ?? '');
    if ('assigned_time_slot_overwrite' in patch) {
      body.set('assigned_time_slot_overwrite', JSON.stringify(patch.assigned_time_slot_overwrite));
    }
    if (allowCapacityOverride) body.set('allow_capacity_override', JSON.stringify(true));
    type SaveResult = ReturnType<
      typeof deserialize<{ assignment: SavedAssignment }, { error: string }>
    >;
    let result: SaveResult;
    try {
      const response = await fetch(url, { method: 'POST', body });
      result = deserialize(await response.text());
    } catch {
      throw new Error(assignmentSaveError);
    }
    if (result.type === 'success' && result.data?.assignment?.bookingId === bookingId) {
      return result.data.assignment;
    }
    throw new Error((result.type === 'failure' && result.data?.error) || assignmentSaveError);
  }

  export async function refreshPlanningAssignment(
    url: string,
    bookingId: string,
    expectedOwnerId: number | null,
  ): Promise<SavedAssignment | null> {
    const body = new FormData();
    body.set('bookingId', bookingId);
    if (expectedOwnerId !== null) body.set('expectedOwnerId', String(expectedOwnerId));
    const response = await fetch(url, { method: 'POST', body });
    const result = deserialize<{ assignment: SavedAssignment | null }, { error: string }>(
      await response.text(),
    );
    if (
      result.type === 'success' &&
      (result.data?.assignment === null || result.data?.assignment?.bookingId === bookingId)
    ) {
      return result.data.assignment;
    }
    throw new Error(
      (result.type === 'failure' && result.data?.error) ||
        'Der aktuelle Besuchsplan konnte nicht geprüft werden.',
    );
  }

  export async function saveBookingCustomization(
    url: string,
    bookingId: string,
    patch: BookingCustomization,
    expectedOwnerId: number,
  ): Promise<SavedAssignment> {
    const body = new FormData();
    body.set('bookingId', bookingId);
    body.set('customization', JSON.stringify(patch));
    body.set('expectedOwnerId', String(expectedOwnerId));
    const response = await fetch(url, { method: 'POST', body });
    const result = deserialize<{ customization: SavedAssignment }, { error: string }>(
      await response.text(),
    );
    if (result.type !== 'success') {
      throw new Error(
        result.type === 'failure'
          ? result.data!.error
          : 'Die Anpassungen konnten nicht gespeichert werden. Bitte versuche es erneut.',
      );
    }
    return result.data!.customization;
  }

  export function visitPatchField(patch: VisitPatch | undefined): VisitField | undefined {
    if (!patch) return undefined;
    if ('additional_hint_text' in patch) return 'hint';
    return 'assigned_time_slot_overwrite' in patch ? 'appointment' : 'team';
  }

  export function appointmentAssignmentPatch(
    booking: AdminBooking,
    time: string | null,
  ): AssignmentPatch {
    return {
      assigned_time_slot_overwrite: time,
      ...(time === null &&
      !booking.confirmation?.assigned_time_slot &&
      booking.confirmation?.assigned_team
        ? { assigned_team: null }
        : {}),
    };
  }

  export function describeCurrentVisit(booking: AdminBooking, timeZone: string): string {
    const team = booking.confirmation?.assigned_team;
    return `${formatPlanningAppointment(booking, timeZone)}${team ? ` · ${team.name}` : ''}`;
  }

  export function provideVisitDrafts(
    inventory: () => DailyTeam[] | null,
    canEdit: () => boolean,
    slots: () => PlanningTimeSlot[],
    bookings: () => AdminBooking[],
    owner: () => number | null,
    hasStoredHintDraft: (bookingId: string) => boolean,
  ) {
    const work = new SvelteMap<string, VisitWork>();
    const receipts = new SvelteMap<
      string,
      { saved: SavedAssignment | null; source: AdminBooking[] }
    >();
    type Listener = (bookingId: string, saved: SavedAssignment | null) => void;
    const listeners = new SvelteSet<Listener>();
    const hintWriteGuards = new SvelteSet<(bookingId: string) => boolean>();
    function guardHintWrites(guard: (bookingId: string) => boolean): () => void {
      const ownerId = owner();
      const applies = (bookingId: string): boolean => owner() === ownerId && guard(bookingId);
      hintWriteGuards.add(applies);
      return () => {
        hintWriteGuards.delete(applies);
      };
    }
    function hintWriteBlocked(bookingId: string): boolean {
      for (const guard of hintWriteGuards) {
        if (guard(bookingId)) return true;
      }
      return hasStoredHintDraft(bookingId);
    }
    function subscribe(listener: Listener): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
    function publish(bookingId: string, saved: SavedAssignment | null): void {
      receipts.set(bookingId, { saved, source: bookings() });
      for (const listener of listeners) listener(bookingId, saved);
    }
    function acknowledged(booking: AdminBooking): AdminBooking {
      const receipt = receipts.get(booking.documentId);
      if (!receipt || receipt.source !== bookings()) return booking;
      const { saved } = receipt;
      return { ...booking, confirmation: saved ? assignmentConfirmation(saved) : undefined };
    }
    function write(bookingId: string, patch: AssignmentPatch): Promise<SavedAssignment> {
      return savePlanningAssignment(
        `${resolve('/admin/assign-slots')}?/saveAssignment`,
        bookingId,
        patch,
        false,
        owner(),
      );
    }
    function refresh(bookingId: string): Promise<SavedAssignment | null> {
      return refreshPlanningAssignment(
        `${resolve('/admin/assign-slots')}?/refreshAssignment`,
        bookingId,
        owner(),
      );
    }
    async function writeHint(
      bookingId: string,
      patch: HintPatch,
      ownerId: number,
    ): Promise<SavedAssignment> {
      const saved = await saveBookingCustomization(
        `${resolve('/admin/send-emails')}?/saveCustomization`,
        bookingId,
        patch,
        ownerId,
      );
      if (saved?.bookingId === bookingId) return saved;
      throw new Error(
        'Die Anpassungen konnten nicht gespeichert werden. Bitte versuche es erneut.',
      );
    }
    async function save(bookingId: string, patch: VisitPatch): Promise<void> {
      if (!canEdit() || work.get(bookingId)?.saving) return;
      const ownerId = owner();
      const request =
        'additional_hint_text' in patch
          ? ownerId === null || hintWriteBlocked(bookingId)
            ? null
            : () => writeHint(bookingId, patch, ownerId)
          : () => write(bookingId, patch);
      if (!request) return;
      const current = { patch, saving: true };
      work.set(bookingId, current);
      try {
        const saved = await request();
        if (work.get(bookingId) !== current) return;
        publish(bookingId, saved);
        work.delete(bookingId);
      } catch (error) {
        if (work.get(bookingId) === current) {
          work.set(bookingId, {
            patch,
            error: error instanceof Error ? error.message : 'Speichern fehlgeschlagen.',
          });
        }
      }
    }
    async function retry(
      booking: AdminBooking,
      patch: VisitPatch,
      approve: (current: AdminBooking, patch: VisitPatch, refreshed: boolean) => boolean,
    ): Promise<void> {
      if (
        'additional_hint_text' in patch ||
        (patch.assigned_team !== null && patch.assigned_time_slot_overwrite !== null)
      ) {
        approve(booking, patch, false);
        return;
      }
      const id = booking.documentId;
      const attempt = { patch, saving: true };
      work.set(id, attempt);
      let saved: SavedAssignment | null;
      try {
        saved = await refresh(id);
      } catch {
        if (work.get(id) === attempt) {
          work.set(id, {
            patch,
            error: 'Der aktuelle Besuchsplan konnte nicht geprüft werden. Versuche es erneut.',
          });
        }
        return;
      }
      if (work.get(id) !== attempt) return;
      publish(id, saved);
      work.delete(id);
      if (!saved) return;
      const current = acknowledged(booking);
      const refreshedPatch =
        patch.assigned_time_slot_overwrite === null
          ? appointmentAssignmentPatch(current, null)
          : patch;
      if (
        Object.entries(refreshedPatch).every(([field, value]) => {
          return field === 'assigned_team'
            ? (saved.assigned_team?.documentId ?? null) === value
            : saved.assigned_time_slot_overwrite === value;
        })
      )
        return;
      approve(current, refreshedPatch, true);
    }
    return setContext(draftContext, {
      work,
      receipts,
      acknowledged,
      inventory,
      canEdit,
      slots,
      bookings: () => bookings().map(acknowledged),
      save,
      subscribe,
      guardHintWrites,
      hintWriteBlocked,
      write,
      refresh,
      retry,
      publish,
    });
  }

  export function useVisitDrafts(): ReturnType<typeof provideVisitDrafts> | undefined {
    return getContext(draftContext);
  }

  export function preserveFocusedDraft(event: PointerEvent): void {
    // Explicit restore/reset must not complete the focused input through blur before the click.
    event.preventDefault();
  }

  export function completeVisitTimeOnBlur(
    event: FocusEvent,
    target: HTMLInputElement,
    draftKey: string,
    complete: () => void,
  ): void {
    function leave(event: FocusEvent): void {
      const next = event.relatedTarget;
      if (next === target || !target.isConnected) return;
      if (
        next instanceof HTMLButtonElement &&
        next.dataset.visitTimeDiscard === draftKey &&
        roundedVisitTime_ms(target.valueAsNumber) !== undefined
      ) {
        // Tab can pass through several discard buttons. Complete only on leaving them,
        // and let the existing draft checks ignore completion after activation.
        next.addEventListener('blur', leave, { once: true });
        return;
      }
      complete();
    }

    leave(event);
  }

  function prepareAppointmentDraft(
    target: HTMLInputElement,
    savedTime: string | null,
    eventType: 'change' | 'blur',
  ): 'unchanged' | 'deferred' | 'rounded' | 'unrounded' {
    // A malformed native edit can still expose a value matching the saved time.
    // Leave it for validation rather than discarding it or rounding away the error.
    if (target.validity.badInput || target.validity.customError) return 'unrounded';
    if (target.value === savedTime) return 'unchanged';
    const rounded_ms = roundedVisitTime_ms(target.valueAsNumber);
    if (rounded_ms === undefined) return 'unrounded';
    if (eventType === 'change') return 'deferred';
    target.valueAsNumber = rounded_ms;
    return target.value === savedTime ? 'unchanged' : 'rounded';
  }

  function editVisitTime(target: HTMLInputElement): string | undefined {
    const date = new Date(target.value);
    if (
      !Number.isFinite(date.getTime()) ||
      !target.validity.valid ||
      toLocalAppointment(date.toISOString()) !== target.value
    ) {
      target.setCustomValidity('Wähle ein gültiges Datum und eine gültige Uhrzeit.');
      target.reportValidity();
      return;
    }
    return date.toISOString();
  }

  function visitEditWarnings(
    booking: AdminBooking,
    patch: VisitPatch,
    refreshed: boolean,
    slots: PlanningTimeSlot[],
    teams: DailyTeam[],
    bookings: AdminBooking[],
  ): string[] {
    if ('additional_hint_text' in patch) {
      return needsConfirmationWarning(booking) ? [confirmationChangeWarning] : [];
    }
    const candidate = planningCandidate(booking, patch, slots, teams);
    const timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    return [
      patch.assigned_team === null && patch.assigned_time_slot_overwrite === null
        ? `Besuchstermin und Teamzuweisung entfernen?\n${describeCurrentVisit(booking, timeZone)}`
        : refreshed
          ? `Änderung für den aktuellen Besuchsplan bestätigen?\n${describeCurrentVisit(booking, timeZone)}`
          : null,
      booking.confirmation?.confirmation_sent && hasFamilyVisiblePlanningChange(booking, patch)
        ? 'Der Besuchstermin ändert sich. Die Bestätigung muss erneut versendet werden.'
        : null,
      teamDayWarning(candidate),
      planningOverlapWarning(candidate, bookings, timeZone),
    ].filter((warning): warning is string => !!warning);
  }

  type VisitEditorSurface =
    | { appointmentEditor: Snippet }
    | {
        field: VisitField;
        active: () => boolean;
        settled: () => void;
        finish: () => void;
        cancel: (event: KeyboardEvent) => void;
      };

  export { visitEditor };
</script>

<script lang="ts">
  import { onMount } from 'svelte';
  import { SvelteDate } from 'svelte/reactivity';
  import { getBookingName } from '$lib/utils/bookingName';
  import { formatPlanningSlot, isSameLocalMinute } from '$lib/utils/bookingPlanning';
  import type { CustomizationFieldEdits } from '$lib/utils/customizationDrafts';

  interface Props {
    selectedBookings: AdminBooking[];
    customizations: Map<string, BookingCustomization>;
    inputs: Map<string, CustomizationInputs>;
    failedFields: Map<string, CustomizationFieldEdits>;
    canEdit: (bookingId: string, field: keyof BookingCustomization) => boolean;
    onInput: (
      bookingId: string,
      field: keyof BookingCustomization,
      value: string | undefined,
    ) => void;
    onRetry: (bookingId: string, field: keyof BookingCustomization) => void;
    onRestore: (bookingId: string, field: keyof BookingCustomization) => void;
    onCustomizationChange: (
      bookingId: string,
      field: keyof BookingCustomization,
      value: string | null,
    ) => void;
  }

  let {
    selectedBookings,
    customizations,
    inputs,
    failedFields,
    canEdit,
    onInput,
    onRetry,
    onRestore,
    onCustomizationChange,
  }: Props = $props();

  const instanceId = $props.id();
  const draft = useVisitDrafts();

  // SSR cannot know the browser's zone; wait for mounting instead of guessing.
  let timeZone = $state<string | undefined>();
  const inputErrors = new SvelteMap<string, string>();
  onMount(() => {
    timeZone = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  });

  function getCustomizationValue(
    booking: AdminBooking,
    field: keyof BookingCustomization,
  ): string | null {
    const value = customizations.get(booking.documentId)?.[field];
    return value !== undefined ? value : (booking.confirmation?.[field] ?? null);
  }

  function appointmentError(booking: AdminBooking): string | undefined {
    const override = getCustomizationValue(booking, 'assigned_time_slot_overwrite');
    const timestamp = override ?? booking.confirmation?.assigned_time_slot?.start;
    if (timestamp !== undefined && !isAppointmentTimestamp(timestamp)) {
      return 'Der gespeicherte Termin ist ungültig. Wähle Datum und Uhrzeit neu oder leere das Feld, um den zugewiesenen Zeitslot zu verwenden.';
    }
    return inputErrors.get(booking.documentId);
  }

  function localAppointmentValue(booking: AdminBooking): string {
    if (!timeZone) return '';
    const timestamp =
      getCustomizationValue(booking, 'assigned_time_slot_overwrite') ??
      booking.confirmation?.assigned_time_slot?.start;
    if (!isAppointmentTimestamp(timestamp)) return '';
    const date = new Date(timestamp);
    const pad = (value: number): string => String(value).padStart(2, '0');
    const calendarDate = `${String(date.getFullYear()).padStart(4, '0')}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    const clockTime = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
    return `${calendarDate}T${clockTime}`;
  }

  function appointmentCustomizationValue(
    booking: AdminBooking,
    target: HTMLInputElement,
    rounded: boolean,
  ): string | null | undefined {
    const date = target.value ? new SvelteDate(target.value) : null;
    date?.setSeconds(0, 0);
    const timestamp = date && Number.isFinite(date.getTime()) ? date.toISOString() : null;
    if (
      !target.validity.valid ||
      (date && !isAppointmentTimestamp(timestamp)) ||
      (rounded && toLocalAppointment(timestamp ?? undefined) !== target.value)
    ) {
      inputErrors.set(
        booking.documentId,
        'Gib ein gültiges Datum und eine gültige Uhrzeit ein oder leere das Feld vollständig.',
      );
      return undefined;
    }
    inputErrors.delete(booking.documentId);
    const original = booking.confirmation?.assigned_time_slot?.start;
    return date && isAppointmentTimestamp(original) && isSameLocalMinute(date, new Date(original))
      ? null
      : timestamp;
  }

  async function completeCustomization(
    booking: AdminBooking,
    target: HTMLInputElement | HTMLTextAreaElement,
    eventType: 'change' | 'blur',
  ): Promise<void> {
    // Native removal can blur a still-connected control before teardown.
    await Promise.resolve();
    if (!target.isConnected) return;
    const field =
      target instanceof HTMLInputElement ? 'assigned_time_slot_overwrite' : 'additional_hint_text';
    if (!canEdit(booking.documentId, field)) return;
    if (inputs.get(booking.documentId)?.[field] === undefined) return;
    const raw = target.value;
    let rounded = false;
    if (target instanceof HTMLInputElement) {
      // An empty wizard field still means clearing the override, not a saved appointment.
      const state = prepareAppointmentDraft(
        target,
        localAppointmentValue(booking) || null,
        eventType,
      );
      if (state === 'deferred') return;
      if (state === 'unchanged') {
        inputErrors.delete(booking.documentId);
        onInput(booking.documentId, field, undefined);
        return;
      }
      rounded = state === 'rounded';
    }
    const value =
      target instanceof HTMLInputElement
        ? appointmentCustomizationValue(booking, target, rounded)
        : target.value;
    if (value === undefined) {
      if (rounded) target.value = raw;
      return;
    }
    onCustomizationChange(booking.documentId, field, value);
    onInput(booking.documentId, field, undefined);
    // Keep unapproved input out of the controlled display as well as the autosave queue.
    target.value =
      field === 'assigned_time_slot_overwrite'
        ? localAppointmentValue(booking)
        : (getCustomizationValue(booking, field) ?? '');
  }

  function formatTimeSlot(booking: AdminBooking): string {
    if (!booking.confirmation?.assigned_time_slot) {
      return 'Kein Zeitslot zugewiesen';
    }
    if (!timeZone) return '';
    return formatPlanningSlot(booking.confirmation.assigned_time_slot, timeZone);
  }
</script>

{#snippet visitEditor(
  booking: AdminBooking,
  draft: ReturnType<typeof provideVisitDrafts>,
  teams: DailyTeam[] | null,
  canEdit: boolean,
  mounted: boolean,
  bookings: AdminBooking[],
  surface: VisitEditorSurface,
)}
  {@const bookingId = booking.documentId}
  {@const work = draft.work.get(bookingId)}
  {@const inline = 'field' in surface ? surface : null}
  {@const pending = !inline && visitPatchField(work?.patch) === 'hint' ? undefined : work}
  {@const confirmation = booking.confirmation}
  {@const team = confirmation?.assigned_team}
  {@const edit = (current: AdminBooking, patch: VisitPatch, refreshed: boolean): boolean => {
    if (!canEdit || (inline && !inline.active())) return false;
    const warnings = visitEditWarnings(
      current,
      patch,
      refreshed,
      draft.slots(),
      teams ?? [],
      bookings,
    );
    if (warnings.length && !window.confirm(warnings.join('\n\n'))) return false;
    void draft.save(bookingId, patch).then(inline?.settled);
    return true;
  }}
  {@const failedPatch = inline && pending?.patch}
  {@const savedTime = mounted ? toLocalAppointment(getPlanningAppointment(booking)) : ''}
  {@const appointmentDraftKey = `details-${bookingId}`}
  {@const completeAppointment = (target: HTMLInputElement, eventType: 'change' | 'blur'): void => {
    if (!inline?.active() || target.disabled) return;
    if (eventType === 'blur') {
      // Filling or erasing a partial date may not emit input while the value stays empty.
      if (target.validity.badInput) {
        if (!target.validity.customError) editVisitTime(target);
        return;
      }
      if (savedTime === '' && target.value === '') target.setCustomValidity('');
    }
    if (!draft.work.has(bookingId)) return;
    const state = prepareAppointmentDraft(target, savedTime, eventType);
    if (state === 'unchanged') {
      draft.work.delete(bookingId);
      return;
    }
    if (state === 'deferred' || (state === 'unrounded' && eventType === 'blur')) return;
    const time = editVisitTime(target);
    if (!time) return;
    if (!edit(booking, { assigned_time_slot_overwrite: time }, false)) {
      target.value = savedTime;
      draft.work.delete(bookingId);
    }
  }}
  {@const savedHint = confirmation?.additional_hint_text ?? ''}
  <div class="space-y-2 text-sm text-gray-700">
    {#if pending?.saving}
      <p role="status">Besuchsplanung wird gespeichert …</p>
    {:else if pending}
      <div class="space-x-2">
        {#if pending.error}
          <p role="alert">{pending.error}</p>
          <button
            type="button"
            class="text-blue-700 underline"
            disabled={!canEdit}
            onkeydown={inline?.cancel}
            onclick={async () => {
              if (!pending.patch) return;
              await draft.retry(booking, pending.patch, edit);
              if (!draft.work.get(bookingId)?.saving) inline?.settled();
            }}>Erneut versuchen</button
          >
        {/if}
        <button
          type="button"
          class="text-blue-700 underline"
          data-visit-time-discard={inline?.field === 'appointment'
            ? appointmentDraftKey
            : undefined}
          onkeydown={inline?.cancel}
          onpointerdown={preserveFocusedDraft}
          onclick={() => {
            draft.work.delete(bookingId);
            inline?.finish();
          }}
        >
          {inline?.field === 'hint'
            ? 'Gespeicherte Nachricht wiederherstellen'
            : inline?.field === 'team'
              ? 'Gespeichertes Team wiederherstellen'
              : 'Gespeicherten Termin wiederherstellen'}
        </button>
      </div>
    {/if}
    <div class={inline ? undefined : 'grid gap-2 sm:grid-cols-2'}>
      {#if 'appointmentEditor' in surface}
        {@render surface.appointmentEditor()}
      {:else if inline?.field === 'appointment'}
        <div>
          <input
            type="datetime-local"
            min="0001-01-01T00:00"
            step={VISIT_TIME_STEP_s}
            aria-label="Besuchstermin"
            disabled={!canEdit || !mounted || !!pending?.saving || !!pending?.error}
            class="block w-full min-w-0 rounded border-gray-300 text-sm"
            value={failedPatch && 'assigned_time_slot_overwrite' in failedPatch
              ? toLocalAppointment(failedPatch.assigned_time_slot_overwrite ?? undefined)
              : savedTime}
            onkeydown={inline.cancel}
            oninput={(event) => {
              if (!inline.active()) return;
              event.currentTarget.setCustomValidity('');
              if (event.currentTarget.value === savedTime) draft.work.delete(bookingId);
              else draft.work.set(bookingId, {});
            }}
            onchange={(event) => completeAppointment(event.currentTarget, 'change')}
            onblur={(event) => {
              const target = event.currentTarget;
              completeVisitTimeOnBlur(event, target, appointmentDraftKey, () =>
                completeAppointment(target, 'blur'),
              );
            }}
          />
          {#if confirmation?.assigned_time_slot_overwrite != null}
            <button
              type="button"
              class="mt-1 ml-auto block text-blue-700 underline disabled:text-gray-500"
              disabled={!canEdit || !!pending}
              onkeydown={inline.cancel}
              onclick={() => edit(booking, appointmentAssignmentPatch(booking, null), false)}
            >
              {confirmation.assigned_time_slot
                ? 'Auf Zeitslot-Zeit zurücksetzen'
                : 'Terminüberschreibung löschen'}
            </button>
          {/if}
        </div>
      {/if}
      {#if !inline || inline.field === 'team'}
        {@const selectedTeam =
          failedPatch && 'assigned_team' in failedPatch
            ? failedPatch.assigned_team
            : team?.documentId}
        <label class="block">
          {#if !inline}<span class="mb-1 block font-medium">Team</span>{/if}
          <select
            aria-label={inline ? 'Team' : undefined}
            disabled={!canEdit || teams === null || !!work || !getPlanningAppointment(booking)}
            class="block w-full min-w-0 rounded border-gray-300 text-sm"
            value={selectedTeam ?? ''}
            onkeydown={inline?.cancel}
            onchange={(event) => {
              const teamId = event.currentTarget.value || null;
              const target = event.currentTarget;
              const previousId = team?.documentId ?? null;
              if (!inline) target.value = previousId ?? '';
              if (teamId !== previousId && !edit(booking, { assigned_team: teamId }, false)) {
                target.value = previousId ?? '';
              }
            }}
          >
            <option value="">{teams === null ? 'Teams nicht geladen' : 'Ohne Team'}</option>
            {#if team && !teams?.some(({ documentId }) => documentId === team.documentId)}
              <option value={team.documentId}>{team.name} · {team.date}</option>
            {/if}
            {#each [...(teams ?? [])].sort((a, b) => a.date.localeCompare(b.date) || compareTeamNames(a, b)) as option (option.documentId)}
              <option value={option.documentId}>{option.name} · {option.date}</option>
            {/each}
          </select>
        </label>
      {:else if inline.field === 'hint'}
        <textarea
          aria-label="Nachricht an die Familie"
          rows="3"
          class="block w-full min-w-0 rounded border-gray-300 text-sm"
          readonly={!canEdit || !!pending?.saving || !!pending?.error}
          value={failedPatch && 'additional_hint_text' in failedPatch
            ? failedPatch.additional_hint_text
            : savedHint}
          onkeydown={inline.cancel}
          onchange={(event) => {
            const target = event.currentTarget;
            if (!canEdit || target.readOnly || target.value === savedHint) return;
            if (!edit(booking, { additional_hint_text: target.value }, false))
              target.value = savedHint;
          }}
        ></textarea>
      {/if}
    </div>
  </div>
{/snippet}

{#snippet fieldActions(bookingId: string, field: keyof BookingCustomization)}
  {@const failed = failedFields.get(bookingId)?.[field]}
  {@const unfinished = inputs.get(bookingId)?.[field] !== undefined}
  {#if failed || unfinished || customizations.get(bookingId)?.[field] !== undefined}
    <p class="mt-1 text-sm text-amber-800">Nicht gespeichert</p>
    {#if failed}
      <button type="button" onclick={() => onRetry(bookingId, field)}>Erneut versuchen</button>
    {/if}
    {#if failed || unfinished}
      <button
        type="button"
        class="cursor-pointer text-xs text-blue-700 underline hover:text-blue-900"
        data-visit-time-discard={field === 'assigned_time_slot_overwrite'
          ? `wizard-${instanceId}-${bookingId}`
          : undefined}
        onpointerdown={preserveFocusedDraft}
        onclick={() => {
          inputErrors.delete(bookingId);
          onRestore(bookingId, field);
        }}>Gespeicherten Wert wiederherstellen</button
      >
    {/if}
  {/if}
{/snippet}

<div class="rounded-lg border border-gray-200 bg-gray-50 p-4">
  <h3 class="mb-4 text-lg font-semibold text-gray-900">Anpassungen pro Buchung</h3>

  {#if selectedBookings.length === 0}
    <div data-testid="empty-state" class="py-8 text-center text-gray-500">
      Wähle zuerst Buchungen aus, um sie anzupassen
    </div>
  {:else}
    <!-- Scrollbar styling for customization list -->
    <div
      data-testid="bookings-scroll-container"
      class="admin-scrollbar max-h-96 space-y-6 overflow-y-auto pr-2"
    >
      {#each selectedBookings as booking (booking.documentId)}
        {@const overwriteHelperId = `${instanceId}-overwrite-helper-${booking.documentId}`}
        {@const appointmentDraftKey = `wizard-${instanceId}-${booking.documentId}`}
        {@const hasAssignedSlot = !!booking.confirmation?.assigned_time_slot}
        <div
          data-testid={'booking-card-' + booking.documentId}
          class="rounded-lg border bg-white p-4 shadow-sm"
        >
          <!-- Booking header -->
          <div class="mb-3">
            <div
              data-testid={'booking-name-' + booking.documentId}
              class="font-semibold text-gray-900"
            >
              {getBookingName(booking)}
            </div>
            <div data-testid={'booking-email-' + booking.documentId} class="text-sm text-gray-600">
              {booking.contact_person.email}
            </div>
            <div
              data-testid={'booking-timeslot-' + booking.documentId}
              class="mt-1 text-xs text-gray-500"
            >
              Zugewiesener Zeitslot: {formatTimeSlot(booking)}
            </div>
          </div>

          <!-- Customization fields -->
          <div class="space-y-3">
            <!-- Time slot overwrite -->
            {#snippet appointmentEditor()}
              <div>
                <label
                  for={'overwrite-' + booking.documentId}
                  class="mb-1 block text-sm font-medium text-gray-700"
                >
                  {draft ? 'Besuchstermin' : 'Termin überschreiben (optional)'}
                </label>
                <input
                  id={'overwrite-' + booking.documentId}
                  data-testid={'timeslot-overwrite-input-' + booking.documentId}
                  type="datetime-local"
                  min="0001-01-01T00:00"
                  step={VISIT_TIME_STEP_s}
                  aria-describedby={overwriteHelperId}
                  disabled={(!draft && !hasAssignedSlot) ||
                    !canEdit(booking.documentId, 'assigned_time_slot_overwrite')}
                  value={inputs.get(booking.documentId)?.assigned_time_slot_overwrite ??
                    localAppointmentValue(booking)}
                  oninput={(e) =>
                    onInput(
                      booking.documentId,
                      'assigned_time_slot_overwrite',
                      e.currentTarget.value,
                    )}
                  onchange={(e) => completeCustomization(booking, e.currentTarget, 'change')}
                  onblur={(event) => {
                    const target = event.currentTarget;
                    completeVisitTimeOnBlur(event, target, appointmentDraftKey, () => {
                      void completeCustomization(booking, target, 'blur');
                    });
                  }}
                  aria-invalid={!!appointmentError(booking)}
                  class="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-500"
                />
                {#if draft && booking.confirmation?.assigned_time_slot_overwrite != null}
                  <button
                    type="button"
                    class="mt-1 ml-auto block text-blue-700 underline disabled:text-gray-500"
                    data-visit-time-discard={appointmentDraftKey}
                    disabled={!canEdit(booking.documentId, 'assigned_time_slot_overwrite')}
                    onpointerdown={preserveFocusedDraft}
                    onclick={() => {
                      inputErrors.delete(booking.documentId);
                      onInput(booking.documentId, 'assigned_time_slot_overwrite', undefined);
                      onCustomizationChange(
                        booking.documentId,
                        'assigned_time_slot_overwrite',
                        null,
                      );
                    }}
                    >{hasAssignedSlot
                      ? 'Auf Zeitslot-Zeit zurücksetzen'
                      : 'Terminüberschreibung löschen'}</button
                  >
                {/if}
                {@render fieldActions(booking.documentId, 'assigned_time_slot_overwrite')}
                {#if appointmentError(booking)}
                  <p role="alert" class="mt-1 text-sm text-red-800">{appointmentError(booking)}</p>
                {/if}
                <p
                  id={overwriteHelperId}
                  data-testid="timeslot-overwrite-helper"
                  class="mt-1 text-xs text-gray-500"
                >
                  {#if hasAssignedSlot}
                    Ohne abweichenden Termin gilt der zugewiesene Zeitslot.
                  {:else if !draft}
                    Bitte zuerst auf der Seite „Zeitslot-Zuweisung“ einen Zeitslot zuweisen. Erst
                    danach kann der Termin hier überschrieben werden.
                  {/if}
                </p>
              </div>
            {/snippet}
            {#if draft}
              {@render visitEditor(
                booking,
                draft,
                draft.inventory(),
                draft.canEdit() &&
                  canEdit(booking.documentId, 'assigned_time_slot_overwrite') &&
                  inputs.get(booking.documentId)?.assigned_time_slot_overwrite === undefined,
                !!timeZone,
                draft.bookings(),
                { appointmentEditor },
              )}
            {:else}
              {@render appointmentEditor()}
            {/if}

            <!-- Additional hint -->
            <div>
              <label
                for={'hint-' + booking.documentId}
                class="mb-1 block text-sm font-medium text-gray-700"
              >
                Nachricht an die Familie (optional)
              </label>
              <textarea
                id={'hint-' + booking.documentId}
                data-testid={'additional-hint-textarea-' + booking.documentId}
                disabled={!canEdit(booking.documentId, 'additional_hint_text')}
                value={inputs.get(booking.documentId)?.additional_hint_text ??
                  getCustomizationValue(booking, 'additional_hint_text') ??
                  ''}
                oninput={(e) =>
                  onInput(booking.documentId, 'additional_hint_text', e.currentTarget.value)}
                onchange={(e) => completeCustomization(booking, e.currentTarget, 'change')}
                onblur={(e) => completeCustomization(booking, e.currentTarget, 'blur')}
                placeholder="z. B. Bitte halten Sie die Geschenke vor unserem Besuch bereit."
                rows="3"
                class="w-full resize-none rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:ring-2 focus:ring-blue-500"
              ></textarea>
              {@render fieldActions(booking.documentId, 'additional_hint_text')}
            </div>
          </div>
        </div>
      {/each}
    </div>
  {/if}
</div>

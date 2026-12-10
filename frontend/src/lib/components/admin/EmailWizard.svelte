<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import { isAppointmentTimestamp } from '@kjg/booking-completion/appointment';
  import { beforeNavigate } from '$app/navigation';
  import { SvelteMap, SvelteSet } from 'svelte/reactivity';
  import type { AdminBooking } from '$lib/types/admin';
  import type {
    BookingCustomization,
    EmailSendResult,
    SavedAssignment,
    ReconciledSentStatus,
  } from '$lib/stores/emailSelectionStore.svelte';
  import {
    assignmentConfirmation,
    useEmailSelectionStore,
  } from '$lib/stores/emailSelectionStore.svelte';
  import BookingTable from './BookingTable.svelte';
  import BookingTableDetailsDialog from './BookingTableDetailsDialog.svelte';
  import EmailCustomizer, {
    appointmentAssignmentPatch,
    describeCurrentVisit,
    useVisitDrafts,
    visitPatchField,
    type CustomizationInputs,
  } from './EmailCustomizer.svelte';
  import EmailPreview, { type PreviewEmail } from './EmailPreview.svelte';
  import SendConfirmation from './SendConfirmation.svelte';
  import ResultsSummary from './ResultsSummary.svelte';
  import AutoSaveIndicator from './AutoSaveIndicator.svelte';
  import ConfirmDialog from './ConfirmDialog.svelte';
  import { createAutoSave } from '$lib/utils/autoSave.svelte';
  import { registerBeforeUnload } from '$lib/utils/beforeUnloadWarning.svelte';
  import {
    confirmationChangeWarning,
    needsConfirmationWarning,
  } from '$lib/utils/confirmationWarning.svelte';
  import { getBookingName } from '$lib/utils/bookingName';
  import {
    EMAIL_DELIVERY_CHOICES,
    createBookingFilters,
    createBookingSortOrder,
    getEmailDelivery,
    normalizeBookingSearch,
    normalizeHintSearch,
    type EmailDelivery,
  } from '$lib/utils/adminOverview';
  import { timeSlotDurationErrorMessage } from '$lib/utils/timeSlotDuration';
  import {
    hasFamilyVisiblePlanningChange,
    planningCandidate,
    planningOverlapWarning,
    teamDayWarning,
  } from '$lib/utils/bookingPlanning';
  import { useAdminDeadlineClock } from '$lib/utils/adminDeadlineClock.svelte';
  import { canAdminAssignSlots } from '$lib/stores/derivedBookingStores.svelte';
  import { useAdminPendingWork } from '$lib/utils/adminPendingWork';
  import { projectEmailSendResults, projectReconciledSentStatuses } from '$lib/utils/emailDelivery';
  import {
    readCustomizationDraftOwner,
    readCustomizationDrafts,
    writeCustomizationDraft,
    acknowledgeCustomizationDraft,
    type CustomizationFieldEdits,
  } from '$lib/utils/customizationDrafts';

  interface Props {
    userId: number;
    allBookings: AdminBooking[];
    selectedCount?: number;
    focusBookingId: string | null;
    maxTimeSlots: number;
    mailTimeZone: string;
    routePlanningDeadline: string | null | undefined;
    finalDeadline: string | null;
    publicBookingBaseUrl: string | null;
    onSaveCustomization: (
      bookingId: string,
      patch: BookingCustomization,
    ) => Promise<SavedAssignment>;
    onPreviewEmail: PreviewEmail;
    onReconcileSentStatus: (bookingIds: string[]) => Promise<Record<string, ReconciledSentStatus>>;
    onSendEmails?: (
      bookingIds: string[],
      customizations: Record<string, BookingCustomization>,
      timeZone: string,
    ) => Promise<Map<string, EmailSendResult>>;
  }

  let {
    userId,
    allBookings = $bindable(),
    selectedCount = $bindable(0),
    focusBookingId: entryBookingId,
    maxTimeSlots,
    mailTimeZone,
    routePlanningDeadline,
    finalDeadline,
    publicBookingBaseUrl,
    onSaveCustomization,
    onPreviewEmail,
    onReconcileSentStatus,
    onSendEmails,
  }: Props = $props();

  let currentStep = $state(1);
  // Consume entry focus once; save acknowledgments and returning to selection must not rearm it.
  let focusBookingId = $state(untrack(() => entryBookingId));
  let filters = $state(createBookingFilters());
  let sortOrder = $state.raw(createBookingSortOrder());
  let emailDelivery = $state<EmailDelivery[]>(untrack(initialEmailDelivery));
  const searches = $derived({
    name: normalizeBookingSearch(filters.name),
    email: normalizeBookingSearch(filters.email),
    hint: normalizeHintSearch(filters.hint),
  });
  let selectionHeading = $state<HTMLHeadingElement>();
  let detailsDialog: ReturnType<typeof BookingTableDetailsDialog>;
  let isConfirmDialogOpen = $state(false);
  let isSending = $state(false);
  let isCheckingStatus = $state(false);
  let isResendDialogOpen = $state(false);
  let sendResults = $state<Map<string, EmailSendResult> | null>(null);
  let sendError = $state<string | null>(null);
  let previewBlocked = $state(false);
  let reviewedTimeZone = $state<string | null>(null);
  $effect(() => {
    if (reviewedTimeZone !== mailTimeZone) reviewedTimeZone = null;
  });
  const emailSelectionStore = useEmailSelectionStore();
  const visitDrafts = useVisitDrafts();
  const unsubscribeVisits = visitDrafts?.subscribe((id, saved) => {
    if (saved) applyVisitAcknowledgment(saved);
    else
      allBookings = allBookings.map((booking) =>
        booking.documentId === id ? { ...booking, confirmation: undefined } : booking,
      );
  });
  onDestroy(() => unsubscribeVisits?.());
  const draftOwnerId = untrack(() => userId);
  const clock = useAdminDeadlineClock();
  const canEdit = $derived(canAdminAssignSlots(routePlanningDeadline, clock.timestamp_ms));
  const loadingBookings = new SvelteSet<string>();
  const inputs = new SvelteMap<string, CustomizationInputs>();
  const hasCustomizationInput = $derived(currentStep === 2 && inputs.size > 0);
  const failedFields = new SvelteMap<string, FieldEdits>();
  const saveErrors = new SvelteMap<string, CustomizationInputs>();
  const saveError = $derived([...saveErrors.values()].flatMap(Object.values).join(' ') || null);
  let showSaveSuccess = $state(false);
  let isFlushing = $state(false);
  type FieldEdits = CustomizationFieldEdits;
  // Field identities describe unsynced patches; only the scheduler owns pending/drain state.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity -- Edit identities are metadata, not reactive UI state.
  const fieldEdits = new Map<string, FieldEdits>();
  const deferredRecoveryFields = new SvelteMap<
    string,
    { fields: FieldEdits; appointmentRequiresReview: boolean }
  >();
  const invalidRecoveryIds = new SvelteSet<string>();
  // Successful network acknowledgments awaiting local cleanup are not scheduler work.
  const cleanupDebt = new SvelteMap<string, FieldEdits>();
  let recoveryReady = $state(false);
  let recoveryError = $state<string | null>(null);
  let backupError = $state<string | null>(null);
  let cleanupError = $state<string | null>(null);
  let recoveryNotice = $state(false);
  let disposed = false;
  const draftStorageError =
    'Die Entwurfssicherung ist nicht verfügbar. Erlaube den Browserspeicher oder entferne ungültige Arbeitsentwürfe und versuche es erneut. Lass diese Seite geöffnet; ungespeicherte Änderungen sind nicht sicher gesichert.';
  const draftCleanupError =
    'Die Änderungen sind auf dem Server gespeichert, aber das Entfernen der Browserentwürfe ist fehlgeschlagen. Versuche erneut, die Entwürfe zu entfernen, bevor du diese Seite verlässt.';
  let approval = $state<{
    bookingId: string;
    edits: FieldEdits;
  } | null>(null);

  const autoSave = createAutoSave(async (bookingId: string, attempted: FieldEdits) => {
    if (disposed) return;
    const sendable = sendableEdits(bookingId);
    const sentEdits: FieldEdits = Object.fromEntries(
      // A predecessor may have failed since this payload was queued.
      Object.entries(attempted).filter(
        ([field, edit]) => sendable[field as keyof BookingCustomization] === edit,
      ),
    );
    if (!Object.keys(sentEdits).length) return;
    loadingBookings.add(bookingId);
    showSaveSuccess = false;
    let failed = false;
    try {
      const { assigned_time_slot_overwrite: appointment, additional_hint_text: hint } = sentEdits;
      const batches =
        visitDrafts && appointment && hint
          ? [{ assigned_time_slot_overwrite: appointment }, { additional_hint_text: hint }]
          : [sentEdits];
      for (const batch of batches) {
        // A running request can outlive the wizard; release its popup guard only on settlement.
        const releaseHint =
          batch.additional_hint_text && visitDrafts?.guardHintWrites((id) => id === bookingId);
        try {
          backupEdits(bookingId, fieldEdits.get(bookingId)!);
          const booking = bookings.find((item) => item.documentId === bookingId);
          const saved =
            visitDrafts && booking && batch.assigned_time_slot_overwrite
              ? await visitDrafts.write(
                  bookingId,
                  appointmentAssignmentPatch(booking, batch.assigned_time_slot_overwrite.value),
                )
              : await onSaveCustomization(bookingId, customizationValues(batch));
          if (disposed) return;
          if (visitDrafts) visitDrafts.publish(bookingId, saved);
          else applyVisitAcknowledgment(saved);
          const latest = { ...fieldEdits.get(bookingId)! };
          for (const field of Object.keys(batch) as (keyof BookingCustomization)[]) {
            if (latest[field] === batch[field]) delete latest[field];
          }
          fieldEdits.set(bookingId, latest);
          emailSelectionStore.setCustomization(bookingId, customizationValues(latest));
          cleanupDebt.set(bookingId, { ...cleanupDebt.get(bookingId), ...batch });
          retryBackupCleanup();
        } catch (error) {
          failed = true;
          failedFields.set(bookingId, { ...failedFields.get(bookingId), ...batch });
          const message =
            error instanceof Error
              ? error.message
              : 'Anpassungen konnten nicht gespeichert werden. Verbindung prüfen und erneut versuchen.';
          saveErrors.set(bookingId, {
            ...saveErrors.get(bookingId),
            ...Object.fromEntries(Object.keys(batch).map((field) => [field, message])),
          });
        } finally {
          releaseHint?.();
        }
      }
      if (failed) throw new Error('Pending customization was not saved');
      showSaveSuccess = true;
    } finally {
      loadingBookings.delete(bookingId);
    }
  }, 0);
  const hasPending = $derived(autoSave.hasPending() || inputs.size > 0 || failedFields.size > 0);
  const unregisterPendingWork = useAdminPendingWork().register(() => hasPending);
  onDestroy(unregisterPendingWork);
  beforeNavigate((navigation) => {
    if (
      !navigation.willUnload &&
      (hasUnbackedChanges() || cleanupDebt.size > 0) &&
      !window.confirm(
        'Die Browsersicherung oder das Entfernen der Entwürfe ist unvollständig. Beim Verlassen können ungespeicherte Änderungen verloren gehen oder bereits gespeicherte Entwürfe später wiederhergestellt werden. Trotzdem verlassen?',
      )
    )
      navigation.cancel();
  });

  $effect(() => {
    if (!showSaveSuccess) return;
    const successDuration_ms = 2000;
    const timer = setTimeout(() => {
      showSaveSuccess = false;
    }, successDuration_ms);
    return () => clearTimeout(timer);
  });
  onMount(() => {
    initializeRecovery();
    const unregister = registerBeforeUnload(
      () => hasPending || deferredRecoveryFields.size > 0 || cleanupDebt.size > 0,
    );
    window.addEventListener('online', reconcileSentStatus);
    return () => {
      unregister();
      window.removeEventListener('online', reconcileSentStatus);
    };
  });
  onDestroy(() => {
    disposed = true;
    autoSave.cancel(null);
  });
  $effect(() => {
    if (recoveryReady && canEdit) untrack(recoverDrafts);
  });
  // Batch changes cannot retire unresolved delivery or success whose canonical confirmation is still unavailable.
  let previousSelectedInputs: Map<string, BookingCustomization | undefined> | undefined;
  const unsubscribe = emailSelectionStore.subscribe(({ selectedIds, customizations }) => {
    const previous = previousSelectedInputs;
    const changed =
      !previous ||
      previous.size !== selectedIds.size ||
      [...selectedIds].some(
        (id) => !previous.has(id) || previous.get(id) !== customizations.get(id),
      );
    if (changed) {
      previousSelectedInputs = new Map([...selectedIds].map((id) => [id, customizations.get(id)]));
      reviewedTimeZone = null;
      const retained = [...(sendResults ?? [])].filter(
        ([id, outcome]) => outcome.deliveryUncertain || needsConfirmationIdentity(id, outcome),
      );
      sendResults = retained.length ? new SvelteMap(retained) : null;
    }
  });
  onDestroy(unsubscribe);

  let selectionState = $derived($emailSelectionStore);
  $effect(() => {
    selectedCount = selectionState.selectedIds.size;
  });
  const bookings = $derived(allBookings);
  const popupHintFailures = $derived(bookings.filter(hasPopupHintFailure));
  onDestroy(() => stopGuardingHintWrites?.());
  const stopGuardingHintWrites = visitDrafts?.guardHintWrites(hasWizardHintDraft);
  let selectedBookings = $derived(
    bookings.filter((b) => selectionState.selectedIds.has(b.documentId)),
  );
  const previewVersion = $derived(
    JSON.stringify(
      selectedBookings.map(({ documentId, confirmation }) => [
        documentId,
        confirmation?.assigned_time_slot?.documentId ?? null,
        confirmation?.assigned_time_slot?.start ?? null,
        confirmation?.assigned_time_slot?.end ?? null,
        confirmation?.assigned_time_slot_overwrite ?? null,
        confirmation?.additional_hint_text ?? null,
      ]),
    ),
  );
  let reviewedVersion = $state<string | null>(null);

  function applyVisitAcknowledgment(saved: SavedAssignment): void {
    if (disposed) return;
    allBookings = allBookings.map((booking) =>
      booking.documentId === saved.bookingId
        ? { ...booking, confirmation: assignmentConfirmation(saved) }
        : booking,
    );
    if (!saved.confirmationSent && sendResults?.get(saved.bookingId)?.success) {
      sendResults.delete(saved.bookingId);
    }
  }
  const selectedResults = $derived(
    new Map([...(sendResults ?? [])].filter(([id]) => selectionState.selectedIds.has(id))),
  );
  const hasBatchResults = $derived(
    selectedResults.size > 0 &&
      [...selectionState.selectedIds].every((id) => selectedResults.has(id)),
  );
  const initialSendCount = $derived(eligibleIds([...selectionState.selectedIds], 'initial').length);
  const identityRecoveryIds = $derived(
    [...(sendResults ?? [])]
      .filter(([id, result]) => needsConfirmationIdentity(id, result))
      .map(([id]) => id),
  );

  const STEP_LABELS = ['Auswahl', 'Anpassungen', 'Vorschau', 'Bestätigung', 'Ergebnisse'];

  function initialEmailDelivery(): EmailDelivery[] {
    const entryBooking = allBookings.find(({ documentId }) => documentId === entryBookingId);
    // Reveal a linked booking by selecting its status, without selecting the booking itself.
    return [entryBooking ? getEmailDelivery(entryBooking) : 'ready'];
  }

  function resetFilters(): void {
    filters = createBookingFilters();
    emailDelivery = EMAIL_DELIVERY_CHOICES.filter((choice) => choice !== 'teamless');
  }

  function selectVisible(documentIds: string[]): void {
    emailSelectionStore.selectAll([...selectionState.selectedIds, ...documentIds]);
  }

  function customizationValues(edits: FieldEdits): BookingCustomization {
    return Object.fromEntries(Object.entries(edits).map(([field, edit]) => [field, edit.value]));
  }

  function backupEdits(bookingId: string, edits: FieldEdits): void {
    try {
      writeCustomizationDraft(window.localStorage, draftOwnerId, bookingId, edits);
      backupError = null;
    } catch {
      backupError = draftStorageError;
      throw new Error(draftStorageError);
    }
  }

  function hasUnbackedChanges(): boolean {
    if (inputs.size > 0) return true;
    if (!hasPending) return false;
    try {
      const stored = new SvelteMap(
        readCustomizationDrafts(window.localStorage, draftOwnerId).map((draft) => [
          draft.bookingId,
          draft.fields,
        ]),
      );
      return [...fieldEdits].some(([bookingId, edits]) =>
        Object.entries(edits).some(([field, edit]) => {
          const backedUp = stored.get(bookingId)?.[field as keyof BookingCustomization];
          return backedUp?.version !== edit.version || backedUp.value !== edit.value;
        }),
      );
    } catch {
      return true;
    }
  }

  function retryBackupCleanup(): void {
    cleanupError = null;
    for (const [bookingId, edits] of cleanupDebt) {
      try {
        acknowledgeCustomizationDraft(window.localStorage, draftOwnerId, bookingId, edits);
        cleanupDebt.delete(bookingId);
      } catch {
        cleanupError = draftCleanupError;
      }
    }
  }

  function stageEdits(bookingId: string, patch: FieldEdits): void {
    showSaveSuccess = false;
    const edits = { ...fieldEdits.get(bookingId), ...patch };
    for (const field of Object.keys(patch) as (keyof BookingCustomization)[])
      clearFailedField(bookingId, field);
    fieldEdits.set(bookingId, edits);
    emailSelectionStore.setCustomization(bookingId, customizationValues(edits));
    try {
      backupEdits(bookingId, edits);
    } catch {
      // Keep visible dirty edits and retry through the scheduler; never send without a successful backup.
    }
    autoSave.debouncedSave(bookingId, sendableEdits(bookingId));
  }

  function sendableEdits(bookingId: string): FieldEdits {
    return Object.fromEntries(
      Object.entries(fieldEdits.get(bookingId)!).filter(
        ([field]) => !failedFields.get(bookingId)?.[field as keyof BookingCustomization],
      ),
    );
  }

  function clearFailedField(bookingId: string, field: keyof BookingCustomization): void {
    const failed = { ...failedFields.get(bookingId) };
    const errors = { ...saveErrors.get(bookingId) };
    delete failed[field];
    delete errors[field];
    if (Object.keys(failed).length) {
      failedFields.set(bookingId, failed);
      saveErrors.set(bookingId, errors);
    } else {
      failedFields.delete(bookingId);
      saveErrors.delete(bookingId);
    }
    if (
      ![...saveErrors.values()].some((messages) =>
        Object.values(messages).includes(draftStorageError),
      )
    )
      backupError = null;
  }

  function initializeRecovery(): void {
    try {
      const storage = window.localStorage;
      const owner = readCustomizationDraftOwner(storage);
      if (owner !== draftOwnerId) throw new Error('Account transition is incomplete');
      recoveryReady = true;
      recoverDrafts();
    } catch {
      recoveryError = draftStorageError;
    }
  }

  async function retryDraftBackup(): Promise<void> {
    initializeRecovery();
    if (!recoveryError) {
      for (const [bookingId, edits] of failedFields) {
        for (const field of Object.keys(edits) as (keyof BookingCustomization)[]) {
          if (saveErrors.get(bookingId)?.[field] === draftStorageError)
            retryCustomization(bookingId, field);
        }
      }
      await flushCustomizations(null);
    }
  }

  function validCustomizationCandidate(bookingId: string, edits: FieldEdits): boolean {
    const booking = bookings.find((booking) => booking.documentId === bookingId);
    if (!booking) return false;
    const appointment = edits.assigned_time_slot_overwrite;
    return (
      !appointment ||
      ((!!visitDrafts || !!booking.confirmation?.assigned_time_slot) &&
        (appointment.value === null || isAppointmentTimestamp(appointment.value)))
    );
  }

  function validRecoveredAppointment(bookingId: string, edits: FieldEdits): boolean {
    if (!validCustomizationCandidate(bookingId, edits)) {
      if (
        edits.assigned_time_slot_overwrite &&
        bookings.some((booking) => booking.documentId === bookingId)
      )
        invalidRecoveryIds.add(bookingId);
      return false;
    }
    if (edits.assigned_time_slot_overwrite) invalidRecoveryIds.delete(bookingId);
    return true;
  }

  function savedCustomizationValue(
    booking: AdminBooking,
    field: keyof BookingCustomization,
  ): string | null {
    return booking.confirmation?.[field] ?? (field === 'additional_hint_text' ? '' : null);
  }

  function customizationWarning(booking: AdminBooking, edits: FieldEdits): string | null {
    const values = customizationValues(edits);
    const patch =
      visitDrafts && values.assigned_time_slot_overwrite !== undefined
        ? { ...values, ...appointmentAssignmentPatch(booking, values.assigned_time_slot_overwrite) }
        : values;
    const warnings: string[] = [];
    if ('assigned_team' in patch && patch.assigned_team === null)
      warnings.push('Besuchstermin und Teamzuweisung entfernen?');
    const appointmentChanged = hasFamilyVisiblePlanningChange(booking, patch);
    const candidate = edits.assigned_time_slot_overwrite
      ? planningCandidate(booking, patch, [], [])
      : null;
    const dayWarning = candidate && teamDayWarning(candidate);
    if (dayWarning) warnings.push(dayWarning);
    const overlapWarning =
      candidate &&
      appointmentChanged &&
      planningOverlapWarning(
        candidate,
        bookings,
        new Intl.DateTimeFormat().resolvedOptions().timeZone,
      );
    if (overlapWarning) warnings.push(overlapWarning);
    if (
      needsConfirmationWarning(booking) &&
      (appointmentChanged ||
        (patch.additional_hint_text !== undefined &&
          patch.additional_hint_text !== savedCustomizationValue(booking, 'additional_hint_text')))
    )
      warnings.push(confirmationChangeWarning);
    return warnings.join('\n\n') || null;
  }

  function recoverDrafts(): void {
    try {
      const drafts = readCustomizationDrafts(window.localStorage, draftOwnerId);
      recoveryError = null;
      for (const bookingId of deferredRecoveryFields.keys()) {
        if (!drafts.some((draft) => draft.bookingId === bookingId))
          deferredRecoveryFields.delete(bookingId);
      }
      invalidRecoveryIds.clear();
      for (const draft of drafts) {
        const booking = bookings.find((booking) => booking.documentId === draft.bookingId);
        const ready: FieldEdits = {};
        const deferred: FieldEdits = {};
        // Only appointment approvals survive metadata refresh; deadline-only drafts resume automatically.
        let appointmentRequiresReview =
          !!draft.fields.assigned_time_slot_overwrite &&
          ((!!visitDrafts && draft.fields.assigned_time_slot_overwrite.value === null) ||
            (deferredRecoveryFields.get(draft.bookingId)?.appointmentRequiresReview ?? false));
        for (const field of Object.keys(draft.fields) as (keyof BookingCustomization)[]) {
          if (fieldEdits.get(draft.bookingId)?.[field]) continue;
          const edit = { [field]: draft.fields[field] };
          const valid = validRecoveredAppointment(draft.bookingId, edit);
          if (
            field === 'assigned_time_slot_overwrite' &&
            valid &&
            booking &&
            customizationWarning(booking, edit)
          )
            appointmentRequiresReview = true;
          if (
            !valid ||
            !canEdit ||
            !booking ||
            needsConfirmationWarning(booking) ||
            (field === 'assigned_time_slot_overwrite' && appointmentRequiresReview)
          )
            Object.assign(deferred, edit);
          else Object.assign(ready, edit);
        }
        if (Object.keys(deferred).length)
          deferredRecoveryFields.set(draft.bookingId, {
            fields: deferred,
            appointmentRequiresReview:
              !!deferred.assigned_time_slot_overwrite && appointmentRequiresReview,
          });
        else deferredRecoveryFields.delete(draft.bookingId);
        if (Object.keys(ready).length) {
          stageEdits(draft.bookingId, ready);
          recoveryNotice = true;
        }
      }
    } catch {
      recoveryError = draftStorageError;
    }
  }

  function recoverDeferred(bookingId: string): void {
    if (!canEdit) return;
    try {
      const draft = readCustomizationDrafts(window.localStorage, draftOwnerId).find(
        (draft) => draft.bookingId === bookingId,
      );
      if (!draft) {
        deferredRecoveryFields.delete(bookingId);
        invalidRecoveryIds.delete(bookingId);
        return;
      }
      const booking = bookings.find((booking) => booking.documentId === bookingId);
      if (!booking) return;
      const removed = Object.fromEntries(
        Object.entries(deferredRecoveryFields.get(bookingId)?.fields ?? {}).filter(
          ([field]) => !draft.fields[field as keyof BookingCustomization],
        ),
      );
      clearRecoveredFields(bookingId, removed);
      const edits: FieldEdits = {};
      for (const field of Object.keys(
        deferredRecoveryFields.get(bookingId)?.fields ?? {},
      ) as (keyof BookingCustomization)[]) {
        const edit = draft.fields[field];
        if (edit && validRecoveredAppointment(bookingId, { [field]: edit }))
          Object.assign(edits, { [field]: edit });
      }
      if (!Object.keys(edits).length) return;
      if (
        customizationWarning(booking, edits) ||
        (visitDrafts && edits.assigned_time_slot_overwrite?.value === null)
      ) {
        approval = { bookingId, edits };
        return;
      }
      stageEdits(bookingId, edits);
      clearRecoveredFields(bookingId, edits);
      recoveryNotice = true;
    } catch {
      recoveryError = draftStorageError;
    }
  }

  function changeCustomization(
    bookingId: string,
    field: keyof BookingCustomization,
    value: string | null,
  ): void {
    if (!canCustomizeField(bookingId, field)) return;
    if (field === 'additional_hint_text' && value === null) return;
    const booking = bookings.find((booking) => booking.documentId === bookingId)!;
    // Draft versions only need a unique string; getRandomValues also works over development HTTP.
    const version = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
    const edits = { [field]: { value, version } };
    if (!validCustomizationCandidate(bookingId, edits)) return;
    if (value === savedCustomizationValue(booking, field)) return;
    if (customizationWarning(booking, edits)) {
      approval = { bookingId, edits };
      return;
    }
    stageEdits(bookingId, edits);
  }

  function canCustomizeField(bookingId: string, field: keyof BookingCustomization): boolean {
    if (visitDrafts?.work.has(bookingId)) return false;
    return (
      canCustomizeBooking(bookingId) &&
      (field !== 'assigned_time_slot_overwrite' ||
        !!visitDrafts ||
        !!bookings.find((booking) => booking.documentId === bookingId)?.confirmation
          ?.assigned_time_slot) &&
      selectionState.customizations.get(bookingId)?.[field] === undefined &&
      !deferredRecoveryFields.get(bookingId)?.fields[field] &&
      !(approval?.bookingId === bookingId && approval.edits[field])
    );
  }

  function hasWizardHintDraft(bookingId: string): boolean {
    return (
      inputs.get(bookingId)?.additional_hint_text !== undefined ||
      selectionState.customizations.get(bookingId)?.additional_hint_text !== undefined ||
      !!deferredRecoveryFields.get(bookingId)?.fields.additional_hint_text ||
      (approval?.bookingId === bookingId && !!approval.edits.additional_hint_text)
    );
  }

  function hasPopupHintFailure({ documentId }: AdminBooking): boolean {
    const work = visitDrafts?.work.get(documentId);
    return !!work?.error && visitPatchField(work.patch) === 'hint';
  }

  function changeInput(
    bookingId: string,
    field: keyof BookingCustomization,
    value: string | undefined,
  ): void {
    if (disposed) return;
    if (value !== undefined && !canCustomizeField(bookingId, field)) return;
    const latest = { ...inputs.get(bookingId) };
    if (value === undefined) delete latest[field];
    else latest[field] = value;
    if (Object.keys(latest).length) inputs.set(bookingId, latest);
    else inputs.delete(bookingId);
  }

  async function retryCustomization(
    bookingId: string,
    field: keyof BookingCustomization,
  ): Promise<void> {
    if (!canCustomizeBooking(bookingId) || !failedFields.get(bookingId)?.[field]) return;
    const edit = fieldEdits.get(bookingId)?.[field];
    if (!edit) return;
    if (visitDrafts && field === 'assigned_time_slot_overwrite' && edit.value === null) {
      if (loadingBookings.has(bookingId)) return;
      loadingBookings.add(bookingId);
      try {
        const saved = await visitDrafts.refresh(bookingId);
        if (disposed || failedFields.get(bookingId)?.[field] !== edit) return;
        visitDrafts.publish(bookingId, saved);
      } catch {
        saveErrors.set(bookingId, {
          ...saveErrors.get(bookingId),
          [field]: 'Der aktuelle Besuchsplan konnte nicht geprüft werden. Versuche es erneut.',
        });
        return;
      } finally {
        loadingBookings.delete(bookingId);
      }
    }
    const edits = { [field]: edit };
    if (!validCustomizationCandidate(bookingId, edits)) {
      saveErrors.set(bookingId, {
        ...saveErrors.get(bookingId),
        [field]:
          'Prüfe die aktuelle Buchung: Ein Termin benötigt einen zugewiesenen Zeitslot und ein gültiges Datum. Lade die Buchungen nach einer neuen Zuweisung neu oder stelle den gespeicherten Wert wieder her.',
      });
      return;
    }
    const booking = bookings.find((booking) => booking.documentId === bookingId)!;
    if (edit.value === savedCustomizationValue(booking, field)) {
      restoreCustomization(bookingId, field);
    } else if (
      customizationWarning(booking, edits) ||
      (visitDrafts && field === 'assigned_time_slot_overwrite' && edit.value === null)
    ) {
      approval = { bookingId, edits };
    } else stageEdits(bookingId, edits);
  }

  function restoreCustomization(bookingId: string, field: keyof BookingCustomization): void {
    if (disposed) return;
    if (inputs.get(bookingId)?.[field] !== undefined) {
      changeInput(bookingId, field, undefined);
      return;
    }
    const edit = failedFields.get(bookingId)?.[field];
    if (!edit) return;
    clearFailedField(bookingId, field);
    const latest = { ...fieldEdits.get(bookingId) };
    if (latest[field] === edit) delete latest[field];
    fieldEdits.set(bookingId, latest);
    emailSelectionStore.setCustomization(bookingId, customizationValues(latest));
    cleanupDebt.set(bookingId, { ...cleanupDebt.get(bookingId), [field]: edit });
    retryBackupCleanup();
    autoSave.cancel([bookingId]);
    const sendable = sendableEdits(bookingId);
    if (Object.keys(sendable).length) autoSave.debouncedSave(bookingId, sendable);
  }

  function canCustomizeBooking(bookingId: string): boolean {
    return (
      !disposed &&
      canEdit &&
      !isSending &&
      !isCheckingStatus &&
      !needsConfirmationIdentity(bookingId, sendResults?.get(bookingId)) &&
      recoveryReady &&
      !recoveryError
    );
  }

  function clearRecoveredFields(bookingId: string, edits: FieldEdits): void {
    const recovery = deferredRecoveryFields.get(bookingId);
    const deferred = { ...recovery?.fields };
    for (const field of Object.keys(edits) as (keyof BookingCustomization)[])
      delete deferred[field];
    if (Object.keys(deferred).length)
      deferredRecoveryFields.set(bookingId, {
        fields: deferred,
        appointmentRequiresReview:
          !!deferred.assigned_time_slot_overwrite && (recovery?.appointmentRequiresReview ?? false),
      });
    else {
      deferredRecoveryFields.delete(bookingId);
      invalidRecoveryIds.delete(bookingId);
    }
  }

  function approveCustomization(): void {
    if (approval && !disposed && canEdit && recoveryReady && !recoveryError) {
      if (!validCustomizationCandidate(approval.bookingId, approval.edits)) {
        approval = null;
        return;
      }
      stageEdits(approval.bookingId, approval.edits);
      if (deferredRecoveryFields.has(approval.bookingId)) {
        clearRecoveredFields(approval.bookingId, approval.edits);
        recoveryNotice = true;
      }
    }
    approval = null;
  }

  function approvalMessage(): string {
    const booking = bookings.find((booking) => booking.documentId === approval?.bookingId);
    if (!booking || !approval) return '';
    const warning =
      customizationWarning(booking, approval.edits) ??
      'Die Terminüberschreibung soll aus dem aktuellen Besuchsplan entfernt werden.';
    const currentVisit =
      approval.edits.assigned_time_slot_overwrite?.value === null && visitDrafts
        ? `\nAktueller Besuch: ${describeCurrentVisit(booking, new Intl.DateTimeFormat().resolvedOptions().timeZone)}`
        : '';
    return `Name: ${getBookingName(booking)}\nE-Mail: ${booking.contact_person.email || 'Keine E-Mail'}${currentVisit}\n\n${warning}\n\nMöchtest du fortfahren?`;
  }

  function hasUnresolvedCustomization(bookingId: string): boolean {
    return (
      deferredRecoveryFields.has(bookingId) ||
      visitDrafts?.work.has(bookingId) ||
      inputs.has(bookingId) ||
      failedFields.has(bookingId) ||
      approval?.bookingId === bookingId
    );
  }

  async function flushCustomizations(bookingIds: readonly string[] | null): Promise<boolean> {
    const ids = bookingIds ?? [
      ...new Set([...inputs.keys(), ...failedFields.keys(), ...deferredRecoveryFields.keys()]),
    ];
    if (!recoveryReady || recoveryError || ids.some(hasUnresolvedCustomization)) return false;
    isFlushing = true;
    try {
      await autoSave.flush(bookingIds);
      return !ids.some(hasUnresolvedCustomization);
    } catch {
      // Keep scheduler dirty work and per-booking actionable feedback for explicit retry.
      return false;
    } finally {
      isFlushing = false;
    }
  }

  async function goToStep(step: number): Promise<void> {
    if (step >= 3 && !(await flushCustomizations([...selectionState.selectedIds]))) {
      previewBlocked = currentStep === 2;
      return;
    }
    previewBlocked = false;
    currentStep = step;
    sendError = null;
  }

  async function nextStep(button: HTMLButtonElement): Promise<void> {
    if (hasCustomizationInput) {
      button.focus({ preventScroll: true });
      // The focused editor completes its blur in a microtask before we check for unfinished edits.
      await Promise.resolve();
    }
    await goToStep(currentStep + 1);
  }

  function previousStep(): void {
    void goToStep(currentStep - 1);
  }

  async function openConfirmDialog(): Promise<void> {
    if (isSending || isFlushing || isCheckingStatus) return;
    if (!(await flushCustomizations([...selectionState.selectedIds]))) return;
    isConfirmDialogOpen = true;
  }

  function closeConfirmDialog(): void {
    isConfirmDialogOpen = false;
  }

  function updateReviewedTimeZone(timeZone: string | null): void {
    reviewedTimeZone = timeZone;
    reviewedVersion = timeZone ? previewVersion : null;
  }

  function getReviewedTimeZone(): string | null {
    if (
      reviewedTimeZone &&
      mailTimeZone === reviewedTimeZone &&
      reviewedVersion === previewVersion
    ) {
      return reviewedTimeZone;
    }
    reviewedTimeZone = null;
    sendError =
      'Die E-Mail-Zeitzone hat sich geändert oder die Vorschau fehlt. Bitte lade bei geänderter Konfiguration die Seite neu und prüfe die aktuelle Vorschau vor dem Versand.';
    return null;
  }

  type DispatchKind = 'initial' | 'retry' | 'uncertain';

  function needsConfirmationIdentity(
    bookingId: string,
    result: EmailSendResult | undefined,
  ): boolean {
    return (
      result?.success === true &&
      !allBookings.find((booking) => booking.documentId === bookingId)?.confirmation
    );
  }

  function mergeSendResults(results: Record<string, EmailSendResult>): void {
    const merged = new SvelteMap(sendResults);
    for (const [id, result] of Object.entries(results)) {
      const previous = merged.get(id);
      merged.set(
        id,
        previous?.deliveryUncertain && !result.success
          ? { ...previous, ...result, deliveryUncertain: true }
          : result,
      );
    }
    sendResults = merged;
  }

  function eligibleIds(bookingIds: readonly string[], kind: DispatchKind): string[] {
    return bookingIds.filter((id) => {
      const booking = bookings.find((booking) => booking.documentId === id);
      if (
        !selectionState.selectedIds.has(id) ||
        !booking ||
        visitDrafts?.work.has(id) ||
        booking.confirmation?.confirmation_sent
      )
        return false;
      const outcome = sendResults?.get(id);
      if (kind === 'initial') return !outcome;
      return (
        outcome?.success === false &&
        (kind === 'uncertain' ? outcome.deliveryUncertain === true : !outcome.deliveryUncertain)
      );
    });
  }

  function applySentStatuses(statuses: Record<string, ReconciledSentStatus>): void {
    allBookings = allBookings.map((booking) => {
      const status = statuses[booking.documentId];
      if (!status) return booking;
      const identity =
        status.confirmationDocumentId ??
        booking.confirmation?.documentId ??
        booking.confirmation?.id;
      if (!identity) return booking;
      return {
        ...booking,
        confirmation: {
          ...booking.confirmation,
          id: identity,
          documentId: identity,
          confirmation_sent: status.confirmationSent,
        },
      };
    });
  }

  async function dispatchEmails(requestedIds: string[], kind: DispatchKind): Promise<void> {
    if (
      !onSendEmails ||
      isSending ||
      isCheckingStatus ||
      requestedIds.some((id) => visitDrafts?.work.has(id))
    )
      return;
    // Acquire the dispatch guard before flushing; multiple approvals must not wait then send twice.
    isSending = true;
    closeConfirmDialog();
    isResendDialogOpen = false;
    sendError = null;
    try {
      const inputs = previousSelectedInputs;
      let bookingIds = eligibleIds(requestedIds, kind);
      if (!bookingIds.length || !(await flushCustomizations(bookingIds))) return;
      if (inputs !== previousSelectedInputs) {
        getReviewedTimeZone();
        return;
      }
      bookingIds = eligibleIds(bookingIds, kind);
      if (!bookingIds.length) return;
      const timeZone = getReviewedTimeZone();
      if (!timeZone) return;
      let outcomes: unknown;
      try {
        outcomes = Object.fromEntries(
          await onSendEmails(bookingIds, emailSelectionStore.getAllCustomizations(), timeZone),
        );
      } catch (error) {
        sendError = error instanceof Error ? error.message : 'Fehler beim Versand der E-Mails';
      }
      if (disposed) return;
      const results = projectEmailSendResults(bookingIds, outcomes);
      // Merge new results with existing ones; only requested, validated outcomes are evidence.
      mergeSendResults(results);
      applySentStatuses(
        Object.fromEntries(
          Object.entries(results)
            .filter(([, result]) => result.success)
            .map(([id]) => [id, { confirmationSent: true }]),
        ),
      );
      const missingConfirmations = bookingIds.filter(
        (id) =>
          results[id].success &&
          !bookings.find((booking) => booking.documentId === id)?.confirmation,
      );
      if (missingConfirmations.length) {
        try {
          await refreshSentStatuses(missingConfirmations);
        } catch {
          sendError =
            'Die E-Mail wurde versendet, aber der aktuelle Bestätigungsstatus ist nicht verfügbar. Lade die Buchungen neu, bevor du einen weiteren Versand startest.';
        }
      }
      // Move to results step
      currentStep = 5;
    } finally {
      isSending = false;
    }
  }

  function handleConfirmSend(): Promise<void> {
    return dispatchEmails([...selectionState.selectedIds], 'initial');
  }

  function handleRetry(bookingIds: string[]): Promise<void> {
    return dispatchEmails(bookingIds, 'retry');
  }

  function uncertainIds(): string[] {
    return [...(sendResults ?? [])]
      .filter(([, result]) => result.deliveryUncertain)
      .map(([id]) => id);
  }

  async function refreshSentStatuses(bookingIds: string[]): Promise<void> {
    const statuses = projectReconciledSentStatuses(
      bookingIds,
      await onReconcileSentStatus(bookingIds),
    );
    if (disposed) return;
    applySentStatuses(statuses);
    const results = new SvelteMap(sendResults);
    for (const id of bookingIds) {
      if (statuses[id]?.confirmationSent === true && results.get(id)?.deliveryUncertain) {
        results.set(id, {
          success: true,
          error:
            'Versandstatus bestätigt; daraus lässt sich kein bestimmter Zustellversuch ableiten.',
        });
      }
    }
    sendResults = results;
    if (bookingIds.some((id) => needsConfirmationIdentity(id, results.get(id)))) {
      throw new Error('Confirmation identity is unavailable');
    }
  }

  async function reconcileSentStatus(): Promise<void> {
    const bookingIds = [...new Set([...uncertainIds(), ...identityRecoveryIds])];
    if (!bookingIds.length || isCheckingStatus || isSending) return;
    // Do not let an in-flight customization acknowledgment overwrite a newer status read.
    if (
      bookingIds.some(
        (id) => visitDrafts?.work.has(id) || Object.keys(fieldEdits.get(id) ?? {}).length > 0,
      )
    ) {
      sendError =
        'Speichere zuerst die Anpassungen, bevor du den Versandstatus prüfst. Durch diese Prüfung wurde keine E-Mail versendet.';
      return;
    }
    isCheckingStatus = true;
    sendError = null;
    try {
      await refreshSentStatuses(bookingIds);
    } catch (error) {
      sendError =
        timeSlotDurationErrorMessage(error) ??
        'Der Versandstatus ist nicht verfügbar. Prüfe deine Verbindung und Admin-Sitzung und prüfe dann den Versandstatus erneut. Durch diese Prüfung wurde keine E-Mail versendet.';
    } finally {
      isCheckingStatus = false;
    }
  }

  function approveUncertainResend(): Promise<void> {
    isResendDialogOpen = false;
    return dispatchEmails(uncertainIds(), 'uncertain');
  }

  function resetWizard(): void {
    currentStep = 1;
    sendError = null;
    emailSelectionStore.reset();
    for (const [bookingId, edits] of fieldEdits) {
      if (Object.keys(edits).length > 0)
        emailSelectionStore.setCustomization(bookingId, customizationValues(edits));
    }
  }
</script>

{#snippet deliveryResults()}
  <ResultsSummary
    results={selectedResults}
    {selectedBookings}
    onRetry={handleRetry}
    isBusy={isSending || isFlushing || isCheckingStatus}
    onCheckSentStatus={reconcileSentStatus}
    onResendUnresolved={() => {
      isResendDialogOpen = true;
    }}
  />
{/snippet}

<div class="space-y-6" class:admin-email-later-step={currentStep !== 1}>
  {#if identityRecoveryIds.length > 0}
    <div role="alert" class="rounded border border-amber-300 bg-amber-50 p-3 text-amber-900">
      <p>
        Der E-Mail-Versand ist bestätigt, aber der Bestätigungsstatus ist nicht verfügbar. Prüfe den
        Versandstatus oder lade die Buchungen neu, bevor du für diese Buchungen einen weiteren
        Versand startest.
      </p>
      <button
        type="button"
        onclick={reconcileSentStatus}
        disabled={isSending || isFlushing || isCheckingStatus}>Versandstatus prüfen</button
      >
    </div>
  {/if}
  {#if recoveryNotice}
    <p role="status">Ungespeicherte Anpassungsentwürfe wurden wiederhergestellt.</p>
  {/if}
  {#if recoveryError || backupError}
    <div role="alert" class="rounded border border-red-300 bg-red-50 p-3 text-red-900">
      <p>{recoveryError || backupError}</p>
      <button type="button" onclick={retryDraftBackup} disabled={isFlushing}
        >Entwurfssicherung erneut versuchen</button
      >
    </div>
  {/if}
  {#if cleanupError}
    <div role="alert" class="rounded border border-amber-300 bg-amber-50 p-3 text-amber-900">
      <p>{cleanupError}</p>
      <button type="button" onclick={retryBackupCleanup}>Entwürfe erneut entfernen</button>
    </div>
  {/if}
  {#if deferredRecoveryFields.size > 0}
    <div class="rounded border border-amber-300 bg-amber-50 p-3 text-amber-900">
      <p>
        Gespeicherte Entwürfe warten auf die Bearbeitungsfrist, aktuelle Buchungsdaten oder deine
        Freigabe für Teamtag-Abweichungen, Zeitkonflikte oder Änderungen an bereits versendeten
        Bestätigungen. Stelle die Entwürfe betroffener ausgewählter Buchungen vor der Vorschau oder
        dem Versand wieder her; andere Buchungen können weiterbearbeitet werden.
      </p>
      {#if invalidRecoveryIds.size > 0}
        <p role="alert">
          Ein Entwurf enthält einen ungültigen Termin. Entferne den betroffenen Browserentwurf in
          den Website-Daten oder melde dich ab und bestätige das Verwerfen der Entwürfe. Lade die
          Seite danach neu und wähle den Termin erneut. Fehlt der zugewiesene Zeitslot, weise zuerst
          einen Zeitslot zu und lade die Buchungen neu. Ungültige Termine oder Termine ohne
          zugewiesenen Zeitslot werden nicht gespeichert.
        </p>
      {/if}
      {#each [...deferredRecoveryFields.keys()] as bookingId (bookingId)}
        {@const booking = bookings.find((booking) => booking.documentId === bookingId)}
        <button
          type="button"
          onclick={() => recoverDeferred(bookingId)}
          disabled={!canEdit || !booking}
        >
          Entwurf wiederherstellen für {booking
            ? getBookingName(booking)
            : 'nicht verfügbare Buchung'}
        </button>
      {/each}
    </div>
  {/if}
  <!-- Progress bar -->
  <div class="mb-8" data-testid="email-wizard-progress">
    <div class="mb-4 flex items-center gap-2">
      {#each STEP_LABELS as label, index (index)}
        <button
          type="button"
          disabled={isSending || isFlushing || isCheckingStatus}
          onclick={() => {
            if (index < currentStep) goToStep(index + 1);
          }}
          class="flex items-center gap-2 text-sm {index + 1 === currentStep
            ? 'font-semibold text-blue-600'
            : index + 1 < currentStep
              ? 'cursor-pointer text-gray-600 hover:text-gray-900'
              : 'text-gray-400'}"
        >
          <div
            class="flex h-6 w-6 items-center justify-center rounded-full text-xs {index + 1 ===
            currentStep
              ? 'bg-blue-600 text-white'
              : index + 1 < currentStep
                ? 'bg-green-600 text-white'
                : 'bg-gray-200 text-gray-600'}"
          >
            {#if index + 1 < currentStep}
              ✓
            {:else}
              {index + 1}
            {/if}
          </div>
          <span class="hidden sm:inline">{label}</span>
        </button>

        {#if index < STEP_LABELS.length - 1}
          <div
            class="h-0.5 flex-1 {index + 1 < currentStep
              ? 'bg-green-600'
              : index + 1 === currentStep
                ? 'bg-blue-600'
                : 'bg-gray-200'}"
          ></div>
        {/if}
      {/each}
    </div>
  </div>

  <!-- Error message -->
  {#if sendError}
    <div class="mb-4 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
      {sendError}
    </div>
  {/if}

  <!-- Content area -->
  {#if currentStep === 2 || hasPending || saveError}
    <div class="flex items-center justify-between gap-3" aria-live="polite">
      <AutoSaveIndicator
        loading={loadingBookings.size > 0}
        error={saveError}
        success={showSaveSuccess && !hasPending}
      />
      {#if hasPending && loadingBookings.size === 0 && !saveError}
        <span data-testid="customization-pending" class="text-sm text-gray-600"
          >Änderungen ausstehend / offline</span
        >
      {/if}
    </div>
  {/if}
  <div class={currentStep === 1 ? undefined : 'rounded-lg border border-gray-200 bg-white p-6'}>
    {#if currentStep === 1}
      <h2
        bind:this={selectionHeading}
        tabindex="-1"
        class="mb-6 text-xl font-semibold text-gray-900"
      >
        Schritt 1: Buchungen auswählen
      </h2>
      {#each popupHintFailures as booking (booking.documentId)}
        <p class="mb-3 text-sm text-amber-900">
          Prüfe die nicht gespeicherte Nachricht in den Buchungsdetails.
          <button
            type="button"
            class="text-blue-700 underline"
            onclick={(event) => detailsDialog.openDetails(booking.documentId, event.currentTarget)}
            >Nachricht prüfen: {getBookingName(booking)}</button
          >
        </p>
      {/each}
      <BookingTable
        {bookings}
        bind:filters
        {searches}
        bind:sortOrder
        {resetFilters}
        bind:emailDelivery
        bind:focusBookingId
        selection={{
          ids: selectionState.selectedIds,
          onToggle: emailSelectionStore.toggleSelection,
          onSelectVisible: selectVisible,
          onClear: emailSelectionStore.clearSelection,
        }}
        onOpenDetails={(documentId, origin) => detailsDialog.openDetails(documentId, origin)}
        {maxTimeSlots}
        routePlanningDeadline={routePlanningDeadline ?? null}
        {finalDeadline}
      />
    {:else if currentStep === 2}
      <h2 class="mb-6 text-xl font-semibold text-gray-900">Schritt 2: Anpassungen</h2>
      {#if !canEdit}<p class="mb-4 text-sm text-amber-900">
          Anpassungen sind erst nach einer gültigen Routenplanungsfrist möglich.
        </p>{/if}
      <EmailCustomizer
        {selectedBookings}
        customizations={selectionState.customizations}
        {inputs}
        {failedFields}
        canEdit={canCustomizeField}
        onInput={changeInput}
        onRetry={retryCustomization}
        onRestore={restoreCustomization}
        onCustomizationChange={changeCustomization}
      />
    {:else if currentStep === 3}
      <h2 class="mb-6 text-xl font-semibold text-gray-900">Schritt 3: Vorschau</h2>
      <EmailPreview
        {selectedBookings}
        {mailTimeZone}
        {onPreviewEmail}
        onReviewedTimeZone={updateReviewedTimeZone}
      />
    {:else if currentStep === 4}
      <h2 class="mb-6 text-xl font-semibold text-gray-900">Schritt 4: Bestätigung</h2>
      <div class="rounded-lg border border-blue-200 bg-blue-50 p-4">
        <h3 class="mb-2 font-semibold text-blue-900">Bereit zum Versand</h3>
        <p class="mb-3 text-sm text-blue-800">
          Du wirst
          <strong>{initialSendCount}</strong>
          Bestätigungs-E-Mails versenden.
        </p>
        <p class="text-sm text-blue-700">
          Die E-Mails werden sofort versendet und der Status aktualisiert. Dieser Vorgang kann nicht
          rückgängig gemacht werden.
        </p>
      </div>
      {#if selectedResults.size > 0}{@render deliveryResults()}{/if}
    {:else}
      <h2 class="mb-6 text-xl font-semibold text-gray-900">Schritt 5: Ergebnisse</h2>
      <!-- Step 5 is entered only after results exist. -->
      {@render deliveryResults()}
    {/if}
  </div>

  <!-- Navigation buttons -->
  <div role="status">
    {#if currentStep === 2 && previewBlocked}
      <p class="mt-4 text-sm text-amber-900">
        Die Vorschau ist erst verfügbar, wenn die Änderungen gespeichert sind.
        {#if selectedBookings.some(hasPopupHintFailure)}
          Gehe zur Buchungsauswahl zurück und prüfe die nicht gespeicherte Nachricht.
        {:else}
          Prüfe die markierten Felder oder stelle die gespeicherten Werte wieder her.
        {/if}
      </p>
    {/if}
  </div>
  <div class="mt-6 flex justify-between gap-3">
    <button
      type="button"
      onclick={previousStep}
      disabled={currentStep === 1 || isSending || isFlushing || isCheckingStatus}
      class="rounded-lg bg-gray-200 px-6 py-2 text-gray-700 transition-colors hover:bg-gray-300 disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-400"
    >
      Zurück
    </button>

    <button
      type="button"
      onpointerdown={(event) => {
        // Completing a field can remove its restore action and move this button before pointerup.
        if (event.button === 0 && hasCustomizationInput) event.preventDefault();
      }}
      onclick={(event) => {
        if (currentStep === 3 && hasBatchResults) {
          goToStep(5);
        } else if (currentStep === 4) {
          openConfirmDialog();
        } else if (currentStep < 4) {
          void nextStep(event.currentTarget);
        } else {
          resetWizard();
        }
      }}
      disabled={isSending ||
        isFlushing ||
        isCheckingStatus ||
        (currentStep === 4 && initialSendCount === 0) ||
        (currentStep === 1 && selectionState.selectedIds.size === 0) ||
        (currentStep === 3 && (!reviewedTimeZone || reviewedVersion !== previewVersion))}
      class="rounded-lg bg-blue-600 px-6 py-2 text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-blue-400"
    >
      {currentStep === 3 && hasBatchResults
        ? 'Zurück zu Ergebnissen'
        : currentStep === 4
          ? isSending
            ? 'Wird versendet...'
            : 'E-Mails versenden'
          : currentStep === 5
            ? 'Neue E-Mails versenden'
            : 'Weiter'}
    </button>
  </div>

  <!-- Send confirmation dialog -->
  <SendConfirmation
    emailCount={initialSendCount}
    isOpen={isConfirmDialogOpen}
    {isSending}
    onConfirm={handleConfirmSend}
    onCancel={closeConfirmDialog}
  />
  <ConfirmDialog
    open={isResendDialogOpen}
    title="Risiko doppelter Zustellung"
    message="Die Zustellung kann bereits erfolgt sein. Der Versandstatus kann nicht belegen, welcher Zustellversuch erfolgreich war. Ein erneuter Versand ungeklärter E-Mails kann zu doppelten Zustellungen führen. Möchtest du nur die Buchungen erneut versenden, deren Zustellung weiterhin ungeklärt ist?"
    confirmText="Ungeklärte E-Mails erneut versenden"
    cancelText="Abbrechen"
    onConfirm={approveUncertainResend}
    onCancel={() => {
      isResendDialogOpen = false;
    }}
  />
  <ConfirmDialog
    open={approval !== null}
    title="Bestätigung erforderlich"
    message={approvalMessage()}
    confirmText="Ja, fortfahren"
    cancelText="Abbrechen"
    onConfirm={approveCustomization}
    onCancel={() => {
      approval = null;
    }}
  />
  <BookingTableDetailsDialog
    bind:this={detailsDialog}
    {bookings}
    fallbackHeading={selectionHeading}
    {publicBookingBaseUrl}
    showConfirmationLink={false}
  />
</div>

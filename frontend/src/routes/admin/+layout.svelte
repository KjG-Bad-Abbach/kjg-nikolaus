<script lang="ts">
  import '../../app.css';
  import { resolve } from '$app/paths';
  import { beforeNavigate } from '$app/navigation';
  import { navigating, page } from '$app/state';
  import type { LayoutData } from './$types';
  import { flushSync, onMount, type Snippet } from 'svelte';
  import { registerBeforeUnload } from '$lib/utils/beforeUnloadWarning.svelte';
  import {
    clearCustomizationDrafts,
    CUSTOMIZATION_DRAFT_OWNER_KEY,
    isCustomizationDraftOwnerId,
    readCustomizationDraftAccountIds,
    readCustomizationDraftOwner,
    readCustomizationDrafts,
    setCustomizationDraftOwner,
  } from '$lib/utils/customizationDrafts';
  import { useAdminPendingWork } from '$lib/utils/adminPendingWork';
  import ChevronLeft from '$lib/components/icons/ChevronLeft.svelte';
  import DeadlineSummary from '$lib/components/admin/DeadlineSummary.svelte';
  import TimeZoneNotice from '$lib/components/TimeZoneNotice.svelte';
  import { useAdminDeadlineClock } from '$lib/utils/adminDeadlineClock.svelte';
  import { provideVisitDrafts } from '$lib/components/admin/EmailCustomizer.svelte';
  import { canAdminAssignSlots } from '$lib/stores/derivedBookingStores.svelte';

  let { data, children }: { data: LayoutData; children: Snippet } = $props();

  let showLogoutMenu = $state(false);
  let draftStorageError = $state(false);
  let draftWorkflowRetired = $state(false);
  let localLogoutStarted = $state(false);
  const pendingWork = useAdminPendingWork();
  const clock = useAdminDeadlineClock();
  let stopWatchingDraftOwner: (() => void) | null = null;
  let retirementChannel: BroadcastChannel | null = null;
  const RETIREMENT_CHANNEL_NAME = 'kjg:admin-customization:retirement';
  const verifiedUserId = $derived(data.user?.id ?? null);
  const visitDrafts = provideVisitDrafts(
    () => data.visitInventory?.teams ?? null,
    () =>
      verifiedUserId !== null &&
      !data.bookingsError &&
      canAdminAssignSlots(data.config?.route_planning_deadline, clock.timestamp_ms),
    () => data.visitInventory?.slots ?? [],
    () => data.bookings,
    () => verifiedUserId,
    hasStoredHintDraft,
  );
  const hasPendingVisits = (): boolean => visitDrafts.work.size > 0;
  pendingWork.register(hasPendingVisits);
  onMount(() => registerBeforeUnload(hasPendingVisits));
  beforeNavigate((navigation) => {
    if (
      !navigation.willUnload &&
      hasPendingVisits() &&
      !window.confirm('Nicht gespeicherte Besuchsänderungen. Möchtest du die Seite verlassen?')
    )
      navigation.cancel();
  });
  const overviewHref = resolve('/admin');
  const loadingBookings = $derived(navigating.to?.url.pathname === overviewHref);
  const showOverviewBack = $derived(
    data.user && page.route.id?.startsWith('/admin/') && page.route.id !== '/admin/login',
  );

  function hasStoredHintDraft(bookingId: string): boolean {
    if (verifiedUserId === null) return true;
    try {
      return readCustomizationDrafts(window.localStorage, verifiedUserId).some(
        (draft) => draft.bookingId === bookingId && draft.fields.additional_hint_text !== undefined,
      );
    } catch {
      // An unreadable backup cannot rule out a draft that could replay over the popup edit.
      return true;
    }
  }

  function synchronizeDraftOwner(userId: number): void {
    stopWatchingDraftOwner?.();
    stopWatchingDraftOwner = null;
    draftStorageError = false;
    try {
      const storage = window.localStorage;
      const previousOwner = readCustomizationDraftOwner(storage);
      const foreignOwners = readCustomizationDraftAccountIds(storage).filter(
        (owner) => owner !== userId,
      );
      if (foreignOwners.length > 0) {
        window.alert(
          'Das angemeldete Konto hat sich geändert. Nicht synchronisierte Anpassungsentwürfe vorheriger Konten werden verworfen, bevor du fortfährst.',
        );
      }
      if (
        previousOwner !== null &&
        previousOwner !== userId &&
        !foreignOwners.includes(previousOwner)
      ) {
        foreignOwners.push(previousOwner);
      }
      for (const owner of foreignOwners) {
        notifyDraftRetirement('retire-customization-drafts', owner);
        clearCustomizationDrafts(storage, owner);
      }
      setCustomizationDraftOwner(storage, userId);
      stopWatchingDraftOwner = watchDraftOwner(userId);
    } catch {
      draftStorageError = true;
    }
  }

  function closeRetirementChannel(): void {
    if (!retirementChannel) return;
    retirementChannel.onmessage = null;
    retirementChannel.close();
    retirementChannel = null;
  }

  function retireDraftWorkflow(): void {
    visitDrafts.work.clear();
    visitDrafts.receipts.clear();
    draftWorkflowRetired = true;
    stopWatchingDraftOwner?.();
    stopWatchingDraftOwner = null;
    closeRetirementChannel();
  }

  function isDraftRetirement(message: unknown, userId: number): boolean {
    if (
      typeof message !== 'object' ||
      message === null ||
      Object.getPrototypeOf(message) !== Object.prototype
    )
      return false;
    const metadata = message as Record<string, unknown>;
    return (
      Object.keys(metadata).length === 2 &&
      Object.hasOwn(metadata, 'type') &&
      Object.hasOwn(metadata, 'userId') &&
      isCustomizationDraftOwnerId(metadata.userId) &&
      ((metadata.type === 'retire-customization-drafts' && metadata.userId === userId) ||
        (metadata.type === 'retire-other-customization-owners' && metadata.userId !== userId))
    );
  }

  function openRetirementChannel(userId: number): void {
    try {
      retirementChannel = new BroadcastChannel(RETIREMENT_CHANNEL_NAME);
      retirementChannel.onmessage = (event: MessageEvent<unknown>): void => {
        if (isDraftRetirement(event.data, userId)) retireDraftWorkflow();
      };
    } catch {
      retirementChannel = null;
    }
  }

  function notifyDraftRetirement(
    type: 'retire-customization-drafts' | 'retire-other-customization-owners',
    userId: number,
  ): void {
    try {
      retirementChannel?.postMessage({ type, userId });
    } catch {
      // Owner-marker invalidation remains available; storage failures also warn before logout.
    }
  }

  function watchDraftOwner(userId: number): () => void {
    function stopWatching(): void {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('focus', checkOwner);
      document.removeEventListener('visibilitychange', handleVisibility);
    }

    function checkOwner(): void {
      try {
        if (readCustomizationDraftOwner(window.localStorage) !== userId) retireDraftWorkflow();
      } catch {
        draftStorageError = true;
        retireDraftWorkflow();
      }
    }

    function handleStorage(event: StorageEvent): void {
      if (event.key !== CUSTOMIZATION_DRAFT_OWNER_KEY && event.key !== null) return;
      try {
        if (event.storageArea !== window.localStorage) return;
        // Observe the transition even if another login has already restored the same marker.
        if (event.oldValue === String(userId) && event.newValue !== String(userId)) {
          retireDraftWorkflow();
        } else {
          checkOwner();
        }
      } catch {
        draftStorageError = true;
        retireDraftWorkflow();
      }
    }

    function handleVisibility(): void {
      if (document.visibilityState === 'visible') checkOwner();
    }

    window.addEventListener('storage', handleStorage);
    window.addEventListener('focus', checkOwner);
    document.addEventListener('visibilitychange', handleVisibility);
    return stopWatching;
  }

  $effect.pre(() => {
    const userId = verifiedUserId;
    visitDrafts.work.clear();
    visitDrafts.receipts.clear();
    draftWorkflowRetired = false;
    localLogoutStarted = false;
    draftStorageError = false;
    if (userId === null) return;
    openRetirementChannel(userId);
    notifyDraftRetirement('retire-other-customization-owners', userId);
    synchronizeDraftOwner(userId);
    return () => {
      stopWatchingDraftOwner?.();
      stopWatchingDraftOwner = null;
      closeRetirementChannel();
    };
  });

  function warnLogoutStorageFailure(): void {
    window.alert(
      'Anpassungsentwürfe im Browser konnten nicht geprüft oder gelöscht werden. Die Abmeldung wird fortgesetzt, aber lokale Entwürfe können auf diesem Gerät verbleiben und andere Admin-Seiten können weiterhin aktiv sein. Schließe alle anderen geöffneten Admin-Seiten. Bevor du dieses Gerät weitergibst, lösche die Anpassungsentwürfe dieser Website (Schlüssel mit dem Präfix kjg:admin-customization:) über die Entwicklerwerkzeuge des Browsers.',
    );
  }

  function handleLogout(event: SubmitEvent): void {
    if (!data.user) return;
    let storage: Storage | null = null;
    let storageFailed = false;
    let hasPendingWork = pendingWork.hasPending();
    try {
      storage = window.localStorage;
      hasPendingWork = readCustomizationDrafts(storage, data.user.id).length > 0 || hasPendingWork;
    } catch {
      storageFailed = true;
    }
    if (
      hasPendingWork &&
      !window.confirm(
        'Es gibt nicht synchronisierte Admin-Änderungen oder Anpassungsentwürfe. Verwerfen und abmelden?',
      )
    ) {
      event.preventDefault();
      return;
    }
    notifyDraftRetirement('retire-customization-drafts', data.user.id);
    // Dispose the editor's unload warning and queued work while keeping this native form connected.
    flushSync(() => {
      localLogoutStarted = true;
      retireDraftWorkflow();
    });
    try {
      if (storage) clearCustomizationDrafts(storage, data.user.id);
    } catch {
      storageFailed = true;
    }
    if (storageFailed) {
      // Browser storage failure must not prevent the server from clearing credentials.
      warnLogoutStorageFailure();
    }
  }
</script>

<svelte:head>
  <title>Admin-Übersicht</title>
</svelte:head>

{#snippet branding()}
  <h1 class="text-xl font-bold text-gray-900 sm:text-2xl">KjG Admin</h1>
  <p class="text-xs text-gray-500 sm:text-sm">Verwaltung der Nikolaus-Buchungen</p>
{/snippet}

<div class="app min-h-screen w-full min-w-0 bg-gray-50">
  <!-- Header -->
  <header class="border-b border-gray-200 bg-white shadow-sm">
    <div class="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
      <div class="flex min-w-0 flex-wrap items-center gap-3 sm:gap-4">
        {#if showOverviewBack}
          <a
            href={overviewHref}
            class="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-2 text-sm whitespace-nowrap text-gray-600 hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            <ChevronLeft sizeClass="size-4" />
            Zur Übersicht
          </a>
        {/if}
        {#if data.user}
          <a
            href={overviewHref}
            class="min-w-0 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            {@render branding()}
          </a>
        {:else}
          <div>{@render branding()}</div>
        {/if}
      </div>

      {#if data.user && (!draftWorkflowRetired || localLogoutStarted)}
        <div class="relative">
          <button
            onclick={() => (showLogoutMenu = !showLogoutMenu)}
            class="flex items-center gap-2 rounded-md bg-gray-100 px-4 py-2 text-sm hover:bg-gray-200"
          >
            <span>{data.user.username}</span>
            <svg class="h-4 w-4" fill="currentColor" viewBox="0 0 20 20">
              <path
                fill-rule="evenodd"
                d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z"
                clip-rule="evenodd"
              />
            </svg>
          </button>

          {#if showLogoutMenu}
            <div
              class="absolute right-0 z-10 mt-2 w-48 rounded-md bg-white shadow-lg ring-1 ring-black/5"
            >
              <div class="border-b px-4 py-3 text-sm text-gray-900">
                <p class="font-medium">{data.user.email}</p>
                <p class="text-gray-500">{data.user.role?.name || 'Admin'}</p>
              </div>
              <form method="POST" action="/admin/logout" onsubmit={handleLogout}>
                <button
                  type="submit"
                  class="block w-full px-4 py-2 text-left text-sm text-red-600 hover:bg-gray-100"
                >
                  Abmelden
                </button>
              </form>
            </div>
          {/if}
        </div>
      {/if}
    </div>
  </header>

  {#if data.user && page.route.id !== '/admin/login'}
    <div class="mx-6 mt-6">
      <TimeZoneNotice mailTimeZone={data.config?.time_zone} />
      <DeadlineSummary
        config={data.config}
        bookings={visitDrafts.bookings()}
        bookingsError={data.bookingsError}
      />
      {#if data.bookingsError}
        <p role="alert" data-testid="bookings-error" class="mt-3 text-red-700">
          {data.bookingsError}
        </p>
      {/if}
      {#if data.configError}
        <p role="alert" data-testid="config-error" class="mt-3 text-red-700">{data.configError}</p>
      {/if}
    </div>
  {/if}

  <!-- Main Content -->
  {#if loadingBookings}
    <p role="status" class="mx-6 mt-6 text-sm text-gray-600">Buchungen werden geladen …</p>
  {/if}
  <main
    class="p-6 has-[.admin-email-later-step]:max-w-7xl has-[.admin-email-page]:mx-auto has-[.admin-email-page]:px-4 has-[.admin-email-page]:py-8 sm:has-[.admin-email-page]:px-6 lg:has-[.admin-email-page]:px-8"
    aria-busy={loadingBookings}
  >
    {#if draftStorageError}
      <div
        role="alert"
        class="mb-4 rounded border border-amber-400 bg-amber-100 p-3 text-amber-900"
      >
        <p>
          Der Entwurfsspeicher im Browser konnte nicht initialisiert werden. Prüfe die
          Speicherberechtigungen des Browsers und den verfügbaren Speicherplatz und versuche es
          erneut. Eine lokale Sicherung kann nicht garantiert werden. Schließe alle anderen
          geöffneten Admin-Seiten. Bevor du dieses Gerät weitergibst, lösche die Anpassungsentwürfe
          dieser Website (Schlüssel mit dem Präfix kjg:admin-customization:) über die
          Entwicklerwerkzeuge des Browsers.
        </p>
        {#if !draftWorkflowRetired && verifiedUserId !== null}
          <button
            type="button"
            class="mt-2 underline"
            onclick={() => {
              if (verifiedUserId !== null) synchronizeDraftOwner(verifiedUserId);
            }}
          >
            Entwurfsspeicher erneut initialisieren
          </button>
        {/if}
      </div>
    {/if}
    {#if data.logoutUnconfirmed}
      <p role="alert" class="mb-4 rounded border border-amber-400 bg-amber-100 p-3 text-amber-900">
        Die Zugangsdaten im Browser wurden gelöscht. Die Abmeldung der Backend-Sitzung konnte nicht
        bestätigt werden. Vermeide gemeinsam genutzte Geräte und wende dich bei Bedarf an eine
        Administratorin oder einen Administrator.
      </p>
    {/if}
    {#if draftWorkflowRetired}
      <p role="alert">
        Konto gewechselt oder abgemeldet. Lade diese Seite neu, bevor du weiterbearbeitest.
      </p>
    {:else}
      {#key verifiedUserId}
        {@render children()}
      {/key}
    {/if}
  </main>
</div>

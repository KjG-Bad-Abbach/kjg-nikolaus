import { AsyncLocalStorage } from "node:async_hooks";
import { isDeepStrictEqual } from "node:util";
import type { Core, Data, Modules } from "@strapi/strapi";
import { lockPlanningConfig } from "./planningConfig";

const bookingUid = "api::booking.booking";
const confirmationUid = "api::booking-confirmation.booking-confirmation";
const slotUid = "api::time-slot.time-slot";
const teamUid = "api::team.team";
const historyUid = "api::booking-history.booking-history";
const tracked = [bookingUid, confirmationUid, slotUid, teamUid] as const;
type Tracked = (typeof tracked)[number];
type Booking = Data.ContentType<typeof bookingUid>;

const scopeKey = Symbol.for("kjg.bookingHistory.change");
type ChangeScope = AsyncLocalStorage<{ uid: Tracked; change: unknown }>;

function historyChange(
  strapi: Core.Strapi & { [scopeKey]?: ChangeScope },
): ChangeScope {
  return (strapi[scopeKey] ??= new AsyncLocalStorage());
}

export function withBookingHistoryChange<T>(
  strapi: Core.Strapi,
  uid: Tracked,
  change: unknown,
  mutate: () => Promise<T>,
): Promise<T> {
  return historyChange(strapi).run({ uid, change }, mutate);
}

// Only server-generated events may use these top-level audit fields.
const eventFields = new Set(["kind", "operation", "actor", "before", "after"]);

function ordinaryBookingChange(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(
    Object.entries(value).filter(([field]) => !eventFields.has(field)),
  );
}

async function writeBookingSnapshot(
  strapi: Core.Strapi,
  state: Booking,
  change: unknown,
  deleted: boolean,
): Promise<void> {
  try {
    await strapi.documents(historyUid).create({
      data: {
        timestamp: new Date(),
        booking_document_id: state.documentId,
        ...(deleted ? {} : { booking: state.documentId }),
        state: JSON.stringify(state),
        change: JSON.stringify(change ?? null),
      },
    });
  } catch (error) {
    console.error("History entry failed.");
    throw error;
  }
}

function component<T extends { id?: Data.ID }>(
  value: T | null | undefined,
): Omit<T, "id"> | null {
  if (!value) return null;
  const { id, ...fields } = value;
  return fields;
}

function slotState(slot: Data.ContentType<typeof slotUid> | null | undefined) {
  if (!slot) return null;
  const { documentId, start, end, max_bookings } = slot;
  return { documentId, start, end, max_bookings };
}

function confirmationState(value: Booking["confirmation"]) {
  const team = value?.assigned_team;
  return {
    assignedSlot: slotState(value?.assigned_time_slot),
    assignedTeam: team
      ? { documentId: team.documentId, name: team.name.trim(), date: team.date }
      : null,
    appointment: value?.assigned_time_slot_overwrite ?? null,
    visitDuration_ms: value?.assigned_visit_duration_ms ?? null,
    hintType: value?.additional_hint_type ?? "text",
    hintText: value?.additional_hint_text ?? null,
    hintRich: value?.additional_hint_rich ?? null,
    sent: value?.confirmation_sent ?? false,
  };
}

function bookingState(booking: Booking) {
  return {
    contact: component(booking.contact_person),
    location: component(booking.location),
    children: (booking.children ?? []).map(component),
    presentLocation: booking.present_location,
    notes: booking.additional_notes,
    preferences: (booking.time_slots ?? []).map(slotState),
    confirmation: confirmationState(booking.confirmation),
  };
}

type RenameActor = {
  id: number;
  authority: "users-permissions" | "strapi-admin";
};

function renameActor(
  strapi: Core.Strapi,
  portalActorId: unknown,
): RenameActor | null {
  if (typeof portalActorId === "number" && Number.isInteger(portalActorId))
    return { id: portalActorId, authority: "users-permissions" };

  const state = strapi.requestContext.get()?.state;
  const id = state?.user?.id;
  if (typeof id !== "number" || !Number.isInteger(id)) return null;
  switch (state?.auth?.strategy?.name) {
    case "admin":
    case "admin-token":
      return { id, authority: "strapi-admin" };
    case "users-permissions":
      return { id, authority: "users-permissions" };
    default:
      return null;
  }
}

type TeamRenameChange = {
  kind: "team-rename";
  actor: RenameActor | null;
  before: { assigned_team_name: string };
  after: { assigned_team_name: string };
};

function teamRenameChange(
  previous: Booking,
  booking: Booking,
  actor: RenameActor | null,
): TeamRenameChange | undefined {
  const before = previous.confirmation?.assigned_team;
  const after = booking.confirmation?.assigned_team;
  if (
    !before ||
    !after ||
    before.documentId !== after.documentId ||
    before.date !== after.date ||
    before.name.trim() === after.name.trim()
  )
    return;
  return {
    kind: "team-rename",
    actor,
    before: { assigned_team_name: before.name },
    after: { assigned_team_name: after.name },
  };
}

// Accept the identity shapes supported by Strapi's relation assignments. Disconnect-only
// targets are already covered by the persisted relationships.
type RelationIdentity = { id: Data.ID } | { documentId: string };

function relationIdentities(value: unknown): RelationIdentity[] {
  if (typeof value === "number" && Number.isFinite(value))
    return [{ id: value }];
  if (typeof value === "string")
    return [/^\d+$/.test(value) ? { id: value } : { documentId: value }];
  if (Array.isArray(value)) return value.flatMap(relationIdentities);
  if (!value || typeof value !== "object") return [];
  if ("id" in value || "documentId" in value) {
    if ("documentId" in value && typeof value.documentId === "string")
      return [{ documentId: value.documentId }];
    return "id" in value &&
      (typeof value.id === "number" || typeof value.id === "string")
      ? [{ id: value.id }]
      : [];
  }
  return [
    ...("set" in value ? relationIdentities(value.set) : []),
    ...("connect" in value ? relationIdentities(value.connect) : []),
  ];
}

type Filters = NonNullable<
  Modules.Documents.Params.Pick<typeof bookingUid, "filters">["filters"]
>;

function linkedBookings(uid: Tracked, documentId: string): Filters {
  const identity = { documentId };
  switch (uid) {
    case bookingUid:
      return identity;
    case confirmationUid:
      return { confirmation: identity };
    case teamUid:
      return { confirmation: { assigned_team: identity } };
    case slotUid:
      return {
        $or: [
          { time_slots: identity },
          { confirmation: { assigned_time_slot: identity } },
        ],
      };
  }
}

function submittedLinks(
  uid: Tracked,
  data: Record<string, unknown> | undefined,
): Filters[] {
  const identities = relationIdentities(
    uid === bookingUid
      ? data?.confirmation
      : uid === confirmationUid
        ? data?.booking
        : uid === slotUid
          ? data?.bookings
          : null,
  );
  return identities.map((identity) =>
    uid === bookingUid ? { confirmation: identity } : identity,
  );
}

async function snapshots(
  strapi: Core.Strapi,
  filters: Filters[],
): Promise<Booking[]> {
  if (!filters.length) return [];
  return strapi.documents(bookingUid).findMany({
    filters: { $or: filters },
    populate: {
      contact_person: true,
      children: true,
      location: true,
      time_slots: true,
      confirmation: {
        populate: [
          "assigned_time_slot",
          ...(strapi.contentType(confirmationUid).attributes.assigned_team
            ? ["assigned_team" as const]
            : []),
        ],
      },
    },
    sort: "id:asc",
  });
}

async function retainLegacyLinks(
  strapi: Core.Strapi,
  documentId: string,
): Promise<void> {
  const history = strapi.db.query(historyUid);
  const batchSize = 100;
  for (;;) {
    const rows = await history.findMany({
      where: { booking: { documentId }, booking_document_id: { $null: true } },
      select: ["id"],
      limit: batchSize,
    });
    if (!rows.length) return;
    await history.updateMany({
      where: { id: { $in: rows.map(({ id }) => id) } },
      data: { booking_document_id: documentId },
    });
  }
}

async function clearInapplicableVisitDuration(
  strapi: Core.Strapi,
  documentId: string,
): Promise<boolean> {
  const confirmations = strapi.db.query(confirmationUid);
  const saved = await confirmations.findOne({
    where: { documentId },
    select: [
      "id",
      "assigned_time_slot_overwrite",
      "assigned_visit_duration_ms",
    ],
    populate: ["assigned_time_slot"],
  });
  if (
    saved?.assigned_visit_duration_ms == null ||
    (!saved.assigned_time_slot && saved.assigned_time_slot_overwrite)
  ) {
    return false;
  }
  // Finalize under the existing lock before taking the audit snapshot.
  await confirmations.update({
    where: { id: saved.id },
    data: { assigned_visit_duration_ms: null },
  });
  return true;
}

export function registerBookingHistory(strapi: Core.Strapi): void {
  // Content Manager runs bulk deletes concurrently within one transaction. Sequence
  // their observations so each document mutation is compared to its immediate predecessor.
  const pending = new WeakMap<object, Promise<unknown>>();
  strapi.documents.use(async ({ uid, action, params, contentType }, next) => {
    if (
      !tracked.some((type) => type === uid) ||
      !["create", "clone", "update", "delete"].includes(action) ||
      (uid === teamUid && (action === "create" || action === "clone"))
    )
      return next();
    const type = uid as Tracked;
    return strapi.db.transaction(async ({ trx }) => {
      const previous = pending.get(trx);
      const operation = (async () => {
        await previous;
        await lockPlanningConfig(strapi, trx);
        const write = params as {
          documentId?: string;
          data?: Record<string, unknown>;
        };
        const { documentId } = write;
        const scoped = historyChange(strapi).getStore();
        const nativeConfirmationWrite =
          type === confirmationUid &&
          scoped?.uid !== confirmationUid &&
          "assigned_visit_duration_ms" in contentType.attributes;
        if (nativeConfirmationWrite && action === "clone") {
          // A clone is not the visit for which the source duration was measured.
          write.data = { ...write.data, assigned_visit_duration_ms: null };
        } else if (nativeConfirmationWrite && write.data) {
          const { assigned_visit_duration_ms, ...data } = write.data;
          write.data = data;
        }
        const { data } = write;
        const candidates = submittedLinks(type, data);
        if (documentId && action !== "clone")
          candidates.push(linkedBookings(type, documentId));
        const before = await snapshots(strapi, candidates);
        if (type === bookingUid && action === "delete" && before.length)
          await retainLegacyLinks(strapi, documentId);
        const result = await next();
        const saved = result as {
          documentId?: string;
          entries?: { documentId: string }[];
          assigned_visit_duration_ms?: number | null;
        } | null;
        if (
          nativeConfirmationWrite &&
          action === "update" &&
          saved?.documentId &&
          data &&
          ("assigned_time_slot" in data ||
            "assigned_time_slot_overwrite" in data) &&
          (await clearInapplicableVisitDuration(strapi, saved.documentId)) &&
          "assigned_visit_duration_ms" in saved
        ) {
          saved.assigned_visit_duration_ms = null;
        }
        const savedIds =
          saved?.entries?.map(({ documentId }) => documentId) ??
          (saved?.documentId ? [saved.documentId] : []);
        const afterFilters = savedIds.map((id) => linkedBookings(type, id));
        if (before.length)
          afterFilters.push({
            documentId: { $in: before.map(({ documentId }) => documentId) },
          });
        const after = await snapshots(strapi, afterFilters);
        const beforeById = new Map(
          before.map((booking) => [booking.documentId, booking]),
        );
        const change =
          type === bookingUid
            ? ordinaryBookingChange(scoped?.uid === type ? scoped.change : data)
            : scoped?.uid === type && type !== teamUid
              ? scoped.change
              : { source: type, linkedOperation: action };
        for (const booking of after) {
          const previous = beforeById.get(booking.documentId);
          beforeById.delete(booking.documentId);
          const confirmationReplaced =
            previous?.confirmation?.documentId !==
              booking.confirmation?.documentId &&
            (action !== "create" || Boolean(previous?.confirmation));
          if (
            !previous ||
            confirmationReplaced ||
            !isDeepStrictEqual(bookingState(previous), bookingState(booking))
          ) {
            // Moving a confirmation can affect another booking; its entry must
            // not include the edited family's submitted booking form.
            const indirect =
              type === bookingUid && !savedIds.includes(booking.documentId);
            const rename =
              type === teamUid &&
              action === "update" &&
              previous &&
              !confirmationReplaced
                ? teamRenameChange(
                    previous,
                    booking,
                    renameActor(
                      strapi,
                      scoped?.uid === teamUid ? scoped.change : undefined,
                    ),
                  )
                : undefined;
            await writeBookingSnapshot(
              strapi,
              booking,
              indirect ? null : (rename ?? change),
              false,
            );
          }
        }
        if (type === bookingUid && action === "delete") {
          for (const deleted of beforeById.values()) {
            await writeBookingSnapshot(
              strapi,
              deleted,
              { operation: "delete" },
              true,
            );
          }
        }
        return result;
      })();
      pending.set(trx, operation);
      try {
        return await operation;
      } finally {
        if (pending.get(trx) === operation) pending.delete(trx);
      }
    });
  });
}

import { afterEach, describe, expect, it, vi } from "vitest";
import createBookingController from "@/api/booking/controllers/booking";

vi.mock("@strapi/strapi", () => ({
  factories: {
    createCoreController: (_uid: string, extension: unknown) => extension,
  },
}));

const routePlanningDeadline = "2026-12-01T00:00:00.000Z";
const routePlanningDeadline_ms = Date.parse(routePlanningDeadline);
const finalDeadline = "2026-12-05T00:00:00.000Z";

afterEach(() => vi.useRealTimers());

function createHarness(config: Record<string, unknown> | null) {
  const core = {
    create: vi.fn(async () => ({ data: { documentId: "booking-document" } })),
    update: vi.fn(async () => ({ data: { documentId: "booking-document" } })),
  };
  const service = { clean: vi.fn() };
  const strapi = {
    documents: vi.fn(() => ({ findFirst: vi.fn(async () => config) })),
    service: vi.fn(() => service),
  };
  const controller = (
    createBookingController as unknown as (context: { strapi: unknown }) => {
      create: (ctx: unknown) => Promise<unknown>;
      update: (ctx: unknown) => Promise<unknown>;
      sanitizeInput: (data: unknown) => Promise<unknown>;
    }
  )({ strapi });
  Object.setPrototypeOf(controller, core);
  controller.sanitizeInput = vi.fn(async (data) => data);
  const ctx = {
    request: { body: { data: {} } },
    params: { id: "booking-document" },
    throw: vi.fn((status: number, message: string) => {
      throw Object.assign(new Error(message), { status });
    }),
  };
  return { controller, core, ctx, service };
}

describe.each(["create", "update"] as const)("%s", (action) => {
  it.each([
    null,
    { route_planning_deadline: null, final_deadline: null },
    { route_planning_deadline: null, final_deadline: finalDeadline },
    { route_planning_deadline: routePlanningDeadline, final_deadline: null },
  ])(
    "bookingWrite_UnsetDeadlines_Expect_ForbiddenBeforeMutation",
    async (config) => {
      // Arrange
      const { controller, core, ctx, service } = createHarness(config);

      // Act
      const result = controller[action](ctx);

      // Assert
      await expect(result).rejects.toMatchObject({
        status: 403,
        message:
          "Booking and editing are closed until both deadlines are configured.",
      });
      expect(core[action]).not.toHaveBeenCalled();
      expect(service.clean).not.toHaveBeenCalled();
    },
  );

  it("bookingWrite_ConfiguredDeadlinesAndOpenAction_Expect_CleanedSaveThroughCoreController", async () => {
    // Arrange
    const offset_ms = action === "create" ? -1 : 1;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(routePlanningDeadline_ms + offset_ms);
    const { controller, core, ctx, service } = createHarness({
      route_planning_deadline: routePlanningDeadline,
      final_deadline: finalDeadline,
    });

    // Act
    await controller[action](ctx);

    // Assert
    expect(core[action]).toHaveBeenCalledExactlyOnceWith(ctx);
    expect(service.clean).toHaveBeenCalledExactlyOnceWith(
      ctx.request.body.data,
    );
  });
});

it.each([
  { state: "ExactlyAtDeadline", deadline: routePlanningDeadline, offset_ms: 0 },
  { state: "AfterDeadline", deadline: routePlanningDeadline, offset_ms: 1 },
  { state: "InvalidDeadline", deadline: "invalid date", offset_ms: -1 },
])(
  "create_$state_Expect_ForbiddenBeforeMutation",
  async ({ deadline, offset_ms }) => {
    // Arrange
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(routePlanningDeadline_ms + offset_ms);
    const { controller, core, ctx, service } = createHarness({
      route_planning_deadline: deadline,
      final_deadline: finalDeadline,
    });

    // Act
    const result = controller.create(ctx);

    // Assert
    await expect(result).rejects.toMatchObject({
      status: 403,
      message: "The registration deadline has passed or is invalid.",
    });
    expect(core.create).not.toHaveBeenCalled();
    expect(service.clean).not.toHaveBeenCalled();
  },
);

/**
 * booking service
 */

import { randomUUID } from "node:crypto";
import { factories } from "@strapi/strapi";
import { renderRichTextEmail } from "../../../utils/RichTextEmail";
import { selectConfigTextDefaults } from "../../../utils/ConfigTextDefaults";
// also clean soft hyphen: \u00AD
import { trim } from "@kjg/booking-completion/string";

type VerificationEmailStage =
  "input" | "lookup" | "configuration" | "render" | "transport";

const SMTP_CATEGORIES = new Map([
  ["ECONNECTION", "smtp-connection"],
  ["EDNS", "smtp-connection"],
  ["ESOCKET", "smtp-connection"],
  ["ETIMEDOUT", "smtp-timeout"],
  ["ETLS", "smtp-tls"],
  ["EAUTH", "smtp-authentication"],
  ["ENOAUTH", "smtp-authentication"],
  ["EENVELOPE", "smtp-envelope"],
  ["EMESSAGE", "smtp-message"],
  ["EPROTOCOL", "smtp-protocol"],
  ["ECONFIG", "smtp-configuration"],
]);
const SMTP_RESPONSE_CODES = new Set([
  421, 450, 451, 452, 454, 530, 535, 550, 551, 552, 553, 554,
]);

function getSmtpDiagnostics(error: unknown): {
  category: string;
  smtpCode?: string;
  smtpResponseCode?: number;
} {
  const fallback = { category: "unknown-transport-error" };
  if (typeof error !== "object" || error === null) return fallback;

  try {
    // Read only own data properties; never call getters on thrown values.
    const code: unknown = Object.getOwnPropertyDescriptor(error, "code")?.value;
    const category =
      typeof code === "string" ? SMTP_CATEGORIES.get(code) : undefined;
    if (
      process.env.NODE_ENV !== "development" ||
      process.env.VERIFICATION_EMAIL_DEBUG !== "true"
    ) {
      return category ? { category } : fallback;
    }

    const responseCode: unknown = Object.getOwnPropertyDescriptor(
      error,
      "responseCode"
    )?.value;
    return {
      category: category ?? fallback.category,
      ...(category && typeof code === "string" ? { smtpCode: code } : {}),
      ...(typeof responseCode === "number" &&
      SMTP_RESPONSE_CODES.has(responseCode)
        ? { smtpResponseCode: responseCode }
        : {}),
    };
  } catch {
    // An exotic thrown value can also throw during property inspection.
    return fallback;
  }
}

export default factories.createCoreService(
  "api::booking.booking",
  ({ strapi }) => ({
    clean(booking: any) {
      if (booking.contact_person?.first_name) {
        booking.contact_person.first_name = trim(
          booking.contact_person.first_name
        );
      }
      if (booking.contact_person?.last_name) {
        booking.contact_person.last_name = trim(
          booking.contact_person.last_name
        );
      }
      if (booking.contact_person?.email) {
        booking.contact_person.email = trim(booking.contact_person.email);
      }
      if (booking.contact_person?.phone_number) {
        booking.contact_person.phone_number = trim(
          booking.contact_person.phone_number
        );
      }
      if (booking.location?.street) {
        booking.location.street = trim(booking.location.street);
      }
      if (booking.location?.house_number) {
        booking.location.house_number = trim(booking.location.house_number);
      }
      if (booking.location?.zip_code) {
        booking.location.zip_code = trim(booking.location.zip_code);
      }
      if (booking.location?.place) {
        booking.location.place = trim(booking.location.place);
      }
      if (booking.present_location) {
        booking.present_location = trim(booking.present_location);
      }
      if (booking.children) {
        for (const child of booking.children) {
          if (child?.name) {
            child.name = trim(child.name);
          }
          if (child?.identification_trait) {
            child.identification_trait = trim(child.identification_trait);
          }
          if (child?.speech) {
            child.speech = trim(child.speech);
          }
        }
      }
      if (booking.additional_notes) {
        booking.additional_notes = trim(booking.additional_notes);
      }
    },

    async sendVerificationEmail(bookingId: string): Promise<{ success: true }> {
      let stage: VerificationEmailStage = "input";
      let category = "unexpected";
      try {
        if (!bookingId) {
          category = "invalid-input";
          throw new Error("Booking ID is required");
        }

        stage = "lookup";
        // Fetch config data from your config content type
        const config = await strapi.documents("api::config.config").findFirst();

        const booking = await strapi.documents("api::booking.booking").findOne({
          documentId: bookingId,
          populate: {
            contact_person: true,
          },
        });

        if (!booking) {
          category = "booking-not-found";
          throw new Error("Booking not found");
        }

        const configService = strapi.service("api::config.config");
        stage = "configuration";
        const bookingUrl = configService.getBookingUrl(bookingId);
        stage = "render";
        const parameters = {
          // contact person
          first_name: booking.contact_person.first_name,
          last_name: booking.contact_person.last_name,
          phone_number: booking.contact_person.phone_number,
          email: booking.contact_person.email,
        };

        // currently this css is a copy of /frontend/dist/css/app.css
        const fs = require("fs");
        const path = require("path");
        const mailCssPathLocal = path.join(__dirname, "mail.css");
        const mailCssPathFallback =
          "/opt/app/src/api/booking/services/mail.css";
        const mailCssPath = fs.existsSync(mailCssPathLocal)
          ? mailCssPathLocal
          : mailCssPathFallback;
        const css = fs.readFileSync(mailCssPath, "utf8");
        const templates = selectConfigTextDefaults(config);
        const { subject, html, text } = renderRichTextEmail({
          subjectTemplate: templates.verification_email_subject_template,
          bodyTemplate: templates.verification_email_body_template,
          parameters,
          bookingUrl,
          buttonLabel: "Buchung vervollständigen/bearbeiten",
          css,
        });

        stage = "transport";
        // Send email using Strapi's email provider
        await strapi.plugins["email"].services.email.send({
          to: parameters.email,
          subject: subject,
          text,
          html,
        });

        return { success: true };
      } catch (error) {
        const reference = randomUUID();
        const diagnostics =
          stage === "transport"
            ? getSmtpDiagnostics(error)
            : {
                category:
                  stage === "configuration"
                    ? "invalid-configuration"
                    : category,
              };
        console.error(
          "verification_email_failed",
          JSON.stringify({ stage, reference, ...diagnostics })
        );

        if (stage === "configuration" || category !== "unexpected") {
          throw error;
        }

        // Strapi can log the rejection again at the HTTP boundary.
        const failure = new Error(
          `Verification email failed (reference: ${reference}).`
        );
        delete failure.stack;
        throw failure;
      }
    },

    async filterOnlyPossibleTimeSlotsForBooking(
      timeSlotIds: string[],
      bookingId?: string
    ): Promise<string[]> {
      // Filter time slots to only include those that are not fully booked
      // This is done by checking if the number of bookings for each time slot
      // is less than the maximum bookings allowed for that time slot.

      // Fetch config data from your config content type
      const config = await strapi.documents("api::config.config").findFirst();

      // Fetch time slots with their bookings to filter out fully booked slots
      const timeSlots = await strapi
        .documents("api::time-slot.time-slot")
        .findMany({
          filters: {
            documentId: {
              $in: timeSlotIds,
            },
          },
          populate: {
            bookings: true,
          },
        });

      // Filter out time slots that are not fully booked, excluding the current booking
      const possibleTimeSlots = timeSlots.filter(
        (slot) =>
          slot.bookings.filter((b) => b.documentId !== bookingId).length <
          slot.max_bookings * config.max_time_slots
      );

      // Return the IDs of the possible time slots
      return possibleTimeSlots.map((s) => s.documentId);
    },

    async sanitizeTimeSlots(
      timeSlots: any[],
      bookingId?: string
    ): Promise<{
      filteredTimeSlotIds: string[];
      neededToCleanUpFullyBookedTimeSlots: boolean;
      message: string;
    }> {
      let neededToCleanUpFullyBookedTimeSlots = false;
      let filteredTimeSlotIds = timeSlots.map((s) =>
        typeof s === "object" ? s.documentId : s
      );
      // const message =
      //   "One or more time slots are fully booked and have been removed from your selection." +
      //   " " +
      //   "The selected available time slots have been saved for you.";
      const message =
        "Ein oder mehrere Zeitslots sind vollständig ausgebucht und wurden aus deiner Auswahl entfernt." +
        " " +
        "Die ausgewählten verfügbaren Zeitslots wurden für dich gespeichert.";

      const bookableTimeSlotIds = (await strapi
        .service("api::booking.booking")
        .filterOnlyPossibleTimeSlotsForBooking(
          filteredTimeSlotIds,
          bookingId
        )) as string[];
      if (!filteredTimeSlotIds.every((s) => bookableTimeSlotIds.includes(s))) {
        neededToCleanUpFullyBookedTimeSlots = true;
        filteredTimeSlotIds = bookableTimeSlotIds;
      }

      return {
        filteredTimeSlotIds,
        neededToCleanUpFullyBookedTimeSlots,
        message,
      };
    },
  })
);

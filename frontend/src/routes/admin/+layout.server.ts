import type { LayoutServerLoad } from './$types';
import { redirect } from '@sveltejs/kit';
import { authenticateAdmin, requireAdmin } from '$lib/server/adminAuth';
import { timeSlotDurationErrorMessage } from '$lib/utils/timeSlotDuration';
import type { AdminBooking, AdminUser, DailyTeam, PlanningTimeSlot } from '$lib/types/admin';
import type { AdminBusinessConfig } from '$lib/server/adminBookingReads';
import {
  createAdminReadContext,
  readAdminBookings,
  readAdminConfig,
  readAdminTeams,
  readAdminTimeSlots,
} from '$lib/server/adminBookingReads';

interface AdminLayoutData {
  user: AdminUser | null;
  bookings: AdminBooking[];
  bookingsError: string | null;
  config: AdminBusinessConfig | null;
  configError: string | null;
  logoutUnconfirmed: boolean;
  visitInventory?: { teams: DailyTeam[] | null; slots: PlanningTimeSlot[] };
}

/**
 * Auth guard layout for admin routes.
 * Verifies JWT token and admin role on every request.
 */
export const load: LayoutServerLoad = async (event): Promise<AdminLayoutData> => {
  // Allow public access to login page
  if (event.url.pathname === '/admin/login') {
    const authentication = await authenticateAdmin(event);
    // If already logged in, redirect to admin home
    if (authentication.status === 'authenticated') redirect(303, '/admin');
    return {
      user: null,
      logoutUnconfirmed: event.url.searchParams.get('logout') === 'unconfirmed',
      bookings: [],
      bookingsError: null,
      config: null,
      configError: null,
    };
  }

  // All other /admin/* routes require authentication
  const { user } = await requireAdmin(event);
  const context = await createAdminReadContext(event);
  const bookingData = await readAdminBookings(context, null)
    .then((bookings) => ({ bookings, bookingsError: null }))
    .catch((error: unknown) => ({
      // Upstream errors can include credentials; only return a fixed, actionable message.
      bookings: [],
      bookingsError:
        timeSlotDurationErrorMessage(error) ??
        'Buchungen konnten nicht geladen werden. Bitte versuche es erneut.',
    }));
  const configData = await readAdminConfig(context)
    .then((config) => ({ config, configError: null }))
    .catch(() => ({
      config: null,
      configError: 'Konfiguration konnte nicht geladen werden. Bitte versuche es erneut.',
    }));
  const data = { user, logoutUnconfirmed: false, ...bookingData, ...configData };
  if (data.bookingsError || data.configError) return data;
  if (!['/admin', '/admin/send-emails'].includes(event.url.pathname)) return data;
  const [teams, slots] = await Promise.all([
    readAdminTeams(context).catch(() => null),
    event.url.pathname === '/admin/send-emails' ? readAdminTimeSlots(context).catch(() => []) : [],
  ]);
  return { ...data, visitInventory: { teams, slots } };
};

import type { PageServerLoad } from './$types';
import { createAdminReadContext, readAdminTimeSlotInventory } from '$lib/server/adminBookingReads';
import { timeSlotDurationErrorMessage } from '$lib/utils/timeSlotDuration';

export const load: PageServerLoad = async (event) => {
  const context = await createAdminReadContext(event);
  await event.parent();
  try {
    return {
      timeSlots: await readAdminTimeSlotInventory(context),
      inventoryError: null,
    };
  } catch (error) {
    return {
      timeSlots: [],
      inventoryError:
        timeSlotDurationErrorMessage(error) ??
        'Zeitslots konnten nicht geladen werden. Bitte versuche es erneut.',
    };
  }
};

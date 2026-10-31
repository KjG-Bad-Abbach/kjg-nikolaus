import type { PageServerLoad } from './$types';
import { createAdminReadContext, readAdminTimeSlotInventory } from '$lib/server/adminBookingReads';

export const load: PageServerLoad = async (event) => {
  const context = await createAdminReadContext(event);
  await event.parent();
  try {
    return {
      timeSlots: await readAdminTimeSlotInventory(context),
      inventoryError: null,
    };
  } catch {
    return {
      timeSlots: [],
      inventoryError: 'Zeitslots konnten nicht geladen werden. Bitte versuche es erneut.',
    };
  }
};

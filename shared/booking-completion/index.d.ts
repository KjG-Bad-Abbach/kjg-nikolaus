type Contact = {
  first_name?: string;
  last_name?: string;
  email?: string;
  phone_number?: string;
};

type Location = {
  street: string;
  house_number: string;
  zip_code: string;
  place: string;
};

type Child = {
  name?: string;
  identification_trait?: string;
  speech?: string;
};

export function isContactComplete(contact?: Contact): boolean;
export function isStreetAddressComplete(location?: Location): boolean;
export function isAddressComplete(location?: Location, presentLocation?: string): boolean;
export function areTimeSlotsComplete(
  timeSlots?: readonly unknown[],
  maxTimeSlots?: number,
): boolean;
export function isRoutePlanningComplete(
  booking: { location?: Location; time_slots?: readonly unknown[] },
  maxTimeSlots: number,
): boolean;
export function areChildrenComplete(children?: Child[]): boolean;

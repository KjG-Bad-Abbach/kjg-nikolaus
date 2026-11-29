/**
 * Booking completion utilities
 * Pure functions for determining field and route-planning completion
 */

// eslint-disable-next-line @typescript-eslint/no-require-imports -- Shared runtime must support CommonJS consumers.
const { isFilled } = require('./string.js');

/**
 * Check if contact information is complete
 */
function isContactComplete(contact) {
  return !!(
    contact &&
    isFilled(contact.first_name) &&
    isFilled(contact.last_name) &&
    isFilled(contact.email) &&
    isFilled(contact.phone_number)
  );
}

/**
 * Check if street address information is complete
 */
function isStreetAddressComplete(location) {
  return !!(
    location &&
    isFilled(location.street) &&
    isFilled(location.house_number) &&
    isFilled(location.zip_code) &&
    isFilled(location.place)
  );
}

/**
 * Check if address information is complete
 */
function isAddressComplete(location, presentLocation) {
  const isLocationFilled = isStreetAddressComplete(location);
  const isPresentLocationFilled = isFilled(presentLocation);

  return isLocationFilled && isPresentLocationFilled;
}

/**
 * Check if time slots are complete
 */
function areTimeSlotsComplete(timeSlots, maxTimeSlots = 3) {
  return (timeSlots || []).length >= maxTimeSlots;
}

function isRoutePlanningComplete(booking, maxTimeSlots) {
  return (
    isStreetAddressComplete(booking.location) &&
    areTimeSlotsComplete(booking.time_slots, maxTimeSlots)
  );
}

/**
 * Check if children information is complete
 */
function areChildrenComplete(children) {
  return !!(
    children &&
    children.length > 0 &&
    children.every(
      (child) =>
        isFilled(child.name) && isFilled(child.identification_trait) && isFilled(child.speech),
    )
  );
}

exports.isContactComplete = isContactComplete;
exports.isStreetAddressComplete = isStreetAddressComplete;
exports.isAddressComplete = isAddressComplete;
exports.areTimeSlotsComplete = areTimeSlotsComplete;
exports.isRoutePlanningComplete = isRoutePlanningComplete;
exports.areChildrenComplete = areChildrenComplete;

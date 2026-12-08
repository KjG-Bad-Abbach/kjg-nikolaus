import { optionsStore } from './optionsStore.svelte';
import { bookingStore } from './bookingStore.svelte';
import { getFirstIncompleteStep, isRoutePlanningComplete } from '$lib/utils/stepNavigation';

/**
 * Derived stores and computed values
 * These depend on other stores and recalculate when dependencies change
 */

class DerivedStores {
  private currentTime_ms = $state(Date.now());

  setCurrentTime(now_ms: number): void {
    this.currentTime_ms = now_ms;
  }

  private canEditBefore(deadline: Date | null, otherDeadline: Date | null): boolean {
    return deadline !== null && otherDeadline !== null && this.currentTime_ms < deadline.getTime();
  }

  get upcomingRegistrationStart(): Date | null {
    const start = optionsStore.registration_start;
    return start && this.currentTime_ms < start.getTime() ? start : null;
  }

  /**
   * Can edit route planning (deadline not passed)
   */
  get canEditRoutePlanning(): boolean {
    return this.canEditBefore(optionsStore.route_planning_deadline, optionsStore.final_deadline);
  }

  /**
   * Can edit anything (final deadline not passed)
   */
  get canEditAnything(): boolean {
    return this.canEditBefore(optionsStore.final_deadline, optionsStore.route_planning_deadline);
  }

  /**
   * Is route planning data filled
   * (address and time slots)
   */
  get isRoutePlanningFilled(): boolean {
    return isRoutePlanningComplete(bookingStore.booking, optionsStore.max_time_slots);
  }

  /**
   * Is everything filled
   * (all required fields)
   */
  get isEverythingFilled(): boolean {
    return getFirstIncompleteStep(bookingStore.booking, optionsStore.max_time_slots) === 4;
  }
}

export const derivedStores = new DerivedStores();
export type { DerivedStores };

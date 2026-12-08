import type { RichTextNode } from '$lib/types/booking';
import type { SvelteDate } from 'svelte/reactivity';

/**
 * Configuration options store
 * Manages application-wide configuration loaded from Strapi
 */

export interface Options {
  id: string | null;
  time_zone: string | null;
  show_search_for_time_slots: boolean;
  max_time_slots: number;
  registration_start: SvelteDate | null;
  route_planning_deadline: SvelteDate | null;
  final_deadline: SvelteDate | null;
  introduction_text: RichTextNode[];
  privacy_policy_link: string | null;
  legal_notice_link: string | null;
  organizer_contact_link: string | null;
  organizer_contact_email: string | null;
  organizer_contact_subject: string | null;
}

class OptionsStore {
  id = $state<string | null>(null);
  time_zone = $state<string | null>(null);
  show_search_for_time_slots = $state(false);
  max_time_slots = $state(3);
  registration_start = $state<SvelteDate | null>(null);
  route_planning_deadline = $state<SvelteDate | null>(null);
  final_deadline = $state<SvelteDate | null>(null);
  introduction_text = $state<RichTextNode[]>([]);
  privacy_policy_link = $state<string | null>(null);
  legal_notice_link = $state<string | null>(null);
  organizer_contact_link = $state<string | null>(null);
  organizer_contact_email = $state<string | null>(null);
  organizer_contact_subject = $state<string | null>(null);

  /**
   * Update all options from API response
   */
  update(data: Partial<Options>) {
    if (data.id !== undefined) this.id = data.id;
    if (data.time_zone !== undefined) this.time_zone = data.time_zone;
    if (data.show_search_for_time_slots !== undefined)
      this.show_search_for_time_slots = data.show_search_for_time_slots;
    if (data.max_time_slots !== undefined) this.max_time_slots = data.max_time_slots;
    if (data.registration_start !== undefined) this.registration_start = data.registration_start;
    if (data.route_planning_deadline !== undefined)
      this.route_planning_deadline = data.route_planning_deadline;
    if (data.final_deadline !== undefined) this.final_deadline = data.final_deadline;
    if (data.introduction_text !== undefined) this.introduction_text = data.introduction_text;
    if (data.privacy_policy_link !== undefined) this.privacy_policy_link = data.privacy_policy_link;
    if (data.legal_notice_link !== undefined) this.legal_notice_link = data.legal_notice_link;
    if (data.organizer_contact_link !== undefined)
      this.organizer_contact_link = data.organizer_contact_link;
    if (data.organizer_contact_email !== undefined)
      this.organizer_contact_email = data.organizer_contact_email;
    if (data.organizer_contact_subject !== undefined)
      this.organizer_contact_subject = data.organizer_contact_subject;
  }

  /**
   * Reset to default values
   */
  reset() {
    this.id = null;
    this.time_zone = null;
    this.show_search_for_time_slots = false;
    this.max_time_slots = 3;
    this.registration_start = null;
    this.route_planning_deadline = null;
    this.final_deadline = null;
    this.introduction_text = [];
    this.privacy_policy_link = null;
    this.legal_notice_link = null;
    this.organizer_contact_link = null;
    this.organizer_contact_email = null;
    this.organizer_contact_subject = null;
  }
}

export const optionsStore = new OptionsStore();
export type { OptionsStore };

export interface AdminUser {
  id: number;
  username: string;
  email: string;
  role: {
    id: number;
    name: string;
    type: string;
  };
}

export interface ContactPerson {
  first_name: string;
  last_name: string;
  email: string;
  phone_number?: string;
}

export interface Location {
  street: string;
  house_number: string;
  zip_code: string;
  place: string;
}

export interface TimeSlot {
  id?: string;
  documentId: string;
  start: string;
  end: string;
  label?: string;
  max_bookings?: number;
}

export interface PlanningTimeSlot extends TimeSlot {
  max_bookings: number;
}

export interface InventoryTimeSlot extends TimeSlot {
  available_reservations: number;
}

export interface DailyTeam {
  documentId: string;
  name: string;
  date: string;
}

export interface TeamInput {
  operation: 'create' | 'rename' | 'delete';
  name: string;
  date: string;
  phase: 'input' | 'saving' | 'failed';
  error?: string;
}

export interface Child {
  id?: string;
  documentId?: string;
  name?: string;
  identification_trait?: string;
  speech?: string;
}

export interface BookingConfirmation {
  id: string;
  documentId?: string;
  assigned_time_slot?: TimeSlot | null;
  assigned_team?: DailyTeam | null;
  assigned_time_slot_overwrite?: string | null;
  assigned_visit_duration_ms?: number | null;
  additional_hint_type?: 'text' | 'rich';
  additional_hint_text?: string | null;
  additional_hint_rich?: unknown;
  confirmation_sent: boolean;
}

export interface AssignmentPatch {
  assigned_time_slot?: string | null;
  assigned_team?: string | null;
  assigned_time_slot_overwrite?: string | null;
}

export interface AssignmentInput {
  patch: AssignmentPatch;
  explicitSlotChoice?: true;
  phase: 'input' | 'approval' | 'retry-approval' | 'refreshing' | 'saving' | 'failed';
  sourceSlotId: string | null;
  timeValue?: string;
  error?: string;
}

export interface AdminBooking {
  id: string;
  documentId: string;
  contact_person: ContactPerson;
  location?: Location;
  present_location?: string;
  time_slots?: TimeSlot[];
  children?: Child[];
  additional_notes?: string;
  confirmation?: BookingConfirmation;
  createdAt?: string;
  updatedAt?: string;
}

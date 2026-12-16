import { describe, it, expect } from 'vitest';
import { ParameterReplacer } from '@/utils/ParameterReplacer';

describe('sendConfirmationEmails Service', () => {
  describe('Simple Placeholder Rendering', () => {
    it('should replace contact placeholders', () => {
      const template = '{{first_name}} {{last_name}} {{email}} {{phone_number}}';
      const params = {
        first_name: 'Max',
        last_name: 'Mustermann',
        email: 'max@example.com',
        phone_number: '+49123456789',
      };
      const result = ParameterReplacer(template, params);
      expect(result).toBe('Max Mustermann max@example.com +49123456789');
    });

    it('should replace address placeholders', () => {
      const template = '{{street}} {{house_number}}, {{zip_code}} {{place}}';
      const params = {
        street: 'Hauptstraße',
        house_number: '42',
        zip_code: '80234',
        place: 'München',
      };
      const result = ParameterReplacer(template, params);
      expect(result).toBe('Hauptstraße 42, 80234 München');
    });

    it('should replace time slot placeholders with assigned_time_slot', () => {
      const template = 'Ihr Termin: {{assigned_time_slot}}';
      const params = {
        assigned_time_slot: 'Freitag 5.12. um 19:30 Uhr',
      };
      const result = ParameterReplacer(template, params);
      expect(result).toBe('Ihr Termin: Freitag 5.12. um 19:30 Uhr');
    });

    it('should replace children placeholders', () => {
      const template = 'Anzahl Kinder: {{children_count}}, Namen: {{children_names}}';
      const params = {
        children_count: '2',
        children_names: 'Anna, Bruno',
      };
      const result = ParameterReplacer(template, params);
      expect(result).toBe('Anzahl Kinder: 2, Namen: Anna, Bruno');
    });

    it('should replace status placeholders', () => {
      const template = 'Status: {{booking_status}}, Deadline: {{route_planning_deadline}}';
      const params = {
        booking_status: 'Bestätigt',
        route_planning_deadline: '31.12.2024 18:00 Uhr',
      };
      const result = ParameterReplacer(template, params);
      expect(result).toBe('Status: Bestätigt, Deadline: 31.12.2024 18:00 Uhr');
    });

    it('should handle button placeholder with custom text', () => {
      const params = {
        button: (_placeholder: string, text: string) => `<button>${text}</button>`,
      };
      const template = "{{button('Buchung ansehen')}}";
      const result = ParameterReplacer(template, params);
      expect(result).toBe('<button>Buchung ansehen</button>');
    });

    it('should handle missing placeholders gracefully', () => {
      const template = 'Hello {{first_name}}, {{missing_key}} done';
      const params = { first_name: 'Max' };
      const result = ParameterReplacer(template, params);
      expect(result).toBe('Hello Max,  done');
    });
  });

  describe('Customization Support', () => {
    it('should apply hints to email template', () => {
      const template = 'Hinweise: {{additional_hint}}';
      const params = {
        additional_hint: 'Bitte Glocke läuten<br />Hund im Haus',
      };
      const result = ParameterReplacer(template, params);
      expect(result).toContain('Glocke läuten<br />Hund im Haus');
    });
  });
});

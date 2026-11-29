import { expect, test } from '@playwright/test';
import { createBaseScenario } from './fixtures/scenarioFactory';
import { registerScenario } from './fixtures/registerHook';
import { recordScenarioCoverage } from './fixtures/scenarioCoverage';
import { blurActiveElement, captureScreenshot, freezeDate } from './fixtures/visual';
import { expectDeadlinesEditable } from './utils/deadlineAssertions';
import { WizardPage } from './pages/wizardPage';
import { TestDataClient } from './fixtures/testDataClient';

const CONTACT = {
  firstName: 'Felix',
  lastName: 'Muster',
  email: 'felix@example.com',
  phone: '+49 170 123456',
};

test.describe('Contact Step', () => {
  test('requires all mandatory fields', async ({ page }) => {
    // Arrange
    const scenario = createBaseScenario();
    await registerScenario(page, scenario);
    const wizard = new WizardPage(page);
    const client = new TestDataClient(page);
    const firstName = page.getByTestId('qa-contact-first-name');
    recordScenarioCoverage('contact');
    await freezeDate(page);

    // Act
    await wizard.goto();
    // Assert
    await expectDeadlinesEditable(page);
    await wizard.startWizard();
    await wizard.contactStep().submit();
    await expect(firstName).toBeFocused();
    await expect(firstName).not.toHaveJSProperty('validationMessage', '');
    // Verify native validation before dismissing its transient popup for the screenshot.
    await blurActiveElement(page);
    await firstName.focus();
    await captureScreenshot(page, 'contact-missing-fields.png', {
      preserveFocus: true,
    });

    await expect(firstName).toBeFocused();
    const nativeMessage = await firstName.evaluate(
      (input: HTMLInputElement) => input.validationMessage,
    );
    expect(nativeMessage.trim().length).toBeGreaterThan(0);

    const state = await client.getState();
    expect(Object.keys(state.bookings).length).toBe(0);
  });

  test('creates booking and triggers verification resend', async ({ page }) => {
    // Arrange
    const scenario = createBaseScenario();
    await registerScenario(page, scenario);
    const wizard = new WizardPage(page);
    const client = new TestDataClient(page);
    recordScenarioCoverage('contact');
    await freezeDate(page);

    // Act
    await wizard.goto();
    // Assert
    await expectDeadlinesEditable(page);
    await wizard.startWizard();
    await wizard.contactStep().fill(CONTACT);
    await captureScreenshot(page, 'contact-filled.png');
    await wizard.contactStep().submit();

    await wizard.contactStep().expectVerificationViewVisible();
    await captureScreenshot(page, 'contact-verification.png');

    const stateAfterCreate = await client.getState();
    const bookingIds = Object.keys(stateAfterCreate.bookings);
    expect(bookingIds.length).toBeGreaterThan(0);
    const bookingId = bookingIds.pop()!;
    expect(stateAfterCreate.bookings[bookingId].contact_person.email).toBe(CONTACT.email);

    await wizard.contactStep().resendVerification();
    await client.expectBookingField(
      bookingId,
      (booking) => booking.email_resend_count,
      (value) => expect(value).toBeGreaterThan(0),
    );
  });
});

test.describe('Public configured email zone notice', () => {
  test.use({ timezoneId: 'Europe/Berlin' });

  for (const mailZone of ['Europe/Berlin', 'Europe/Paris', 'Asia/Tokyo']) {
    test(`mail zone ${mailZone} preserves browser-local deadlines and booking creation`, async ({
      page,
    }) => {
      // Arrange
      const scenario = createBaseScenario();
      scenario.config.time_zone = mailZone;
      await registerScenario(page, scenario);
      await freezeDate(page);
      const wizard = new WizardPage(page);

      // Act
      await wizard.goto();
      await wizard.startWizard();

      // Assert
      const notice = page.getByTestId('time-zone-notice');
      if (mailZone === 'Europe/Berlin') {
        await expect(notice).toHaveCount(0);
      } else {
        await expect(notice).toHaveCount(1);
        await expect(notice).toContainText('Europe/Berlin');
        await expect(notice).toContainText(mailZone);
      }
      await expectDeadlinesEditable(page);
      await expect(page.getByTestId('qa-deadline-final')).toContainText('23:00 Uhr');

      // Act
      await wizard.contactStep().fill(CONTACT);
      await wizard.contactStep().submit();

      // Assert
      await wizard.contactStep().expectVerificationViewVisible();
      const state = await new TestDataClient(page).getState();
      expect(
        Object.values(state.bookings).map(({ contact_person }) => contact_person.email),
      ).toEqual([CONTACT.email]);
    });
  }
});

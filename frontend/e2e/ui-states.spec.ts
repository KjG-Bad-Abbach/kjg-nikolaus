import { expect, test } from '@playwright/test';
import {
  createReadOnlyScenario,
  createResumeScenario,
  withFailures,
} from './fixtures/scenarioFactory';
import { registerScenario } from './fixtures/registerHook';
import { recordScenarioCoverage } from './fixtures/scenarioCoverage';
import { captureScreenshot, freezeDate } from './fixtures/visual';
import { expectDeadlinesEditable, expectDeadlinesLocked } from './utils/deadlineAssertions';
import { WizardPage } from './pages/wizardPage';

test.describe('UI States & Edge Cases', () => {
  test('closes new registrations at the route planning deadline but still opens existing links', async ({
    page,
  }) => {
    // Arrange
    const scenario = createResumeScenario();
    await registerScenario(page, scenario);
    await freezeDate(page, scenario.config.route_planning_deadline);
    const wizard = new WizardPage(page);
    const closedNotice = page.getByText(/Neue Anmeldungen sind geschlossen/);

    // Act
    await wizard.goto();

    // Assert
    await expect(closedNotice).toBeVisible();
    await expect(closedNotice).toContainText('Link aus deiner E-Mail');
    await expect(wizard.introStartButton()).toHaveCount(0);
    await expect(wizard.contactStep().form()).toHaveCount(0);

    // Act
    await wizard.resume(scenario.bookings[0].documentId);
    await wizard.jumpToStep('address');

    // Assert
    await expect(closedNotice).toHaveCount(0);
    await expect(page.getByTestId('qa-address-street')).toHaveValue(
      scenario.bookings[0].location.street,
    );
    await wizard.addressStep().expectReadonly();

    // Act
    await wizard.jumpToStep('children');

    // Assert
    await expect(page.getByTestId('qa-additional-notes')).toBeEditable();
  });

  test('prompts about unsaved changes when navigating steps in resume flow', async ({ page }) => {
    // Arrange
    const scenario = createResumeScenario();
    await registerScenario(page, scenario);
    const wizard = new WizardPage(page);
    recordScenarioCoverage('resume');
    await freezeDate(page);

    // Act
    await wizard.goto('?id=booking-existing');
    // Assert
    await expectDeadlinesEditable(page);
    await wizard.jumpToStep('contact');
    await page.getByTestId('qa-contact-phone').fill('+49 111 222222');

    page.removeAllListeners('dialog');
    await page.once('dialog', async (dialog) => {
      await dialog.dismiss();
    });
    await page.getByTestId('qa-step-address').click();
    await expect(page.getByTestId('qa-contact-form')).toBeVisible();
    await captureScreenshot(page, 'ui-unsaved-dialog.png');

    page.removeAllListeners('dialog');
    await page.once('dialog', async (dialog) => {
      await dialog.accept();
    });
    await page.getByTestId('qa-step-address').click();
    await expect(page.getByTestId('qa-address-form')).toBeVisible();
    await captureScreenshot(page, 'ui-unsaved-accepted.png');

    page.on('dialog', (dialog) => dialog.accept());
  });

  test('matches the expired booking screen', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium', 'Visual check is tracked on desktop Chromium.');

    // Arrange
    await registerScenario(page, createReadOnlyScenario());
    const wizard = new WizardPage(page);
    recordScenarioCoverage('readOnly');
    await freezeDate(page);

    // Act
    await wizard.goto('?id=booking-existing');
    await wizard.jumpToStep('children');

    // Assert
    await expectDeadlinesLocked(page);
    await captureScreenshot(page, 'ui-deadline-lock.png');
  });

  test('matches the expanded slot-fetch error modal', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium', 'Visual check is tracked on desktop Chromium.');

    // Arrange
    const scenario = withFailures(createResumeScenario(), [
      {
        stage: 'time-slot-fetch',
        once: true,
        error: {
          message: 'Slots unavailable',
          status: { code: 500, text: 'Server Error' },
          body: { error: { code: 'TIME_SLOT_FETCH_FAILED' } },
        },
      },
    ]);
    await registerScenario(page, scenario);
    const wizard = new WizardPage(page);
    recordScenarioCoverage('timeSlot', 'errorModal');
    await freezeDate(page);

    // Act
    await wizard.goto('?id=booking-existing');
    await wizard.errorModal().openDetails();

    // Assert
    await captureScreenshot(page, 'ui-error-time-slot.png');
  });
});

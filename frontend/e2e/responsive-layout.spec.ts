import { expect, test } from '@playwright/test';
import { createResumeScenario } from './fixtures/scenarioFactory';
import { registerScenario } from './fixtures/registerHook';
import { freezeDate } from './fixtures/visual';
import { WizardPage } from './pages/wizardPage';

test('public booking body defaults return after client navigation through admin login', async ({
  page,
}) => {
  // Arrange
  await registerScenario(page, createResumeScenario());
  await freezeDate(page);
  await page.goto('/');
  const body = page.locator('body');
  await expect(page.getByTestId('qa-view-intro')).toBeVisible();
  await expect(body).toHaveCSS('margin-top', '16px');
  await expect(body).toHaveCSS('margin-bottom', '16px');
  await expect(body).toHaveCSS('background-color', 'rgb(0, 182, 190)');

  // Act
  // Exercise SvelteKit client navigation without adding a production-only navigation control.
  await page.evaluate(() => {
    const link = document.createElement('a');
    link.href = '/admin/login';
    document.body.append(link);
    link.click();
    link.remove();
  });

  // Assert
  await expect(page.getByRole('heading', { name: 'Admin-Anmeldung' })).toBeVisible();
  await expect(body).toHaveCSS('margin-top', '0px');
  await expect(body).toHaveCSS('margin-bottom', '0px');
  await expect(body).toHaveCSS('padding', '0px');

  // Act
  await page.goBack();

  // Assert
  await expect(page.getByTestId('qa-view-intro')).toBeVisible();
  await expect(body).toHaveCSS('margin-top', '16px');
  await expect(body).toHaveCSS('margin-bottom', '16px');
  await expect(body).toHaveCSS('background-color', 'rgb(0, 182, 190)');
});

for (const width_px of [320, 375, 768, 1440]) {
  test(`booking remains usable by keyboard without horizontal overflow at ${width_px}px`, async ({
    page,
  }) => {
    // Arrange
    await page.setViewportSize({ width: width_px, height: 900 });
    const scenario = createResumeScenario();
    await registerScenario(page, scenario);
    await freezeDate(page);
    const wizard = new WizardPage(page);

    // Act
    await wizard.goto();
    await wizard.introStartButton().focus();
    await page.keyboard.press('Enter');
    await expect(wizard.contactStep().form()).toBeVisible();
    await wizard.resume(scenario.bookings[0].documentId);

    for (const step of ['contact', 'address', 'time-slot', 'children', 'summary']) {
      const button = page.getByTestId(`qa-step-${step}`).getByRole('button');
      await button.focus();
      await page.keyboard.press('Enter');

      // Assert
      await expect(button).toBeFocused();
      await expect(button).toHaveAccessibleName(/.+/);
      await expect(
        page.getByTestId(step === 'summary' ? 'qa-step-panel-summary' : `qa-${step}-form`),
      ).toBeVisible();
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width_px);
      const fields = page.locator('input:not([type="hidden"]), textarea');
      for (const field of await fields.all()) {
        if (await field.isVisible()) {
          await expect(field).toHaveAccessibleName(/.+/);
        }
      }
    }
  });
}

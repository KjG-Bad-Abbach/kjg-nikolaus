import { page } from 'vitest/browser';
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import LoginPage from '../../../routes/admin/login/+page.svelte';

describe('LoginPage', () => {
  describe('rendering', () => {
    it('LoginPage_Rendered_Expect_LoginHeading', async () => {
      // Arrange
      // Act
      render(LoginPage);

      // Assert
      const heading = page.getByText('Admin-Anmeldung');
      await expect.element(heading).toBeInTheDocument();
    });

    it('LoginPage_Rendered_Expect_IdentifierAndPasswordLabels', async () => {
      // Arrange
      // Act
      render(LoginPage);

      // Assert
      const identifierLabel = page.getByText(/E-Mail oder Benutzername/i);
      const passwordLabel = page.getByText(/Passwort/i);

      await expect.element(identifierLabel).toBeInTheDocument();
      await expect.element(passwordLabel).toBeInTheDocument();
    });

    it('LoginPage_Rendered_Expect_PortalBranding', async () => {
      // Arrange
      // Act
      render(LoginPage);

      // Assert
      const branding = page.getByText(/KjG-Nikolaus-Verwaltungsbereich/i);
      await expect.element(branding).toBeInTheDocument();
    });
  });

  describe('form fields', () => {
    it('LoginPage_Rendered_Expect_RequiredTextIdentifierInput', async () => {
      // Arrange
      // Act
      const { container } = render(LoginPage);

      // Assert
      const identifierInput = container.querySelector(
        'input[name="identifier"]',
      ) as HTMLInputElement;
      expect(identifierInput).toBeTruthy();
      expect(identifierInput.required).toBe(true);
      expect(identifierInput.type).toBe('text');
    });

    it('LoginPage_Rendered_Expect_RequiredPasswordInput', async () => {
      // Arrange
      // Act
      const { container } = render(LoginPage);

      // Assert
      const passwordInput = container.querySelector('input[name="password"]') as HTMLInputElement;
      expect(passwordInput).toBeTruthy();
      expect(passwordInput.required).toBe(true);
      expect(passwordInput.type).toBe('password');
    });
  });

  describe('form submission', () => {
    it('LoginPage_Rendered_Expect_PostFormMethod', async () => {
      // Arrange
      // Act
      const { container } = render(LoginPage);

      // Assert
      const form = container.querySelector('form');
      expect(form).toBeTruthy();
      expect(form?.method).toBe('post');
    });

    it('LoginPage_Rendered_Expect_LoginButton', async () => {
      // Arrange
      // Act
      render(LoginPage);

      // Assert
      const submitButton = page.getByRole('button', { name: /Anmelden/i });
      await expect.element(submitButton).toBeInTheDocument();
    });
  });

  describe('error display', () => {
    it('LoginPage_NullData_Expect_NoErrorAlert', async () => {
      // Arrange
      // Act
      const { container } = render(LoginPage);

      // Assert
      const alerts = container.querySelectorAll('[role="alert"]');
      expect(alerts.length).toBe(0);
    });
  });
});

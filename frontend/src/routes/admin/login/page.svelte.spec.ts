import type { SubmitFunction } from '@sveltejs/kit';
import { page } from 'vitest/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import LoginPage from './+page.svelte';

const submission = vi.hoisted(() => ({
  capture:
    vi.fn<(callback: ReturnType<SubmitFunction>, input: Parameters<SubmitFunction>[0]) => void>(),
}));

// SvelteKit's real update needs its mounted router root, absent in isolated component tests.
vi.mock('$app/forms', () => ({
  enhance: (formElement: HTMLFormElement, submit: SubmitFunction) => {
    const handleSubmit = (event: SubmitEvent): void => {
      event.preventDefault();
      const input = {
        action: new URL(formElement.action),
        formData: new FormData(formElement),
        formElement,
        controller: new AbortController(),
        submitter: event.submitter,
        cancel: vi.fn(),
      };
      submission.capture(submit(input), input);
    };
    formElement.addEventListener('submit', handleSubmit);
    return { destroy: () => formElement.removeEventListener('submit', handleSubmit) };
  },
}));

async function submittedAction(): Promise<{
  respond: Exclude<Awaited<ReturnType<SubmitFunction>>, void>;
  input: Parameters<SubmitFunction>[0];
}> {
  const [callback, input] = submission.capture.mock.lastCall!;
  const respond = await callback;
  if (!respond) throw new Error('The login form did not register an action response callback');
  return { respond, input };
}

describe('AdminLoginPage', () => {
  beforeEach(() => {
    submission.capture.mockClear();
  });

  it.each([
    null,
    { error: '' },
    { error: 'Anmeldung fehlgeschlagen. Prüfe deine Zugangsdaten und versuche es erneut.' },
  ])('LoginForm_ActionData%s_Expect_OnlyNonemptyActionError', async (form) => {
    // Arrange
    // Act
    render(LoginPage, { form });

    // Assert
    await expect.element(page.getByRole('heading', { name: 'Admin-Anmeldung' })).toBeVisible();
    if (form?.error) {
      await expect.element(page.getByRole('alert')).toHaveTextContent(form.error);
    } else {
      await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
    }
    await expect.element(page.getByRole('button', { name: 'Anmelden', exact: true })).toBeEnabled();
  });

  it('LoginForm_EnhancedFailureThenRetry_Expect_ErrorRetainedCredentialsAndRecovery', async () => {
    // Arrange
    const { rerender } = render(LoginPage, { form: null });
    const identifier = page.getByLabelText('E-Mail oder Benutzername');
    const password = page.getByLabelText('Passwort', { exact: true });
    await identifier.fill('admin@example.com');
    await password.fill('incorrect-password');
    const failure = {
      type: 'failure' as const,
      status: 400,
      data: {
        error: 'Anmeldung fehlgeschlagen. Prüfe deine Zugangsdaten und versuche es erneut.',
      },
    };
    let finishUpdate!: () => void;
    const update = vi.fn(async () => {
      await new Promise<void>((resolve) => {
        finishUpdate = resolve;
      });
      await rerender({ form: failure.data });
    });

    // Act
    await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
    const { respond, input } = await submittedAction();
    const completion = respond({ ...input, result: failure, update });

    // Assert
    expect(Object.fromEntries(input.formData)).toEqual({
      identifier: 'admin@example.com',
      password: 'incorrect-password',
    });
    expect(update).toHaveBeenCalledExactlyOnceWith({ reset: false });
    await expect.element(identifier).toBeDisabled();
    await expect.element(password).toBeDisabled();
    await expect.element(page.getByRole('button', { name: 'Anmeldung läuft …' })).toBeDisabled();

    // Act
    finishUpdate();
    await completion;

    // Assert
    await expect.element(page.getByRole('alert')).toHaveTextContent(failure.data.error);
    await expect.element(identifier).toHaveValue('admin@example.com');
    await expect.element(password).toHaveValue('incorrect-password');
    await expect.element(identifier).toBeEnabled();
    await expect.element(password).toBeEnabled();
    await expect.element(page.getByRole('button', { name: 'Anmelden', exact: true })).toBeEnabled();

    // Act
    await password.fill('corrected-password');
    await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
    const retry = await submittedAction();

    // Assert
    await expect.element(page.getByRole('alert')).not.toBeInTheDocument();

    // Act
    const retryFailure = {
      error: 'Der erneute Anmeldeversuch ist fehlgeschlagen.',
    };
    let finishRetryUpdate!: () => void;
    const retryUpdate = vi.fn(async () => {
      await new Promise<void>((resolve) => {
        finishRetryUpdate = resolve;
      });
      await rerender({ form: retryFailure });
    });
    const retryCompletion = retry.respond({
      ...retry.input,
      result: { type: 'failure', status: 400, data: retryFailure },
      update: retryUpdate,
    });

    // Assert
    await expect.element(page.getByRole('alert')).not.toBeInTheDocument();

    // Act
    finishRetryUpdate();
    await retryCompletion;

    // Assert
    await expect.element(page.getByRole('alert')).toHaveTextContent(retryFailure.error);

    // Act
    await password.fill('corrected-password');
    await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
    const successfulRetry = await submittedAction();
    let finishRedirectUpdate!: () => void;
    const redirectUpdate = vi.fn(async () => {
      await new Promise<void>((resolve) => {
        finishRedirectUpdate = resolve;
      });
      await rerender({ form: null });
    });
    const redirectCompletion = successfulRetry.respond({
      ...successfulRetry.input,
      result: { type: 'redirect', status: 303, location: '/admin' },
      update: redirectUpdate,
    });

    // Assert
    await expect.element(page.getByRole('alert')).not.toBeInTheDocument();

    // Act
    finishRedirectUpdate();
    await redirectCompletion;

    // Assert
    expect(submission.capture).toHaveBeenCalledTimes(3);
    expect(retry.input.formData.get('password')).toBe('corrected-password');
    expect(redirectUpdate).toHaveBeenCalledExactlyOnceWith({ reset: false });
    await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Anmelden', exact: true })).toBeEnabled();
  });

  it('LoginForm_ActionUpdateRejects_Expect_EditableCredentialsAndRetryEnabled', async () => {
    // Arrange
    render(LoginPage, { form: null });
    await page.getByLabelText('E-Mail oder Benutzername').fill('admin@example.com');
    await page.getByLabelText('Passwort', { exact: true }).fill('password');
    const error = new Error('Action update failed');
    const update = vi.fn().mockRejectedValue(error);

    // Act
    await page.getByRole('button', { name: 'Anmelden', exact: true }).click();
    const { respond, input } = await submittedAction();
    const completion = respond({
      ...input,
      result: { type: 'failure', status: 400, data: { error: 'Anmeldung fehlgeschlagen' } },
      update,
    });

    // Assert
    await expect(completion).rejects.toBe(error);
    expect(update).toHaveBeenCalledExactlyOnceWith({ reset: false });
    await expect.element(page.getByLabelText('E-Mail oder Benutzername')).toBeEnabled();
    await expect.element(page.getByLabelText('Passwort', { exact: true })).toBeEnabled();
    await expect.element(page.getByRole('button', { name: 'Anmelden', exact: true })).toBeEnabled();
  });
});
